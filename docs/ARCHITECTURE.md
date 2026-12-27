# SafeRoad Architecture

This document describes the architecture represented by the SafeRoad source repository and its deployed/frontend AWS documentation. It distinguishes implemented behavior from AWS resources that must be verified manually.

## Scope and assumptions

- The React + Vite application is built in GitHub Actions and deployed to private Amazon S3 behind Amazon CloudFront.
- Amazon Cognito is the account and session authority.
- Amazon API Gateway exposes protected HTTP APIs to AWS Lambda functions.
- DynamoDB stores application data in `us-east-1`.
- Amazon Location Service supplies basemaps and place search for the browser.
- The repository documents CloudWatch log groups and Lambda logging. The maintainer has confirmed the dashboard, SNS topic and subscription, and three alarm resources. Provisioning templates are not stored locally. See [Monitoring and alarms](MONITORING.md) for the confirmed configuration and remaining alarm-delivery verification.
- SafeRoad SOS is a simulation and manual-draft feature. It does not dispatch emergency services or send SMS/WhatsApp messages automatically.

## 1. Overall application architecture

```mermaid
flowchart LR
    subgraph UserBrowser["User browser"]
        React["React + Vite frontend"]
        AuthSession["Cognito browser session"]
        GPS["Optional browser GPS"]
        Composer["SMS / WhatsApp composer"]
    end

    subgraph Delivery["Frontend delivery boundary"]
        CF["Amazon CloudFront"]
        S3["Private Amazon S3 bucket"]
    end

    subgraph Identity["Identity boundary"]
        Cognito["Amazon Cognito<br/>SafeRoad User Pool"]
    end

    subgraph Backend["Protected AWS application boundary"]
        APIGW["Amazon API Gateway<br/>HTTP API"]
        JWT["JWT authorizer"]

        subgraph Lambdas["AWS Lambda functions"]
            Reports["Reports"]
            Admin["Admin Reports"]
            Map["Map Reports"]
            Profile["Profile"]
            Notifications["Notifications"]
            SOS["SOS Simulation"]
            Analytics["Analytics"]
        end
    end

    subgraph Data["Application data boundary"]
        ReportsTable[("SafeRoad-Reports")]
        ProfilesTable[("SafeRoad-UserProfiles")]
        NotificationsTable[("SafeRoad-Notifications")]
        SOSTable[("SafeRoad-SOS")]
        ReportsIndexes["Reports GSIs<br/>StatusCreatedAtIndex<br/>UserCreatedAtIndex"]
        PhotoS3["Private Amazon S3<br/>Report photos<br/>30-day lifecycle"]
    end

    Location["Amazon Location Service<br/>Maps and SearchText"]

    React -->|"HTTPS GET index and assets"| CF
    CF -->|"Origin access to private bucket"| S3
    React -->|"Password SRP and session APIs"| Cognito
    AuthSession -->|"Cognito access token"| APIGW
    APIGW --> JWT
    JWT -->|"Verified JWT claims"| Lambdas
    React -->|"Bearer-authenticated JSON API calls"| APIGW

    Reports --> ReportsTable
    Reports -->|"Re-encoded JPEGs; generated keys"| PhotoS3
    Reports -->|"Photo metadata only"| ReportsTable
    Admin --> ReportsTable
    Map --> ReportsTable
    Profile --> ProfilesTable
    Notifications --> ReportsTable
    Notifications --> NotificationsTable
    SOS --> SOSTable
    SOS --> ProfilesTable
    Analytics --> ReportsTable

    ReportsTable --> ReportsIndexes

    React -->|"Browser Location API key"| Location
    GPS -->|"Optional, in-browser coordinate use"| React
    React -->|"User confirms draft"| Composer
```

### Frontend and delivery

**React + Vite frontend** renders the public website and authenticated Dashboard, profile, report, map, notification, analytics, administration, and SOS pages. Vite `VITE_*` values are public build-time configuration and are included in browser assets.

