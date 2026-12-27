# SafeRoad

SafeRoad is a cloud-based road-safety platform for reporting road incidents, reviewing hazards, viewing approved incident information, saving notification history and practicing emergency-SOS workflows. The React frontend uses Amazon Cognito for authentication and Amazon API Gateway and AWS Lambda for protected application APIs. Amazon DynamoDB stores account, report, notification and SOS-simulation data. Amazon Location Service provides maps and place search.

## Implemented features

- User registration, email verification, sign-in, password recovery and session restoration through Amazon Cognito.
- Accident and hazard reporting with incident location, date, time, category, description and hazard severity.
- Owner-only report history and administrator approval or rejection workflows.
- Live incident map and text search powered by Amazon Location and MapLibre GL JS.
- Account-scoped nearby-alert preferences and in-browser GPS monitoring.
- Saved notification history, read status and deletion.
- Safety analytics and previous-completed-month accident hotspot summaries.
- Private SOS practice history with account limits and expiry.
- Manual SMS and WhatsApp draft preparation for a configured emergency contact.
- A responsive SafeRoad Page Not Found screen for unknown routes.

SafeRoad does not automatically dispatch emergency services, send SMS or WhatsApp messages, make calls or provide guaranteed real-time traffic or emergency monitoring.

## Technology stack

| Area | Technology |
| --- | --- |
| Frontend | React, Vite, React Router, MapLibre GL JS |
| Authentication | Amazon Cognito, AWS Amplify Auth |
| APIs | Amazon API Gateway HTTP API, Cognito JWT authorizer |
| Backend | AWS Lambda with Node.js 22 |
| Data | Amazon DynamoDB |
| Maps and search | Amazon Location Service |
| Delivery | Amazon CloudFront and private Amazon S3 |
| CI/CD | GitHub Actions, GitHub OIDC and AWS IAM |
| Operations | Amazon CloudWatch and Amazon SNS |

## Documentation

- [System architecture](docs/ARCHITECTURE.md) - application, CI/CD and monitoring Mermaid diagrams.
- [Monitoring and alarms](docs/MONITORING.md) - dashboard, SNS, alarm thresholds and manual verification status.
- [DynamoDB infrastructure](docs/DYNAMODB.md) - deployed development tables, keys, indexes and TTL.
- [Backend overview](backend/README.md) - profile and reporting backend setup.
- [Reports API](backend/REPORTS.md)
- [Report photo attachments](backend/REPORT-PHOTOS.md)
- [Admin Reports API](backend/ADMIN-REPORTS.md)
- [Map Reports API](backend/MAP-REPORTS.md)
- [Notifications API](backend/NOTIFICATIONS.md)
- [SOS simulation](backend/SOS.md)
- [Analytics API](backend/ANALYTICS.md)

## Run locally

Use Node.js 22.24.0 for a tested 22.x environment. From the project folder in PowerShell, run the following commands.

