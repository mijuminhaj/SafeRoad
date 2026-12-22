# SafeRoad-Notifications · Phase 9B

This standalone Lambda saves a signed-in user's incident history on explicit request. Phase 9A calculates proximity in the browser. The server has no evidence of the user's location, distance or opt-in settings. A saved notification records that a report was eligible at save time. It can remain in history after moderation changes. Treat it as historical information, never as evidence of current conditions or an emergency warning. The Phase 9C frontend provides history controls. The Lambda does not push notifications or automatically create them.

## Deployed configuration

The [December 22, 2026 maintainer verification record](../README.md#phase-9-maintainer-confirmed-live-verification) identifies the existing role as `SafeRoad-Notifications-ExecutionRolee` (including both final e characters), API Gateway integration `woe0bpl` and JWT authorizer `r7jfe3`. For updates, verify the target is `SafeRoad-Notifications` with `notifications.handler` before uploading. The Reports function uses a separate ZIP, handler and role.

## API contract

All routes require `Authorization: Bearer <Cognito access token>`. The API Gateway HTTP API JWT authorizer verifies the signature and issuer. The Lambda checks the issuer, app client, access token use, expiry and subject in the authorizer claims. Only the subject determines the partition key. Never pass a user ID in the request. Responses are JSON with `Cache-Control: no-store`.

| Route | Input | Success |
| --- | --- | --- |
| `POST /notifications` | Only `{"reportId":"r1"}` as application/json, up to 1 KiB | 201 `{"notificationId":"r1","created":true}` or 200 with `created:false` for a duplicate |
| `GET /notifications` | Optional `limit` (1–50, default 20) and `cursor`. No body. | 200 with the page below |
| `PATCH /notifications/{notificationId}` | No query or body | 200 `{"notificationId":"r1","isRead":true}`. Repeatable while unexpired. |
| `DELETE /notifications/{notificationId}` | No query or body | 200 `{"notificationId":"r1","deleted":true}`. Removes only that user's item, including an expired row awaiting TTL cleanup. |

IDs are 1–128 ASCII letters, digits, underscores or hyphens, starting with a letter or digit. The notification ID equals the report ID within each partition. A successful delete permits a fresh save while the report is still eligible.

Example history page (illustrative data only)

```json
{
  "historical": true,
  "notifications": [{
    "notificationId": "r1",
    "reportId": "r1",
    "category": "Pothole",
    "reportType": "HAZARD",
    "createdAt": "2026-05-10T12:00:00.000Z",
    "isRead": false,
    "expiresAt": 1778587200
  }],
  "nextCursor": null
}
```

The server derives the category and type from the report. These fields supply the display content. No free-text title, message, severity, reporter details, contact information, location or distance is stored. The only additional stored field is the recipient's partition key.

POST performs a strongly consistent projected read of `SafeRoad-Reports`. Eligibility requires APPROVED status, verified true, valid map category, incident date/time, numeric coordinates in bounds and a valid recent submission timestamp. A transaction checks the same fields for changes and conditionally inserts an unread notification. A duplicate leaves all existing fields, including read state and timestamps, intact. Concurrent transaction conflicts can be retried with the same ID.

Notification `createdAt` is the save time. `expiresAt` is the original report submission time plus 168 hours, rounded down to whole Unix seconds. Saves and mark-read operations reject expired items. GET applies an expiry filter and rechecks results in memory because DynamoDB TTL deletion is asynchronous.

Each GET makes one strongly consistent partition query in ascending notification ID order. The limit counts evaluated rows before filtering. Pass each non-null cursor back unchanged, including after an empty page. Cursors contain a sort key and an account-bound HMAC. They carry no user ID. Rotation invalidates cursors. Restart on an invalid cursor. Pagination is not a snapshot.

Errors have a `message` field. Expect 400 for malformed IDs, unsupported input or invalid cursors, 401 for missing or rejected authentication, 404 for unavailable reports, missing notifications, expired PATCH targets or unknown routes, 413 for excessive POST size, 415 for unsupported content type, 500 for incomplete configuration and 503 for storage errors. Retry transient failures with bounded backoff. A missing item and another user's item produce the same result.

## Deployment runbook

1. Confirm the existing tables in us-east-1. Reports has String partition key `reportId`. Notifications has String partition key `userId`, String sort key `notificationId` and TTL enabled on numeric `expiresAt`. No new index is required.
2. Run the following commands from the repository root in PowerShell with Node.js 22. The archive contains the handler at its root and the locked SDK v3 dependencies. Keep the package local until deployment is authorized.

```powershell
Push-Location backend
try {
  npm ci --omit=dev
  if ($LASTEXITCODE) { throw 'Dependency installation failed' }
  node --test notifications.test.mjs
  if ($LASTEXITCODE) { throw 'Notification tests failed' }
  Compress-Archive -LiteralPath notifications.mjs,package.json,package-lock.json,node_modules -DestinationPath SafeRoad-Notifications.zip -Force -ErrorAction Stop
} finally {
  Pop-Location
}
```

3. Pre-create log group `/aws/lambda/SafeRoad-Notifications`. Create a dedicated execution role trusted by `lambda.amazonaws.com` for `sts:AssumeRole`. Attach the inline policy below. Create the Lambda named `SafeRoad-Notifications` with runtime `nodejs22.x`, handler `notifications.handler`, this role and the ZIP. Leave function URLs disabled.
4. Set the following environment variables. Keep the signing secret out of frontend variables, source control, API responses and logs.

| Variable | Value |
| --- | --- |
| `AWS_REGION` | us-east-1 supplied by Lambda |
| `REPORTS_TABLE` | SafeRoad-Reports |
| `NOTIFICATIONS_TABLE` | SafeRoad-Notifications |
| `COGNITO_USER_POOL_ID` | Existing regional SafeRoad user pool ID |
| `COGNITO_APP_CLIENT_ID` | Existing SafeRoad Cognito app client ID |
| `NOTIFICATIONS_CURSOR_KEY` | Dedicated 32 cryptographically random bytes encoded as unpadded base64url (43 characters). Provision separately per environment through a secure secret workflow. Never reuse the map cursor key. |

5. Connect only the four routes above to the Lambda with HTTP API proxy payload 2.0. Require the existing [Cognito JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) on each route with identity source `$request.header.Authorization`, issuer `https://cognito-idp.us-east-1.amazonaws.com/<pool-id>` and app client audience. Restrict CORS to approved frontend origins, the four methods and Authorization and Content-Type headers. Let API Gateway handle preflight.
6. In the Lambda resource policy allow `apigateway.amazonaws.com` to invoke the function only from the API account and these source ARNs. Replace account, API and stage placeholders. Use the actual stage name including `$default` where applicable. Keep direct invocation restricted to trusted principals since the handler trusts API Gateway authorizer context.

```text
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/POST/notifications
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/notifications
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/PATCH/notifications/*
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/DELETE/notifications/*
```

7. Before rollout, check unauthorized requests and an authenticated GET in an authorized test environment. Use isolated fixtures for mutation tests. Verify the role and route mappings there before enabling clients. Do not log tokens, bodies, query cursors or DynamoDB request values.

## Execution role policy

Replace `<account-id>` with the 12-digit AWS account ID. This policy assumes the log group already exists. The handler enforces the user partition because the Lambda role is shared. DynamoDB [transaction permissions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html) apply to each operation. The [attribute conditions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html) use top-level names. The handler projects only the two coordinate subfields within location.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadEligibility",
      "Effect": "Allow",
      "Action": "dynamodb:GetItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["reportId", "reportType", "category", "status", "verified", "createdAt", "incidentDate", "incidentTime", "location"]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "RecheckEligibility",
      "Effect": "Allow",
      "Action": "dynamodb:ConditionCheckItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["reportId", "reportType", "category", "status", "verified", "createdAt", "incidentDate", "incidentTime", "location"]
        },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "InsertWithinTransaction",
      "Effect": "Allow",
      "Action": "dynamodb:PutItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Notifications",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["userId", "notificationId", "reportId", "reportType", "category", "createdAt", "isRead", "expiresAt"]
        },
        "StringEquals": { "dynamodb:EnclosingOperation": "TransactWriteItems" },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "QueryHistory",
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Notifications",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["userId", "notificationId", "reportId", "reportType", "category", "createdAt", "isRead", "expiresAt"]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "MarkRead",
      "Effect": "Allow",
      "Action": "dynamodb:UpdateItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Notifications",
      "Condition": {
        "ForAllValues:StringEquals": { "dynamodb:Attributes": ["userId", "notificationId", "isRead", "expiresAt"] },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "DeleteSelected",
      "Effect": "Allow",
      "Action": "dynamodb:DeleteItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Notifications",
      "Condition": {
        "ForAllValues:StringEquals": { "dynamodb:Attributes": ["userId", "notificationId"] },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "WriteFunctionLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/SafeRoad-Notifications:log-stream:*"
    }
  ]
}
```
