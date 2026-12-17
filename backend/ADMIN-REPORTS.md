# SafeRoad Phase 7B Admin Reports API

The separate Admin Reports Lambda reads and moderates reports in the existing `SafeRoad-Reports` table. A moderation decision updates the report item and its existing indexes. This Lambda has no notification or map-publishing integration. See the [Admin Dashboard testing instructions](../README.md#test-admin-dashboard-locally) for the browser workflow.

## Authorization

Both routes require `Authorization: Bearer <access-token>` and an HTTP API JWT authorizer using payload format 2.0. API Gateway validates the token signature and time claims. The Lambda checks the authorizer's issuer, app client, `token_use=access`, expiration, and subject before requiring exact, case-sensitive `Admins` group membership. It accepts the Cognito group array and the HTTP API bracketed, space-separated representation. A missing or invalid session returns `401`. A valid session without the group returns `403`. The Lambda stores the verified subject as the reviewer. [AWS HTTP API JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) · [Cognito access token claims](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html)

## GET /admin/reports

The route queries `StatusCreatedAtIndex`, newest first. Omit the request body.

| Query parameter | Accepted values |
| --- | --- |
| `status` | `PENDING` (default), `APPROVED`, or `REJECTED` |
| `limit` | Integer from 1 to 50, default 20 |
| `cursor` | The previous page's `nextCursor` for the same status. Omit it for the first page. |

A successful request returns `200 OK` with `{ "reports": [...], "nextCursor": null }`. Continue with the returned cursor until it is `null`, even if a page is empty. Global secondary indexes are eventually consistent, so a recent decision can take a moment to appear in the matching queue. [DynamoDB GSI consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html)

The report projection includes `reportId`, `reportType`, `category`, `incidentDate`, `incidentTime`, `severity` when present, `status`, `verified`, `createdAt`, and `reviewedAt` when present. It includes `description` and `location` for incident review when available. `location` contains a `label`, a numeric `latitude` and `longitude` pair, or both. Older reports that lack these values omit the corresponding fields.

The response allowlist excludes account identifiers, reviewer identity, and contact fields, including any extra fields stored inside `location`. The Lambda masks recognizable email addresses and phone numbers in the label and description before returning them. Pattern-based masking cannot detect every kind of personal information. The report form asks users to leave out names and other sensitive details. Render these fields as plain text and keep them within the administrator review workflow.

## PATCH /admin/reports/{reportId}

Use a report ID from the list. The path parameter accepts 1–128 ASCII letters, digits, underscores, or hyphens, starting with a letter or digit. Send a UTF-8 JSON body of at most 1 KiB with `Content-Type: application/json`.

```json
{ "status": "APPROVED" }
```

The only allowed value besides `APPROVED` is `REJECTED`. Extra fields and query parameters are rejected. DynamoDB updates the item only while its stored status is `PENDING`. In the same write, the Lambda sets `verified` to `true` for approval or `false` for rejection, records `reviewedBy` from the verified subject, and writes a UTC ISO 8601 `reviewedAt`. The response is `200 OK` with `{ "report": { "reportId": "...", "status": "APPROVED", "verified": true, "reviewedAt": "..." } }`.

A missing or non-pending report returns `409 Conflict`. This includes a repeated decision and a concurrent decision that lost the conditional write. After an ambiguous failure, reload the queue or check the matching status before retrying. [DynamoDB UpdateItem API](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_UpdateItem.html)

| Error status | Meaning |
| --- | --- |
| `400` | Invalid event format, input fields, body, path parameter, or cursor |
| `401` | Missing, expired, or invalid verified access token |
| `403` | Verified caller lacks exact `Admins` membership |
| `404` | Unsupported route |
| `409` | Report is no longer available for moderation |
| `413` | Decision body exceeds 1 KiB |
| `415` | Decision body requires `application/json` |
| `500` | Configuration or storage failure |

Errors use a JSON `message` field. Responses set `Cache-Control: no-store`. Keep authorization headers, JWT claims, and request bodies out of gateway access log formats.

## Package the Lambda

From the repository root in PowerShell, using Node.js 22.x, create a ZIP with the handler and locked production dependencies at its root.

```powershell
$packageDir = Join-Path ([System.IO.Path]::GetTempPath()) ('saferoad-admin-reports-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $packageDir -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath backend/admin-reports.mjs, backend/package.json, backend/package-lock.json -Destination $packageDir -ErrorAction Stop
$archivePath = $packageDir + '.zip'

Push-Location -LiteralPath $packageDir
try {
    npm ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'Installing the locked dependencies failed.' }
    Compress-Archive -LiteralPath admin-reports.mjs, package.json, package-lock.json, node_modules -DestinationPath $archivePath -ErrorAction Stop
} finally {
    Pop-Location
}

$archivePath
```

## Lambda and API Gateway settings

Use a dedicated function named `SafeRoad-AdminReports`, runtime `nodejs22.x`, and handler `admin-reports.handler`. Integrate both admin routes with the existing HTTP API JWT authorizer. Use the listed Cognito issuer and audience, the identity source `$request.header.Authorization`, and payload version 2.0.

| Environment variable | Value |
| --- | --- |
| `AWS_REGION` | `us-east-1`, supplied by Lambda |
| `REPORTS_TABLE` | `SafeRoad-Reports` |
| `COGNITO_USER_POOL_ID` | `us-east-1_JDVac9W8J` |
| `COGNITO_APP_CLIENT_ID` | `6kloifvg8ulab227gmp14hkuv7` |

The JWT issuer is `https://cognito-idp.us-east-1.amazonaws.com/us-east-1_JDVac9W8J`. The audience is the listed app client ID. Use a Lambda resource policy granting `lambda:InvokeFunction` to `apigateway.amazonaws.com` for these source ARNs only, with the intended account, API and stage IDs. Keep function URLs and public invocation disabled.

- `arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/admin/reports`
- `arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/PATCH/admin/reports/*`

### Update an existing Phase 7B deployment

Update the existing Admin Reports Lambda execution role with the policy below, then rebuild and upload the Admin Reports ZIP and release the updated frontend. The query policy adds only `description` and `location` to the existing status-index projection allowlist. DynamoDB IAM evaluates `location` as a top-level attribute. The handler projects only its `label`, `latitude`, and `longitude` paths. The existing status index already projects all attributes. The existing API routes, authorizer, environment variables, report schema, and moderation write policy support this release. [DynamoDB attribute condition keys](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html) · [DynamoDB GSI projections](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html)

### Execution role

Use a dedicated role trusted by `lambda.amazonaws.com`. Pre-create `/aws/lambda/SafeRoad-AdminReports` and replace `<account-id>` in this execution policy. The DynamoDB permissions cover only the status index query and the table update. The query requires an explicit projection and the write returns no item attributes. [DynamoDB fine-grained IAM conditions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html) · [Lambda CloudWatch log permissions](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "QueryModerationIndex",
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports/index/StatusCreatedAtIndex",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": [
            "reportId", "reportType", "category", "incidentDate", "incidentTime",
            "severity", "status", "verified", "createdAt", "reviewedAt",
            "description", "location"
          ]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "UpdateModerationFields",
      "Effect": "Allow",
      "Action": "dynamodb:UpdateItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["reportId", "status", "verified", "reviewedBy", "reviewedAt"]
        },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "WriteFunctionLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/SafeRoad-AdminReports:log-stream:*"
    }
  ]
}
```

## Local testing

Run `npm ci --prefix backend` and `npm test --prefix backend` from the repository root. The test suite uses mocked DynamoDB with synthetic claims and report records. See [Phase 7 verification](../README.md#phase-7-verification) for the maintainer-reported live AWS result and fictional test data cleanup.
