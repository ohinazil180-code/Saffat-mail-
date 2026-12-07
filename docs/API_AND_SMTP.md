# SaffatMail API & SMTP Documentation

## REST API (`/v1`)

Base URL: `https://api.your-domain.example/v1`

Authentication:
```http
Authorization: Bearer sm_live_YOUR_PROJECT_API_KEY
Content-Type: application/json
```

### `POST /v1/emails/send`
Include an optional `Idempotency-Key` header so client retries never reserve quota twice or create duplicate emails.

Request:
```json
{
  "from": "SaffatMail <verified@your-domain.example>",
  "to": ["recipient@example.net"],
  "subject": "Welcome",
  "html": "<h1>Welcome!</h1>",
  "text": "Welcome!"
}
```

Response (`202 Accepted`):
```json
{
  "success": true,
  "data": {
    "email_id": "email_a1b2c3",
    "status": "queued"
  }
}
```

> **Delivery Semantics:** `queued` means accepted by the SaffatMail queue, **not** delivered. `accepted` means the upstream provider accepted handoff, **not** proof of inbox placement.

### Additional Endpoints
- `GET /v1/emails?search=&status=&limit=25&offset=0` — Search & paginate project email logs
- `GET /v1/emails/:id` — Inspect message metadata & lifecycle events
- `POST /v1/emails/:id/retry` — Retry eligible `failed`, `deferred`, or `bounced` emails
- `GET /v1/usage` — Current daily/monthly project usage and UTC reset timestamps
- `GET /v1/domains` — List project sender domains & verification status

### Standard Error Shape
```json
{
  "success": false,
  "error": {
    "code": "DAILY_QUOTA_EXCEEDED",
    "message": "Daily project sending quota (250) has been reached.",
    "request_id": "req_9f8e7d"
  }
}
```

## Authenticated SMTP Gateway

- **Ports**: `587` (STARTTLS) or `465` (SMTPS) in production; `2587` default local test port.
- **Auth**: Mandatory `PLAIN`/`LOGIN` authentication using project-scoped SMTP username (`sm_smtp_...`) and secret. Anonymous connections are rejected (`530`/`535`).
- **Sender Verification**: `MAIL FROM` domain must belong to a `VERIFIED` domain on the authenticated credential's project (`550` on unverified/spoofing attempts).
