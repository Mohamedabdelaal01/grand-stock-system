# Progress

## Done
- **P1–P2** Scaffold, schema with triggers and views, domain services, first integration tests,
  unit tests, durability trigger tests, migration linter.
- **P3–P5** Auth, server actions, storage, realtime, core screens (stock, contract wizard,
  contracts, inbox, production, factory).
- **P6–P8** Warehouse home, scan delivery, units + QR redirect, transfers, counts, labels,
  opening balance, catalog editor, notifications.
- **P10** CEO dashboard with drill-downs, reports per role, full Excel export, audit viewer.
- **P11** Encrypted off-site backup with restore test and integrity check, restore tool,
  backups page, health/backups and v1 APIs, admin screens, Excel import/export,
  housekeeping job, `db:deploy` with pre-deploy backup, env check at boot.
- **Demo data** through domain services: 18 users, 12 models / 25 variants, ~392 units,
  25 contracts in every state, production, transfers, an approved count.
- **P12 QA** 44 screenshots (22 pages × mobile/desktop) with no HTTP, page or console errors.
- **Tests** 587 unit + integration tests green; /domain coverage 86% statements, 92% lines.
  Durability: backup → decrypt → restore cycle, truncated dump detection, PDF mirror
  checksum, integrity tamper, failure alerts + banner + webhook, heartbeat, db:deploy guard,
  retention. Mobile E2E (Pixel 7) for the four workflows, green three runs in a row.
- **Delivery** Dockerfile, docker-compose (app) and docker-compose.test (DB), CI
  (typecheck, lint, migration lint, tests + coverage, E2E, image build), .env.example,
  README (Arabic, owner-facing), RESTORE.md (three cases), CLAUDE.md, DECISIONS.md.

## Fixed along the way
- Add-to-contract button had a hidden label overriding its spoken name.
- Labels for a fully received production request were lost on refresh; now kept on the page.
- Dashboard query now refuses non-CEO/ADMIN callers itself.

## Next
- Owner: set up Railway per README, create the off-site
  bucket + age key, run the first restore drill.
- The Docker image is built in CI (the build sandbox could not pull base images).

## Follow-up 01

### A — change notice between review and submit
- The review step listens to SSE stock/hold events for the pieces on screen and re-runs the
  read-only check; changed rows show "اتغيّرت دلوقتي". Typed data stays.
- Submit sends a snapshot of "موجود" per line/piece; the server holds as before and returns
  `pieces` and `changes` (TAKEN / BECAME_AVAILABLE). A change screen needs "تمام"; with no
  change the old confirmation is shown. Who took a piece is never revealed.
- Fixed: the live context handed out a new `subscribe` on every render, which dropped
  pending listeners on each refresh; it is stable now.
- Tests: 3 integration (TAKEN with no double booking, BECAME_AVAILABLE reserved by a branch
  manager, no-change), E2E with three sessions.

### B — rejecting defective pieces at production receipt
- Migration `20261213191243_production_rejections` (additive): enums `AttachmentKind`,
  `RejectionReason`; `attachments.kind`; `production_requests.rework_count`; tables
  `production_rejections` and `entity_attachments` with no-delete/no-truncate triggers; the
  PDF-only CHECK replaced by a per-kind CHECK (PDF for request files, JPEG/PNG/WebP ≤ 10 MB for photos).
- Receipt form: per line "سليم ووصل" and "مرفوض" with reason, note (required for "سبب تاني")
  and up to 3 photos; good + rejected ≤ remaining.
- Rejected pieces create no units; the request goes READY → IN_PROGRESS only from the receipt
  service (rework_count + 1, audited); a partial receipt without rejections stays READY. The
  contract keeps them as "تحت التصنيع". Factory, requesting manager and salesperson are notified.
- Screens: "المرفوض" section on the request page (read-only for branch and sales), "اترفض قبل
  كده" badge in request lists, CEO card "جودة المصنع" + `/quality` drill-down (factory too).
- Photos download only through `/api/attachments/:id` with the rejection's permissions and are
  mirrored off-site with the PDFs. Full Excel export has an "المرفوض في الاستلام" sheet.
- Migration linter: tests that `ALTER TYPE … ADD VALUE` passes and `ALTER COLUMN … TYPE` fails.
- Tests: 7 integration, kind CHECK + triggers, permissions, E2E (reject with a photo → factory).