```powershell
npm ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Open [http://localhost:5173/](http://localhost:5173/) or the URL printed by Vite. On macOS or Linux, use `test -f .env.local || cp .env.example .env.local`. Restart Vite after editing the environment file.

## Authentication and routes

The custom SafeRoad forms use Amplify Auth with Cognito password SRP. They support registration, email verification and code resend, sign-in, temporary-password replacement, sign-out, and password recovery. Amplify restores and refreshes sessions. The dashboard and Profile use the name and email from the Cognito ID token. The homepage shows Dashboard and Logout while signed in.

The landing page and account forms are public. Sign-in is required for `/dashboard`, `/report-accident`, `/report-hazard`, `/live-map`, `/emergency-sos`, `/analytics`, `/profile`, `/notifications`, and `/admin`. The app keeps the original private route when sending a visitor to login.

Unknown paths render the responsive SafeRoad 404 Page Not Found component with a Return to Home action. The catch-all route is placed after public and protected routes, so authentication and administrator restrictions remain unchanged.

## Cognito setup

[.env.example](.env.example) contains the four public settings for the existing `SafeRoad-User-Pool`. Configure `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_USER_POOL_CLIENT_ID`, and `VITE_COGNITO_ADMIN_GROUP`. The region is `us-east-1` and the group is `Admins` (case-sensitive). Git ignores `.env.local`. Vite embeds `VITE_*` values in the browser bundle. Keep AWS credentials, passwords, client secrets, tokens and verification codes out of these variables. [Vite environment documentation](https://vite.dev/guide/env-and-mode.html)

The custom forms depend on these Cognito settings.

- The app client has no client secret and supports `ALLOW_USER_SRP_AUTH` and session refresh. For a client without refresh-token rotation, verify `ALLOW_REFRESH_TOKEN_AUTH`.
- The pool supports self-registration, email sign-in, email verification by code, and verified-email account recovery. Set readable app-client attributes for `name` and `email` to include them in the ID token. Allow writing both at registration, and allow writing `phone_number` if the optional registration field is used.
- Use an existing member of the case-sensitive `Admins` group to test admin access. Regular accounts, including members of `Users`, receive the same standard application access. Assign groups through trusted AWS administration. The app has no group assignment action.
- SafeRoad uses the Cognito user-pool Auth APIs directly. OAuth callback and logout URL settings are only needed for redirect-based OAuth flows. This app supports password SRP, email confirmation, recovery and the temporary-password challenge. Accounts that require MFA or a federated identity provider need additional sign-in flows.

## Authorization and session security

The admin UI checks the Cognito access token's `cognito:groups` claim for the exact `Admins` value. Missing or different group claims grant regular application access only. New registrations submit name, email and an optional phone number. Group membership is managed through trusted AWS administration.

Frontend route guards control navigation and rendering in the browser. The Profile API validates Cognito authorization and scopes profile records to the access-token subject. Any future protected API must enforce its own resource permissions. Group changes reach the UI when Cognito issues updated tokens. Sign out and back in to test membership changes immediately. [AWS token verification guide](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html)

Amplify uses its default browser storage for tokens. This supports session restoration and makes tokens accessible to scripts running on the same origin. Passwords and verification codes are only submitted through the relevant auth calls. Sign-in and recovery errors are displayed without logging auth payloads. Cognito's account-disclosure behavior also depends on its app-client settings and sign-in identifier configuration. For example, signup can still reveal that a username already exists. [Amplify session documentation](https://docs.amplify.aws/gen1/react/build-a-backend/auth/manage-user-session/) · [Cognito user-existence responses](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pool-managing-errors.html)

## Test authentication manually

1. In a fresh browser session, open `/dashboard` or another feature route and confirm that it redirects to login. Try `/profile` directly to check that successful sign-in returns you there.
2. Register using an authorized test email address and a password that meets the user pool policy. Test resending the verification code. Sign in before confirming to check that login returns you to email verification. Confirm using the latest email code.
3. Sign in and confirm your name and email on the dashboard and profile. Refresh a private route. Check that your session is restored and saved preferences appear in Profile.
4. Open `/admin` using a regular account. Confirm that access is denied and the dashboard admin shortcut is hidden. Repeat with an existing `Admins` member and check that the dashboard and shortcut are available.
5. From the dashboard, use Back to Website. Verify that the navbar and hero still link to the dashboard. Test logout from the desktop and mobile menus, then revisit a private URL and confirm that login is required.
6. Open Forgot Password, request a code, and set a new password. Verify that the new password works.
7. If an authorized test account already has a temporary password, sign in with it and complete the Set a New Password screen. Enter any missing name requested by the form.

## Profile API

Set this public URL in `.env.local` and restart Vite. The same value is in `.env.example`.

```dotenv
VITE_API_BASE_URL=https://eizgqkl8a9.execute-api.us-east-1.amazonaws.com
```

The Profile page calls `GET /profile` when opened and sends changed preferences through `PUT /profile`. Amplify supplies the Cognito access token. Name and email come from Cognito and are read-only. The [backend API contract](backend/README.md#api-contract) defines the four preference fields. A new profile starts with nearby alerts disabled and a radius of 3 km. Saving the toggle stores a preference for future use. Notification delivery is pending.

### Phase 6 verification

Manual testing of the deployed API confirmed authenticated GET and PUT, persistence after a fresh read, invalid-token rejection, and separate saved preferences for two accounts. Local verification passed frontend lint, the production build, 8 backend tests, and 4 mocked API integration tests. The mocked integration tests exercise the frontend client against the profile handler with in-memory DynamoDB responses.

### Test Profile locally

1. Run `npm run dev`, sign in with an authorized SafeRoad account, and open `/profile`.
2. Confirm the page loads that account's saved preferences and that name and email are read-only.
3. Set a whole-number radius from 1 to 50 km and choose the nearby-alert preference. Use international format for either phone number or leave it blank to clear it. Click **Save Changes**, wait for confirmation, and refresh to check persistence.
4. Try an out-of-range radius or an invalid phone number. Confirm that the error is shown and your edits stay available for correction.
5. Sign out, then open `/profile` with a different authorized account and confirm that it loads that account's preferences.

Profile saves from the local app update the signed-in account on the deployed backend. To run the automated API checks locally with mocked authentication, HTTP transport, and DynamoDB, install the backend dependencies first.

```powershell
npm ci --prefix backend
npm test --prefix backend
node --experimental-vm-modules --test tests/profile-api.test.mjs
```

## Reports API (Phase 7)

The accident and hazard forms submit through `POST /reports`. The dashboard loads private history through `GET /reports/me` using the same `VITE_API_BASE_URL` and Cognito access token as Profile. It follows all API cursors before showing totals and displays 20 reports at a time with **Show More**. Reports start as **Pending**. Each report can optionally include one JPEG or PNG photo. Text-only reports remain supported.

See the [Reports backend documentation](backend/REPORTS.md) for validation and pagination, [Report Photo implementation](backend/REPORT-PHOTOS.md) for private S3 storage and IAM, and [separate Lambda packaging instructions](backend/REPORTS.md#separate-zip-packaging).

### Test Reports locally

1. Set `VITE_API_BASE_URL=https://eizgqkl8a9.execute-api.us-east-1.amazonaws.com` in `.env.local`, run `npm run dev`, and sign in with an authorized test account. The configured API needs both Reports routes and browser CORS for the Vite origin.
2. From the dashboard, submit a text-only test accident and hazard using a location, incident date and time, and description. Then submit one synthetic JPEG and one synthetic PNG. Confirm that preview, compression, removal and upload feedback work, repeated clicks send one request, and confirmation shows **Pending**.
3. Select **View My Reports** and confirm both records and the total and pending counts. Use **Refresh** if a new record takes a moment to appear. With an account that already has more than 20 reports, use **Show More** and confirm the initial totals already include those records.
4. Try a whitespace-only description, then go offline and try submitting valid values. Confirm that the form shows an error and keeps the entries. After reconnecting, check history before retrying a submission whose outcome was unclear. On the dashboard, confirm that a failed load offers **Retry**.
5. Sign in with a different authorized account and confirm it sees only its own reports. An account with no reports should show an empty history and zero counts.

