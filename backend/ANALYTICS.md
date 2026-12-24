# Phase 11A–C · Analytics runbook

## Verification scope · December 24, 2026

The maintainer confirmed successful live AWS analytics tests for an accident and a road hazard. Pending reports were excluded. The approved submissions appeared in analytics. Both test records were deleted after verification.

The automated suite mocks DynamoDB and HTTP responses. It exercises authorization failures, UTC grouping, bounded reads, moderation rechecks and privacy thresholds. Only mocked data exercised qualifying hotspot publication, count bands and suppression on incomplete reads. The local browser check exercised the map fallback. A qualifying live hotspot and its map overlay remain unverified.

Local review checked the policy template against the generated DynamoDB requests. Successful live report checks do not independently establish that every prohibited action is denied. The IAM simulation steps below remain release guidance. The existing VITE_LOCATION_API_KEY is visible in built JavaScript. Restrict it to the intended map operations and web origins. Never put server credentials in VITE variables.

## Contract

The protected dashboard calls `GET /analytics` using the existing HTTPS API base URL and a Cognito access token in the Authorization Bearer header. HTTP API payload format 2.0 and the existing JWT authorizer are required. The Lambda checks the route, method, issuer, application client, subject, expiry and access token type. Signature verification belongs to the authorizer. Do not expose the Lambda via a function URL or grant clients direct invocation. Responses are JSON with Cache-Control no-store. No cursor or per-user scope is exposed. Every authenticated account sees the same report population.

- Optional paired `from` and `to` are inclusive UTC submission dates (YYYY-MM-DD). Default is today and the preceding 29 days. Maximum 90 days. Today ends at request start. Future, impossible, reversed and incomplete ranges, duplicate or extra parameters, request bodies and query strings over 256 characters are rejected.
- Optional `interval` is `day`, `week` or `month`. Default is day through 30 days and week above. Weeks start Monday and months start on the first. Edge buckets are clipped and labeled with their first included day.
- Example request path is `/analytics?from=2024-02-01&to=2024-02-29&interval=month`. Dates refer to createdAt, independent of incidentDate, incidentTime and moderation date.
- A successful 200 response has the following shape. All counts are nonnegative integers. Only observed categories appear. Empty complete periods have zero totals, empty category arrays and zero-filled time buckets.

```ts
type Reason = null | 'PROCESSING_LIMIT' | 'READ_LIMIT' | 'TIME_LIMIT'
  | 'UNPROCESSED_ITEMS' | 'INVALID_RECORDS'
type Category = { category: string, count: number }
type Analytics = {
  schemaVersion: 1
  generatedAt: string
  period: { from: string, to: string, interval: 'day' | 'week' | 'month',
            dateBasis: 'createdAt', timezone: 'UTC' }
  summary: { totalReports: number, accidentReports: number, hazardReports: number,
             highCriticalHazards: number }
  categories: { accidents: Category[], hazards: Category[] }
  hazardSeverity: Record<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | 'UNKNOWN', number>
  trends: { date: string, accidents: number, hazards: number, total: number }[]
  completeness: { complete: boolean, reason: Reason }
  hotspots: { from: string, to: string, reportType: 'ACCIDENT', gridSizeKm: 2,
    complete: boolean, reason: Reason, areas: {
      cellId: string, reportCountBand: '5-9' | '10-19' | '20-49' | '50+',
      bounds: { south: number, north: number, west: number, east: number }
    }[] }
}
```

Complete sections have null reasons. The main completeness flag describes the selected period. Incomplete totals are counts processed so far, including possibly zero. Never interpret partial zero as no reports. Trends are empty and percentages hidden on incomplete reads. Any incomplete period suppresses all hotspots. A failure limited to the additional hotspot range can leave the selected totals complete. An unhandled read error fails the request rather than returning empty success.

Lambda errors contain `code` and `message`. HTTP 400 indicates invalid filters, 401 invalid access, 404 wrong route, 405 wrong method, 429 throttling, 500 configuration and 503 unavailable or exhausted execution time. API Gateway may reject earlier with its own 401, 403 or 429 body. The client ignores server error detail and supports retry.

## Data path and limits

Query only StatusCreatedAtIndex using APPROVED and UTC createdAt bounds. Project reportId and createdAt. Read the selected range first and subtract it from the previous completed UTC calendar month before additional queries. Deduplicate report IDs across ranges. BatchGetItem reads the current row consistently and projects reportId, createdAt, status, verified, category, severity and reportType. Only fixed-month candidates additionally request userId and the latitude and longitude paths. Skip deleted, unverified or no-longer-approved records. Malformed index entries, changed timestamps or invalid type/category data cause incomplete results. Unknown hazard severities remain in UNKNOWN. Accidents have no severity field. Rows without valid coordinates can count toward totals.

All limits below are fixed in code and shared across the whole invocation. No browser-controlled thresholds or optional limit variables are supported.

| Guard | Maximum |
| --- | --- |
| Date range | 90 inclusive days |
| Index candidates | 2,000 across up to 40 pages of at most 100 each |
| Strong reads requested | 3,000 keys including retries, at most 80 batches of 100 or fewer |
| Unprocessed keys | Two retries after 25 and 50 ms, only remaining keys |
| SDK attempts | One per command |
| Read deadline | 12 s or remaining Lambda time minus 1.5 s, whichever is smaller |

These are item/request budgets, not capacity units. Index reads are eventually consistent and even strong rechecks do not provide a multi-page snapshot. Approvals and moderation may change results between calls. No durable cache, rollups or writes are used. Monitor throttles, latency, errors and table capacity before increasing traffic. Use gateway throttling to bound repeated queries. For larger volumes, review precomputed aggregate snapshots separately.