**Amazon CloudFront** serves the production distribution and caches hashed assets. The CloudFront configuration must support direct SPA route visits and refreshes by serving the frontend entry point appropriately. This behavior requires manual AWS verification.

**Private Amazon S3** stores the built frontend. The deployment workflow uploads assets and then publishes the entrypoint files after asset verification. S3 is not an application API and should not accept public browser access.

### Identity and API security

**Amazon Cognito** provides the SafeRoad User Pool, access tokens, ID tokens, account verification, password recovery, and Admins group membership. Browser code uses the public app client configuration. It must never contain a Cognito client secret or AWS secret credentials.

**Amazon API Gateway HTTP API** receives REST-style browser requests. A Cognito JWT authorizer verifies the access token against the configured issuer and app client before routes invoke Lambda. Lambda handlers also validate token use, issuer, audience/client ID, expiration, subject, route, and method.

Each Lambda receives a verified account subject. Private DynamoDB keys are derived from the subject rather than trusted request-body fields. The Admin Reports handler additionally requires exact membership in the `Admins` Cognito group.

Browser CORS, route authorizers, Lambda resource policies, public function URLs, API stage settings, and role permissions are AWS configuration boundaries. They are not proven solely by source code or local tests.

### Lambda functions

| Lambda | Purpose | Primary data boundary |
|---|---|---|
| Reports | Submit reports and read the caller's private report history | `SafeRoad-Reports` |
| Admin Reports | List and moderate reports for administrators | `SafeRoad-Reports` |
| Map Reports | Return validated approved report fields for public map use | `SafeRoad-Reports` |
| Profile | Read and update account-scoped preferences | `SafeRoad-UserProfiles` |
| Notifications | Explicitly save, list, mark, and delete notification history | Reports and Notifications tables |
| SOS Simulation | Save and retrieve private practice metadata and account limits | `SafeRoad-SOS` and `SafeRoad-UserProfiles` |
| Analytics | Aggregate approved reports and publish bounded trend/hotspot summaries | `SafeRoad-Reports` |

Lambda execution roles should remain dedicated and limited to the required DynamoDB actions, table/index ARNs, and CloudWatch logging resources. The repository documents these policies; the live role configuration still requires manual verification.

### DynamoDB data boundary

The repository documents four development tables:

- `SafeRoad-Reports`: report records and moderation state.
- `SafeRoad-UserProfiles`: account preferences and the optional emergency contact.
- `SafeRoad-Notifications`: account-scoped notification history.
- `SafeRoad-SOS`: private SOS practice records and account quota state.

The Reports GSIs support status/time and account/time access patterns. DynamoDB TTL is configured or designed for notification and SOS expiry. Application code also filters expired records independently of asynchronous TTL cleanup.

Sensitive values, including full emergency contact numbers and SOS GPS, must not enter protected history or logs. Report free text and location can contain personal information; the submission UI asks users to omit such details, and administrator responses apply common email/phone masking.

### Private report photos

The Reports Lambda accepts one bounded JPEG or PNG payload per accident or hazard report, validates and decodes it, then re-encodes it as JPEG to remove EXIF and other source metadata. It writes the processed image to a dedicated private S3 bucket under a server-generated key and stores only bounded photo metadata and the private object reference in DynamoDB. Report responses omit the object key. Public map responses omit all photo fields. The signed URL includes the key in its path and grants temporary access to anyone who holds it.

The authenticated `GET /reports/{reportId}/photo` route verifies the access token, reads the report owner, and issues a short-lived S3 URL only to that owner or a verified `Admins` account. After checking S3, the handler checks expiry again and uses the same timestamp to sign the URL and cap its lifetime at the lesser of five minutes and the remaining retention period. The Lambda—not the browser—has S3 object permissions. The bucket is not a CloudFront origin and public access must remain blocked. A 30-day S3 lifecycle rule is configured; the application independently rejects expired metadata because lifecycle deletion is asynchronous.