When uploading a photo, avoid faces, licence plates, bystanders, residential details and sensitive documents. SafeRoad compresses the image to JPEG and removes EXIF metadata, but the user should inspect the preview before submission. Images are private to the report owner and verified administrators and are retained for up to 30 days.

Local submissions create records in the configured backend. To exercise both API clients with mocked authentication, HTTP transport and DynamoDB, run these commands from the repository root.

```powershell
npm ci --prefix backend
npm test --prefix backend
node --experimental-vm-modules --test tests/profile-api.test.mjs tests/reports-api.test.mjs
```

## Admin Dashboard (Phase 7B)

The admin dashboard reads the Pending, Approved, and Rejected queues from the [Admin Reports API](backend/ADMIN-REPORTS.md). It follows the API cursors for all three queues to calculate the overview counts, then displays the selected queue in pages of 20. DynamoDB's status index can briefly lag after a decision. The dashboard applies confirmed updates immediately for the current session and **Refresh** reloads the API queues.

Authorized administrators can inspect the reported location and description before deciding. These details stay in the owner history and administrator review workflows. The admin response masks common email addresses and phone numbers and excludes account identifiers and structured contact fields. The submission forms ask users to leave out sensitive personal information.

### Test Admin Dashboard locally

1. Configure `VITE_API_BASE_URL` in `.env.local` and run `npm run dev`. The configured HTTP API must have both Admin Reports routes, its Cognito authorizer, and browser CORS for the Vite origin, `GET`, `PATCH`, `Authorization`, and `Content-Type`.
2. Sign in with an authorized `Admins` account and open `/admin`. Switch between statuses and compare the overview with the queues. For a status with more than 20 reports, use **Next** and **Previous** and verify the overview counts include all pages.
3. Use designated test reports to check **Approve** and **Reject**. Verify that location and multiline description appear as plain text, with synthetic email addresses and phone numbers masked. First cancel the confirmation and verify the status stays pending. Then confirm a decision, verify the success message and updated counts, switch to the resulting status, and refresh to check persistence.
4. To check conflict handling, load the same pending test report in two admin sessions. Moderate it in one, then try to decide it from the stale view. The second attempt should report the conflict and reload the queues.
5. Sign in with an authorized regular test account and open `/admin`. Confirm that the page says **Access denied**. In the Vite development server, click **Check Admin API (development only)**. It makes a live read-only request to the configured Admin Reports API with the current Cognito session and should display **HTTP 403**. The check displays only the status and never prints the token or reads returned report data. The button is absent from the production build.

Run `node --experimental-vm-modules --test tests/admin-reports-api.test.mjs` for mocked integration coverage. Install the backend dependencies first with `npm ci --prefix backend`.

### Phase 7 verification

The project maintainer reported that the live AWS checks for Phase 7 reporting and administrator review passed and that the fictional test reports created for those checks were removed from the development data.

Local release verification on Node.js 22 passed frontend lint, the production build, 28 backend tests, and 14 mocked integration tests. The automated suites cover report submission, owner-only history, admin access, moderation decisions, and contact masking in administrator review.

## Phase 8 live incident mapping and location search

### Map architecture and configuration

MapLibre GL JS renders Amazon Location Hybrid satellite imagery on `/live-map`, `/report-accident` and `/report-hazard`. The pages share the map loader, worker configuration and Kerala starting view in [amazonMap.js](src/maps/amazonMap.js). [PlaceSearch](src/components/PlaceSearch.jsx) calls Amazon Location SearchText directly, limits results to India and biases up to five matches toward Kerala.

