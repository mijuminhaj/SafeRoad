# Approved Incident Map API

## Request and response

Send `GET /reports/map` with a Cognito access token in the `Authorization: Bearer <access-token>` header. Any authenticated SafeRoad user can read this endpoint. API Gateway verifies the token signature and claims. The Lambda checks that the claims supplied by the authorizer describe an unexpired access token from the configured pool and app client. Omit the request body. [HTTP API JWT authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)

The **rolling seven-day window** uses the server-generated report submission timestamp, `createdAt`. Each request includes timestamps from its start time minus exactly 168 hours through its start time, inclusive, in UTC. The incident date and moderation date do not determine eligibility. Newly approved reports may take time to appear in the index. A strongly consistent base-table read rechecks each candidate for current approval, verification, and a matching submission timestamp. Deleted or revoked reports encountered in the index are skipped. [DynamoDB GSI consistency](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html) · [BatchGetItem consistency](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchGetItem.html)

| Query parameter | Meaning |
| --- | --- |
| `limit` | Maximum candidates to evaluate per request. Integer from 1 to 50, with a default of 20. |
| `cursor` | Encrypted continuation token from the previous response. Send it unchanged. |

The endpoint queries the index once per request and returns eligible reports newest first by submission time. Continue until `nextCursor` is `null`, including when a page contains zero reports. A cursor whose position has aged out of the current window returns `400`. Restart from the first page in that case. The handler retries unprocessed base-table keys twice and returns `503` if it still cannot confirm the page. Retry from the same cursor after that error. Responses are sent with `Cache-Control: no-store`. [DynamoDB query pagination](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.Pagination.html)

```json
{
  "reports": [
    {
      "reportId": "d9006584-c542-494a-8fed-1713590be572",
      "reportType": "HAZARD",
      "category": "Pothole",
      "location": { "latitude": 10.53, "longitude": 76.27 },
      "incidentDate": "2026-04-08",
      "incidentTime": "09:05",
      "severity": "HIGH"
    }
  ],
  "nextCursor": null
}
```

The handler includes only current `APPROVED` records with `verified: true`, a finite coordinate pair in range, a recognized category for the report type, and valid incident date and time fields. It returns severity only for hazards with a recognized severity. Its response excludes identity, contact, description, and free-text location fields. Errors contain a single `message` field. Expect `400` for invalid input, `401` for invalid or missing access claims, `404` for an unsupported route, `500` for configuration or storage failures, or `503` for unprocessed base-table keys after retries.

## Package the Lambda

Run the following from the repository root in PowerShell with Node.js 22 installed. The ZIP contains the standalone handler and the existing locked AWS SDK v3 dependencies. [AWS Lambda Node.js runtime](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html)

```powershell
$packageDir = Join-Path ([System.IO.Path]::GetTempPath()) ('saferoad-map-reports-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $packageDir -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath backend/map-reports.mjs, backend/package.json, backend/package-lock.json -Destination $packageDir -ErrorAction Stop
$archivePath = $packageDir + '.zip'

Push-Location -LiteralPath $packageDir
try {
    npm ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'Installing the locked dependencies failed.' }
    Compress-Archive -LiteralPath map-reports.mjs, package.json, package-lock.json, node_modules -DestinationPath $archivePath -ErrorAction Stop
} finally {
    Pop-Location
}

$archivePath
```

## AWS configuration

Create a dedicated function named `SafeRoad-MapReports` with runtime `nodejs22.x` and handler `map-reports.handler`. Connect only `GET /reports/map` on the existing HTTP API to this function with Lambda proxy payload format `2.0`. Attach the existing Cognito JWT authorizer, using its issuer, app-client audience, and `$request.header.Authorization` identity source. Use the HTTP API's existing approved frontend CORS origins with `GET` and the `Authorization` header allowed. [JWT authorizer setup](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html)

| Environment variable | Value |
| --- | --- |
| `AWS_REGION` | `us-east-1`, supplied by Lambda |
| `REPORTS_TABLE` | `SafeRoad-Reports` |
| `COGNITO_USER_POOL_ID` | Existing SafeRoad Cognito user pool ID |
| `COGNITO_APP_CLIENT_ID` | Existing SafeRoad Cognito app client ID |
| `MAP_REPORTS_CURSOR_KEY` | A dedicated, secret, unpadded base64url encoding of 32 random bytes |

Generate the cursor key in a private terminal with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Set it only in the Lambda environment. Use a distinct key per deployment environment. Rotating it invalidates existing map cursors. Keep the value and authorization headers out of logs and frontend environment files.

Verify that the existing DynamoDB base table has string partition key `reportId` and that `StatusCreatedAtIndex` has string partition key `status` and string sort key `createdAt`. The query requires only these existing key attributes.

Grant `apigateway.amazonaws.com` permission to invoke this function with source account `<account-id>` and the exact route source ARN below. Substitute the deployed stage name, including `$default` when applicable. Keep public function URLs disabled. [API Gateway invocation permissions](https://docs.aws.amazon.com/lambda/latest/dg/services-apigateway.html)

```text
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/reports/map
```

### Execution role

Use a dedicated role trusted by `lambda.amazonaws.com`. Pre-create the log group `/aws/lambda/SafeRoad-MapReports` and replace `<account-id>` in the following policy. The index grant restricts the query to `APPROVED` and its key attributes. The base-table grant permits only projected batch reads against this table. DynamoDB's attribute condition operates on top-level names, so the policy includes `location`. The handler requests only its latitude and longitude paths. [DynamoDB IAM conditions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html) · [DynamoDB action authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html)

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "QueryApprovedIndex",
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports/index/StatusCreatedAtIndex",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:LeadingKeys": ["APPROVED"],
          "dynamodb:Attributes": ["reportId", "status", "createdAt"]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "ReadCurrentMapFields",
      "Effect": "Allow",
      "Action": "dynamodb:BatchGetItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": [
            "reportId", "reportType", "category", "incidentDate", "incidentTime",
            "severity", "status", "verified", "createdAt", "location"
          ]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "WriteFunctionLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/SafeRoad-MapReports:log-stream:*"
    }
  ]
}
```

## Verify after deployment

Run `npm test --prefix backend` before deploying. The local suite uses synthetic claims and mocked DynamoDB. After creating the route, confirm in the intended AWS stage that a signed-out request returns `401`, an authenticated request returns `200`, and a valid `limit=1` cursor can be followed. Check the map endpoint against known approved and ineligible test records to confirm both IAM statements and the response allowlist with real infrastructure.
