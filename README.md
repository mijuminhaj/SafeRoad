# SafeRoad

SafeRoad is a React and Vite road-safety frontend with Amazon Cognito authentication. Reports, admin moderation, the map, analytics, safety notifications, and SOS currently use sample data or temporary page state. The Profile page saves preferences through the deployed AWS Profile API. The SOS demo sends no messages.

## Run locally

Use a Node.js version supported by Vite, such as Node.js 22.12 or later in the 22.x series. From the project folder in PowerShell, run the following commands.

```powershell
npm ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Open [http://localhost:5173/](http://localhost:5173/) or the URL printed by Vite. On macOS or Linux, use `test -f .env.local || cp .env.example .env.local`. Restart Vite after editing the environment file.

## Authentication and routes

The custom SafeRoad forms use Amplify Auth with Cognito password SRP. They support registration, email verification and code resend, sign-in, temporary-password replacement, sign-out, and password recovery. Amplify restores and refreshes sessions. The dashboard and Profile use the name and email from the Cognito ID token. The homepage shows Dashboard and Logout while signed in.

The landing page and account forms are public. Sign-in is required for `/dashboard`, `/report-accident`, `/report-hazard`, `/live-map`, `/emergency-sos`, `/analytics`, `/profile`, `/notifications`, and `/admin`. The app keeps the original private route when sending a visitor to login.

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

## Check and build

```sh
npm run lint
npm run build
npm run preview
```

Vite writes the production files to `dist/`, and preview serves that build locally. For a release, set the public Cognito values and `VITE_API_BASE_URL` from `.env.example` explicitly in the production build environment. The example file is a template. Vite also loads `.env.local` in production mode, and build-process environment values override dotenv files. A build can succeed with missing settings. Confirm that it targets the intended user pool, public app client, admin group, and Profile API before publishing. [Vite environment precedence](https://vite.dev/guide/env-and-mode.html)

The production site is [https://dffr1mmanslff.cloudfront.net/](https://dffr1mmanslff.cloudfront.net/). Its CloudFront configuration must serve `index.html` for direct visits and refreshes on React routes while serving assets at their own paths. The app uses relative routes and calls Cognito directly, so it has no localhost authentication redirect or Hosted UI callback dependency.

## Planned behavior

The future backend will publish reports and send nearby incident alerts only after an administrator approves the report. Nearby alerts require explicit opt-in, and SOS will message only the user's chosen contacts. Hotspot summaries will describe historical reports in a given area and time range.

## Phase 5 DynamoDB infrastructure

Four DynamoDB development tables and both Reports indexes are active in `us-east-1`. Manual Reports CRUD testing passed with synthetic data. GSI queries and automatic notification TTL deletion are still untested, and point-in-time recovery is disabled during development. The Profile Lambda and API Gateway integration is active. The frontend accesses profile data through the API.

See [the DynamoDB documentation](docs/DYNAMODB.md) for deployed settings, verification results, proposed item schemas and access patterns, and backend authorization and IAM requirements.
