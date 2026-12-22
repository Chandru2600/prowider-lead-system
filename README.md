# Prowider — Lead Generation & Automatic Distribution System

A production-quality Next.js App Router + PostgreSQL + Prisma application that accepts customer service enquiries, enforces database-level duplicate protection, distributes every lead to **exactly three eligible providers** with strict mandatory & fair round-robin rules under high concurrency, streams live updates via **Server-Sent Events (SSE)**, and handles **HMAC-SHA256 signed, idempotent payment webhooks**.

## Stack

- **Framework:** Next.js 15 (App Router, TypeScript, React 19)
- **Database:** PostgreSQL (Neon free tier recommended) + Prisma ORM 6
- **Validation:** Zod (client + server)
- **Real-Time Updates:** Server-Sent Events (`/api/events`) backed by a PostgreSQL version fingerprint + automatic 5s polling fallback
- **Security:** HMAC-SHA256 (`x-webhook-signature`) with `crypto.timingSafeEqual`, `TEST_TOOLS_PASSWORD` session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in prod)
- **Styling:** Tailwind CSS v4 + `lucide-react`
- **Testing:** Vitest against real PostgreSQL

---

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Landing overview, live database metrics, persisted allocation rules table |
| `/request-service` | Public enquiry form (Name, 10-digit Mobile, City, Service Type, Description) with Zod validation |
| `/dashboard` | All 8 providers: quota, leads received, remaining quota, lifetime count, search, service filter, pagination, live SSE updates |
| `/test-tools` | Password-protected admin panel: 1/10/20 simultaneous lead bursts, payment webhook simulation, duplicate/invalid signature tests, provider toggle, pending queue & retries |

---

## Local Setup

