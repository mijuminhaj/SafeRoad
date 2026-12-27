# SafeRoad Phase 12D Report Photos

This release adds at most one optional JPEG or PNG photo to an accident or hazard report. It uses private Amazon S3 for processed image bytes and DynamoDB for photo metadata only.

No live AWS resources are changed by local source or test execution.

## API behavior

`POST /reports` remains an application/json endpoint for compatibility with text-only reports.

An optional photo is a bounded object:

```json
{
  "photo": {
    "data": "<canonical-base64-image-data>"
  }
}
```

Constraints:

- Input JPEG or PNG only.
- The browser accepts files up to 15 MiB and compresses them locally. The decoded API input must be at most 1 MiB.
- API payload must be no larger than 2 MiB.
- The server decodes and re-encodes the image.
- Maximum input dimensions are 4096 by 4096 and 40 megapixels.
- Output is JPEG.
- Output is no larger than 1 MiB.
- EXIF and other metadata are removed.
- One photo can be attached to each report.

Text-only requests remain compatible with the existing 16 KiB JSON limit.

`GET /reports/{reportId}/photo` is authenticated. It returns a short-lived HTTPS presigned GET URL:

```json
{
  "photo": {
    "photoId": "uuid",
    "contentType": "image/jpeg",
    "width": 1600,
    "height": 900,
    "sizeBytes": 123456,
    "uploadedAt": "2026-12-27T00:00:00.000Z",
    "expiresAt": 1796140800,
    "url": "https://...",
    "urlExpiresIn": 300
  }
}
```

The API omits a separate `objectKey` field. The signed URL contains the key and acts as a temporary bearer credential. Do not log URLs or request bodies. Only these accounts can request a link:

- The Cognito subject that owns the report.
- A verified account with the exact `Admins` Cognito group.

Expired photo metadata returns HTTP 410.

## S3 bucket

Create a dedicated bucket in `us-east-1`, for example `saferoad-report-photos-<environment>-<random-suffix>`.

Configure:

- Block Public Access enabled at the bucket and account level.
- Bucket policy with no public Principal or public read action.
- Bucket-owner-enforced object ownership.
- Default AES-256 or KMS encryption.
- CORS limited to the production and approved development origins.
- No CloudFront public origin.
- Server-side encryption in PUT requests.
- Lifecycle expiration of objects 30 days after creation.
- An abandoned-upload prefix or staging lifecycle rule if staged uploads are later introduced.

Object keys are server-generated:

```text
reports/<reportId>/<photoId>.jpg
```

The handler does not accept a key or object name from the browser.

## DynamoDB metadata

The `SafeRoad-Reports` item receives a bounded `photo` map:

```json
{
  "photo": {
    "photoId": "uuid",
    "objectKey": "reports/<reportId>/<photoId>.jpg",
    "contentType": "image/jpeg",
    "width": 1600,
    "height": 900,
    "sizeBytes": 123456,
    "uploadedAt": "2026-12-27T00:00:00.000Z",
    "expiresAt": 1796140800
  }
}
```

`expiresAt` is a 30-day Unix timestamp in seconds. Retrieval checks it independently of S3 lifecycle expiration.

Do not store image bytes, original filenames, EXIF metadata, browser paths or permanent URLs in DynamoDB.

## Lambda environment

Use the existing Reports Lambda with the `reports.handler` handler. It serves the report submission, owner history, and photo retrieval routes.

Add:

| Variable | Value |
| --- | --- |
| `AWS_REGION` | `us-east-1` supplied by Lambda |
| `REPORTS_TABLE` | `SafeRoad-Reports` |
| `COGNITO_USER_POOL_ID` | Existing regional SafeRoad pool |
| `COGNITO_APP_CLIENT_ID` | Existing public SafeRoad app client |
| `REPORT_PHOTOS_BUCKET` | Dedicated private bucket name |

The package requires locked production dependencies for S3, presigning and Sharp.

## Least-privilege IAM

