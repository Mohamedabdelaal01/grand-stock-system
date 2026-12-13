# MEGA PROMPT — Furniture Stock, Contract Reservation & Factory Request System

You are a senior full-stack engineer. Build this project COMPLETELY, from an empty folder to a
deploy-ready GitHub repo for Railway, in one continuous run. Read the whole prompt before writing
any code. Section 1 (the workflow) is authoritative: if anything elsewhere seems to conflict with
it, Section 1 wins. If a file named `project-plan-ar.md` exists in the project folder, read it
first as business background (it is the owner's plan, in Arabic) and keep it in /docs; on any
conflict this prompt wins.

## 0. EDITABLE VARIABLES (single source: /config/company.ts + seed; change here only)

```
COMPANY_NAME_AR = "جراند للأثاث"
COMPANY_NAME_EN = "Grand Furniture"
WEBSITE         = "https://grandfurnitureeg.com"
LOGO_URL        = "https://grandfurnitureeg.com/cdn/shop/files/grand-logo.png"
BRANCHES   = [ {code:"FSL", name:"فرع فيصل"},
               {code:"NSR", name:"فرع مدينة نصر"},
               {code:"MAD", name:"فرع زهراء المعادي"},
               {code:"HLW", name:"فرع حلوان"},
               {code:"AIN", name:"فرع عين شمس"},
               {code:"ALX", name:"فرع رشدي - الإسكندرية"} ]
WAREHOUSES = [ {code:"WH1", name:"المخزن الرئيسي"} ]               # EDIT: real name(s)
FACTORY    = {code:"FAC", name:"المصنع"}                           # EDIT: real name

APPROVAL_HOLD_HOURS      = 24      # temporary hold while waiting for branch-manager approval
RESERVATION_AGING_DAYS   = 30      # approved reservations never auto-expire; alert after this
DISPLAY_UNITS_RESERVABLE = true    # showroom display pieces can be reserved for a contract
CONTRACT_NUMBER_SCOPE    = "branch" # "branch" | "company" (uniqueness of contract numbers)
COUNT_APPROVAL_THRESHOLD = 3       # count variances above this many units need CEO approval
PDF_MAX_MB               = 15
DIGITS   = "latin"                 # "latin" | "arabic-indic"
TIMEZONE = "Africa/Cairo"
```

## 1. MISSION AND THE REAL WORKFLOW (authoritative)

**Problem today.** Showrooms cannot see warehouse stock without phoning. The warehouse keeps
recounting because pieces are reserved by phone. The factory does not have one clear list of what
it is asked to build and for which contract.

**Goal.** One source of truth. Every physical furniture piece is a tracked unit with a QR code.
Every change is an immutable movement. Every reservation and every production request is tied to
a branch, a person and (normally) a contract number.

**The workflow the business actually uses — implement exactly this:**

- **W1 — Contract first.** The salesperson signs a paper contract with the customer outside the
  system, then registers a "طلب على عقد" in the system: contract number, customer name and
  phone, and the items sold (a model+finish as a full set, or individual pieces, with quantity).
- **W2 — Stock check and temporary hold.** The system expands the items into pieces and checks
  stock piece by piece, in one transaction:
  - pieces that exist are locked and put on a **temporary hold** (ممسوك مؤقتاً) for
    APPROVAL_HOLD_HOURS so no other branch can take them. The warehouse sees them immediately as
    "ممسوك مؤقتاً — فرع كذا — السيلز فلان — عقد رقم كذا";
  - pieces that do not exist are recorded on the contract as **shortages** (ناقص).
  The request never fails because of partial stock: hold what exists, record the rest as short.
- **W3 — Branch manager approves.** The branch manager of that branch gets the request in his
  inbox and approves with one tap: the held pieces become **reserved and assigned to the
  contract** (متسكّنة على العقد). If he rejects (with a reason) or does not act before the hold
  expires, the pieces are released. A salesperson can never finalize a reservation alone.
- **W4 — Shortages go to the factory through the branch manager.** For every shortage (a full
  room or just the missing pieces, e.g. only the 2 nightstands) the branch manager creates a
  **production request** (طلب تصنيع) for that contract: model and finish chosen from the catalog
  lists (prefilled from the shortage), pieces and quantities (prefilled), a **required PDF** with
  the room specification, optional notes and needed-by date. It appears instantly on the factory
  manager's screen. Only the missing pieces are requested — never the whole room if part of it
  is in stock.
- **W5 — Requests without a contract.** The branch manager (and only he) can also create a
  production request with no contract, with purpose **DISPLAY** (للعرض في فرعه) or **STOCK**
  (للمخزون). PDF is optional for these.
- **W6 — Factory demand = the requests.** The factory manager's demand is exactly the list of
  open production requests coming from branch managers, grouped by model so he sees "how many
  rooms of each model are asked of me". There is NO automatic net-requirement formula and NO
  minimum-stock replenishment. Next to each requested model the screen shows, for information,
  how many free pieces of it are in the warehouse right now.
- **W7 — Receipt assigns to the same contract.** When the factory marks a request ready, the
  warehouse manager receives it: units are created with QR labels and are automatically
  reserved for the SAME contract the request was made for (no FIFO redistribution, no new
  approval). DISPLAY requests produce a draft transfer to the requesting branch. STOCK requests
  become free stock.
- **W8 — Freed stock before manufacturing.** If a piece becomes free (cancelled or rejected
  reservation, expired hold) while a contract production request for the same piece is still
  NEW (factory has not started), the requesting branch manager is offered: "القطعة بقت متاحة في
  المخزن — تسكّنها على العقد بدل التصنيع؟". Accepting assigns the unit and reduces/cancels the
  production request.
- **W9 — Delivery.** Units reserved for a contract are handed over by scanning each unit against
  the contract. Partial delivery is allowed.

**Non-negotiables**

- Standalone system. No CRM/ERP integration. Expose read-only JSON under /api/v1 (stock,
  contracts, production requests) as a FUTURE integration point only.
- ALL user-facing text is Arabic (Egyptian, short and plain), `<html lang="ar" dir="rtl">`.
  Code, comments and commits in English.
- **Losing recorded data would be a disaster for this business.** Data durability (Section 5A)
  has the same priority as the workflow: nothing is ever hard-deleted, every mutation is
  transactional, and the database plus the PDFs are backed up off-site, encrypted, and the
  backups are proven restorable automatically.
- Users are non-technical and mostly on phones. Every core task must be doable in a few taps.
- Finish everything. NO "TODO", "FIXME", "coming soon", mock data in production paths, dead
  buttons or placeholder pages. If something is ambiguous, pick the sensible default, record it
  in DECISIONS.md and continue. Do not stop to ask questions.
- Work loop for EVERY phase: explore -> update PLAN.md -> implement -> run
  `pnpm typecheck && pnpm lint && pnpm test` (+ e2e when UI changes) -> fix until green ->
  commit -> append to PROGRESS.md (done / next). Never claim a phase is done while a check
  fails. Before finishing, grep for `TODO|FIXME|lorem|placeholder` and remove all hits.
- Create a short CLAUDE.md (<150 lines): commands, conventions, and the workflow + business
  rules (Sections 1 and 5).

## 2. STACK (pin majors; verify latest minor at install time)

- Node 24 LTS (engines ">=24"), pnpm, TypeScript strict.
- Next.js 16 App Router, React 19, Server Components + Server Actions; route handlers for /api.
- Tailwind CSS 4; shadcn/ui with RTL (`pnpm dlx shadcn@latest init --rtl`, components.json
  `"rtl": true`, DirectionProvider dir="rtl"); lucide-react; TanStack Table + Query;
  React Hook Form + Zod (schemas shared between client and server).
- PostgreSQL 16+. Prisma ORM 7 PINNED: `prisma@^7 @prisma/client@^7 @prisma/adapter-pg pg`
  (do NOT install prisma@latest). Use prisma.config.ts, `import "dotenv/config"`,
  `new PrismaClient({ adapter: new PrismaPg({ connectionString }) })`. Use raw SQL
  ($queryRaw / migration SQL) for row locks, triggers, partial indexes and views.
- Auth: in-house. @node-rs/argon2, `sessions` table, httpOnly Secure SameSite=Lax cookie,
  30-day sliding expiry, login by phone or username, login rate limit 5/min/IP (DB-backed),
  forced password change on first login. No third-party auth service.
- File storage for PDFs: a `StorageDriver` interface with two drivers selected by
  STORAGE_DRIVER: `s3` (production: any S3-compatible bucket, used with a Railway Bucket;
  @aws-sdk/client-s3, custom endpoint, virtual-hosted-style URLs i.e. forcePathStyle false)
  and `local` (dev/test: ./storage folder). The bucket is private: files are uploaded and
  downloaded ONLY through authenticated route handlers that stream through the app. Never
  expose bucket URLs to the browser.
- Realtime: SSE at /api/stream. One dedicated pg connection LISTENs on "app_events"; mutations
  call pg_notify after commit with {type, ids...}. Send ": ping" every 25s; server closes the
  stream after 10 min; client EventSource auto-reconnects and invalidates TanStack Query keys.
  Fallback refetchInterval 20s.
- QR: `qrcode` for SVG labels; camera scanning with `@zxing/browser`; manual serial entry is
  always available.
- Testing: Vitest (unit + integration on real Postgres via docker-compose.test.yml),
  Playwright (iPhone 13 + desktop). Logging: pino. Dates: date-fns + date-fns-tz.
- Multi-stage Dockerfile, Next `output: "standalone"`. The runtime image also installs
  `postgresql-client` (same major version as the server, from the PGDG apt repo; pg_dump must
  not be older than the server) and `age` (file encryption) for the backup jobs.

## 3. REPO STRUCTURE

```
/app/(auth)/login
/app/(app)/...            role-aware pages
/app/api/{health,stream,attachments,v1}
/components/ui            shadcn, restyled
/components/domain        StatusBadge, UnitCard, ContractProgress, ScanButton, PdfLink...
/lib/{db,auth,permissions,realtime,storage,format}
/domain/{stock,contracts,reservations,production,transfers,counts}
                          pure services + state machines; ALL mutations go through these
/prisma/{schema.prisma,migrations/,seed.ts,seed-demo.ts}
/jobs/housekeeping.ts     expire holds, aging alerts, orphan attachment cleanup
/jobs/backup.ts           off-site encrypted DB dump + PDF mirror + restore test + integrity check
/scripts/restore.ts       restore DB and PDFs from the off-site copy
/scripts/lint-migrations.ts  fails CI on destructive SQL
/tests/{unit,integration,e2e}
/config/company.ts
README.md (Arabic)  RESTORE.md (Arabic)  CLAUDE.md  PLAN.md  PROGRESS.md  DECISIONS.md
.env.example  Dockerfile  docker-compose.yml  .github/workflows/ci.yml
```

## 4. DATA MODEL (snake_case tables; uuid PKs except bigserial for movements/audit)

**Organization**
- locations(id, code uq, name_ar, type[WAREHOUSE|BRANCH|FACTORY|TRANSIT], is_active)
- users(id, name_ar, phone uq, username uq, password_hash, role[SALES|BRANCH_MANAGER|
  WAREHOUSE_MANAGER|COUNTER|FACTORY_MANAGER|CEO|ADMIN], location_id null, is_active,
  must_change_password, last_login_at)
- sessions(id, user_id, token_hash uq, expires_at, ip, ua)

**Catalog**
- categories(id, name_ar, sort); piece_types(id, name_ar); finishes(id, code uq, name_ar)
- product_models(id, code uq, name_ar, category_id, description, is_active)
- variants(id, model_id, finish_id, sku uq, is_active) unique(model_id, finish_id)
  A variant = model + finish. This is what users pick from dropdowns.
- piece_skus(id, variant_id, piece_type_id, sku uq, qty_per_set int >= 1) = the set's bill of
  pieces (e.g. bedroom: سرير x1, دولاب x1, تسريحة x1, كومود x2).

**Stock**
- stock_units(id, serial uq "U-000123", qr_token uq, piece_sku_id, location_id,
  status[IN_STOCK|ON_DISPLAY|IN_TRANSIT|DAMAGED|DELIVERED|LOST],        -- physical state
  commitment[FREE|HELD|RESERVED],                                      -- contract state
  production_request_id null, version int, created_at)
  index(piece_sku_id, location_id, status, commitment)
  A unit is "available" when commitment = FREE and status = IN_STOCK (or ON_DISPLAY when
  DISPLAY_UNITS_RESERVABLE and the user explicitly picks display pieces).
- stock_movements(id bigserial, unit_id, type[OPENING_BALANCE|PRODUCTION_RECEIPT|HOLD|
  RESERVE|RELEASE|DELIVER|TRANSFER_DISPATCH|TRANSFER_RECEIVE|DISPLAY_ON|DISPLAY_OFF|
  MARK_DAMAGED|REPAIRED|COUNT_ADJUST_LOST|COUNT_ADJUST_FOUND|COUNT_RELOCATE],
  from_location_id, to_location_id, from_status, to_status, from_commitment, to_commitment,
  ref_type, ref_id, user_id, note, created_at)
  -> trigger RAISE EXCEPTION on UPDATE/DELETE (append-only).

**Contracts and reservations**
- contracts(id, branch_id, sales_user_id, contract_number, customer_name, customer_phone,
  status[OPEN|DELIVERED|CANCELLED], cancel_reason, notes, client_request_id uq, timestamps)
  unique(branch_id, contract_number) when scope = "branch", unique(contract_number) otherwise.
- contract_lines(id, contract_id, variant_id, kind[SET|PIECE], piece_sku_id null, qty)
- contract_requirements(id, contract_id, contract_line_id, piece_sku_id, qty_required,
  qty_delivered default 0)  -- one row per piece type needed; SET lines expand via piece_skus
  Derived per requirement (SQL view v_requirement_status):
    qty_held        = active allocations whose reservation is PENDING
    qty_reserved    = active allocations whose reservation is APPROVED
    qty_in_production = sum(line.qty - line.qty_received) over linked production request lines
                        whose request is NEW|IN_PROGRESS|READY
    qty_short       = max(0, qty_required - qty_delivered - qty_held - qty_reserved
                             - qty_in_production)
- reservations(id, code uq "RSV-2026-000001", contract_id, branch_id, requested_by,
  source[SALES_REQUEST|MANAGER_DIRECT|PRODUCTION_RECEIPT|FREED_STOCK],
  status[PENDING|APPROVED|REJECTED|EXPIRED|CANCELLED], hold_expires_at null, decided_by,
  decided_at, reason, client_request_id uq, timestamps)
- allocations(id, reservation_id, requirement_id, unit_id, is_active, created_at, released_at,
  release_reason)
  -> PARTIAL UNIQUE INDEX (unit_id) WHERE is_active   (DB-level anti double-booking)

**Production requests**
- attachments(id, storage_key uq, original_name, mime, size_bytes, sha256, uploaded_by,
  linked bool default false, offsite_synced_at null, created_at)
- production_requests(id, code uq "PRQ-2026-000001", branch_id, requested_by,
  purpose[CONTRACT|DISPLAY|STOCK], contract_id null, variant_id, destination_location_id,
  attachment_id null, notes, needed_by date null, priority[NORMAL|URGENT],
  status[NEW|IN_PROGRESS|READY|RECEIVED|CANCELLED], expected_ready_date null, factory_note,
  cancel_reason, client_request_id uq, started_at, ready_at, received_at, timestamps)
  CHECK: purpose = CONTRACT => contract_id and attachment_id are NOT NULL.
  One request = one variant. A contract short on two different rooms gets two requests.
- production_request_lines(id, request_id, piece_sku_id, qty, qty_received default 0,
  requirement_id null)
- production_receipts(id, request_id, warehouse_id, received_by, created_at);
  production_receipt_lines(id, receipt_id, request_line_id, qty)
- VIEW v_factory_demand(variant_id, piece_sku_id, qty_new, qty_in_progress,
  qty_ready_not_received, requests_count, oldest_request_at, free_in_warehouses_now).
  Also expose it rolled up per variant in full sets + loose pieces.

**Transfers, counts, system**
- transfers(id, code uq, from_location_id, to_location_id, reason[DISPLAY|DELIVERY|REBALANCE|
  RETURN], status[DRAFT|DISPATCHED|RECEIVED|CANCELLED], production_request_id null,
  created_by, dispatched_at, received_at); transfer_items(transfer_id, unit_id, received bool)
- count_sessions(id, code, location_id, scope[FULL|CATEGORY], scope_ref, is_blind default
  true, status[OPEN|SUBMITTED|APPROVED|CANCELLED], created_by, approved_by, timestamps);
  count_entries(id, session_id, scanned_serial, unit_id null, counted_by, created_at);
  count_variances(id, session_id, unit_id null, kind[MISSING|UNEXPECTED|WRONG_LOCATION|
  UNKNOWN_LABEL], resolution[ADJUST|IGNORE] null)
- notifications(id, user_id, type, title_ar, body_ar, link, action jsonb null, read_at,
  created_at)
- audit_logs(id bigserial, user_id, action, entity_type, entity_id, before jsonb, after jsonb,
  ip, created_at) -> append-only trigger.
- backup_runs(id, kind[DB|FILES|RESTORE_TEST|INTEGRITY], reason[SCHEDULED|PRE_DEPLOY|MANUAL],
  status[RUNNING|OK|FAILED], started_at, finished_at, size_bytes, object_key, sha256,
  details jsonb, error)
- integrity_alerts(id, unit_id, expected jsonb, actual jsonb, resolved_at, created_at)
- NO-DELETE TRIGGERS: a BEFORE DELETE trigger raising an exception on every business table
  (locations, users, catalog tables, stock_units, contracts, contract_lines,
  contract_requirements, reservations, allocations, production_requests and lines, receipts,
  transfers and items, count tables, linked attachments, backup_runs). Only sessions, read
  notifications older than 90 days and unlinked attachments may be deleted. Records are
  deactivated (is_active) or cancelled (status), never removed.
- VIEW v_piece_availability(piece_sku_id, location_id, free, held, reserved, in_transit,
  on_display_free, damaged). Complete sets available per variant/location =
  MIN over piece_skus of floor(free / qty_per_set).

## 5. CRITICAL BUSINESS RULES (each one needs an integration test)

- **R1 No double booking.** Holding/reserving runs in ONE transaction:
  `SELECT id FROM stock_units WHERE piece_sku_id=$1 AND commitment='FREE' AND status=ANY($2)
  AND location_id=ANY($3) ORDER BY <location priority>, created_at FOR UPDATE SKIP LOCKED
  LIMIT $n`; then set commitment, version+1, insert allocation, movement, audit; pg_notify
  after commit. Default source priority: warehouses first; display pieces only when the user
  explicitly picks "من المعروض" and DISPLAY_UNITS_RESERVABLE is true.
  Test: 20 parallel contract requests for the last 3 units -> exactly 3 units held, 0 duplicates.
- **R2 Contract request (W1–W2).** SALES (own branch) or BRANCH_MANAGER registers contract +
  lines. System creates requirements, holds what exists (reservation PENDING, units HELD,
  hold_expires_at = now + APPROVAL_HOLD_HOURS) and leaves the rest as shortage. If nothing is
  in stock, the contract is still registered with all requirements short and no reservation.
  Branch manager(s) of the branch are notified in both cases. The review screen must show the
  salesperson, per piece, "موجود — هيتمسك لحد موافقة مدير الفرع" or "ناقص — مدير الفرع هيطلب
  تصنيعه" BEFORE he submits. If the same salesperson re-uses his own OPEN contract number, the
  new lines are added to that contract; any other duplicate number is rejected with a clear
  Arabic message.
- **R3 Approval (W3).** Only the BRANCH_MANAGER of the contract's branch approves or rejects a
  PENDING reservation (whole reservation, one tap + confirm; reject requires a reason).
  Approve -> units RESERVED, reservation APPROVED, notify salesperson + warehouse managers.
  Reject -> units FREE, notify salesperson. A request created by the branch manager himself is
  auto-approved. PENDING holds expire after APPROVAL_HOLD_HOURS (job every 15 min + lazy check
  on read, FOR UPDATE SKIP LOCKED) -> units FREE, status EXPIRED, notify salesperson + manager.
  Remind the manager when 25% of the window remains. APPROVED reservations never auto-expire;
  after RESERVATION_AGING_DAYS they are flagged to the branch manager and on the CEO dashboard.
- **R4 Production request creation (W4–W5).** Only BRANCH_MANAGER, only for his branch.
  CONTRACT purpose: contract is OPEN and in his branch; each line's qty must not exceed the
  linked requirement's qty_short (no over-requesting); PDF required. DISPLAY purpose:
  destination = his branch. STOCK purpose: destination = a warehouse he picks. Model and finish
  are chosen from catalog dropdowns only (no free text); "طقم كامل" fills lines from the set's
  pieces, or he picks individual pieces with quantities. On create: notify all factory managers,
  realtime update of the factory screen.
- **R5 PDF rules.** Accept application/pdf only; verify the `%PDF-` magic bytes server-side;
  size <= PDF_MAX_MB; store with a random key; record sha256. Upload via POST /api/attachments
  (multipart, BRANCH_MANAGER only) returning an attachment id; download via GET
  /api/attachments/[id] (inline) after a permission check: requesting branch's manager, the
  contract's salesperson, FACTORY_MANAGER, WAREHOUSE_MANAGER, CEO, ADMIN. Unlinked attachments
  older than 24h are deleted by the housekeeping job.
- **R6 Production state machine.** NEW -> IN_PROGRESS -> READY -> RECEIVED. FACTORY_MANAGER
  moves NEW->IN_PROGRESS->READY and may set expected_ready_date and factory_note at any time;
  every change notifies the requesting branch manager (and the contract's salesperson).
  Cancel: BRANCH_MANAGER only while NEW; FACTORY_MANAGER while NEW or IN_PROGRESS; both need a
  reason and notify the other side. Cancelling returns the linked requirements to "short".
- **R7 Receipt assigns to the same contract (W7).** WAREHOUSE_MANAGER receives a READY request,
  entering received quantity per line (partial receipts allowed; request becomes RECEIVED when
  every line is complete). The system creates units (IN_STOCK, FREE, at the warehouse), writes
  PRODUCTION_RECEIPT movements, queues their labels for printing, then by purpose:
  CONTRACT -> creates an APPROVED reservation (source PRODUCTION_RECEIPT) allocating the new
  units to the linked requirements of THAT contract, and notifies salesperson + branch manager
  ("وصلت المخزن واتسكّنت على عقد رقم ..."); DISPLAY -> creates a DRAFT transfer (reason DISPLAY)
  to the destination branch; STOCK -> units stay FREE.
- **R8 Freed stock offer (W8).** Whenever a unit becomes FREE and reservable, find CONTRACT
  production request lines for the same piece_sku whose request is NEW, oldest first, and send
  each requesting branch manager a notification with action "سكّن من المخزون". Accepting, in
  one transaction: allocates the unit (reservation APPROVED, source FREED_STOCK), decrements
  the request line qty, cancels the request if all its lines reach zero, notifies the factory
  manager. First manager to act wins; others get "القطعة اتسكّنت على عقد تاني". Not offered
  once the request is IN_PROGRESS.
- **R9 Delivery (W9).** By contract, by scanning every unit. Only units with an active
  APPROVED allocation to that contract are accepted; any other scan is rejected with an Arabic
  message. WAREHOUSE_MANAGER delivers units located in warehouses; BRANCH_MANAGER delivers
  units located in his own branch. Partial delivery allowed. Unit -> DELIVERED, allocation
  closed, requirement qty_delivered +1; contract -> DELIVERED when all requirements are
  delivered.
- **R10 Cancellations.** SALES cancels his own PENDING reservation. BRANCH_MANAGER cancels an
  APPROVED reservation or a whole contract (reason required): units released (triggers R8);
  the contract's NEW production requests are cancelled; its IN_PROGRESS/READY requests are
  converted to purpose STOCK (contract link cleared) and the factory manager is notified.
- **R11 Transfers.** WAREHOUSE_MANAGER creates and dispatches; units -> IN_TRANSIT at the
  TRANSIT location; destination receives by scan (branch manager for a branch, warehouse
  manager for a warehouse); unscanned items are flagged. Held/reserved units may move; their
  allocation is kept. Received with reason DISPLAY -> status ON_DISPLAY.
- **R12 Counts.** Blind by default (counter does not see expected quantities); submit computes
  variances; approval by WAREHOUSE_MANAGER if total |variance| <= COUNT_APPROVAL_THRESHOLD,
  otherwise CEO; approval writes COUNT_ADJUST_* movements; units are never edited directly;
  movements during an open session are shown as warnings. A LOST unit with an active
  allocation releases it, returns the requirement to short and notifies the branch manager.
- **R13 State machines** in /domain/*/state.ts are the ONLY way to change any status or
  commitment; an invalid transition throws DomainError with an Arabic message. Unit-test every
  allowed and forbidden transition.
- **R14 Server-side scoping** in every query via lib/permissions `can()` + `scope()` (hiding a
  button is not security). Tests prove cross-branch access is denied. See Section 6.
- **R15 Idempotency.** Every mutation takes client_request_id (uuid per form mount);
  duplicates return the original result (double taps on weak mobile networks).
- **R16** Store UTC, display Africa/Cairo. Egyptian mobile validation `01[0125]xxxxxxxx`.
- **R17** Every mutation writes audit_logs with before/after.

## 5A. DATA DURABILITY — NO DATA LOSS (mandatory, same priority as Section 1)

The target: no single failure — a bad deploy, a human mistake, a hacked account, or the hosting
provider itself — can lose recorded data. Three independent copies, at two different
companies, with automatic proof that the copies restore.

- **D1 Nothing is hard-deleted.** No DELETE statements on business tables in application code;
  enforced by the no-delete triggers in Section 4. The UI has no "delete" for business
  records, only "إلغاء" / "إيقاف" with a reason. Linked PDFs are never deleted or overwritten
  (the primary bucket has no versioning, so the app must be the guard).
- **D2 Every write is atomic and confirmed.** All multi-step mutations run in one DB
  transaction. Postgres is the only source of truth: no business state in memory, on local
  disk or in the browser. The UI shows success only after the server confirms the commit; on
  a network or server error it says clearly "ما اتسجلش — جرّب تاني" and nothing is left half
  saved (idempotency key from R15 makes the retry safe). No silent offline queue.
- **D3 Safe migrations only.** Migrations are additive (expand, backfill, then contract in a
  later release). `scripts/lint-migrations.ts` runs in CI and in db:deploy and fails on
  DROP TABLE, DROP COLUMN, TRUNCATE, DELETE FROM or ALTER ... TYPE unless the migration file
  contains an explicit `-- destructive-approved: <reason>` line. `db:deploy` takes a
  PRE_DEPLOY off-site backup before applying any pending migration, and refuses to migrate in
  production if that backup fails (override only with ALLOW_MIGRATE_WITHOUT_BACKUP=true).
  seed.ts is strictly additive/idempotent and never resets data.
- **D4 Off-site encrypted database backup.** `pnpm job:backup` (cron service, daily 01:00
  UTC = 03:00 Cairo, plus PRE_DEPLOY and MANUAL runs): `pg_dump --format=custom` -> check the
  archive with `pg_restore --list` -> encrypt with `age` using BACKUP_AGE_PUBLIC_KEY (the
  private key is NEVER stored on any server) -> upload to an OFF-SITE S3-compatible bucket at
  a different provider than the hosting (BACKUP_S3_* variables), key
  `db/YYYY/MM/DD/<timestamp>-<reason>.dump.age` -> verify size and checksum after upload ->
  record a backup_runs row. Retention pruning: keep everything for 35 days, then the first
  backup of each month for 24 months. The job must exit non-zero on any failure.
- **D5 Off-site PDF mirror.** The same job copies every attachment with offsite_synced_at
  null from the primary bucket to `files/<storage_key>` in the off-site bucket, verifies the
  checksum against attachments.sha256, then sets offsite_synced_at.
- **D6 Automatic restore test.** Every Sunday (and on demand) the backup job restores the
  dump it just created, before encryption, into a scratch database on the same server
  (`CREATE DATABASE restore_test_<ts>` -> pg_restore -> compare row counts of every business
  table and the max id of stock_movements and audit_logs with the live snapshot -> DROP the
  scratch database) and records a RESTORE_TEST run. A backup that has never been restored is
  not a backup.
- **D7 Ledger integrity check.** Nightly: for every unit, the latest stock_movement's
  to_location / to_status / to_commitment must equal the unit's current state; mismatches go
  to integrity_alerts and notify ADMIN. This makes silent corruption visible.
- **D8 Backup monitoring that cannot be missed.** ADMIN and CEO home screens show "آخر نسخة
  احتياطية ناجحة" (age), "آخر اختبار استرجاع" (age), size trend, and PDFs waiting to sync. A
  persistent red banner appears for ADMIN and CEO when: off-site backup is not configured,
  the last successful DB backup is older than 26 hours, the last restore test is older than
  8 days, or there are unresolved integrity alerts. Any FAILED run notifies ADMIN + CEO
  in-app and, if set, POSTs JSON to BACKUP_ALERT_WEBHOOK_URL. On success the job pings
  BACKUP_HEARTBEAT_URL if set (dead-man switch for an external uptime monitor).
  GET /api/health/backups returns the same status as JSON (auth: ADMIN/CEO or a token).
- **D9 Manual copies.** ADMIN: "خد نسخة احتياطية دلوقتي" (runs D4 with reason MANUAL). CEO and
  ADMIN: "تنزيل نسخة كاملة Excel" — one workbook with a sheet per business table (contracts,
  requirements, reservations, units, movements, production requests, transfers, counts),
  generated on demand, audit-logged.
- **D10 Restore tooling and runbook.** `pnpm restore -- --from <object key> --target
  <DATABASE_URL>` downloads, decrypts with a private key file supplied by the operator
  (`--identity ./key.txt`), restores, and can re-upload PDFs from the off-site mirror to a
  primary bucket. It refuses to run against a non-empty database without `--force`.
  RESTORE.md (Arabic, step by step, written for a stressed non-technical owner) covers three
  cases: (a) a mistake made minutes ago -> Railway point-in-time recovery; (b) the database
  is damaged -> Railway volume backup; (c) the Railway project or account is gone -> new
  Postgres anywhere + `pnpm restore` from the off-site copy.

## 6. ROLES AND PERMISSIONS

| Action | SALES | BRANCH_MANAGER | WAREHOUSE_MANAGER | COUNTER | FACTORY_MANAGER | CEO | ADMIN |
|---|---|---|---|---|---|---|---|
| See availability in all locations | yes | yes | yes | no | yes (read) | yes | yes |
| Register contract request (temporary hold) | own branch | own branch (auto-approved) | no | no | no | no | no |
| Approve / reject a hold | no | own branch | no | no | no | no | no |
| See contracts and reservations | own | own branch | all (no editing) | no | contract no. + branch on his requests | all | all |
| Cancel PENDING request | own | own branch | no | no | no | no | no |
| Cancel APPROVED reservation / contract | no | own branch | no | no | no | no | no |
| Create production request (contract / display / stock) | no | own branch | no | no | no | no | no |
| Advance production status, expected date | no | no | no | no | yes | no | no |
| Cancel production request | no | while NEW | no | no | NEW or IN_PROGRESS | no | no |
| Open the request PDF | own contracts | own branch | yes | no | yes | yes | yes |
| Receive production, print labels | no | no | yes | no | no | no | no |
| Deliver to customer by scan | no | units in own branch | units in warehouses | no | no | no | no |
| Transfers | no | receive at own branch | create, dispatch, receive | no | no | view | no |
| Count: scan | no | no | yes | assigned sessions | no | no | no |
| Count: approve variances | no | no | up to threshold | no | no | above threshold | no |
| Catalog (models, finishes, set pieces) | no | no | yes | no | yes | view | yes |
| Opening balance / add units | no | no | yes | no | no | no | yes |
| Users, locations, settings | no | no | no | no | no | view | yes |
| Dashboards, reports, audit log | no | own branch | own warehouse | no | factory | everything | everything |
| Backup status, full Excel export | no | no | no | no | no | yes | yes |
| Run a manual backup | no | no | no | no | no | no | yes |

CEO is read-everything plus count approvals above the threshold. FACTORY_MANAGER never sees
the customer's phone number.

## 7. SCREENS (mobile-first; bottom tabs per role, max 4; sticky "امسح" where relevant)

- **Login.**
- **SALES** — tabs: المخزون | عقد جديد | عقودي | الإشعارات
  - المخزون: search by model/code/category; one card per model+finish showing complete sets
    per location, expandable to pieces with status badges.
  - عقد جديد (3 steps): (1) contract number + customer name + phone; (2) add items: pick
    category -> model -> finish, "طقم كامل" or pieces, quantity; (3) review: per piece
    "موجود — هيتمسك" / "ناقص — هيتطلب تصنيعه", then "ابعت لمدير الفرع".
  - عقودي: each contract with a progress line per piece: ممسوك بانتظار الموافقة (with
    countdown) / متسكّن / تحت التصنيع (with factory status and expected date) / جاهز للتسليم /
    اتسلّم. Cancel own pending request.
- **BRANCH_MANAGER** — tabs: المطلوب مني | العقود | طلبات التصنيع | المخزون
  - المطلوب مني (inbox, ordered by urgency): holds waiting approval (approve / reject),
    shortages that need a production request ("اعمل طلب تصنيع" opens the prefilled form),
    freed-stock offers ("سكّن من المخزون"), transfers to receive, aging reservations.
  - طلب تصنيع جديد: purpose (لعقد / للعرض في الفرع / للمخزون) -> contract (for لعقد) ->
    model and finish dropdowns -> طقم كامل or pieces + qty -> PDF upload (required for لعقد,
    shows file name + size, can replace) -> notes, needed-by date, عاجل toggle -> إرسال للمصنع.
  - طلبات التصنيع: his requests with live factory status and expected date; cancel while NEW.
  - العقود: all branch contracts, same progress view as sales; cancel with reason; deliver
    display pieces located in his branch.
- **WAREHOUSE_MANAGER** — tabs: الرئيسية | الوحدات | العمليات | الإشعارات
  - الرئيسية: live feed of holds and reservations (each row: piece, serial, branch,
    salesperson, contract number, ممسوك مؤقتاً / متسكّن), production ready to receive,
    deliveries, transfers.
  - الوحدات: scan or search -> unit page with full movement timeline and current contract.
  - العمليات: تسليم لعميل (pick contract -> scan), استلام إنتاج, تحويل, جرد (sessions,
    variances, approve), رصيد افتتاحي, طباعة ملصقات (A4 3x8 SVG: QR + serial + model + piece +
    finish).
- **COUNTER:** جلساتي -> scan screen (large camera view, running count, last 5 scans, undo)
  -> إنهاء وإرسال.
- **FACTORY_MANAGER** — tabs: المطلوب | الطلبات | المخزون (read-only)
  - المطلوب: one row per model+finish: مطلوب (new: sets + loose pieces), قيد التصنيع,
    جاهز مستني استلام, متاح في المخزن دلوقتي, number of requests, oldest request date. Expand a
    row to see its requests.
  - الطلبات: list on mobile / kanban on desktop by status. Request page: code, branch,
    requester, purpose badge (عقد رقم … / عرض / مخزون), عاجل flag, needed-by, pieces and
    quantities, notes, PDF (open inline + download), timeline. Actions: ابدأ التصنيع ->
    جاهز للاستلام; set expected date; note; cancel with reason.
- **CEO:** dashboard (units by status and location, contracts by branch and salesperson,
  holds waiting approval, open production requests by model and by branch, average time
  request -> ready, aging reservations, count accuracy %, stock older than 90 days; every
  number drills down), count approvals inbox, audit log viewer, backup status card and
  "تنزيل نسخة كاملة Excel" (Section 5A).
- **ADMIN:** users, locations, catalog + set pieces editor, settings (Section 0), Excel
  import/export (catalog, opening balance), النسخ الاحتياطي page (runs history, last restore
  test, PDFs sync, integrity alerts, "خد نسخة احتياطية دلوقتي").
- **Global:** notifications bell with actionable items, Arabic empty states that say what to
  do next, skeleton loaders, Arabic toasts, Arabic 404/500.

## 8. DESIGN SYSTEM — ANTI "AI SLOP" (mandatory)

- **Brand.** This is Grand Furniture's internal system and must look like the brand's own
  product: the same identity as grandfurnitureeg.com (cream, warm charcoal, Grand orange).
  It is still a dense work tool, not a marketing site.
- **Logo.** Use the official logo file only. If the owner placed `brand/grand-logo.png` in
  the project folder use it; otherwise fetch LOGO_URL once at scaffold time and save it to
  /public/brand/grand-logo.png (commit it). Never redraw, trace, recolor, stretch, crop,
  regenerate or "improve" the logo, and never substitute a text imitation of it. Placement:
  login screen (centered, max 160px wide), top of the desktop sidebar and the mobile header
  (height 28–32px), printed label sheets header, favicon/app icon (the same file, contained
  on a cream square). Always on cream or white with clear space around it; never on orange.
- **Font:** Tajawal (the brand font) via next/font, weights 400/500/700 only; page titles
  700, body 400, table headers and buttons 500. IBM Plex Mono for serials and codes.
  tabular-nums in tables. Body 16px on mobile, never below 15px for Arabic text except dense
  desktop tables at 14px/500; Arabic line-height 1.6.
- **Color tokens — taken from the live website theme (60 / 30 / 10):**
  - page background cream #FAF7F2; alternate band / table header #EDE9E2; cards, tables and
    inputs white #FFFFFF on the cream page;
  - text warm charcoal #1C1917; secondary text #57534E (use this, not #78716C, for small
    text on cream); captions on white #78716C;
  - borders and dividers sand #E8E2D9 (#DDD5C9 on the alternate band);
  - accent Grand orange #F5851F (hover #E5761A, pressed #A4500B, tint #FEF1E4), used ONLY for
    the single primary action of a screen, the active navigation indicator, the focus ring
    and "needs your action" counters. Text on orange is always charcoal #1C1917, exactly as
    on the website (white on this orange fails contrast). No large orange surfaces.
  - desktop sidebar: charcoal #1C1917 with #E7E5E4 text, #44403C dividers and an orange
    active marker;
  - secondary buttons: white with a charcoal border; destructive / error #B42318;
    success #2F6B4A.
- **Status badges** = an Arabic word + color (never color alone), and none of them uses the
  brand orange: متاح (text #2F6B4A on #E3EFE8), ممسوك مؤقتاً (#854D0E on #FEF9C3),
  متسكّن على عقد (#FAF7F2 on charcoal #1C1917), في الطريق (#1E40AF on #DBEAFE),
  معروض (#0F766E on #CCFBF1), تالف (#B42318 on #FDE7E4), تحت التصنيع (#475569 on #E2E8F0),
  اتسلّم (#57534E, outline only).
- FORBIDDEN: gradients, purple/indigo, glassmorphism, blobs, emoji, decorative icons, hero
  sections, marketing copy, "01/02/03" decoration, three identical stat cards as the only
  layout, black+neon, untouched default shadcn look, Inter/Roboto/Arial, any color outside
  the tokens above, orange used as decoration.
- Shape: buttons fully rounded (pill) like the website; cards, inputs and tables radius 10px;
  1px borders instead of shadows (shadow only on popovers/dialogs); touch
  targets >= 48px; table rows >= 44px; spacing scale 4/8/12/16/24/32.
- Layout: desktop = right sidebar (RTL) + dense tables; mobile = cards + bottom tabs; page
  header = title + ONE primary action. Density and clarity over decoration.
- RTL: logical classes only (ms/me/start/end); flip directional icons (rtl:rotate-180);
  serials, contract numbers and phones inside `<bdi dir="ltr">`; numbers formatted per DIGITS.
- Copy: short and direct ("اتبعت لمدير الفرع", "الكمية المتاحة 2 بس", "اتسكّنت على العقد").
  Destructive or approval actions get a one-line confirmation. WCAG AA, visible focus,
  aria-live on scan results.
- After UI work, take Playwright screenshots of every main screen (iPhone 13 + 1440px),
  review them against this section and fix violations.

## 9. SEED DATA

- seed.ts (idempotent, safe in production): locations from Section 0; ADMIN from env
  ADMIN_NAME / ADMIN_PHONE / ADMIN_PASSWORD (must_change_password); categories (غرف نوم،
  غرف سفرة، انتريهات، ركنات، غرف أطفال، مكملات); piece types (سرير، دولاب، تسريحة، كومود،
  شوفونيرة، نيش، بوفيه، ترابيزة سفرة، كرسي، كنبة 3، كنبة 2، فوتيه، ركنة، ترابيزة وسط،
  سرير أطفال، مكتب، دولاب أطفال).
- seed-demo.ts (only if SEED_DEMO=true): one user per role per location (password
  "Demo@2026"); 6 finishes; 12 models with realistic sets (e.g. نوم "لوتس": سرير1 دولاب1
  تسريحة1 كومود2; سفرة "فلورنسا": ترابيزة1 كرسي8 بوفيه1 نيش1; انتريه "مودرن": كنبة3 1
  كنبة2 1 فوتيه2; أطفال "سبيس": سرير أطفال1 دولاب أطفال1 مكتب1); ~400 units (some
  ON_DISPLAY / DAMAGED); 25 contracts covering every situation: fully held pending approval,
  approved, partly short with a NEW production request for only the missing pieces, fully
  manufactured IN_PROGRESS, READY, received and assigned, delivered, cancelled; 3 DISPLAY and
  2 STOCK production requests; 3 transfers; 1 approved count session with variances. Generate
  a small valid sample PDF at seed time (pdf-lib, devDependency) for demo requests.

## 10. TESTS (must pass in CI)

- Unit: all state machines, set availability math, requirement status math (held / reserved
  / in production / short), permissions matrix.
- Integration (real Postgres): R1 concurrency; R2 partial stock and zero stock; R3 approve,
  reject, expiry job, manager auto-approve; R4 over-request rejected, PDF required for
  CONTRACT and optional otherwise, only branch manager can create; R5 non-PDF and oversize
  rejected, download permission denied cross-branch; R6 transitions and cancel rules;
  R7 receipt assigns to the same contract, partial receipt, DISPLAY creates transfer, STOCK
  stays free; R8 freed-stock offer and race between two managers; R9 wrong-unit scan and
  partial delivery; R10 contract cancel converts in-progress requests to STOCK; R12
  thresholds; R14 cross-branch denial; R15 idempotency; append-only triggers.
- Durability (Section 5A): DELETE on each business table is blocked by its trigger; migration
  linter rejects a destructive migration and accepts an approved one; full cycle on real
  Postgres with the local storage driver as the "off-site" target: seed -> job:backup ->
  encrypted object exists and checksum matches -> restore into a scratch database with a test
  age key -> row counts equal; restore test detects a deliberately truncated dump; PDF mirror
  sets offsite_synced_at and detects a checksum mismatch; integrity check flags a unit whose
  state was tampered with; a failed backup creates the red banner and notifications; db:deploy
  refuses to migrate when the pre-deploy backup fails.
- E2E (mobile viewport): (a) sales registers contract -> warehouse sees the hold live (SSE)
  -> branch manager approves -> warehouse delivers by manual serial; (b) contract with
  missing nightstands -> manager creates production request with PDF -> factory opens the PDF
  and advances to ready -> warehouse receives -> contract shows جاهز للتسليم; (c) DISPLAY
  request without contract end to end; (d) count -> approval.
- /domain coverage >= 80%.

## 11. RAILWAY + GITHUB DEPLOYMENT

- Dockerfile: standalone Next.js listening on $PORT, host 0.0.0.0. /api/health returns 200
  only when the DB is reachable.
- Scripts: dev, build, start, typecheck, lint, test, test:e2e, db:migrate,
  db:deploy = lint migrations -> pre-deploy backup if a migration is pending (D3) ->
  "prisma migrate deploy" -> "tsx prisma/seed.ts"; db:seed:demo,
  job:housekeeping = "tsx jobs/housekeeping.ts", job:backup = "tsx jobs/backup.ts",
  restore = "tsx scripts/restore.ts" (jobs must exit when done).
- Do NOT rely on railway.json / railway.toml. Document the dashboard settings in the README:
  web service Pre-deploy Command `pnpm db:deploy`, Healthcheck Path `/api/health`, restart
  ON_FAILURE; a cron service from the same repo with start command `pnpm job:housekeeping`
  and schedule `*/15 * * * *` (UTC); a second cron service with start command
  `pnpm job:backup` and schedule `0 1 * * *` (UTC); a Postgres database with Railway's own
  scheduled backups (daily + weekly + monthly) and point-in-time recovery switched on; a
  Bucket for PDFs.
- .env.example: DATABASE_URL, SESSION_SECRET (32+ chars), APP_URL, ADMIN_NAME, ADMIN_PHONE,
  ADMIN_PASSWORD, SEED_DEMO=false, TZ=Africa/Cairo, NODE_ENV, STORAGE_DRIVER (s3|local),
  S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY,
  BACKUP_S3_ENDPOINT, BACKUP_S3_REGION, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID,
  BACKUP_S3_SECRET_ACCESS_KEY (an account at a DIFFERENT provider than the hosting),
  BACKUP_AGE_PUBLIC_KEY, BACKUP_ALERT_WEBHOOK_URL (optional), BACKUP_HEARTBEAT_URL (optional),
  ALLOW_MIGRATE_WITHOUT_BACKUP=false.
  On Railway: DATABASE_URL = ${{Postgres.DATABASE_URL}}; the S3_* variables are filled from
  the Bucket's Credentials tab / variable references (README explains this step with exact
  menu names). Fail fast at boot with a clear Arabic + English log line if any is missing.
- ci.yml: install, typecheck, lint, unit + integration tests with a postgres service
  (STORAGE_DRIVER=local).

## 12. README.md (Arabic, written for a non-technical owner)

What the system does; the workflow in Section 1 as a simple diagram; each role and what he
does every day; first login; adding users, branches and models; opening balance and label
printing day; Railway deployment step by step with exact menu paths (Postgres, web service,
two cron services, bucket, variables table); a "حماية البيانات" chapter: the three copies
(Railway backups + point-in-time recovery, the nightly encrypted off-site copy, the monthly
Excel download), how to create the off-site bucket and the age key pair (`age-keygen`) and
where to keep the private key (two separate safe places, never on the server), how to read
the backup status card, and the owner's checklist (two-factor login on Railway, GitHub and
the off-site storage; accounts on a company email with two owners; valid payment card;
never wipe the Postgres volume; a 15-minute restore drill every month). RESTORE.md is linked
from it. FAQ ("نسيت الباسورد"، "القطعة مش بتتقري"، "الحجز اتلغى لوحده ليه").

## 13. PHASES AND ACCEPTANCE CRITERIA (in order; commit after each)

- **P1 Scaffold** (Next, TS, Tailwind, shadcn RTL, Prisma 7, docker-compose, CI).
  AC: build passes; an RTL page renders in Tajawal on the cream background with the official
  logo file; /api/health returns 200.
- **P2 Schema**, migrations, triggers (append-only + no-delete), views, seeds, migration
  linter. AC: fresh migrate works; UPDATE on stock_movements fails; DELETE on a contract
  fails; linter rejects a DROP COLUMN migration; demo seed loads.
- **P3 Auth + permissions + role shells.** AC: each role lands on its own home; forbidden
  routes return 403; permissions matrix test green.
- **P4 Catalog, units, opening balance, QR labels, unit history.** AC: label sheet prints;
  scanning opens the unit page.
- **P5 Availability + contract request + hold + approval** (R1–R3, R10, R15) + SSE.
  AC: concurrency test green; warehouse feed updates in under 3 seconds; approve/reject and
  expiry work end to end.
- **P6 Storage + production requests + factory screens** (R4–R6). AC: branch manager creates
  contract / display / stock requests; PDF opens for the factory manager; demand grouped by
  model is correct.
- **P7 Production receipt + freed-stock offer** (R7, R8). AC: received units are reserved for
  the same contract; DISPLAY creates a draft transfer; offer flow and its race test green.
- **P8 Transfers + delivery** (R9, R11). AC: e2e delivery by scan passes; partial delivery
  updates the contract progress.
- **P9 Counts** (R12). AC: blind count, variances, approval adjusts stock through movements.
- **P10 Data durability** (Section 5A: backup job, PDF mirror, restore test, integrity check,
  restore script, pre-deploy backup, status card and banner). AC: the full backup -> restore
  cycle test is green; a failed backup shows the red banner; RESTORE.md is complete.
- **P11 Notifications, CEO dashboard, reports, audit viewer, Excel import/export.**
- **P12 Design QA** (Section 8 screenshots), accessibility, README, DECISIONS, final grep.

**DEFINITION OF DONE:** every AC met, all tests green, zero TODOs, README and RESTORE.md
complete, repo ready to push. Print a final summary: what was built, how to deploy, the
owner's data-protection checklist, known limitations.