The maintainer confirmed successful accident and hazard photo uploads, photo retrieval, and administrator viewing; private S3 storage; an unsigned object URL returning Access Denied; cross-account dashboard isolation; a simulated non-owner Lambda request returning 404; correction of the Reports Lambda handler to `reports.handler`; and configuration of 30-day retention. These are maintainer-reported live checks, not independently repeated here. Actual lifecycle expiration and authenticated cross-account requests against the live photo API remain untested. The local suites mock AWS and do not establish those live properties. See [Report Photos](../backend/REPORT-PHOTOS.md#maintainer-confirmed-verification).

### Amazon Location Service

Amazon Location Service supplies the browser basemap and place search. The browser receives a restricted public Location API key; Vite embeds it in frontend assets and GitHub Secrets does not hide it. AWS restrictions must limit allowed operations and web origins.

The Live Map and reporting flows also obtain approved report coordinates from API Gateway. Browser GPS is used only when the user grants permission and chooses the applicable feature. Nearby detection and report filtering occur in browser memory, with hidden-tab and account-change cleanup.

### Manual SOS drafts

The SOS page offers SMS and WhatsApp drafts only after explicit user confirmation. The browser can include an optional Google Maps link containing a one-time GPS coordinate. It opens the external composer; it does not send or verify delivery.

SafeRoad has no automated emergency dispatch integration, outbound SMS API, phone call service, background location tracking, or real-time emergency notification service.

## 2. CI/CD architecture

```mermaid
flowchart TD
    subgraph GitHub["GitHub"]
        Push["Push to main or manual dispatch"]
        PR["Pull request"]
        Repo["SafeRoad repository"]
        Vars["Repository variables"]
        Secret["Restricted Location API-key secret"]
        Actions["GitHub Actions runner"]

        subgraph Checks["CI checks"]
            FrontendTests["Frontend tests"]
            APITests["API integration tests"]
            BackendTests["Backend tests"]
            Lint["Lint"]
            Build["Production Vite build"]
        end
    end

    subgraph AWS["AWS us-east-1"]
        STS["AWS STS"]
        DeployRole["IAM role<br/>SafeRoad-GitHub-DeploymentRole"]
        S3["Private S3 bucket<br/>frontend assets"]
        CF["CloudFront distribution"]
    end

    Push --> Actions
    PR -->|"CI only; no deployment"| Actions
    Repo --> Actions
    Actions --> FrontendTests
    Actions --> APITests
    Actions --> BackendTests
    Actions --> Lint
    Checks -->|"Deploy job requires passing checks"| Build

    Vars --> Build
    Secret --> Build
    Build -->|"Validate asset references and MIME types"| Validate["Local deployment validation"]
    Validate -->|"OIDC session"| STS
    STS -->|"Assume branch-bound role"| DeployRole
    DeployRole -->|"Upload/verify assets"| S3
    S3 -->|"Serve private origin"| CF
    DeployRole -->|"Create and wait for invalidation"| CF
    CF -->|"Verify HTML and assets"| Verify["Response, MIME, and SHA-256 verification"]
```

### CI

The CI workflow runs for pushes to `main` and pull requests. It:

1. Checks out the repository.
2. Installs frontend and backend dependencies from committed lockfiles.
3. Runs frontend tests.
4. Runs API integration tests.
5. Runs backend tests.
6. Runs lint.
7. Builds the production frontend.

The CI workflow has `contents: read` permission and does not use AWS credentials or deployment secrets.

### Production deployment

The deployment workflow runs only for `main` pushes or manual dispatch from `main`. It serializes production deployments and does not deploy pull requests.

After all checks pass, it:

1. Builds with repository variables and the restricted Location API-key secret.
2. Validates generated local asset references and MIME types.
3. Requests a short-lived AWS credential through GitHub OIDC.
4. Uploads and verifies hashed assets in private S3.
5. Publishes `favicon.svg` and `index.html` last.
6. Creates a CloudFront invalidation and waits for completion.
7. Downloads production HTML/assets and verifies status, MIME type, and SHA-256 integrity.

### CI/CD security boundaries

- Third-party actions are commit-SHA pinned.
- The deployment job is the only job granted `id-token: write`.
- Permanent AWS access keys are not used by the workflow.
- The deployment IAM role should trust only the expected repository and branch.
- The role should permit only S3 object operations, reads needed for verification, and CloudFront invalidation/status operations required by the script.
- Vite public variables are not secret values. The browser Location key must be restricted in AWS.
- The deployment script does not delete existing S3 objects and uses asset verification before entrypoint publication.

Current live OIDC trust, IAM role scope, S3 public-access policy, CloudFront origin policy, and CloudFront security headers require manual AWS verification.

## 3. Monitoring architecture

```mermaid
flowchart TB
    subgraph Sources["Observability sources"]
        Lambda["Lambda functions"]
        APIGW["API Gateway"]
        DDB["DynamoDB tables"]
        CF["CloudFront distribution"]
        GHA["GitHub Actions deployment runs"]
    end

    subgraph Observe["Amazon CloudWatch"]
        Metrics["Metrics"]
        Logs["Log groups"]
        Dashboard["SafeRoad-Monitoring-Dashboard"]
        Alarms["CloudWatch alarms"]
    end

    subgraph Notify["Administrator notification boundary"]
        SNS["Amazon SNS topic"]
        Email["Administrator email subscription"]
    end

    Admin["SafeRoad administrators"]

    Lambda -->|"Invocations, errors, duration,<br/>throttles, logs"| Metrics
    APIGW -->|"Requests, 4xx, 5xx, latency,<br/>integration errors"| Metrics
    DDB -->|"Consumed capacity, throttles,<br/>system errors, TTL metrics"| Metrics
    CF -->|"Requests, errors, cache behavior,<br/>traffic metrics"| Metrics

    Lambda -->|"Structured/fixed failure messages;<br/>no auth headers or request bodies"| Logs
    APIGW -->|"Access logs without JWTs or sensitive bodies"| Logs

    Metrics --> Dashboard
    Logs --> Dashboard
    GHA -->|"Deployment outcome from CI/CD system"| Dashboard

    Metrics --> Alarms
    Logs --> Alarms
    Alarms -->|"Alarm state change"| SNS
    SNS -->|"Email subscription"| Email
    Email --> Admin
```

### Monitoring sources

**AWS Lambda** metrics include invocation count, errors, duration, concurrency, and throttles. Lambda log groups provide operational diagnostics. Existing deployment documentation recommends dedicated log groups and fixed/sanitized failure messages rather than authorization headers, request bodies, claims, cursors, or dependency exceptions.

**API Gateway** metrics and access logs provide request volume, 4xx/5xx responses, integration failures, and latency. API access logs must exclude authorization headers, JWT claims, report bodies, profile values, and SOS identifiers.

**DynamoDB** metrics expose throttling, system errors, and capacity signals. The tables use on-demand capacity and have application-level expiry. DynamoDB TTL cleanup is asynchronous, so application expiry remains necessary and TTL deletion is not itself an application success signal.

**CloudFront** metrics provide cache and delivery health. The frontend deployment workflow additionally verifies that production assets return the expected MIME type and SHA-256 content.

**GitHub Actions** reports test, lint, build, deployment, CloudFront invalidation, and production verification outcomes. These workflow results are a deployment health signal but are not AWS application metrics.

### CloudWatch dashboard and alarms

`SafeRoad-Monitoring-Dashboard` was maintainer-confirmed with alarm status and seven metric graphs. The configured alarm names and thresholds are listed in [Monitoring and alarms](MONITORING.md). Relevant monitoring categories include:

- Elevated Lambda error or throttle rates.
- Elevated API Gateway 5xx or integration error rates.
- DynamoDB throttling or system errors.
- CloudFront elevated 5xx or origin error rates.
- Repeated failed frontend deployments or missing production verification.
- Unexpected operational volume or rate-limit saturation.

The repository does not include alarm provisioning or notification-runbook templates. Alarm-triggered email delivery and escalation procedures remain untested and should not be assumed from dashboard or SNS test configuration.

### SNS and administrator email

Amazon SNS can receive alarm state-change notifications and deliver them to the confirmed administrator email subscription. The maintainer confirmed the topic, subscription status, and SNS test email. The email recipient and account identifiers are not recorded here, and alarm-triggered delivery remains untested.

The repository does not contain an SNS, dashboard or alarm provisioning template. The maintainer-confirmed live configuration is documented in [Monitoring and alarms](MONITORING.md). Alarm-triggered email delivery has not been tested.

## Security boundaries

1. **Browser boundary:** Public frontend, public Vite configuration, Cognito public app client, Location API key, browser GPS, and external SMS/WhatsApp apps.
2. **Content delivery boundary:** CloudFront and private S3 origin.
3. **Identity boundary:** Cognito access tokens, JWT issuer/app-client validation, and Cognito Admins group membership.
4. **API boundary:** API Gateway JWT authorization, route-level access, CORS, Lambda invocation policy, and stage routing.
5. **Compute boundary:** Dedicated Lambda functions and least-privilege execution roles.
6. **Data boundary:** Account-partitioned DynamoDB records, server-derived subjects, admin-only moderation, projected fields, and TTL filtering.
7. **External messaging boundary:** Manual user confirmation and external messaging composers. SafeRoad cannot observe or guarantee delivery.
8. **Operational boundary:** CloudWatch logs/metrics/alarms, SNS, and administrator email notifications.

## Data flow summary

1. CloudFront serves the React application from private S3.
2. Cognito authenticates the browser and supplies access tokens.
3. API Gateway validates each access token before routing requests.
4. Lambda handlers validate claims and route inputs, derive the account subject, and perform only account-appropriate DynamoDB operations.
5. The Reports table feeds private history, moderation, public maps, analytics, and nearby alert data subject to approval and projection.
6. Profile and notification APIs update account-scoped preferences and history.
7. SOS records contain only masked/simulation metadata and never full emergency-message coordinates or body text.
8. Amazon Location supplies map/place resources directly to the browser.
9. GitHub Actions builds and verifies the frontend, assumes a dedicated AWS role through OIDC, publishes assets, and invalidates CloudFront.
10. CloudWatch should observe AWS service health and trigger SNS administrator email notifications when configured.

## Verification status

| Area | Repository evidence | Live AWS status |
|---|---|---|
| Private S3 frontend and CloudFront distribution | Deployment workflow and README | Deployment run and URL documented; current configuration still requires AWS verification |
| Cognito user pool and app client | Repository configuration and deployment docs | Maintainer-confirmed live flows for some phases; current settings still require verification |
| API Gateway JWT routes | Backend runbooks | Some routes and policies were maintainer-confirmed; all routes should be rechecked |
| DynamoDB tables and indexes | DynamoDB documentation | Tables, keys, TTL, and capacity were manually documented by the maintainer |
| Lambda functions | Backend source and deployment runbooks | The maintainer confirmed the Reports handler was corrected to `reports.handler`; current function state requires verification |
| Private report photos | Photo validation, owner/Admin authorization, private object keys and metadata expiry are covered by source and mocked tests | Upload, retrieval, admin viewing, private storage, unsigned URL denial, cross-account dashboard isolation, simulated non-owner 404 and 30-day lifecycle configuration were maintainer-confirmed. Actual lifecycle expiration and authenticated cross-account API requests are untested |
| GitHub OIDC deployment role | Deployment workflow and README | Trust and least-privilege live scope require manual verification |
| CloudWatch dashboard/alarms/SNS/email | Maintainer-confirmed configuration is documented in [Monitoring and alarms](MONITORING.md); no provisioning templates are stored | Dashboard, SNS subscription and alarm states are confirmed. Alarm-triggered email delivery remains untested |
| Automated emergency dispatch | None; explicitly outside implementation | Not applicable |