## Hotspot privacy

The previous full UTC calendar month is fixed for all queries during a month, including custom ranges. It deliberately replaces a movable trailing window. There are 10,000 fixed latitude strips and each strip has round(20,000 × cos(midpoint latitude)) longitude divisions. This approximates 2 km on each side with distortion near the poles. The dateline wraps. Cell IDs encode row and column. Bounds are deterministic grid edges rounded to six decimal places. MapLibre may clip extreme latitudes. The text list remains available independently.

Only approved verified accident submissions with usable coordinates and contributor IDs enter the grid. Publish at least five reports from at least three distinct accounts per cell. Show up to ten areas ordered by descending count band then cell ID. No exact within-band ranking. No raw coordinates, IDs of people or reports, addresses, descriptions or incident times leave the Lambda. Analytics never requests browser GPS. When a basemap is available, tile requests to the existing map provider can reveal the displayed region and client network address. Grid geometry is rendered locally.

**Residual limitations.** This is suppression and coarsening, not formal anonymity. Rural cells may contain few roads or households. Accounts may belong to the same person. Multiple reports may describe one event. Exact non-geographic totals, external knowledge, Live Map observations, band changes and repeated queries after moderation can support inference. A fixed window does not freeze approval changes. No exposure, traffic or population adjustment is made. These are report concentrations, never accident probabilities, safety ratings or predictions.

## Local checks and packaging

Use the locked frontend and backend dependencies. On a fresh checkout install with npm ci at the root and npm ci --omit=dev --prefix backend. The backend dependency tree must contain only the locked runtime dependencies before packaging.

```powershell
node --experimental-vm-modules --test
npm.cmd run lint
npm.cmd run build
.\backend\package-analytics.ps1
```

The script uses Windows tar.exe and Node. It writes `backend/dist/SafeRoad-Analytics.zip` with analytics.mjs, analytics-domain.mjs, analytics-aggregation.mjs and backend runtime node_modules at the archive root. It checks entry paths, extracts into a new temporary workspace directory, compares module hashes, verifies both SDK imports resolve inside the extraction, runs mocked 401 and empty 200 requests and prints SHA-256. No local configuration, tests, IAM files or frontend distribution is required. Rebuild after changing any Lambda module.

## IAM and deployment reference

1. In us-east-1, verify the existing SafeRoad-Reports table has string key reportId and active StatusCreatedAtIndex with string partition status and string sort createdAt. No index or table change is required.
2. Pre-create log group `/aws/lambda/SafeRoad-Analytics-Function` with approved retention. Create `SafeRoad-Analytics-ExecutionRole` using this trust policy.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "lambda.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
```

3. Use [analytics-policy.json](analytics-policy.json) as the complete inline permissions policy after substituting the AWS account ID for every `<ACCOUNT_ID>`. Do not attach broad DynamoDB or log management policies. The [AWS action/resource matrix](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html) lists table as required and index as a Query resource. The policy includes the table and exactly one GSI, restricted to the APPROVED partition, specific attributes and a key-only projection. The table key is reportId, so LeadingKeys alone cannot enforce moderation on batch reads. The table ARN also permits a key-only table query for the literal key APPROVED. Batch reads are table-only. [IAM attribute conditions](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/specifying-conditions.html) work at top level. IAM allows location as a whole and cannot restrict it to coordinates or enforce the hotspot period. The handler separately projects nested paths and enforces approval. Protect code update and role assumption permissions.
4. Validate the substituted policy with IAM Access Analyzer and an authorized staging role before release. Verify a projected APPROVED index query and a projected consistent batch succeed. Verify omitted projection, description, other index, PENDING query, Scan and writes are denied using policy simulation. Local tests check request/policy alignment only. Do not test writes against live data.
5. Create `SafeRoad-Analytics-Function` with the ZIP, Node.js 22.x, handler `analytics.handler`, 256 MB, timeout 15 s and the dedicated role. Configure the following values. Keep invocation payloads, headers, coordinates and database responses out of logs.

| Environment | Value |
| --- | --- |
| AWS_REGION | Lambda-provided us-east-1 |
| REPORTS_TABLE | SafeRoad-Reports |
| COGNITO_USER_POOL_ID | Existing us-east-1 user pool ID |
| COGNITO_APP_CLIENT_ID | Existing Cognito browser application client ID |
| VITE_API_BASE_URL | Existing HTTPS API base, frontend only |
| VITE_LOCATION_REGION, VITE_LOCATION_API_KEY | Existing frontend basemap settings, optional for text list |

6. Add only GET /analytics on the current HTTP API with the existing Cognito JWT authorizer, payload v2, and route-specific throttling. Grant apigateway.amazonaws.com lambda:InvokeFunction on this function only with source ARN `arn:aws:execute-api:us-east-1:<ACCOUNT_ID>:<API_ID>/<STAGE>/GET/analytics`. Use the actual stage including $default where applicable. Keep CORS limited to approved frontend origins with GET, OPTIONS and Authorization. Preflight requires no user token. Preserve other routes.
7. Verify missing and expired credentials, normal user access, malformed dates, currently approved counts against controlled data, incomplete handling, privacy thresholds, map fallback, mobile layout and keyboard navigation. Check other routes for regression. Release the built frontend only after API acceptance. Roll back by removing the new route/invoke grant and restoring the previous frontend artifact. No data migration is needed.