### C — customer returns
- Migration `20261213192340_customer_returns` (additive): `MovementType` gains
  `CUSTOMER_RETURN` (`ALTER TYPE … ADD VALUE`); enums `ReturnCondition`, `ReturnReason`,
  `ReturnStatus`, `ReturnDecision`; tables `customer_returns` and `customer_return_items` with
  no-delete/no-truncate triggers; `return_code_seq` for `RET-YYYY-000001`; a decided return needs
  a note; `contract_requirements.qty_required` may now be 0 (a piece the customer gave back
  without a replacement).
- Recording: the warehouse from العمليات → "مرتجع من عميل", the branch manager from the contract
  page → "مرتجع". Each scan is checked (delivered on this contract, not another, registered
  label). Per piece: سليمة/تالفة, reason, note, up to 3 photos.
- One transaction per return: DELIVERED → IN_STOCK (good) or DAMAGED (damaged) only through the
  return service, a `CUSTOMER_RETURN` movement, the unit becomes FREE, good units run the R8
  offers; the branch manager, the salesperson and (for عيب تصنيع) the factory are notified, the
  factory without any customer data.
- Decision (branch manager, reason required): replacement → the contract opens again with the
  piece short; no replacement → the piece leaves the contract and the contract is delivered if
  nothing else is left. Pending returns show in the inbox "مرتجعات محتاجة قرار".
- Shortage card: "متاح في المخزن: N" and "سكّن من المخزون" (manager-direct hold, auto-approved,
  optional "من المعروض"); a lost race says "القطعة اتمسكت لطلب تاني".
- Screens: returns on the contract and `/returns` (filters), "مرتجع — مستني قرار" on the
  contract progress, the unit timeline shows "مرتجع من عميل", the warehouse can still mark a
  damaged unit REPAIRED, CEO card "المرتجعات" (share of delivered, by reason, by model),
  `/quality` lists factory-defect returns. Full Excel export has an "المرتجعات" sheet.
- Tests: 8 integration (good/damaged, scan errors, replacement → fill → re-deliver, no
  replacement down to 0, permissions and photos, transitions refused outside the service, CEO
  summary), E2E (deliver → damaged return with a photo → replacement → fill from stock → deliver).

### D — docs, demo data, final checks
- CLAUDE.md: rules for A/B/C (where each status change is allowed, photos, migrations).
- README (Arabic): the new flows and what each role does with them; `docs/project-plan-ar.md`
  has an "إضافات بعد البناء" section.
- Demo data: HLW's ROMA request had a scratched nightstand rejected (back in the factory,
  rework 1); FSL's CLASSIC request had an armchair rejected, remade and received. Three returns:
  HLW waiting for a decision (damaged in installation, with a photo), NSR replaced from stock and
  delivered again (factory defect), AIN taken back without a replacement (good piece).
- Final grep clean. typecheck, lint, migration lint, 658 unit+integration tests (domain coverage
  87% statements / 93% lines), build and 7 E2E all green.

## Follow-up 02

### Deploy (2026-12-13)
- Railway project "grand-stock": Postgres 18 in Amsterdam with daily/weekly/monthly backups and
  point-in-time recovery, bucket "files", web service (pre-deploy `pnpm db:deploy`, healthcheck
  `/api/health`, port 3000), housekeeping and backup crons, all built from `main`.
- Dockerfile fixes for Railway: no BuildKit cache mount (Railway wants service-scoped ids), pnpm
  prepared at build time, dependencies installed on the runtime OS layer so Prisma ships the
  OpenSSL 3 schema engine.
- Custom domain `stock.grandfurnitureeg.com`: the owner added the CNAME + TXT in Shopify, Railway
  verified it and issued the certificate; shared `APP_URL` switched to it. `SEED_DEMO=false`.

### A — production domain
- `domain/site/urls.ts`: every absolute URL comes from APP_URL; `productionDomain()` from
  PRODUCTION_DOMAIN or config/company.ts.