Set the following values in the ignored `.env.local` file for development and in the build environment for production. Restart Vite after changes.

| Setting | Purpose |
| --- | --- |
| `VITE_LOCATION_REGION` | AWS region for Amazon Location Maps and Places |
| `VITE_LOCATION_API_KEY` | Browser key for Hybrid map resources and SearchText. Restrict it to the required operations and allowed site origins. |
| `VITE_API_BASE_URL` | HTTPS API Gateway base URL, including the stage if applicable. Enable browser CORS for the frontend origin and allow the Authorization header. |

Vite embeds `VITE_*` values in the browser bundle. Keep actual keys out of Git and leave the key field blank in `.env.example`. Configure `MAP_REPORTS_CURSOR_KEY` only on the backend. See the [map API guide](backend/MAP-REPORTS.md) for Lambda settings, the response contract and DynamoDB permissions.

### Selecting an incident location

On either reporting page, enter a location manually, add a pin, or use both. Click or tap the map to set or move the pin. Press Enter or choose **Search**, select a result, then confirm or cancel the preview. **Use Current Location** requests browser permission and also requires confirmation. **Remove Pin** preserves manual text. A text-only report can be submitted without map access and will have no marker.

### Reading the Live Map

The shared reports client sends a Cognito access token to `GET /reports/map`. The Lambda queries `StatusCreatedAtIndex` and rechecks current approval, verification and coordinates against the reports table. The rolling seven-day window uses the submission timestamp. Approved reports may no longer reflect current road conditions.

The client follows encrypted cursors even through empty pages, deduplicates by report ID and stops after ten pages of up to 50 candidates each. A warning identifies incomplete results. **Refresh** starts a new request from the first page. The sidebar counts and filters use the same validated reports as the map.

Red pins indicate accidents and orange pins indicate road hazards. Select a sidebar entry to zoom to its pin, or open a pin for category, report type, incident date and time, and available hazard severity. The endpoint omits reporter identities, descriptions and contact information.

### Phase 8 verification

The maintainer confirmed that the live AWS tests for Phase 8 passed and that all five fictional test records were deleted.

Local verification on Node.js 26.14.0 passed lint, 13 frontend tests, 14 mocked API integration tests, 36 backend tests and the production build. Vite reported a chunk-size warning. Earlier Chrome checks covered the desktop accident form and mobile-emulated hazard form using real MapLibre controls with mocked map responses, search, GPS and submission. Those checks did not contact live AWS services.

## Phase 9 nearby alerts and notification history

### 9A · Nearby detection

Dashboard, Live Map and Safety Notifications share an [account-scoped session](src/components/NearbyLayout.jsx). Choose **Enable Nearby Alerts** to request browser location. Choose 1, 5, 10 or 20 km (default 5 km) and filter accidents and road hazards independently. Profile preferences for future delivery do not start GPS or override this session.

The client reuses the approved `GET /reports/map` feed. While monitoring, it refreshes reports every five minutes and supports manual refresh. GPS fixes recalculate straight-line [Haversine distances](src/maps/nearby.js) locally without another request. Results are deduplicated by report ID and sorted nearest first. Hidden tabs pause monitoring. Disabling alerts, leaving these three pages, signing out or changing accounts clears the watch. A permission failure offers a retry.

These are in-app alerts. They cannot guarantee real-time traffic conditions or provide background emergency monitoring.

### 9B · Authenticated history API

The HTTP API Cognito JWT authorizer validates access tokens. The [Notifications Lambda](backend/notifications.mjs) checks token use, issuer, app client, expiry and subject. It derives the recipient exclusively from the verified subject. All four routes use payload version 2.0 and require an access token.

| Route | Behavior |
| --- | --- |
| `POST /notifications` | Accept only `{"reportId":"r1"}`. Return 201 for a new item or 200 for a duplicate without resetting its read state. |
| `GET /notifications` | Query the caller's partition. Return `notifications`, `historical: true` and `nextCursor`. Default limit 20, maximum 50. |
| `PATCH /notifications/{notificationId}` | Mark an existing, unexpired item as read. No body. |
| `DELETE /notifications/{notificationId}` | Remove the caller's selected item. No body. |

`SafeRoad-Notifications` uses String partition key `userId` and String sort key `notificationId` equal to the report ID. Each item also contains String fields `reportId`, `reportType`, `category` and `createdAt` (UTC save time), Boolean `isRead` and Number `expiresAt` (Unix seconds). Expiry is the **original report submission plus 168 hours**, rounded down to whole seconds. The application excludes expired items even while DynamoDB TTL deletion is pending.

The handler strongly reads the report, validates approval, verification, recency, category, incident time and coordinates, then checks the same fields in a transaction with the conditional insert. Saved history can outlast a moderation change. It records eligibility at save time and does not establish proximity or current conditions.

