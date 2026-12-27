# SafeRoad Phase 6 profile backend

For report photo attachments, private S3 storage and retrieval authorization, see [Phase 12D Report Photos](REPORT-PHOTOS.md).

The Node.js Lambda implements `GET /profile` and `PUT /profile` against `SafeRoad-UserProfiles` with the AWS SDK for JavaScript v3. The frontend Profile page uses the deployed API Gateway integration to load and save preferences.

## API contract

Send a Cognito **access token** as `Authorization: Bearer <access-token>` on both routes. API Gateway validates the signature and expiration. The handler then checks `token_use=access`, the configured `client_id`, the exact pool `iss`, and a nonempty `sub` without whitespace or control characters. It takes claims only from the payload 2.0 JWT authorizer context and uses `sub` as the DynamoDB `userId`. [API Gateway JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) · [Cognito access-token claims](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html)

- **`GET /profile`** takes no request body. It reads the caller's profile and initializes it with defaults if it is missing. Existing items can omit preference fields and receive defaults in the response.
- **`PUT /profile`** takes a JSON object of up to 4 KiB with at least one supported field. It creates the profile if needed or updates only supplied preferences on an existing profile, filling in any missing defaults. An invalid field or value rejects the entire request.

| Field | Accepted values | Default |
| --- | --- | --- |
| `nearbyAlertsEnabled` | Boolean. `true` explicitly opts in. | `false` |
| `alertRadiusKm` | Integer from 1 through 50, in kilometers. | `3` |
| `phone` | International phone number with `+` followed by 7–15 digits, starting with 1–9. Use `null` to clear it. | `null` |
| `emergencyContact` | One emergency contact number in the same format. Use `null` to clear it. | `null` |

Name and email remain in Cognito. The API rejects identity, role, timestamp, and unsupported inputs, including a client-supplied `userId`. This version stores a single contact number for the current Profile form. The Phase 5 proposed `emergencyContacts` list and `alertArea` are outside this API.

Example `PUT` body with `Content-Type: application/json`.

```json
{
  "nearbyAlertsEnabled": true,
  "alertRadiusKm": 5
}
```

Both routes return `200 OK` and the same response shape. This example assumes the optional contact fields were unset.

```json
{
  "profile": {
    "nearbyAlertsEnabled": true,
    "alertRadiusKm": 5,
    "phone": null,
    "emergencyContact": null
  }
}
```

| Status | Meaning |
| --- | --- |
| `400` | Malformed JSON, unsupported fields or values, or unsupported event format |
| `401` | Missing or invalid access-token claims |
| `404` | Route does not match the profile route |
| `405` | Method is unsupported on the profile route |
| `413` | Request body exceeds 4 KiB |
| `500` | Backend configuration or DynamoDB operation failed |

Lambda errors use a JSON object such as `{"message":"Unauthorized."}`. API Gateway can reject a request before invoking Lambda. Lambda responses use `Cache-Control: no-store`. The handler does not log request data, token claims, or dependency errors.

Initialization uses DynamoDB `if_not_exists` assignments in an atomic update. This preserves data even if another request creates the item between the initial read and the write. PUT assigns the supplied fields and uses `if_not_exists` for omitted preferences in the same operation. DynamoDB stores a server-managed UTC `updatedAt` timestamp. Concurrent writes to distinct preferences preserve each other's changes. For the same preference, the last successful write wins. [DynamoDB update expressions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.UpdateExpressions.html)

## Local tests and packaging

From the repository root in PowerShell, install the locked backend dependencies and run the tests. The test suite uses mocked DynamoDB operations and requires no AWS credentials.

```powershell
Set-Location backend
npm ci
npm test
```

From `backend`, package the handler with its production dependencies for a later manual deployment.

```powershell
npm ci --omit=dev
$zipPath = Join-Path ([System.IO.Path]::GetTempPath()) ('saferoad-profile-' + [guid]::NewGuid() + '.zip')
Compress-Archive -LiteralPath profile.mjs, package.json, node_modules -DestinationPath $zipPath
$zipPath
```

The archive root should contain `profile.mjs`, `package.json`, and `node_modules/`. Use the AWS Lambda Node.js 22 runtime and handler `profile.handler`. [AWS Lambda ZIP packaging guide](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html)

## Manual deployment configuration

| Lambda environment variable | Value |
| --- | --- |
| `AWS_REGION` | `us-east-1`, supplied by Lambda in that region |
| `USER_PROFILES_TABLE` | `SafeRoad-UserProfiles` |
| `COGNITO_USER_POOL_ID` | `us-east-1_JDVac9W8J` |
| `COGNITO_APP_CLIENT_ID` | `6kloifvg8ulab227gmp14hkuv7` |

When configuring the Lambda, assign the existing `SafeRoad-Lambda-ExecutionRole`. The handler requires only `dynamodb:GetItem` and `dynamodb:UpdateItem` on `arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-UserProfiles`. Check the role separately for standard Lambda logging permissions. Lambda obtains AWS credentials from its execution role. [DynamoDB IAM action and resource reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html)

Attach both routes to an API Gateway **HTTP API** Lambda proxy integration with payload format **2.0**. Require the JWT authorizer on both routes. Configure its identity source as `$request.header.Authorization`, issuer as `https://cognito-idp.us-east-1.amazonaws.com/us-east-1_JDVac9W8J`, and audience as `6kloifvg8ulab227gmp14hkuv7`. Scope API Gateway's Lambda invocation permission to the intended API and routes, and keep public direct invocation disabled. The handler trusts the authorizer context, so an untrusted caller must reach it through the authorized routes. Keep access logs free of authorization headers, JWT claims, and profile bodies. [API Gateway JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html) · [HTTP API Lambda integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html)

## Phase 6 verification

- Manual checks against the deployed API passed authenticated GET and PUT, persistence after a fresh read, CORS, invalid-token rejection, and isolation of saved preferences across two accounts.
- All 8 backend tests passed. They cover the API contract, claim checks, default initialization, atomic updates, and error handling.
- All 4 mocked frontend API integration tests passed. They cover the client-to-handler round trip, account isolation, input validation, cancellation, and API errors. Run them from the repository root after installing backend dependencies.

```powershell
node --experimental-vm-modules --test tests/profile-api.test.mjs
```

The API stores profile preferences. Alert delivery and SOS messaging remain pending.
