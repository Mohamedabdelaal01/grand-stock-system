# Grand Stock — notes for coding agents

Stock, contract and factory system for Grand Furniture (6 branches, 1 warehouse, 1 factory).
Arabic RTL, mobile first. Spec: `docs/mega-prompt-furniture-stock-system.md` (wins over
`docs/project-plan-ar.md`). Defaults and judgment calls: `DECISIONS.md`.
Next.js here is newer than most training data: read `AGENTS.md` and `node_modules/next/dist/docs/`.

## Commands
```
pnpm dev                     # local app (needs Postgres + .env)
pnpm typecheck && pnpm lint  # tsc + eslint --max-warnings=0
pnpm test                    # vitest: unit + integration (integration recreates grand_test)
pnpm vitest run --coverage   # /domain coverage gate ≥ 80% lines/statements
pnpm build && pnpm test:e2e  # Playwright, Pixel 7 viewport, fresh grand_e2e + demo data
pnpm db:migrate              # new migration (dev)  — must pass pnpm db:lint
pnpm db:deploy               # lint → pre-deploy backup if pending → migrate → seed
pnpm job:housekeeping | job:backup | restore
```
Test DB: `TEST_DATABASE_URL` (default postgresql://grand:grand@localhost:5432/grand_test).
The role needs CREATEDB (restore test makes `restore_test_<ts>` databases).
E2E: `PW_CHROMIUM` can point at a local Chromium; `tests/e2e/server.sh` owns the server.

## Layout
- `domain/<area>/service.ts` — every write. `state.ts` — the state machines (R13).
- `domain/queries/*` — read models, always scoped by role (R14).
- `domain/core` — actor, audit, codes (U-000123, C-…), errors, events (SSE), idempotency,
  notify, settings (config/company.ts + app_settings overrides), validation (digits, phone).
- `domain/stock/movements.ts` — `createUnit` / `moveUnit` / `lockUnit`: the only way a unit
  changes; each call appends a stock_movement.
- `domain/backup/*` — D3–D10 (dump, age encrypt, off-site, retention, restore test, integrity).
- `app/(app)/**` — pages; `app/actions/*` — server actions (thin: parse → domain → revalidate).
- `app/api/*` — health, health/backups, export, reports, excel, attachments, stream (SSE), v1.
- `lib/` — db (lazy Prisma proxy + `withTx`), auth, permissions (MATRIX, scope*), storage
  (local | s3), env (fail fast, Arabic + English), realtime listener.
- `jobs/`, `scripts/` — run with tsx; must NOT import `server-only` modules.
- `prisma/sql/init_extra.sql` — triggers (no delete, append-only ledgers) and views.

## Conventions
- Mutations: server action → `domain` service → `withTx` → state machine → `moveUnit` →
  `audit()` → `emit()`; client passes a `requestId` (uuid per form/scan) for idempotency.
- Never delete business rows; DB triggers block DELETE/TRUNCATE. Use status/isActive.
- Never UPDATE stock_movements or audit_logs (append-only).
- Store UTC, show Africa/Cairo (`lib/format`). Latin digits; inputs accept Arabic-Indic.
- UI copy is Egyptian Arabic. Orange (#F5851F) only for the primary action, active nav,
  focus and counters. Pill buttons, 10px radius, Tajawal.
- No dead buttons and no unfinished-work markers in code or copy.
- Errors users see: `DomainError` with an Arabic message; `ForbiddenError`, `NotFoundError`.

## Workflow (W1–W9)
1. W1 Sales registers a contract (number, customer, phone, lines: full set or pieces).
2. W2 Pieces that exist are HELD (temporary, APPROVAL_HOLD_HOURS); missing ones are SHORT.
   Never fails on partial stock. Warehouse sees holds live.
3. W3 Branch manager approves → RESERVED on the contract; rejects/expires → FREE.
   Approved reservations never expire; aging alert after RESERVATION_AGING_DAYS.
4. W4–W5 Branch manager creates a production request (CONTRACT needs a PDF; DISPLAY; STOCK).
5. W6 Factory: NEW → IN_PROGRESS → READY (expected date + note any time).
6. W7 Warehouse receives READY → new units with QR; CONTRACT purpose → reserved on the same
   contract; DISPLAY → draft transfer to the branch; STOCK → free stock.
7. W8 A unit that becomes FREE is offered to contracts short of that piece.
8. W9 Delivery of the whole contract at once (follow-up 03 D): scan every unit, then سلّم.

## Rules (R1–R17, short)
- R1 Hold/reserve in ONE tx with row locks; a unit is on at most one active allocation.
- R2 SALES (own branch) or BRANCH_MANAGER registers; same OPEN number by same person adds lines.
- R3 Only the contract branch's manager approves/rejects (reason required).
- R4 Production requests: BRANCH_MANAGER for their own branch only; quantity ≤ shortage.
- R5 PDF only (magic bytes), size limit, random key, sha256; download by permission.
- R6 Production state machine; cancel: BM while NEW, factory while NEW/IN_PROGRESS, reason.
- R7 Receipt assigns to the same contract.  R8 Freed-stock offers.  R9 Scan-to-deliver, whole contract only.
- R10 Cancellations release units.  R11 Transfers: DRAFT → DISPATCHED (IN_TRANSIT) → RECEIVED.
- R12 Counts: blind; variance ≤ COUNT_APPROVAL_THRESHOLD → warehouse manager, else CEO.
- R13 Statuses change only through state machines.  R14 Server-side scoping everywhere.
- R15 Idempotency keys.  R16 UTC stored, Cairo shown, phone `01[0125]xxxxxxxx`.
- R17 Every mutation writes audit_logs with before/after.

## Follow-up 01 rules (changes, rejections, returns)
- A Submit sends a snapshot of what the review showed; the service returns `changes`
  (TAKEN / BECAME_AVAILABLE) and the UI shows the change screen. Never reveal who took a piece.
  The review step re-checks live (SSE → read-only preview); keep `useLive().subscribe` stable.
- B Receipt lines carry good + rejected (reason enum, note, ≤ 3 photos). Rejected pieces
  create no units. READY → IN_PROGRESS (rework) happens ONLY in `receiveProduction`, via
  `assertReworkFromReceipt`; it bumps `rework_count` and is audited. (Also a partial receipt of
  an upholstery shipment: the rest is back at the supplier, no rework count; DECISIONS 110.)
- Upholstery (DECISIONS 103/104/110): «اتطلب من المورد» (`orderFromSupplier`) → «المورد بعته»
  (`advanceProduction` READY) → warehouse receipt. The warehouse receives READY only.
- C A DELIVERED unit leaves that status ONLY through `recordReturn` (`planCustomerReturn` +
  `applyCustomerReturn`, CUSTOMER_RETURN movement); it comes back FREE, good units run R8.
  Requirements change only in `decideReturn` (REPLACEMENT: delivered − 1, contract reopens via
  `assertReopenForReplacement`; NO_REPLACEMENT: delivered − 1 and required − 1). The factory
  sees MANUFACTURING_DEFECT items only, never contract or customer data.
- Photos: upload first (`uploadPhoto`, magic bytes JPEG/PNG/WebP ≤ 10 MB), then
  `linkPhotos` in the same tx as the rejection/return (`entity_attachments`). Downloads go
  through `/api/attachments/:id` → `authorizeAttachment` (same rights as the linked row).
- New migrations: additive only. `ALTER TYPE … ADD VALUE` is fine; `ALTER COLUMN … TYPE` is
  blocked by the linter. New tables add their no-delete/no-truncate triggers inside their own
  migration (`forbid_delete()`), not in init_extra.sql.

## Follow-up 02 rules (domain, WhatsApp)
- Absolute URLs only from `APP_URL` (`domain/site/urls.ts`), never from the request host. The
  session cookie is host-only. QR labels carry no URL (`GRAND:U-000123:<token>`).
- grandfurnitureeg.com is the live Shopify store: only the `stock` CNAME and Railway's TXT. Never
  suggest touching `@`, `www`, MX or the store.
- Notifications go through `notify()` (`domain/notifications/notify.ts`, re-exported as
  `notifyUsers`). Pass `event` (catalog key) + `wa.params` to get a WhatsApp copy; never put a
  customer phone in params, and pass the customer name in `wa.hideFromFactory`.
- Templates live in code (`lib/notifications/whatsapp/templates.ts`) and must pass the linter
  test. An approved template is never edited: wording changes are a new `_v2`.
- The worker is the only sender (`domain/notifications/whatsapp/worker.ts`); the webhook only
  records statuses and the وقف / شغّل words. ADMIN decides who gets WhatsApp
  (`users.whatsapp_allowed`, `setWhatsappAllowed`); the person can only stop it (وقف / settings), and
  ADMIN can't undo their stop. Sending needs allowed AND opt-in AND no opt-out (DECISIONS 92).
- `pnpm wa:templates:sync` refuses until APP_URL is the production domain and domain:check
  passes. No override flag. Never log the access token (`redact()`).

## Phone notifications (DECISIONS 94)
- `notify()` also queues a `push_deliveries` row per recipient with an active `push_subscriptions`
  device (`enqueuePush`); the notifications worker sends them (`pushTick`, `WebPushSender`).
  Devices are never deleted (disabled). Keys VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY; none = hidden.
- `public/sw.js` only shows pushes and opens the link; no caching. `app/manifest.ts` is for the
  iPhone home-screen install. A device belongs to `actor.realId ?? actor.id`.

## Follow-up 03 rules (factory divisions, whole-contract delivery)
- Two divisions in `factory_divisions` (UPH انتريهات/ركنات, WOOD غرف نوم/سفرة/أطفال وشبابي +
  anything unmapped, `config/company.ts`). A request's `division_id` comes from its model's
  category at creation and never changes. A FACTORY_MANAGER with `factory_division_id` sees only
  that division (requests, PDFs, photos, rejections, defects, demand, catalog edits; 403
  otherwise); without one he sees both. Notify factory managers with
  `factoryManagers(tx, divisionIds)` (division managers + division-less ones), never by role.
- Contracts carry `promised_delivery_date` (required on new ones when PROMISED_DATE_REQUIRED);
  only the contract branch's manager moves it, with a reason (`updatePromisedDate`).
- `domain/contracts/readiness.ts` (`contractState(s)`) is the one answer for "where is this
  contract": ready = everything owed reserved, nothing IN_TRANSIT (any number of places: each
  place delivers its own part, `deliveryPlan` filters by the actor's place, DECISIONS 93); `waits` by
  part; expected complete; late vs promised; shared. Reuse it, don't recompute.
- Starting a request (→ IN_PROGRESS) needs an expected ready date. Coordination rules live in
  `domain/factory/coordination.ts` (`evaluateCoordination` after anything that moves a request or
  the promised date; `coordinationSweep` in housekeeping) and fire once per rule via the
  contract columns `waiting_notified_on`, `risk_notified_at`, `late_notified_at`, `dates_gap_key`.
  promise_at_risk has two stages, each once per slip and always through `raiseRisk` (DECISIONS 121,
  125): early «ممكن يتأخر» against `warehouseBy` (never before `earliest_when_promised`) and late
  «هيتأخر» after the customer's day. The daily sweep also plans work with no date yet (wood queue;
  upholstery not ordered: `supplierPlan`). dates_gap fires once per contract.
- Another showroom's display (DECISIONS 93): pieces or whole sets, DISPLAY_BORROW hold, the CEO
  decides (`borrow.decide`); approved pieces stay in that showroom (no transfer), its manager sees
  the contract (`scopeContracts`) and delivers them. Contract page: `borrowShortageFromDisplay`.
- Delivery is whole-contract only: `deliveryPlan` → `checkDeliveryScan` (read-only) →
  `deliverContract` with every unit id. The only exception is a `partial_delivery_approvals`
  row (flag PARTIAL_DELIVERY_EXCEPTION, BM of the branch, reason, 48 h, used once).
  `contract.ready_for_delivery` fires once per readiness (`ready_notified_at`); an early part
  sends `contract.part_arrived` instead.

## Factory capacity (DECISIONS 97)
- `domain/factory/capacity.ts` is the one place for sets-per-day: `pieceShares`/`linesSets`
  (piece = share of its set, بوف = 0), `queueOrder`, `planQueue` (pure), `divisionSchedule`,
  `finishIfAdded`, `factoryEarliest`, `requestPlan`. Plans are computed on read, never stored.
- Upholstery suppliers (DECISIONS 117): `supplierWeeklySets` per supplier; load and days in
  `domain/factory/supplier-capacity.ts` (`supplierLoads`, `finishAt`, `supplierChoices`,
  `expectedFromSupplier`, used by `orderFromSupplier`). Tests run with it empty (global-setup).
- `product_models.default_supplier` (DECISIONS 118) pre-picks the supplier of a new upholstery
  request in `insertProductionRequest`; edited only through `saveModel` (must be on the list).
- Queue order changes only through `moveInQueue` (`production.reorder`, NEW requests, same
  priority). Limits live in settings `factoryDailySets` / `factoryOffDays` (0 = no queue).

## Demo time machine (DECISIONS 120)
- `domain/core/clock.ts`: with env TIME_MACHINE=on (never on the production domain) the global `Date`
  is shifted by app_settings `clockOffsetMs` (a coming day starts at noon Cairo). Use `new Date()` / `cairoToday()` as usual (they
  follow it); use `realNow()` only for the time machine itself. Set only through `setToday`.

## Delivery dates (DECISIONS 101)
- The promised date is picked on the contract review, never before `previewContract().earliest`
  (`domain/contracts/earliest.ts`, enforced again in `createContractRequest`). Tests run with the
  lead days and the wood queue at 0 (global-setup); `earliest-delivery.test.ts` turns them on.
- Custom colour finishes (`isCustomFinishCode`: C-… / X-OTHER) are never taken from stock or a
  showroom: keep that filter in any new unit picker.
- Upholstery (DECISIONS 125): the earliest day also waits behind the model's supplier when he has a
  weekly number (`supplierPlan` / `supplierFinishIfAdded`: what he has + NEW requests still to be
  ordered from him). No supplier on the model, or no weekly number: the lead days only.
- A first date, or a date moved earlier, stops at `promisedDateFloor` (`domain/contracts/date-floor.ts`,
  inside `applyPromisedDate`; later is always free). Registration and that floor write
  `contracts.earliest_when_promised`; nothing else does.

## Stock target (DECISIONS 109)
- A model's target sets in the main warehouse = `variants.stock_target_sets ?? lowStockSets`.
  `stockLevels` / `restockNeeds` (`domain/production/restock.ts`) and `lowStockSweep` both use it;
  the factory page's «المخزون» panel shows it. Only `setStockTarget` (`stock.target`) changes it.

## Nothing from another branch without the CEO (DECISIONS 126)
- A contract takes by itself only from the warehouses and its own showroom (`pickFreeUnits`,
  `freeCounts`, freed offers). Another branch's system piece, on display or in stock: a
  DISPLAY_BORROW reservation (`borrow.decide`). A set that is not on the system (outside DISPLAY line)
  from another showroom: `approval_requested_at` + `decideOutsideDisplay`; until approved the contract
  is not ready (`contractState().floorWaiting`) or closable. Pure helpers in `domain/contracts/floor.ts`.
- Any transfer leaving a showroom needs the CEO's acceptance, DELIVERY included. A new way to take
  pieces must keep all of this.

## Outside lines (DECISIONS 119)
- Standard models only in the contract form (`catalogTree({ standardOnly: true })`). Custom work is
  a `contract_outside_items` line (whole sets, or `pieces` [{name, qty}] labelled by `outsideWhat`) (`domain/contracts/outside.ts`): MADE («تصنيع») only takes factory
  room (`countingOutsideWhere`; wood queue in `divisionSchedule`, supplier week in `supplierLoads`)
  until `finishOutside`; DISPLAY («من المعرض – خارج السيستم») only tells the showroom. Neither has
  units, holds or scans; the contract's last delivery ticks them «اتسلّم» (`deliveryPlan().outside`,
  `outsideIds`), an all-outside contract closes with `handOverOutside`. A MADE line moves the whole
  contract to `outsideMadeDays`. DISPLAY is whole sets only. A MADE line must be marked «وصل المخزن»
  (`markOutsideArrived`) before the contract is ready (`contractState().outsideWaiting`) or handed over.