### 9C · Saving, reading and deleting

Only **Save Notification** creates an item. Linking a report to an account can indirectly reveal approximate location. Nearby GPS coordinates and calculated distances stay in browser memory. Notification requests contain neither, and history omits location labels, descriptions, contacts and reporter identities. Separately, the Phase 8 reporting forms can submit a deliberately selected incident pin.

The Dashboard shows unread counts. Safety Notifications sorts loaded items by save time, supports marking as read and asks before deletion. Refreshing, moving or re-enabling GPS cannot recreate a deleted item. An explicit save can recreate it while eligible. Account changes clear local history and cancel outstanding requests.

The [history client](src/api/notifications.js) follows account-bound signed cursors through empty pages and deduplicates results. Each batch stops after ten pages of 50 candidates. Incomplete counts are labeled. Use **Load more notifications** to continue or retry failed pages. History can be refreshed manually to see changes made on another device.

### Deployment order

1. Verify the [table keys and TTL](docs/DYNAMODB.md) and follow the [Notifications deployment guide](backend/NOTIFICATIONS.md) for the ZIP, environment variables, dedicated role, invocation permissions, JWT authorizer and CORS. Keep `NOTIFICATIONS_CURSOR_KEY` exclusively on the server, distinct from the map cursor secret.
2. Verify the target function and ZIP contents before each upload. Use `notifications.handler` and root file `notifications.mjs` only for `SafeRoad-Notifications`. Keep `SafeRoad-Reports-Function` on `reports.handler` with root file `reports.mjs`. Confirm its existing `POST /reports` and `GET /reports/me` integrations independently. See the [Reports runbook](backend/REPORTS.md).
3. Test history with authorized accounts in a controlled environment. Check denial without authentication, account separation, duplicate saves, mark-read, deletion and cleanup. Verify that report submission and personal report history still work.
4. Run the checks below with the Phase 8 frontend settings. When approved for a separate frontend rollout, upload the contents of `dist/` to the site's S3 root, preserving paths. Publish hashed assets including the worker before `index.html`. Refresh the cached entry point in CloudFront and check direct visits to the three signed-in routes.

### Automated verification

The Phase 9 review covers 26 frontend tests, 15 mocked integration tests and 47 backend tests. The notification integration test exercises the real client and handler with simulated Cognito, API Gateway and DynamoDB. Local Chrome checks use simulated GPS, map data and history responses. They cover permission recovery, shared map markers, unread counts, deletion confirmation, explicit re-saving and account switches.

### Phase 9 maintainer-confirmed live verification

On **December 22, 2026**, the SafeRoad maintainer performed the following manual checks against live AWS resources and confirmed the cleanup. These results are separate from the automated suites above. Codex did not independently execute the live checks.

#### 9A · Nearby Alerts

The maintainer granted browser GPS permission and confirmed that SafeRoad detected an approved Multi-Vehicle Accident under 100 metres away. They tested all four radii (1, 5, 10 and 20 km), both incident filters, enabling and disabling alerts, and navigation between Dashboard, Live Map and Safety Notifications.

#### 9B · AWS backend

| Component | Maintainer-confirmed result |
| --- | --- |
| DynamoDB | `SafeRoad-Notifications` was `ACTIVE` with String partition key `userId`, String sort key `notificationId` and TTL enabled on `expiresAt`. |
| Lambda | `SafeRoad-Notifications` ran Node.js 22.x with `notifications.handler`. The CloudWatch log group was created. The deployed IAM role is `SafeRoad-Notifications-ExecutionRolee` (the final double e is intentional). |
| Direct invocation | An unauthenticated event returned 401. An event with simulated authenticated claims returned 200 and empty history. |
| API Gateway | Integration `woe0bpl` used payload format 2.0. All four notification routes used JWT authorizer `r7jfe3` and had verified Lambda invocation permissions. The maintainer checked all 11 API routes. Deployment `vch7mb` reported `DEPLOYED`. |
| HTTP and CORS | Unauthenticated GET, POST, PATCH and DELETE notification requests each returned 401. The DELETE preflight returned 204 with the expected origin, allowed methods and authorization headers. |

#### Reports Lambda recovery

The Notifications ZIP was accidentally uploaded to `SafeRoad-Reports-Function`. The maintainer restored the original `reports.mjs` from Phase 8 commit `82919be` using `SafeRoad-Reports-Recovery.zip`. They confirmed runtime `nodejs22.x`, handler `reports.handler`, the retained `SafeRoad-Reports-ExecutionRole` and the three restored settings `REPORTS_TABLE`, `COGNITO_USER_POOL_ID` and `COGNITO_APP_CLIENT_ID`.

The function state was `Active` and its last update status was `Successful`. In Chrome Developer Tools the maintainer observed HTTP 200 for authenticated `GET /reports/me` and HTTP 204 for the CORS preflight. They also submitted a new test incident successfully after recovery.

