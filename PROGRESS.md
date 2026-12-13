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