- Whatever follows a request to its day also follows a MADE line (DECISIONS 124): `supplierFollowUp`
  rows (`kind` REQUEST | OUTSIDE, `why`), `changeDateFromOutside`, the suppliers report, the alert in
  `reserveFarContract`. A new rule for requests goes to both. `editContract` takes outside lines
  off (`removeOutsideItems`, CANCELLED) and adds them; MADE only on a contract that still waits.
- Start day (`domain/factory/start-day.ts`): far-contract requests and MADE lines start at customer's
  day − `farReserveDays` − lead days; `planQueue` items take `notBefore`. Don't plan them from today.

## Simple UI (DECISIONS 123)
- Menu: `lib/nav.ts`. `DAILY` per role (≤ 5, in sight; first 4 = phone tabs), `RARE` folded in
  «حاجات تانية» / `/more`. A new page goes in `PAGES` with a one-line `hint`, then in RARE unless the
  role opens it every day. Every role lands on `/home` (`homeTodo` in `domain/queries/home.ts`,
  big buttons in `lib/home-actions.ts`).
- `/help` (`lib/help.ts`) quotes button texts as «…»: change one, change the other (unit test).
- "Where is this contract": `contractStep` + `StepLine` / `StepBox`; don't word it again elsewhere.
  One needed button on top of a page; details go in a `Fold` (components/domain/page.tsx).
