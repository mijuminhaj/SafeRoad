# SafeRoad Phase 5 DynamoDB infrastructure

## Deployed configuration

The four development tables are **Active** in AWS region `us-east-1`. All use the DynamoDB Standard table class, on-demand capacity, encryption at rest with an AWS-owned key, and deletion protection. Point-in-time recovery (PITR) is temporarily disabled for development.

| Table | Partition key | Sort key | Status |
| --- | --- | --- | --- |
| `SafeRoad-Reports` | `reportId` (String) | None | Active |
| `SafeRoad-UserProfiles` | `userId` (String) | None | Active |
| `SafeRoad-Notifications` | `userId` (String) | `notificationId` (String) | Active |
| `SafeRoad-SOS` | `userId` (String) | `sosId` (String) | Active |

Both global secondary indexes (GSIs) are on `SafeRoad-Reports`.

| Index | Partition key | Sort key | Projection | Status |
| --- | --- | --- | --- | --- |
| `StatusCreatedAtIndex` | `status` (String) | `createdAt` (String) | `ALL` | Active |
| `UserCreatedAtIndex` | `userId` (String) | `createdAt` (String) | `ALL` | Active |

The configured TTL attribute on `SafeRoad-Notifications` is `expiresAt`. DynamoDB expects a Number containing a Unix epoch timestamp in seconds. [AWS DynamoDB TTL documentation](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html)

On December 23, 2026 the maintainer confirmed TTL enabled on numeric `expiresAt` (Unix seconds) for `SafeRoad-SOS`. Simulation history expires seven days after saving. The quota row expires 24 hours after the latest accepted save. Reads filter expired history and quota calculations discard old attempts independently of TTL. The maintainer deleted both controlled items and confirmed zero items remained. Automated tests simulate expiry. Actual TTL deletion remains unverified.

All four tables have these tags.

| Tag | Value |
| --- | --- |
| `Project` | `SafeRoad` |
| `Environment` | `Development` |
| `Owner` | `SafeRoad-Team` |

## Manual verification and limitations

Manual CRUD testing passed on `SafeRoad-Reports`. The test created `TEST-REPORT-001` with status `PENDING`, retrieved it, updated it to `APPROVED`, and deleted it. The test used synthetic data only.