### 1. Prerequisites
- Node.js 20+ (tested on v22)
- PostgreSQL 14+ (local PostgreSQL or a free [Neon](https://neon.tech) database)

### 2. Install dependencies
```bash
npm install
```

### 3. Configure environment
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Pooled PostgreSQL URL (Neon `-pooler` URL for Vercel serverless runtime) |
| `DIRECT_URL` | Yes | Direct non-pooled PostgreSQL URL (used by Prisma migrations) |
| `WEBHOOK_SECRET` | Yes | Shared secret used for HMAC-SHA256 verification of `x-webhook-signature` |
| `TEST_TOOLS_PASSWORD` | Yes | Admin password protecting `/test-tools` and `/api/test/*` |
| `SESSION_SECRET` | Recommended | Signing secret for the `/test-tools` `HttpOnly` session cookie |
| `NOTIFICATION_FAILURE_RATE` | No | Optional `0.0`–`1.0` failure rate for simulating transient email failures |
| `NEXT_PUBLIC_APP_URL` | No | Public deployment URL |

### 4. Push schema / run migrations & seed
```bash
npm run db:generate
npx prisma db push      # or: npx prisma migrate deploy
npm run db:seed
```
`prisma/seed.ts` is **idempotent**: running it repeatedly keeps existing `AllocationCursor.lastIndex` values intact so rotation state persists across restarts.

### 5. Run the app
```bash
npm run dev
```
Open `http://localhost:3000`.

### 6. Run automated tests
```bash
npm test
```

---

## Database Design

```mermaid
erDiagram
  Service ||--o{ ProviderService : offers
  Provider ||--o{ ProviderService : provides
  Service ||--|| AllocationCursor : tracks
  Service ||--o{ Lead : categorizes
  Lead ||--o{ LeadAssignment : routed_to
  Provider ||--o{ LeadAssignment : receives
  Lead ||--o{ Notification : triggers
  Provider ||--o{ Notification : notified_via
  Provider ||--o{ Payment : submits
  Payment ||--o{ PaymentEvent : records
```

| Table | Responsibility | Key Constraints / Indexes |
| --- | --- | --- |
| `Service` | Stores Service 1, 2, 3 | `code @unique`, `name @unique` |
| `Provider` | Stores Providers 1–8, active flag, subscription status, `monthlyQuota` (10), `leadsReceived` | `code @unique`, `email @unique`, `@@index([active, subscriptionStatus])` |
| `ProviderService` | Maps providers to services and stores `isMandatory` rule in DB | `@@unique([providerId, serviceId])`, `@@index([serviceId, isMandatory])` |
| `AllocationCursor` | Persists round-robin `poolProviderCodes` and `lastIndex` per service | `serviceId @unique` |
| `Lead` | Customer enquiries with `LeadStatus` (`ALLOCATED` / `PENDING_ALLOCATION`) and `pendingReason` | **`@@unique([mobile, serviceId])`**, `@@index([serviceId, createdAt])`, `@@index([status, createdAt])` |
| `LeadAssignment` | Join table binding each lead to its 3 assigned providers | **`@@unique([leadId, providerId])`**, `@@index([providerId, assignedAt])` |
| `Notification` | Tracks simulated email delivery (`PENDING` / `SENT` / `FAILED`), attempts, `lastError` | `@@unique([leadId, providerId, channel])`, `@@index([status, createdAt])` |
| `Payment` | Tracks subscription renewal payments (`PENDING` / `SUCCESS` / `FAILED`) | `@@index([providerId, status])` |
| `PaymentEvent` | Domain payment event ledger (idempotency guard) | **`eventId @unique`** |
| `WebhookEvent` | Full webhook audit log including rejected signatures (`eventId` nullable on invalid sig) | **`eventId @unique`**, `@@index([rawEventId])`, `@@index([processingStatus, receivedAt])` |

Enums: `LeadStatus`, `PaymentStatus`, `SubscriptionStatus`, `NotificationStatus`, `WebhookProcessingStatus`.

---

## Lead Distribution Rules

Every lead must be assigned to **exactly 3 distinct active providers** with `subscriptionStatus = ACTIVE` and `leadsReceived < monthlyQuota`:

| Service | Mandatory Provider(s) | Remaining Pool (Fair Round-Robin) |
| --- | --- | --- |
| **Service 1** | Provider 1 | Pick 2 from Providers 2, 3, 4 |
| **Service 2** | Provider 5 | Pick 2 from Providers 6, 7, 8 |
| **Service 3** | Providers 1 & 4 | Pick 1 from Providers 2, 3, 5, 6, 7, 8 |

- Optional pool selection starts at `(AllocationCursor.lastIndex + 1) % pool.length` and advances cleanly past ineligible providers.
- `AllocationCursor.lastIndex` is stored in PostgreSQL and updated inside the **same transaction** as the assignments.
- If a mandatory provider is inactive or quota-exhausted, or fewer than 3 eligible providers remain, the system **never violates rules**: it saves the lead as `PENDING_ALLOCATION` with a human-readable `pendingReason`, zero assignments, and zero cursor/quota changes. Once quota/status is restored, `/api/test/retry-allocations` allocates it atomically.

---

## Concurrency & Reliability

1. **Single Serializable Transaction:** Lead creation, eligibility checks, quota increment, `LeadAssignment` inserts, `Notification` creation, `AllocationCursor` update, and `Lead.status` update execute inside a single `prisma.$transaction(..., { isolationLevel: "Serializable" })`.
2. **Transaction-Scoped Advisory Lock:** `pg_advisory_xact_lock(hashtext('prowider_allocation_lock'))` serializes concurrent writers cleanly (safe with Neon PgBouncer transaction pooling), eliminating deadlocks across shared providers and preventing cascading serialization storms during 20-lead bursts.
3. **Retry with Exponential Backoff:** `withSerializableRetry` retries up to 3 times on `P2034` / SQLSTATE `40001` / `40P01` with jittered backoff.
4. **Atomic Conditional Quota Check-and-Increment:** Every provider quota increment executes `updateMany({ where: { id, active: true, subscriptionStatus: 'ACTIVE', leadsReceived: { lt: monthlyQuota } }, data: { leadsReceived: { increment: 1 } } })` and verifies `count === 1`; otherwise the entire transaction rolls back.
5. **Database Unique Constraints:** `Lead(mobile, serviceId)` catches simultaneous duplicates cleanly (`P2002` → HTTP `409 Conflict`). `LeadAssignment(leadId, providerId)` guarantees zero duplicate assignments. `Notification(leadId, providerId, channel)` guarantees idempotent retries.
6. **Non-Blocking Notifications:** Simulated email delivery runs *outside* the allocation transaction. Failures mark `Notification.status = FAILED` with `lastError` while preserving the lead and assignments. Retrying only resends notifications—never duplicating assignments.

---

## Webhook Security & Idempotency

- `POST /api/subscribe` **only** creates a `PENDING` payment record. Subscription status and quota never change from frontend actions.
- `POST /api/webhook/payment-success` and `POST /api/webhook/payment-failure` read the raw request body and validate `x-webhook-signature` (hex HMAC-SHA256 using `WEBHOOK_SECRET`) with `crypto.timingSafeEqual`.
- Invalid signatures return `401 Unauthorized` and log a `WebhookEvent` with `signatureValid = false` and `eventId = null` (so attackers cannot poison a future legitimate `eventId`).
- Valid events execute inside the same locked Serializable transaction, enforcing `WebhookEvent.eventId @unique` and `PaymentEvent.eventId @unique`. Duplicate webhook deliveries (sequential or simultaneous) return `200 OK` with `{ status: "already-processed", duplicate: true }` and **never reset quota twice**.
- A second distinct `eventId` targeting an already-`SUCCESS` payment is also safely ignored without double-resetting quota.
- Failed payments mark `Payment.status = FAILED`, record event history, and leave provider subscription and quota untouched (and never regress an already-`SUCCESS` payment).

---

## API Documentation

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/leads` | Public | Validate, save, and allocate a lead (`201`, `400`, `404`, `409` duplicate) |
| `GET` | `/api/providers` | Public | List all 3 services, allocation rules, cursors, and 8 providers |
| `GET` | `/api/dashboard` | Public | Dashboard feed (`?search=&service=&page=1&pageSize=5`) |
| `GET` | `/api/events` | Public | SSE stream (`connected`, `update`, `reconnect` events) backed by DB version check |
| `POST` | `/api/subscribe` | Public | Create a `PENDING` payment record `{ providerId }` |
| `POST` | `/api/webhook/payment-success` | HMAC header | Verify signature, idempotently activate subscription & reset quota to 10 |
| `POST` | `/api/webhook/payment-failure` | HMAC header | Verify signature, idempotently mark payment `FAILED` without activation |
| `GET/POST/DELETE` | `/api/test/auth` | Cookie / password | Session check, login (`TEST_TOOLS_PASSWORD`), logout |
| `POST` | `/api/test/generate-leads` | Admin cookie | Fire 1–20 simultaneous leads (`MIXED` or single service) |
| `POST` | `/api/test/simulate-webhook` | Admin cookie | Server-signed webhook tests (`payment_success`, `payment_failure`, `duplicate_webhook`, `invalid_signature`) |
| `POST` | `/api/test/retry-allocations` | Admin cookie | Retry all `PENDING_ALLOCATION` leads atomically |
| `POST` | `/api/test/retry-notifications` | Admin cookie | Retry all `FAILED`/`PENDING` notifications without duplicating assignments |
| `GET` | `/api/test/pending` | Admin cookie | Inspect pending leads, failed notifications, quotas, cursors, payments, webhooks |
| `POST` | `/api/test/toggle-provider` | Admin cookie | Toggle a provider's `active` flag for testing inactive rules |

---

## Deployment (Neon + Vercel)

1. Create a free PostgreSQL project on [Neon](https://neon.tech). Copy both the **pooled** connection string (`DATABASE_URL`) and **direct** connection string (`DIRECT_URL`).
2. Push this repository to GitHub (`.gitignore` excludes `.env`, `node_modules`, `.next`, and `*.docx`).
3. Import the repo into [Vercel](https://vercel.com) and configure environment variables:
   - `DATABASE_URL`, `DIRECT_URL`, `WEBHOOK_SECRET`, `TEST_TOOLS_PASSWORD`, `SESSION_SECRET`, `NOTIFICATION_FAILURE_RATE="0"`.
4. Run migrations & seed against Neon once:
   ```bash
   npx prisma migrate deploy   # or npx prisma db push
   npm run db:seed
   ```
5. Verify the live URL:
   - Open `/dashboard` in Tab 1 and `/request-service` in Tab 2, submit a lead, confirm live update without refresh.
   - Sign in to `/test-tools`, run a 20-lead burst, test payment webhooks (success, duplicate, failed, invalid signature), verify pending allocations & retries.

---

## Test Results

Vitest suite (`tests/prowider.test.ts`) covers:
1. Duplicate `mobile + service` rejection (including simultaneous race) & different-service allowance
2. Mandatory providers & exactly 3 distinct providers for Services 1, 2, and 3
3. Persistent round-robin fairness over 30 leads per service
4. Quota cap of 10, `PENDING_ALLOCATION` with reason on quota full & inactive mandatory provider, plus retry recovery
5. 20 simultaneous leads: zero duplicates, zero quota overflow, zero partial allocations
6. Webhook HMAC validation (`401`), idempotent duplicate rejection (including concurrent duplicates), non-poisonable invalid signature handling, and failed payment safety
7. Real-time SSE `connected` + `update` event streaming & notification failure retry without duplicate assignments

_Run `npm test` against a PostgreSQL instance to reproduce._