- Factory requests: cards under 1024px (`factory/cards.tsx`), the sheet above it; a new action or
  field goes in both. E2E: `login(browser, user, { desktop: true })` for the sheet, `openFold`.

## Reports (DECISIONS 96)
- Each report is a builder in `domain/reports/<kind>.ts` returning a `ReportDoc` (tiles, views,
  filters, sections of cards or tables). `/reports/[kind]` renders it with `ReportView`; the API
  route renders the SAME doc with `reportWorkbook` (Excel). Change the doc, never one side only.
- Stock parts come from `stockBucket` (one part per unit); full sets use `completeSets`.

## No labels (DECISIONS 105)
- Setting `labelsEnabled` (default off): nobody scans or sees a serial. Render serials with
  `<Serial>` (components/domain/serial.tsx), never a bare `<Code>{u.serial}</Code>`; hide print and
  scan UI when off. Counts made while off are QUANTITY sessions (`setCountQuantity`). E2E runs with
  the switch on (server.sh); `no-labels.spec.ts` turns it off and back on.

## Bays, missing parts, hand-overs (DECISIONS 106)
- `stock_units.bin` changes only through `setUnitBin` (BIN_CHANGE movement) or `createUnit`;
  `moveUnit` clears it when the piece leaves the shelf. Bays must be in settings `warehouseBins`
  (`assertBin`). Services in `domain/stock/places.ts`, reads in `domain/queries/places.ts`.
