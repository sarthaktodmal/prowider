# Prowider

Lead generation and automatic distribution app built with Next.js (App Router) and MongoDB.

## Pages

- `/request-service` - public customer enquiry form
- `/dashboard` - all 8 providers with quota stats, search, service filter, pagination, and live updates (SSE with polling fallback)
- `/test-tools` - password-protected panel for testing simultaneous leads, duplicates, payment webhooks, pending allocations, and notification retries

## Setup

1. Install packages:

```bash
npm install
```

2. Create `.env.local` from `.env.example`:

```env
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=prowider
WEBHOOK_SECRET=your-webhook-secret
TEST_TOOLS_PASSWORD=your-test-tools-password
SESSION_SECRET=your-session-secret
```

MongoDB Atlas free tier (M0) works out of the box since it is a replica set and supports transactions. In Atlas, create a database user under **Database Access** and add your IP (or `0.0.0.0/0` for Vercel/Render) under **Network Access**.

3. Create collections, indexes, and seed the 3 services, 8 providers, and distribution rules:

```bash
npm run db:setup
```

Running it again is safe and keeps existing leads, quotas, and rotation cursors.

4. Run locally:

```bash
npm run dev
```

Open `http://localhost:3000`.

## Deployment

Deploy to Vercel (or Render/Railway), set the same env vars (`MONGODB_URI`, `MONGODB_DB_NAME`, `WEBHOOK_SECRET`, `TEST_TOOLS_PASSWORD`, `SESSION_SECRET`), allow the host IP in MongoDB Atlas Network Access, and run `npm run db:setup` once against the production URI.

Check `GET /api/health` to confirm DB connectivity.

## Database Design

Collections created by `scripts/db-setup.mjs`:

- `services`: 3 services (`service_1`, `service_2`, `service_3`), unique `code`.
- `providers`: 8 providers with `serviceIds`, `isActive`, `subscriptionStatus`, `monthlyQuota` (10), `usedQuota`. Validator enforces `0 <= usedQuota <= monthlyQuota`.
- `distribution_rules`: mandatory providers, rotation pool, pick count, and `rotationCursor` per service. Saved in DB so restarts keep rotation state.
- `leads`: enquiries with unique index `{ mobileNumber: 1, serviceId: 1 }`, `allocationStatus`, and `pendingReason`.
- `lead_assignments`: unique index `{ leadId: 1, providerId: 1 }`.
- `notifications`: one doc per assignment (unique `leadAssignmentId`) with `status`, `attemptCount`, and `lastError`.
- `payments`: pending/succeeded/failed subscription orders with unique `orderId` and `quotaResetApplied`.
- `processed_webhook_events`: stores processed `eventId` as `_id` to block duplicate webhook events.
- `payment_events`: history of all webhook attempts including invalid signatures and duplicates.
- `counters`: numeric IDs for leads, assignments, notifications, payments, and events.
- `app_state`: single doc holding `eventVersion` so SSE detects updates across server instances.

## Lead Distribution & Concurrency

- Mobile numbers are normalized to 10 digits.
- Unique index `{ mobileNumber: 1, serviceId: 1 }` blocks duplicates even on simultaneous requests (`11000` -> `409`).
- Allocation runs inside a MongoDB transaction (`snapshot` read concern, `majority` write concern) in `src/lib/distribution.ts`.
- IDs are fetched before the transaction so concurrent requests don't fight over counter docs.
- Updating `updatedAt` on the service's `distribution_rules` doc serializes `rotationCursor` updates for that service.
- Provider quota updates check `isActive: true` and `usedQuota < monthlyQuota` atomically.
- If a mandatory provider is inactive/exhausted or there aren't enough pool providers, the lead is saved as `pending_allocation` with `pendingReason` and no partial assignments.
- Emails run after the transaction commits. If an email fails, the lead and assignments stay saved, and retrying updates only the existing notification doc.

## Webhook Security

- `POST /api/subscribe` only creates a `pending` payment order.
- `POST /api/webhook/payment-success` verifies the `x-webhook-signature` header (HMAC-SHA256 hex of raw body with `WEBHOOK_SECRET`, compared via `crypto.timingSafeEqual`). Invalid signatures return `401` and are logged without inserting into `processed_webhook_events`.
- Duplicate `eventId` hits `_id` collision in `processed_webhook_events`, logs as `duplicate`, and returns `409` without resetting quota.
- `quotaResetApplied` on the payment doc also blocks resetting quota twice under a different `eventId` for the same order.
- Failed payments (`payment.failed`) do not activate the subscription or reset quota.
- `/test-tools` routes require an `HttpOnly` signed session cookie checked against `TEST_TOOLS_PASSWORD`.

## API Routes

- `GET /api/health` - DB ping
- `GET /api/services` - list services
- `POST /api/leads` - submit and distribute an enquiry (`201` / `400` / `409`)
- `GET /api/dashboard` - all 8 providers and paginated leads (`search`, `service`, `limit`, `pages`)
- `GET /api/events` - SSE stream for live updates
- `POST /api/subscribe` - create pending payment `{ providerId }`
- `POST /api/webhook/payment-success` - signed webhook (`{ eventId, orderId, eventType }`)
- `POST /api/test-tools/login` - login with `{ password }`
- `POST /api/test-tools/logout` - clear session cookie
- `GET /api/test-tools/status` - quotas, pending leads, failed notifications, payment event log
- `POST /api/test-tools/generate-lead` - create lead with optional `simulateEmailFailure: true`
- `POST /api/test-tools/simulate-payment` - `success` | `failed` | `duplicate` | `invalid_signature`
- `PATCH /api/test-tools/providers/:id` - toggle `{ isActive }`
- `POST /api/test-tools/retry-pending` - retry pending lead allocations
- `POST /api/test-tools/retry-notifications` - retry one (`{ notificationId }`) or all failed notifications

## Tests

```bash
npm run test:unit
```
