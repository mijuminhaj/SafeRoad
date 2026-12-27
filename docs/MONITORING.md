# SafeRoad Monitoring

This runbook describes the maintainer-confirmed SafeRoad monitoring configuration in `us-east-1` and distinguishes confirmed checks from operations that remain outstanding.

## Architecture

See the [SafeRoad architecture](ARCHITECTURE.md) for the monitoring Mermaid diagram, data flow and security boundaries.

## SNS alert channel

The maintainer-confirmed SNS configuration is:

| Resource | Configuration |
| --- | --- |
| SNS topic | `SafeRoad-Monitoring-Alerts` |
| Subscription | Administrator email subscription |
| Subscription status | Confirmed |
| Confirmation test | An SNS test email was received |

No email address or account information is recorded in this repository.

The subscription test and the production alarm delivery were verified separately.

## CloudWatch alarms

The following alarms were configured and manually checked with actions enabled:

| Alarm | Metric behavior | Threshold |
| --- | --- | --- |
| `SafeRoad-API-5xx-Alarm` | API Gateway 5xx errors | Greater than or equal to 1 API Gateway 5xx error within 5 minutes |
| `SafeRoad-Reports-Lambda-Errors` | Reports Lambda errors | Greater than or equal to 1 Lambda error within 5 minutes |
| `SafeRoad-CloudFront-5xx-Alarm` | CloudFront 5xx error rate | Greater than or equal to 5% within 5 minutes |

During the initial configuration check, all three alarms showed `OK` and that alarm actions were enabled.

## Phase 12D production incident

The maintainer confirmed that a real API Gateway 5xx event triggered `SafeRoad-API-5xx-Alarm`. CloudWatch notified `SafeRoad-Monitoring-Alerts` and the administrator received the SNS email.

The Admin Reports HTTP 500 was resolved. The deployed AdminReports handler projects `photo`, and the role's `QueryModerationIndex` statement permits that attribute. The maintainer verified HTTP 200 with photo metadata for `GET /admin/reports?status=PENDING`.

An HTTP 200 alone did not prove the dashboard displayed photos. Frontend commit `75029bc` restored the metadata discarded by the queue parser. Production owner and administrator viewing then passed. See the [photo verification record](../backend/REPORT-PHOTOS.md#maintainer-confirmed-verification).

## CloudWatch dashboard

The `SafeRoad-Monitoring-Dashboard` dashboard was manually confirmed. It contains alarm status and seven metric graphs.

Six graphs displayed historical AWS metric data. The DynamoDB throttling graph showed no data during the verification period. No-data does not prove that DynamoDB was never throttled outside the displayed period.

The dashboard should be reviewed for:

- API Gateway request and 5xx trends.
- Reports Lambda invocation, error and duration trends.
- CloudFront request and 5xx trends.
- DynamoDB consumed capacity, latency or throttling trends.
- Alarm status.

## Operational monitoring scope

CloudWatch provides AWS metrics and log observations for API Gateway, Lambda, DynamoDB and CloudFront. GitHub Actions deployment runs provide a separate CI/CD verification signal, including tests, lint, build, asset integrity and CloudFront invalidation.

Application logs must not contain Cognito authorization headers, JWT claims, report bodies, profile values, SOS request IDs or full emergency contact numbers. API Gateway access logs and Lambda log groups should be reviewed for sensitive-field exposure and appropriate retention.

## Alarm response

When an alarm enters `ALARM`:

1. Confirm that the alarm state is current and review the relevant five-minute metric.
2. For API Gateway 5xx, inspect API routes, JWT authorizer behavior and Lambda integration errors.
3. For Reports Lambda errors, inspect sanitized CloudWatch function logs and recent deployments.
4. For CloudFront 5xx, inspect origin health, CloudFront distribution configuration and recent frontend publication state.
5. Check related service dashboards and logs before changing AWS resources.
6. Record remediation, acknowledge the alert, and verify that the alarm returns to `OK`.

Do not repeat or expand an alarm test against production unless the change is explicitly authorized.

## Maintainer-confirmed verification

The following items are confirmed:

- SNS topic `SafeRoad-Monitoring-Alerts` exists in `us-east-1`.
- Email subscription is confirmed.
- A test SNS email was received.
- `SafeRoad-API-5xx-Alarm` uses a threshold of at least 1 API Gateway 5xx within 5 minutes.
- `SafeRoad-Reports-Lambda-Errors` uses a threshold of at least 1 Lambda error within 5 minutes.
- `SafeRoad-CloudFront-5xx-Alarm` uses a threshold of at least 5% CloudFront 5xx errors within 5 minutes.
- All three alarms showed `OK` with actions enabled at the initial check.
- A subsequent API 5xx alarm triggered a confirmed SNS email.
- `SafeRoad-Monitoring-Dashboard` showed alarm status and seven graphs.
- Six graphs had historical AWS data.
- DynamoDB throttling displayed no data.

## Outstanding verification

The following remain unverified or require periodic review:

- Email delivery from the Reports Lambda and CloudFront alarms.
- Notification behavior after a timeout or with multiple simultaneous alarms.
- Subscription behavior after email provider or AWS SNS changes.
- Log retention, redaction and access controls.
- Dashboard coverage for every active Lambda and API route.
- DynamoDB throttling under actual load.
- CloudFront origin and security-header configuration.
- API Gateway route authorizers, CORS and direct invocation restrictions.
- Lambda execution-role least privilege against live AWS resources.
- Email delivery recovery and escalation procedures.

## SOS monitoring boundary

SOS simulation history is private and practice-oriented. The AWS Lambda records only UUID, masked-contact, simulation and expiry metadata. It does not send messages or dispatch emergency assistance.

SMS and WhatsApp support are browser-level draft workflows:

- The user selects a channel.
- Optional one-time GPS is included only if explicitly chosen.
- The external messaging composer is opened only after review and confirmation.
- SafeRoad cannot send the message or verify delivery.
- SMS and WhatsApp compatibility is not guaranteed across devices.

The maintainer confirmed WhatsApp location testing on an iPhone. Physical-device SMS compatibility and WhatsApp compatibility on other devices remain unverified. Live AWS verification for direct cross-account access, duplicate replay and TTL deletion also remains outstanding.