- `unit_missing_parts` (open until resolved) and `contract_deliveries` (append-only, one row per
  `deliverContract`, handedBy/shippedBy from settings `deliveryStaff` / `shippers`).

## Places (DECISIONS 107)
- A showroom holds display only (sound pieces are ON_DISPLAY, `openingStatus`); the warehouse
  never has ON_DISPLAY. The warehouse manager's opening balance and counts are the warehouse only
  (`openingPlaces`, `createCountSession`); a showroom's balance is its branch manager's.

## Contract edit, maintenance, supplier and performance reports (DECISIONS 113–116)
- `editContract` (`domain/contracts/edit.ts`) is the only way pieces leave an open contract short of
  cancelling; additions reuse `registerContractRequest`. Each save appends a `contract_changes` row.
  Pieces lock once the contract is in manufacturing (`manufacturingStarted`, DECISIONS 122): only
  the customer's name and phone change after that.
- Maintenance (`domain/maintenance/*`): `recordMaintenance` / `scheduleMaintenance` /
  `completeMaintenance` / `cancelMaintenance` through `maintenanceMachine`; reads scoped by
  `scopeMaintenance`. The factory hears of a defect without customer data.
- Reports `suppliers` (UPH only, `availableReports` hides it from wood managers) and `performance`.

## Durability (D1–D10)
No hard deletes (triggers) · append-only ledgers · migration linter + PRE_DEPLOY backup ·
nightly encrypted off-site dump (age public key only on the server) · PDF mirror with
checksum · Sunday restore test · nightly integrity check · red banner + alerts + heartbeat ·
manual backup + full Excel export · `pnpm restore` + RESTORE.md.