#### 9C · Persistent history

The maintainer saved an eligible nearby notification, checked the Dashboard unread count and confirmed history persisted after refresh and after signing out and back in. They marked the notification as read, refreshed and verified that the read state persisted. The frontend prevented duplicate saves and preserved the existing read state. They tested deletion cancellation, confirmed deletion and verified the item remained absent after refresh. They checked account isolation through the UI with two test accounts.

#### Phase 9 cleanup and limits

The maintainer deleted the saved test notifications and the fictional reports used for Nearby Alerts and Reports recovery. After refresh, the Live Map showed no fictional markers, Notification History showed no test notifications and the Dashboard showed no fictional nearby incidents.

Direct cross-account API tampering, duplicate POST replay against the live backend, automatic DynamoDB TTL deletion and physical-device GPS accuracy remain unverified by these checks.

## Phase 10 · Emergency SOS practice, private history and messaging

### 10A · Practice safely

Open Emergency SOS from the authenticated Dashboard. Configure an emergency contact in Profile first. The page masks the number and offers an optional one-time GPS preview with accuracy and capture time. Location starts off. Remove it or continue without permission. The preview stays in memory and clears on completion, page hiding or leaving the screen.

Hold for two seconds or use the accessible confirmation button. Cancel during the five-second countdown with Escape or the cancel button. Hiding the page, changing accounts, signing out or leaving cancels pending activation. **SafeRoad does not contact anyone, dispatch emergency services or guarantee assistance.**

### 10B · Saving and reviewing practice

Cancelled and unsaved practice creates no records. After completion, **Save to private history** sends only a UUID v4 requestId to POST /sos. Retry an uncertain save on that screen to reuse its ID. After leaving or restarting, check history first because the retry ID lives only in memory. GET /sos loads history and GET /sos/{sosId} retrieves details. Refresh restarts pagination. Load more continues from an account-bound signed cursor. The UI sorts loaded records by save time, with up to five pages per action.

The existing authenticated client uses VITE_API_BASE_URL and a Cognito access token. The Lambda uses the verified subject as the partition key, reads the profile contact and stores only its masked suffix with simulation metadata. A conditional transaction saves the record and updates one account quota row. Default limits are one save per 60 seconds, three per rolling hour and ten per rolling day. Replaying an unexpired ID returns the original record without consuming another slot. Seven-day expiry is enforced even while TTL deletion is pending.

### 10C · Contact messaging

Choose Send via SMS or Send via WhatsApp to leave practice. GPS starts off again. Include GPS only if you want the draft to contain a Google Maps link. Review the masked recipient and text, hold for two seconds or use confirmation, then wait five seconds. Only the final confirmation requests an external composer. Check the recipient and text again in the app before sending manually.

The SMS handler or WhatsApp website receives the number and draft, including any location link, even if you discard it. External apps and browser history may retain this information. SafeRoad saves no draft history and cannot detect app availability or verify delivery. If no draft appears, contact the person directly.

**Maintainer-confirmed Phase 10C testing**

- SMS and WhatsApp message preparation passed.
- GPS preview and removal passed.
- Accidental activation prevention passed.
- Cancellation and privacy when switching modes passed.
- No unwanted simulation records were created.

The maintainer confirmed that WhatsApp location testing passed on an iPhone. Physical-device SMS compatibility and WhatsApp compatibility on other devices remain unverified. Automated composer tests use mocks and send no messages.

See the [SOS deployment runbook](backend/SOS.md) for the Node.js 22 handler, server-only signing key, IAM policy and routes, and [DynamoDB schema](docs/DYNAMODB.md) for storage. Verify the authenticated routes and CORS before releasing the frontend. No additional browser secrets are needed.

### Automated verification

The local suites exercise activation and cancellation, GPS validation, payload restrictions, authorization, concurrency, rate limits, cursor validation and expiry. The integration test connects the client and handler with simulated authentication, API Gateway and DynamoDB, including a lost response and retry. Run the commands below to reproduce.

### Maintainer-confirmed live AWS checks · December 23, 2026

- The maintainer confirmed SafeRoad-SOS with expiresAt TTL enabled, SafeRoad-SOS-ExecutionRole configured and SafeRoad-SOS-Function running Node.js 22.x. All three routes were deployed to $default with Cognito JWT authorization. Unauthenticated requests returned 401 and CORS preflight returned 204.
- Authenticated saving, history, record details and persistence passed. Cancelled and unsaved practice created no records. Two accounts showed separate histories in the UI.
- The maintainer deleted both controlled test items and confirmed DynamoDB returned zero items after cleanup.

These live results were supplied by the maintainer. Actual TTL deletion, direct cross-account API tampering, live duplicate replay and physical GPS accuracy remain independently unverified.

## GitHub Actions and frontend deployment

