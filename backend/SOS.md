# Phase 10B · Private SOS simulation history

**Simulation only.** This Lambda records practice attempts. It cannot dispatch assistance, send messages or initiate calls. No configuration option enables delivery. The SOS screen reads private history and saves completed practice only when the user chooses **Save to private history**. Retry an uncertain save on the same screen to reuse its request ID. After navigating away, check history before starting another practice. An API response is never evidence of contact or emergency assistance.

## Verification and frontend behavior

The browser offers saving only after completion. The API validates the request ID and account but cannot attest that the browser countdown occurred. No location or preview is needed. The client requests 20 records per page, follows up to five pages per action, deduplicates by simulation ID and clears local state on account change. A new practice or navigation discards the in-memory retry ID.

Local tests simulate claims and database operations, including concurrent saves, limits, expiry and isolation. See the [Phase 10 review](../README.md#phase-10--emergency-sos-practice-and-private-history) for the separate live results.

On December 23, 2026 the maintainer confirmed the table and expiresAt TTL, SafeRoad-SOS-ExecutionRole, Node.js 22.x deployment and all three JWT-protected routes on $default. Unauthenticated requests returned 401 and preflight returned 204. Saving, history, details, persistence, cancellation, unsaved practice and two-account UI isolation passed. Both controlled items were deleted and zero items remained. Actual TTL deletion, direct cross-account API tampering, live duplicate replay and physical GPS accuracy remain independently unverified.

## API contract

Use API Gateway HTTP API Lambda proxy payload 2.0. Require the existing Cognito JWT authorizer on every route with `Authorization: Bearer <access token>`. The gateway verifies the signature, issuer and audience. The handler checks issuer, app client, token use, expiration and subject. Only the verified subject supplies the partition key. Direct invocation must be restricted since the function trusts the gateway's authorizer context.

| Route | Request | Success |
| --- | --- | --- |
| `POST /sos` | JSON object with exactly one field, `requestId`, a lowercase random UUID v4. No query. | 201 with `created: true` and `sos`. Replays return 200 with `created: false` and the original simulation. |
| `GET /sos` | Optional `limit` (1–50, default 20) and `cursor`. No body. | 200 with `items` and `nextCursor` (string or null). |
| `GET /sos/{sosId}` | Exact ID returned by POST. No body or query. | 200 with `sos`. Missing, expired and other-account items all return 404. |

POST requires `application/json` and at most 1024 decoded bytes. Generate a fresh request ID per intentional simulation. Reuse that ID for retries, including after an ambiguous timeout. Never encode personal information into IDs. An illustrative request follows.

```json
{"requestId":"8864d515-3a13-4a08-aedd-516f34277da1"}
```

Example response with illustrative metadata

```json
{
  "created": true,
  "sos": {
    "sosId": "sim_8864d515-3a13-4a08-aedd-516f34277da1",
    "requestId": "8864d515-3a13-4a08-aedd-516f34277da1",
    "createdAt": "2026-12-01T00:00:00.000Z",
    "expiresAt": 1796688000,
    "recipientMasked": "•••• 0123",
    "deliveryMode": "SIMULATION",
    "deliveryStatus": "SIMULATED"
  }
}
```

The detail endpoint returns the same wrapper without `created`. Each list item has the same fields as the nested `sos` object. Results are ordered by ID, not creation time. A single query evaluates up to the limit before expiry filtering. Continue through empty pages with a non-null cursor. Clients should cap requests and detect repeated cursors. Pass the signed cursor unchanged. It contains a sort key and an account-bound HMAC-SHA256 signature, with no account ID. It is not a snapshot or an authorization credential. Restart pagination after key rotation.

All responses use JSON and `Cache-Control: no-store`. Errors return only a safe `message`.

| Code | Meaning |
| --- | --- |
| 400 | Unsupported event, unexpected fields, invalid request ID, pagination input or cursor |
| 401 | Missing or invalid access claims |
| 404 | Unsupported route or unavailable simulation |
| 409 | Missing or invalid emergency contact in Profile |
| 413 / 415 | Oversized request or wrong media type |
| 429 | Account limit reached. Respect `Retry-After` in seconds. |
| 500 / 503 | Configuration or storage failure. For uncertain writes retry with the original request ID. |

## Privacy, concurrency and retention

The handler performs a strongly consistent read of only `emergencyContact` from the caller's profile. The existing profile number is visible transiently in Lambda memory for validation and masking. The SOS API never accepts or returns a full number. No full number is copied into a write, log or history item. The label contains the final four digits only. No GPS, distance, contact name, message body or recipient override is supported. The contact is a snapshot at read time, with no assertion of reachability or recipient consent.

Use the existing `SafeRoad-SOS` table with String partition key `userId` and String sort key `sosId`. No GSI is required.

- History rows use `sim_<requestId>`. They contain only the example response fields and the account key. The server generates `createdAt` and numeric `expiresAt` seven days later, rounded down to Unix seconds. Reads exclude expired records immediately. The idempotency window ends at expiry. An expired ID may be used again, so never retry a week-old request.
- One internal row per active account uses sort key `rate`, a random revision, accepted timestamps in epoch milliseconds (`attemptTimes`, rolling 24 hours) and numeric `expiresAt` one day after the latest acceptance, rounded up. It is excluded by the history key condition and invalid as a detail ID.
- A DynamoDB transaction conditionally inserts the simulation and replaces the rate row only if the observed revision still matches or the row remains absent. Conflicts trigger bounded re-reads. A duplicate within retention returns the original snapshot without another charge, including after contact changes. A losing concurrent request cannot partially update either row.
- Expiration is enforced by the application independently of [asynchronous DynamoDB TTL cleanup](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html). Verify TTL on numeric `expiresAt` for each environment. Without TTL, expired history remains in storage.
- Rate limits count accepted new simulations per Cognito subject. They do not limit rejected reads or multiple accounts. Configure API Gateway route throttling separately to bound request volume. No emergency service or contact delivery is subject to these limits because this function cannot perform either.

## Lambda configuration

| Setting | Value |
| --- | --- |
| Function | `SafeRoad-SOS-Function` |
| Runtime / handler | `nodejs22.x` / `sos.handler` |
| `AWS_REGION` | `us-east-1` supplied by Lambda |
| `USER_PROFILES_TABLE` | `SafeRoad-UserProfiles` |
| `SOS_TABLE` | `SafeRoad-SOS` |
| `COGNITO_USER_POOL_ID` | Existing SafeRoad regional user pool ID |
| `COGNITO_APP_CLIENT_ID` | Existing SafeRoad app client ID |
| `SOS_CURSOR_KEY` | Dedicated 32 random bytes encoded as unpadded base64url (43 characters) |
| `SOS_COOLDOWN_SECONDS` | Optional integer 1–86400, default 60 |
| `SOS_HOURLY_LIMIT` | Optional integer 1–100, default 3 per rolling hour |
| `SOS_DAILY_LIMIT` | Optional integer 1–1000, default 10 per rolling day |

Use positive decimal strings without leading zeros. All limits apply together. Malformed settings fail closed. Generate the cursor key through a secure secret provisioning workflow. Keep it out of source, browser settings, logs, packages and terminal output. Use a distinct key for each environment and API.

## Packaging and deployment runbook

These are instructions for a separately authorized deployment. The tests use local mocks. Run in PowerShell from the repository root with Node.js 22 and Windows tar.

```powershell
npm ci --prefix backend --ignore-scripts
if ($LASTEXITCODE) { throw 'Dependency installation failed' }
node --test backend/sos.test.mjs
if ($LASTEXITCODE) { throw 'SOS tests failed' }
$stage = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
$dest = New-Item -ItemType Directory -Force -Path backend/dist
$zip = Join-Path $dest.FullName 'SafeRoad-SOS-Function.zip'
Copy-Item -LiteralPath backend/sos.mjs,backend/package.json,backend/package-lock.json -Destination $stage.FullName
Push-Location $stage.FullName
try {
  npm ci --omit=dev --ignore-scripts
  if ($LASTEXITCODE) { throw 'Production dependency installation failed' }
  tar.exe -a -cf $zip --exclude='*.test.*' --exclude='*.spec.*' --exclude='test' --exclude='tests' --exclude='.env*' --exclude='.npmrc' --exclude='dist-types' sos.mjs package.json package-lock.json node_modules
  if ($LASTEXITCODE) { throw 'Packaging failed' }
  $verify = New-Item -ItemType Directory -Path verify
  tar.exe -xf $zip -C $verify.FullName
  if ($LASTEXITCODE) { throw 'Extraction failed' }
  node --input-type=module -e "import {handler} from './verify/sos.mjs'; if(typeof handler !== 'function') process.exit(1)"
  if ($LASTEXITCODE) { throw 'Handler import failed' }
} finally {
  Pop-Location
}
```

1. Inspect the ZIP root for `sos.mjs`, package metadata and `node_modules`. Check for secrets and unrelated handlers. Confirm the target function name before upload. Keep Reports, Profile, Notifications and Map Reports packages separate.
2. Verify table names and keys in us-east-1 and verify TTL on expiresAt. Pre-create log group `/aws/lambda/SafeRoad-SOS-Function` with a short retention period. Keep API Gateway request and response bodies, paths containing IDs, authorization headers and query values out of logs. Lambda logs a fixed failure code only.
3. Create a dedicated role trusted only by `lambda.amazonaws.com` for `sts:AssumeRole`. Attach only the following policy, replacing `<account-id>`. Avoid shared policies. No messaging, calling, outbound delivery, table administration, scan or profile-write permissions are needed.
4. Create or update only `SafeRoad-SOS-Function`, set the configuration above and keep public function URLs disabled. Restrict direct invocation and API Gateway integration administration to trusted operators.
5. Configure only the three routes above using the existing [Cognito JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html), issuer for this pool, app client audience and `$request.header.Authorization`. Use Lambda proxy payload 2.0. Limit CORS to approved frontend origins and required methods and headers. Expose Retry-After so the browser can display the server delay. The client falls back to 60 seconds if unavailable. Keep gateway preflight separate.
6. Grant `apigateway.amazonaws.com` resource-based `lambda:InvokeFunction` access with the API source account and one source ARN per route. Substitute the actual API ID and stage, including `$default` when applicable.

```text
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/POST/sos
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/sos
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/sos/*
```

7. Before rollout, verify the role and route mappings in an isolated environment. Test unauthorized responses, isolation, expiry and concurrent requests with synthetic fixtures only. Keep delivery disabled.

## Dedicated execution policy

The [transaction uses PutItem permission for both writes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html). The handler enforces partition ownership because the execution role is shared by the function.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadContactOnly",
      "Effect": "Allow",
      "Action": "dynamodb:GetItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-UserProfiles",
      "Condition": {
        "ForAllValues:StringEquals": { "dynamodb:Attributes": ["userId", "emergencyContact"] },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "ReadSimulationAndQuota",
      "Effect": "Allow",
      "Action": "dynamodb:GetItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-SOS",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["userId", "sosId", "requestId", "createdAt", "expiresAt", "recipientMasked", "deliveryMode", "deliveryStatus", "revision", "attemptTimes"]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "QuerySimulationHistory",
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-SOS",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["userId", "sosId", "requestId", "createdAt", "expiresAt", "recipientMasked", "deliveryMode", "deliveryStatus"]
        },
        "StringEquals": { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" }
      }
    },
    {
      "Sid": "WriteSimulationAndQuotaTogether",
      "Effect": "Allow",
      "Action": "dynamodb:PutItem",
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-SOS",
      "Condition": {
        "ForAllValues:StringEquals": {
          "dynamodb:Attributes": ["userId", "sosId", "requestId", "createdAt", "expiresAt", "recipientMasked", "deliveryMode", "deliveryStatus", "revision", "attemptTimes"]
        },
        "StringEquals": { "dynamodb:EnclosingOperation": "TransactWriteItems" },
        "StringEqualsIfExists": { "dynamodb:ReturnValues": "NONE" }
      }
    },
    {
      "Sid": "WriteFunctionLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/SafeRoad-SOS-Function:log-stream:*"
    }
  ]
}
```
