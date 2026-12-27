# SafeRoad Phase 7 Reports API

The separate Reports Lambda targets Node.js 22.x and uses the locked AWS SDK for JavaScript v3 dependencies in `backend`. These routes limit report history to its submitter. A separate [Phase 7B Admin Reports API](ADMIN-REPORTS.md) handles moderation. The frontend submits reports and reads private dashboard history through these routes. See the [frontend testing instructions](../README.md#test-reports-locally).

## Authentication

Send a Cognito access token in `Authorization: Bearer <access-token>`. API Gateway's HTTP API JWT authorizer validates the signature and JWT time claims. The handler requires payload version 2.0 and checks the authorizer context for `token_use=access`, the configured issuer and app client, an unexpired `exp`, and a valid `sub`. The verified `sub` supplies the DynamoDB `userId`. [AWS HTTP API JWT authorizer documentation](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)

## POST /reports

Send `Content-Type: application/json` with a UTF-8 JSON object. Text-only requests are limited to 16 KiB; photo requests can be up to 2 MiB total, with image data limited to 1 MiB. The endpoint accepts these fields.

| Field | Accepted values |
| --- | --- |
| `reportType` | Required. `ACCIDENT` or `HAZARD`. |
| `category` | Required. For `ACCIDENT`, use `Vehicle Collision`, `Vehicle-Pedestrian Accident`, `Motorcycle Accident`, `Multi-Vehicle Accident`, or `Other`. For `HAZARD`, use `Pothole`, `Damaged Road`, `Fallen Tree`, `Blocked Road`, `Waterlogging or Flooding`, `Broken Streetlight`, or `Other`. |
| `location` | Required object. Provide a single-line `label` of 1–200 characters, numeric `latitude` and `longitude`, or both. Latitude accepts −90 to 90 and longitude accepts −180 to 180. Coordinates must be supplied as a pair. |
| `incidentDate` | Required. A real calendar date in `YYYY-MM-DD` format. |
| `incidentTime` | Required. A 24-hour time in `HH:mm` format. Date and time describe the incident as entered, with no time zone conversion. |
| `description` | Required. Plain text of 1–2,000 characters. Line breaks and tabs are allowed. |
| `severity` | Required for `HAZARD` and rejected for `ACCIDENT`. Use `LOW`, `MEDIUM`, `HIGH`, or `CRITICAL`. |
| `photo` | Optional object with exactly one `data` field containing canonical base64 for a JPEG or PNG no larger than 1 MiB. The server re-encodes it as JPEG and removes metadata. |

The handler trims and normalizes text, normalizes description line endings, and rejects unsupported control characters. Consumers should render descriptions and labels as text. The report form asks users to include only incident details and leave out personal information. The Admin Reports API provides a restricted review view with common contact details masked. Unknown fields, including nested location fields, are rejected. The server generates a UUID and UTC `createdAt`, derives ownership, and sets `status` to `PENDING` and `verified` to `false`. A conditional DynamoDB write protects existing records.

Example request body.

```json
{
  "reportType": "HAZARD",
  "category": "Pothole",
  "location": { "label": "Main Street near the junction" },
  "incidentDate": "2026-12-14",
  "incidentTime": "16:20",
  "description": "Deep pothole in the left lane.",
  "severity": "HIGH"
}
```

The response is `201 Created` with `{ "report": { ... } }`. The returned report includes its accepted incident fields, `reportId`, `createdAt`, `status`, `verified`, and sanitized photo metadata when present. Ownership, S3 object keys and image bytes are omitted.

When a photo is submitted, the server performs strict JPEG/PNG decoding, dimension and size checks, re-encoding, private S3 upload and DynamoDB metadata creation. The processed JPEG is limited to 1 MiB and photo metadata expires after 30 days. Multipart requests remain unsupported.

## GET /reports/me

Get the authenticated caller's reports, newest first by `createdAt`, through `UserCreatedAtIndex`. Supported query parameters are `limit` (1–50, default 20) and `cursor` (the previous response's `nextCursor` returned verbatim as a query parameter). Send neither for the first default-size page.

The response is `200 OK` with `{ "reports": [...], "nextCursor": "..." }`. Reports use the same response fields as POST. An empty page returns an empty array. Continue until `nextCursor` is `null`. Treat the cursor as opaque. It carries a continuation position for the current owner, and the handler derives the queried partition from the verified token on every request. GSI reads are eventually consistent, so a report can appear in history shortly after a successful submission. [AWS DynamoDB query pagination](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html) · [AWS Query API](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Query.html)

## GET /reports/{reportId}/photo

Require the access token. The report owner or a verified `Admins` account may retrieve photo metadata and a presigned S3 view URL.