The `CI` workflow runs on pushes to `main` and pull requests. It installs the frontend and backend dependencies with their committed npm lockfiles, runs the frontend, API integration, and backend test suites (147 tests total: 48 frontend, 23 API integration and 76 backend), runs lint, and builds the frontend. It does not use repository secrets or AWS credentials, including for pull requests.

The `Deploy frontend` workflow runs on pushes to `main` and can also be dispatched manually from `main`. It has no pull-request trigger and serializes production deployments. Before enabling it, add these six repository Actions variables:

- `VITE_COGNITO_REGION`
- `VITE_COGNITO_USER_POOL_ID`
- `VITE_COGNITO_USER_POOL_CLIENT_ID`
- `VITE_COGNITO_ADMIN_GROUP`
- `VITE_API_BASE_URL`
- `VITE_LOCATION_REGION`

Also add `VITE_LOCATION_API_KEY` as a repository Actions secret. All `VITE_*` values are embedded in the browser bundle, so the Location key's GitHub Secrets storage does not conceal it from visitors to the deployed site. Restrict it to the required operations and production web origin, and rotate any key that has been exposed.

### First production deployment

The first production deployment completed successfully on 2026-12-25 in [GitHub Actions deployment run #2](https://github.com/mijuminhaj/SafeRoad/actions/runs/51826954892). Asset upload and verification, entrypoint publication, CloudFront invalidation, and production HTML/asset verification all succeeded. The maintainer confirmed that the replacement Location API key was verified and the previous key was deactivated. No key value is recorded here.

The deployment assumes the repository's branch-bound GitHub OIDC trust for `arn:aws:iam::560512680771:role/SafeRoad-GitHub-DeploymentRole` is already configured. The workflow requests `id-token: write` only in its deployment job, uses `us-east-1`, and does not use permanent AWS access keys or a GitHub environment. It writes the built site to `saferoad-frontend-minhaj-2026` and serves `https://dffr1mmanslff.cloudfront.net/`. It does not delete S3 objects. The role must allow the required S3 object uploads and reads for verification, plus CloudFront invalidation creation and status reads.

### Manual deployment and verification

1. Confirm the six repository variables, the `VITE_LOCATION_API_KEY` secret, and the latest passing `main` checks.
2. For a manual deployment, open **Actions → Deploy frontend → Run workflow**, select `main`, and start the run. Pushes to `main` deploy automatically; pull requests never deploy.
3. The workflow installs locked dependencies, runs all tests and lint, builds with the configured repository variables and Location API key secret, validates generated local asset references and MIME types, uploads and verifies assets before publishing `favicon.svg` and `index.html`, then creates a CloudFront invalidation and waits for completion.
4. The final check requests the production HTML and every built file, requires successful responses and matching MIME types, compares response SHA-256 hashes to the generated files, and rejects JavaScript or other assets served as an HTML fallback.

### Rollback

Identify the last known-good frontend revision and revert the faulty frontend change on `main` through the normal review process. Once the revert is on `main` and its checks pass, manually dispatch **Deploy frontend** from `main` again. This rebuilds the restored source, republishes it and invalidates CloudFront. If a GitHub Actions secret was the cause, correct it before dispatching. Previously uploaded S3 assets are preserved, and the deployment never uses `aws s3 sync --delete`.

## Phase 12C verification

The Phase 12C frontend includes a responsive catch-all 404 page with the existing dark navy and teal SafeRoad design and a Return to Home link. Automated routing tests confirm that valid public, authenticated and administrator routes remain intact.

The Phase 12C release passed 140 automated tests, lint, and the production build. The current Phase 12D verification is recorded below.

The maintainer also confirmed the Phase 12C monitoring configuration in `us-east-1`, including the SNS topic and subscription, three CloudWatch alarms, and the monitoring dashboard. Alarm state and historical dashboard metrics passed manual checks. During Phase 12D, a real API Gateway 5xx alarm triggered an SNS email that the maintainer received. See [Monitoring and alarms](docs/MONITORING.md).

## Phase 12D · Private report photo uploads

Accident and hazard reports support one optional JPEG or PNG photo. The browser previews and compresses it to at most 1 MiB; the Reports Lambda decodes and re-encodes it as JPEG to remove EXIF metadata. Processed images are stored in a private S3 bucket. DynamoDB stores bounded metadata, and the authenticated photo endpoint returns a short-lived view URL only to the report owner or a verified Admin. Public map responses omit photo metadata and object keys. See the [photo deployment guide](backend/REPORT-PHOTOS.md) and [architecture](docs/ARCHITECTURE.md).

When uploading, avoid faces, licence plates, bystanders, residential details and sensitive documents. Review the preview before submission. The API stops issuing links after 30 days. S3 deletes objects asynchronously, so physical deletion can occur later. Anyone with a signed link can view the photo while the link is valid (up to five minutes). Keep links out of messages, screenshots and logs.

### Maintainer-confirmed results and remaining live checks

The production [frontend deployment](https://github.com/mijuminhaj/SafeRoad/actions/runs/52156119404) succeeded. The maintainer confirmed both Lambda deployments and the following production results.

- **Reports and moderation.** The corrected handlers are `reports.handler` and `admin-reports.handler`. The AdminReports role now permits the `photo` attribute in `QueryModerationIndex`. The Admin Reports HTTP 500 was resolved, and the pending queue returned HTTP 200 with photo metadata.
- **Dashboard.** Commit `75029bc` fixed the frontend parser that discarded sanitized metadata. Accident and hazard uploads succeeded, and both owners and administrators viewed photos in production.
- **Access and retention.** Private S3 storage was verified. An unsigned object URL returned **Access Denied**. Dashboard isolation passed across accounts, and a simulated non-owner Lambda request returned HTTP 404. The 30-day lifecycle rule is configured.
- **Cleanup.** The maintainer removed three controlled test reports and their associated S3 photos. The existing approved report was preserved.

Actual S3 lifecycle expiration has not been observed, and authenticated cross-account requests against the live photo API have not been tested. The mocked Lambda test for a non-owner is not a live API Gateway/account-isolation test. See the [photo guide's verification record](backend/REPORT-PHOTOS.md#maintainer-confirmed-verification) for the distinction between confirmed and untested checks.

### Current automated verification

All 147 automated tests passed (48 frontend, 23 mocked API integration and 76 backend). Lint and the production build passed, and both npm dependency audits reported zero vulnerabilities. The production build still reports the existing large MapLibre chunk warning. The release passed pattern-based secret scans and `git diff --check`.

## Check and build

Install backend dependencies with `npm ci --prefix backend` before running the suites. The integration tests use Node's experimental VM modules.

```sh
npm run lint
node --test "src/**/*.test.js"
node --experimental-vm-modules --test "tests/*.test.mjs"
npm --prefix backend test
npm run build
npm run preview
```

Vite writes the production files to `dist/`, and preview serves that build locally. For a release, set the public Cognito values and `VITE_API_BASE_URL` from `.env.example` explicitly in the production build environment. The example file is a template. Vite also loads `.env.local` in production mode, and build-process environment values override dotenv files. A build can succeed with missing settings. Confirm that it targets the intended user pool, public app client, admin group, and API base URL before publishing. [Vite environment precedence](https://vite.dev/guide/env-and-mode.html)

The production site is [https://dffr1mmanslff.cloudfront.net/](https://dffr1mmanslff.cloudfront.net/). Its CloudFront configuration must serve `index.html` for direct visits and refreshes on React routes while serving assets at their own paths. The app uses relative routes and calls Cognito directly, so it has no localhost authentication redirect or Hosted UI callback dependency.

## Phase 11A–C · Road safety analytics and accident hotspots

The dashboard uses the existing Cognito access token to retrieve aggregates of approved, verified submissions from the Reports table. Failed requests show a retry option. The dashboard never substitutes sample figures.

Select 1–90 UTC submission days and group by day, Monday-based week or calendar month. Counts describe reports, which may include multiple submissions for a single event. Severity applies only to hazards. Partial counts omit trends and percentages.

Historical accident hotspots always use the previous completed UTC calendar month, independent of the selected range. Each published grid cell covers approximately 2 km per side and requires five reports from three accounts. Up to ten cells appear as count bands with a map and text list. Any incomplete retrieval withholds hotspots. These summaries cannot predict accidents or establish road safety. External knowledge and repeated observations can still reveal information about sparse areas.

See the [Phase 11 API, limits, privacy, packaging and deployment runbook](backend/ANALYTICS.md) and [execution policy](backend/analytics-policy.json). No new browser credentials are required.

### Phase 11 verification · December 24, 2026

**Live AWS checks confirmed by the maintainer.** The accident and road hazard tests passed. Analytics excluded pending reports and counted the approved test submissions. The maintainer deleted both test records after testing.

**Local coverage.** At the time of the Phase 11 review, automated tests, lint and the production build passed. Mocked hotspot tests covered the fixed reporting period, minimum report and contributor thresholds, count bands and suppression of incomplete results. The two live test records could not establish a qualifying hotspot. Live hotspot publication and map rendering remain unverified. See the Phase 12D section for the current suite totals.

## Planned behavior

Future work includes background notification delivery.

## Phase 5 DynamoDB infrastructure

Four DynamoDB development tables and both Reports indexes are active in `us-east-1`. The Phase 5 manual Reports CRUD check passed with synthetic data. See [Phase 7 verification](#phase-7-verification) for the reporting and review results. Automatic notification TTL deletion remains unverified, and point-in-time recovery is disabled during development. The Profile Lambda and API Gateway integration is active. The frontend accesses profile data through the API.

See [the DynamoDB documentation](docs/DYNAMODB.md) for deployed settings, verification results, proposed item schemas and access patterns, and backend authorization and IAM requirements.