- `proxy.ts` (Next 16's middleware): 308 from `*.up.railway.app` to APP_URL when
  `DOMAIN_REDIRECT_ENABLED=true`, except `/api/health*` and `/api/webhooks/*`, and never while
  APP_URL is itself a Railway address.
- Session cookie options in one place, host-only (no Domain); unit test on the Set-Cookie header
  and an E2E check on the real login response.
- QR labels now encode `GRAND:U-000123:<token>` (no URL). The scanner still reads the old URL
  labels. Health returns `app` and `build`.
- `pnpm domain:check`: CNAME, HTTPS with normal TLS checks, same app + same build; Arabic and
  English line per step, non-zero exit on failure, result saved for the admin "الدومين" card
  ("افحص دلوقتي" button, audited). Housekeeping runs it once a day once APP_URL is the domain.
  The red banner (CEO/admin) shows while APP_URL is a Railway address in production or the last
  check failed.
- README chapter "دومين السيستم" with the owner's DNS steps (only the `stock` subdomain).
- Tests: 19 unit (URL builder, redirect, cookie, QR formats, domain:check success + each failure,
  banner), 1 E2E.

### B–D — WhatsApp notifications (log driver)
- Schema (additive migration): user WhatsApp fields, `notification_prefs`, `whatsapp_deliveries`
  (outbox, unique client key, NOTIFY trigger), `whatsapp_templates`, `whatsapp_inbound`,
  `worker_heartbeats`; no-delete triggers on all of them.
- `notify()` creates the in-app row and, in the same transaction, one outbox row per opted-in
  recipient whose role and switch allow the event (CEO "everything" mode gets a copy). Every
  notification call site is mapped to the Section 4 catalog; factory messages never carry the
  customer name; phone-like params become "-".
- 33 templates in code, all passing the linter (no param at start/end, none adjacent, ≤ 1 per 3
  fixed words, ≤ 550 chars, no emoji/URL); params sanitized at send time.
- Worker (`pnpm worker:notifications`): LISTEN + 5 s poll, SKIP LOCKED claims of 20, opt-in →
  phone (201…) → budget → quiet hours → approved template → coalescing → send; backoff
  30s/2m/10m/30m/2h, 6 attempts; daily summary; heartbeat; budget/failure alerts; SIGTERM.
- Drivers: log and Meta Cloud API (token redacted from every error).
- `pnpm wa:templates:sync` with the A4 gate; webhook with HMAC check, statuses by wamid, وقف /
  شغّل and one auto-reply per 24 h; template status updates.
- Screens: first-login card, حسابي ← إعدادات الإشعارات (per event, number, test message, CEO
  mode), الإدارة ← واتساب (status, heartbeat, templates + sync, deliveries + filters + resend,
  month vs limit and cost, not opted in, invalid numbers), CEO dashboard card, banner lines.
- Demo seed: deliveries in every status, 2 opted-out users, 1 invalid number, templates
  APPROVED / PENDING / REJECTED, one user left unasked.
- Tests: 31 unit + 34 integration (WhatsApp) + demo assertions + 2 E2E.

## Follow-up 03

- A: `factory_divisions` (UPH, WOOD) with backfill of categories and production requests,
  `users.factory_division_id`, division routing on create, division scoping of requests, PDFs,
  photos, rejections, defects, demand, catalog and exports; ADMIN banner, users and catalog screens.
- B: `contracts.promised_delivery_date` (required, BM-only edit with reason and notifications),
  "مطلوب قبل" default, expected complete date and late badge (`domain/contracts/readiness.ts`).
- C: "باقي العقد" panel, "عقود مشتركة" tab with chips, "العقد مستنيك" on demand/requests,
  expected date required to start, waiting_on_division / promise_at_risk / dates_gap
  notifications (once per rule) + housekeeping sweep + CEO daily line; 4 new `_v1` templates.
- D: whole-contract delivery (readiness, scan-all gate in the service, ready list, refusal with
  the missing parts), `partial_delivery_approvals` exception (flag, 48 h, once), ready
  notification once per readiness, part-arrived info, warehouse "عقود مستنية اكتمال", unit note.
- E: CEO factory-by-division section + late contracts + partial approvals, contract list dates,
  late badge and filter, demo seed (two division managers, five shared-contract scenarios),
  README/CLAUDE/DECISIONS.
- Tests: divisions (10), promised date (5), coordination (5), whole delivery (6), updated
  delivery/returns/backup tests; E2E mobile flow across both divisions.