The signed URL contains the private JPEG object key and is valid for up to five minutes, capped by metadata expiry. Keep the URL confidential. Photo metadata and URLs are not included in public map responses.

`410 Gone` is returned after the 30-day metadata expiry. Missing, foreign and expired photo records return no object key or image bytes.

| Status | Meaning |
| --- | --- |
| `400` | Unsupported event format, invalid JSON, invalid fields, or invalid pagination parameters |
| `401` | Missing, expired, or invalid authorization |
| `404` | Route, report or photo is unavailable or belongs to another account |
| `410` | Photo metadata has exceeded 30-day retention |
| `413` | Text report exceeds 16 KiB, photo input exceeds 1 MiB, or payload exceeds 2 MiB |
| `415` | POST requires `application/json` |
| `500` | Configuration or storage operation failed |

Errors have a JSON `message` field. The Lambda returns `Cache-Control: no-store` and keeps tokens, report data, and raw dependency errors out of its logs.

## Lambda and API Gateway configuration

Configure a separate Lambda using runtime `nodejs22.x` and handler `reports.handler`. Use the existing HTTP API and JWT authorizer on both routes with payload version 2.0. The authorizer identity source is `$request.header.Authorization`, the issuer is `https://cognito-idp.us-east-1.amazonaws.com/us-east-1_JDVac9W8J`, and the audience is `6kloifvg8ulab227gmp14hkuv7`. Configure browser CORS on the HTTP API for the intended origins, GET and POST, and the `Authorization` and `Content-Type` headers.

| Environment variable | Value |
| --- | --- |
| `AWS_REGION` | `us-east-1`, supplied by Lambda |
| `REPORTS_TABLE` | `SafeRoad-Reports` |
| `COGNITO_USER_POOL_ID` | `us-east-1_JDVac9W8J` |
| `COGNITO_APP_CLIENT_ID` | `6kloifvg8ulab227gmp14hkuv7` |
| `REPORT_PHOTOS_BUCKET` | Dedicated private photo bucket name |

### IAM permissions

Use a dedicated execution role trusted by `lambda.amazonaws.com`. Replace `<account-id>` with the AWS account ID.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PrivateReportPhotoObjects",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<photo-bucket>/reports/*"
    },
    {
      "Effect": "Allow",
      "Action": ["dynamodb:PutItem", "dynamodb:GetItem"],
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports"
    },
    {
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": [
        "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
        "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports/index/UserCreatedAtIndex"
      ]
    }
  ]
}
```

If you pre-create the function's CloudWatch log group, grant `logs:CreateLogStream` and `logs:PutLogEvents` on `arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/<function-name>:log-stream:*`. Restrict the Lambda resource policy's `lambda:InvokeFunction` grant to `apigateway.amazonaws.com` and the exact execute-api route ARNs for the intended stage: `POST /reports`, `GET /reports/me`, and `GET /reports/{reportId}/photo`. Keep direct public invocation disabled. The handler relies on API Gateway to supply verified authorizer claims. Deploy the dedicated bucket and S3 lifecycle separately as described in [Report Photos](REPORT-PHOTOS.md). [DynamoDB IAM action and resource reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html) · [Lambda CloudWatch permissions](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html)

`s3:GetObject` authorizes both GET and HEAD object requests; there is no separate `s3:HeadObject` IAM action.

## Separate ZIP packaging

From the repository root in PowerShell with Node.js 22.x, build the archive in a fresh temporary folder. The archive contains the Reports handler and locked production dependencies at its root.

```powershell
$packageDir = Join-Path ([System.IO.Path]::GetTempPath()) ('saferoad-reports-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $packageDir -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath backend/reports.mjs, backend/package.json, backend/package-lock.json -Destination $packageDir -ErrorAction Stop
$archivePath = $packageDir + '.zip'

Push-Location -LiteralPath $packageDir
try {
    npm ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'Installing the locked dependencies failed.' }
    Compress-Archive -LiteralPath reports.mjs, package.json, package-lock.json, node_modules -DestinationPath $archivePath -ErrorAction Stop
} finally {
    Pop-Location
}

$archivePath
```

Use the Reports ZIP with `reports.handler`. The archive excludes Profile source files and tests. [AWS Node.js Lambda ZIP guide](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html)

## Local tests and limitations

From the root, run `npm ci --prefix backend` and `npm test --prefix backend`. The Reports suite uses mocked DynamoDB operations and requires no AWS credentials. See [Phase 7 verification](../README.md#phase-7-verification) for the maintainer-reported live AWS result and fictional test data cleanup.

Photo replacement, public report reads, and caller-supplied idempotency keys are outside the Reports API. Retrying a submission after an ambiguous network failure can create another report.