- Phase 7 reporting and administrator review have a [maintainer-reported live verification and fictional test data cleanup record](../README.md#phase-7-verification).
- On December 22, 2026, the maintainer [confirmed the Phase 9 table keys, TTL configuration and manual test-data cleanup](../README.md#phase-9-maintainer-confirmed-live-verification). Automatic TTL deletion remains unverified. The Phase 9B handler enforces expiry on reads and mark-read requests.
- PITR is disabled on all four tables during development, so point-in-time restores are unavailable.
- The Phase 7 Reports Lambda implements submission and private history. The frontend uses both routes for report submission and dashboard history. See the [Reports backend contract](../backend/REPORTS.md) for the current schema, access patterns, and IAM.

## Proposed item schemas

The table and index keys above are deployed. The fields, value conventions, and behavior below are proposed for backend integration. The backend would write `createdAt` and other application timestamps as consistently formatted UTC ISO 8601 strings, with `expiresAt` stored separately as a Number.

| Table | Proposed item fields |
| --- | --- |
| `SafeRoad-Reports` | `reportId`, `userId`, `status` (`PENDING`, `APPROVED`, or `REJECTED`), and `createdAt` (Strings). Phase 7 stores `reportType` (`ACCIDENT` or `HAZARD`), `category`, `incidentDate`, `incidentTime`, `description` (Strings), `verified` (Boolean), and `location` (Map with a label, a numeric coordinate pair, or both). Hazard items include `severity` (String). Phase 7B moderation records `reviewedBy` and `reviewedAt` (Strings). Phase 12D can store bounded photo metadata only: `photoId`, `objectKey`, `contentType`, `width`, `height`, `sizeBytes`, `uploadedAt`, and `expiresAt`. Image bytes remain in private S3. |
| `SafeRoad-UserProfiles` | `userId` (String), `nearbyAlertsEnabled` (Boolean, default `false`), an optional `alertArea` (Map), `emergencyContacts` (List of Maps containing a name and contact number), and `updatedAt` (String). Cognito remains the source for account name and email. |
| `SafeRoad-Notifications` | `userId`, `notificationId`, `reportId`, `reportType`, `category` and `createdAt` (Strings), `isRead` (Boolean), and `expiresAt` (Number). |
| `SafeRoad-SOS` | Simulation rows have String fields `userId`, `sosId` (`sim_<requestId>`), `requestId`, `createdAt`, `recipientMasked`, `deliveryMode` (SIMULATION) and `deliveryStatus` (SIMULATED), plus numeric `expiresAt`. A separate `rate` row stores the account key, a revision UUID, rolling acceptance times in milliseconds and numeric expiry. |

## Proposed access patterns

| Use case | DynamoDB operation and key |
| --- | --- |
| Submit a report | Create a `PENDING` item with a conditional `PutItem` keyed by the generated `reportId`. |
| List a user's reports | Query `UserCreatedAtIndex` newest first, with `userId` equal to the caller's Cognito `sub`. Continue with the DynamoDB pagination key. |
| List and moderate reports | Query `StatusCreatedAtIndex` by status, newest first, and continue with the DynamoDB pagination key. Use a conditional `UpdateItem` by `reportId` to approve or reject an item that is still pending. |
| Read public map data | Query `StatusCreatedAtIndex` for `APPROVED` within the requested time window. Confirm current approval and return only public map fields. |
| Read or update a profile | Use `GetItem` or `UpdateItem` by the caller's `userId`. |
| List or read notifications | Query the caller's `userId` partition and exclude expired items. Use `userId` plus `notificationId` for a single item or to mark it as read. |
| Create or read a user's SOS simulation | A transaction conditionally inserts the simulation and replaces the account's quota row. Read by verified subject and simulation ID. Query only that subject and the `sim_` prefix with expiry filtering. |

Paginate query results. Notifications and SOS are sorted by their respective ID sort keys. A chronological listing would require time-sortable IDs or another index. The Reports indexes support date ranges by status or reporter. Phase 9A filters nearby incidents in browser memory. [AWS DynamoDB GSI documentation](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html)

## Proposed backend authorization and privacy

- **Identity and ownership.** The API must validate the Cognito access token's signature, issuer, app client, token use, and expiration on protected requests. Derive `userId` from the verified `sub` claim. Enforce ownership on private report reads and on profile, notification, and SOS operations. [AWS Cognito token verification guide](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html) · [Cognito access-token claims](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html)
- **Admin-only report verification.** Only a caller whose verified `cognito:groups` claim contains the exact `Admins` group may approve or reject a report. The backend sets the initial status to `PENDING` and records the reviewer's `sub` and review time on moderation. The admin read projection includes incident location and description for review, masks common contact details in free text, and excludes the report owner and reviewer identities. [Cognito access-token claims](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-access-token.html)
- **Approved-only public map data.** Use the GSI to find candidates and confirm their current status with strongly consistent base-table reads, since GSI updates can lag. Allowlist map fields such as incident type, time, and public location. Keep reporter identifiers, contact information, private descriptions, and moderation metadata out of the response. [AWS DynamoDB GSI documentation](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GSI.html)
- **Notification history.** The [Phase 9B handler](../backend/NOTIFICATIONS.md) saves eligible reports on authenticated request. Proximity and opt-in are handled in the browser. History expires seven days after report submission, rounded down to whole seconds. Expired records are excluded while DynamoDB TTL deletion is pending.
- **SOS privacy.** The [Phase 10B simulation API](../backend/SOS.md) reads only the existing single `emergencyContact` profile field. Only a masked suffix is saved. Requests accept a UUID only. No coordinates, message content or full recipient numbers enter simulation records or logs. Only an explicit save after completion creates a history record. No messages are delivered.

## Proposed backend IAM requirements

Use Lambda execution roles scoped to each backend function's required DynamoDB actions and the specific table ARNs in `us-east-1`. Grant `dynamodb:Query` on the exact Reports index ARNs only to functions that query those indexes. For example, the map function needs `Query` on `StatusCreatedAtIndex` and `GetItem` on `SafeRoad-Reports`. The [Phase 7B moderation function](../backend/ADMIN-REPORTS.md#execution-role) queries only `StatusCreatedAtIndex` and updates only the moderation fields on `SafeRoad-Reports`. Keep broad scans, wildcard grants, and infrastructure administration outside runtime roles. [AWS guide to table and index IAM policies](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/iam-policy-specific-table-indexes.html) · [DynamoDB IAM action and resource reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_dynamodb.html)

Keep DynamoDB permissions and AWS credentials on the backend. IAM scopes what each function can do. The API must still enforce end-user ownership and admin authorization using the verified Cognito claims.

## Phase 11 analytics read path

The [analytics Lambda](../backend/ANALYTICS.md) queries the existing StatusCreatedAtIndex by APPROVED and UTC submission timestamp. It rechecks projected rows with consistent BatchGetItem reads. It deduplicates report IDs and bounds combined reads across the selected submission range and previous completed UTC month. It uses no scan, new table, new index or writes. The GSI can lag recent changes. Private contributor IDs and coordinates are projected only for the fixed month and remain internal to aggregation.

### Maintainer-confirmed live AWS checks · December 24, 2026

The maintainer tested one accident and one road hazard in SafeRoad-Reports. Pending submissions were excluded from analytics. The approved report checks passed, and the maintainer deleted both test records. Cleanup was separate from the read-only analytics handler.

The hotspot thresholds and privacy behavior were tested with mocked records. One live accident and one hazard cannot verify a cell requiring five eligible accidents from three distinct accounts.