The Reports Lambda's dedicated role needs only the following data actions:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PrivateReportPhotoObjects",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::<photo-bucket>/reports/*"
    },
    {
      "Sid": "ReadAndWriteReportOwnership",
      "Effect": "Allow",
      "Action": [
        "dynamodb:PutItem",
        "dynamodb:GetItem"
      ],
      "Resource": "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports"
    },
    {
      "Sid": "ReadReportHistory",
      "Effect": "Allow",
      "Action": "dynamodb:Query",
      "Resource": [
        "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports",
        "arn:aws:dynamodb:us-east-1:<account-id>:table/SafeRoad-Reports/index/UserCreatedAtIndex"
      ]
    },
    {
      "Sid": "PhotoLambdaLogs",
      "Effect": "Allow",
      "Action": [
        "logs:CreateLogStream",
        "logs:PutLogEvents"
      ],
      "Resource": "arn:aws:logs:us-east-1:<account-id>:log-group:/aws/lambda/<reports-function-name>:log-stream:*"
    }
  ]
}
```

Do not grant `s3:ListBucket`, wildcard object access, public bucket policy permission, `iam:*`, or CloudFront-origin administration to the Lambda role.
`s3:GetObject` authorizes the handler's `HeadObject` check; IAM has no separate `s3:HeadObject` action.

If a KMS key is used for S3 encryption, add narrow `kms:Encrypt`, `kms:Decrypt`, and `kms:GenerateDataKey` permissions for that key only.

## API Gateway

Attach these routes to the Reports Lambda with payload format 2.0:

- `POST /reports`
- `GET /reports/me`
- `GET /reports/{reportId}/photo`

Require the existing Cognito JWT authorizer on all routes. Configure:

- Identity source: `$request.header.Authorization`
- Issuer: existing SafeRoad Cognito issuer
- App client audience: existing public app client ID
- CORS: approved frontend origins only
- Allowed methods: `GET`, `POST`, `OPTIONS`
- Allowed headers: `Authorization`, `Content-Type`, `Accept`

Restrict the Lambda resource policy to the exact API account and source ARNs:

```text
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/POST/reports
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/reports/me
arn:aws:execute-api:us-east-1:<account-id>:<api-id>/<stage>/GET/reports/{reportId}/photo
```

Use the actual stage name, including `$default` where applicable.

## Deployment sequence

1. Create the private S3 bucket and 30-day lifecycle rule.
2. Confirm public access block, ownership, encryption and CORS.
3. Confirm no public bucket policy or CloudFront public origin exists.
4. Update the dedicated Lambda execution role with the policy above.
5. Set `REPORT_PHOTOS_BUCKET` on the Reports Lambda.
6. Package and upload a separate Reports Lambda ZIP only after reviewing it for secrets and unrelated source.
7. Add `GET /reports/{reportId}/photo` to API Gateway while preserving `POST /reports` and `GET /reports/me`.
8. Configure CORS and route-specific authorizer settings.
9. Update the Lambda resource policy for the exact route ARN.
10. Deploy the frontend after API verification.
11. Test with synthetic JPEG and PNG files using isolated owner and Admin accounts.

Keep function URLs disabled and direct invocation restricted.

## Verification checklist for future deployments

Verify:

- Text-only reports still create successfully.
- JPEG and PNG submissions create processed JPEG objects.
- Output object size is at most 1 MiB.
- EXIF metadata is absent.
- DynamoDB stores metadata but not image bytes or object keys in public/map responses.
- Owner retrieval succeeds.
- A different regular account receives HTTP 404.
- An Admin receives a short-lived view URL.
- Expired metadata returns HTTP 410.
- On DynamoDB write failure, the handler attempts to delete the uploaded object. If cleanup fails, the lifecycle rule provides a fallback.
- S3 lifecycle expires objects after 30 days.
- Public bucket access is denied.

The repository test suite uses mocks and does not contact live S3 or DynamoDB.

## Maintainer-confirmed verification

The maintainer confirmed successful production deployments of the frontend and both Lambdas.

| Component | Production result |
| --- | --- |
| Reports | Corrected handler `reports.handler` serves submissions, history and authenticated photo retrieval. |
| AdminReports | Corrected handler `admin-reports.handler` requests `photo` from the status index. The Admin IAM statement `QueryModerationIndex` permits that attribute. The HTTP 500 was resolved and the pending queue returned HTTP 200 with photo metadata. |
| Admin Dashboard | Commit `75029bc` fixed the parser to retain `photoId`, `contentType`, `width`, `height`, `sizeBytes`, `uploadedAt` and `expiresAt`. The viewer can now request a photo without an `objectKey` in the list response. |

All 147 automated tests passed, including two regression tests for photo parsing. A real API 5xx alarm also triggered a confirmed [SNS email](../docs/MONITORING.md#phase-12d-production-incident).

The maintainer confirmed these production checks and cleanup results.

- Accident and hazard photo uploads.
- Photo retrieval by the report owner and photo viewing by an administrator.
- Private S3 storage. An unsigned S3 object URL returned **Access Denied**.
- Cross-account dashboard isolation.
- A simulated non-owner Lambda photo request returned HTTP 404.
- A 30-day S3 photo lifecycle rule was configured.
- Three controlled test reports and their associated S3 photos were removed. The existing approved report was preserved.

These observations are maintainer-confirmed and were not independently repeated for this documentation update. They do not establish every live AWS property. In particular:

- Actual S3 lifecycle expiration after 30 days has not been observed. Manual cleanup does not verify automatic expiration.
- Authenticated cross-account requests against the live photo API have not been tested. The cross-account dashboard check and simulated non-owner Lambda invocation do not replace that test.
- Local automated tests mock AWS dependencies and do not verify bucket policy, lifecycle execution, IAM behavior, API Gateway authorizers, or live account isolation.

The API checks `expiresAt` before issuing a URL, even if S3 lifecycle deletion has not yet run. A returned URL lasts no longer than five minutes or the remaining metadata-retention time, whichever is shorter.
