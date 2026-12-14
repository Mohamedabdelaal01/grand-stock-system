# FOLLOW-UP PROMPT 03 — Two factory divisions + whole-contract delivery

You are continuing work on this repository (Grand Furniture stock, contract reservation and
factory request system). The mega prompt and FOLLOW-UP PROMPTS 01 and 02 still apply, whether
or not 02 (domain + WhatsApp) has been built yet. This prompt changes how the factory is
organised and makes a contract leave the warehouse only when it is complete.

## The business change (authoritative for this prompt)

- The factory is split into **two divisions, each with its own manager**:
  - **Upholstery division** (قسم الانتريهات والركنات): انتريهات، ركنات.
  - **Wood division** (قسم غرف النوم والسفرة والشبابي): غرف نوم، غرف سفرة، غرف أطفال وشبابي.
- A production request goes only to the division that makes that model. Each division manager
  sees and works only on his division's requests.
- **A contract is delivered to the customer all at once.** If a contract has a living room and
  a bedroom, the living room must not leave the warehouse while the bedroom is still not ready.
  The two divisions must see each other's progress on shared contracts so they finish together.

## 0. Editable variables (in /config/company.ts + seed)

```
FACTORY_DIVISIONS = [
  { code: "UPH",  name: "قسم الانتريهات والركنات",
    categories: ["انتريهات", "ركنات"] },
  { code: "WOOD", name: "قسم غرف النوم والسفرة والشبابي",
    categories: ["غرف نوم", "غرف سفرة", "غرف أطفال وشبابي"] },
]
UNASSIGNED_CATEGORY_DIVISION = "WOOD"   # EDIT: division for categories not listed (e.g. مكملات)
PROMISED_DATE_REQUIRED       = true     # sales must enter the delivery date agreed with the customer
PRODUCTION_BUFFER_DAYS       = 3        # production "needed by" defaults to promised date minus this
COORDINATION_GAP_DAYS        = 3        # flag a shared contract when the two sides' dates differ more
PARTIAL_DELIVERY_EXCEPTION   = false    # true = branch manager may approve a partial delivery with a reason
```

Map categories by their real names in the database. If the kids' category is called
something else (for example "غرف أطفال"), map it and rename its label to "غرف أطفال وشبابي"
only if no separate youth category exists; never create a duplicate category. Record the final
mapping in DECISIONS.md.

## 1. Before you start

1. Read CLAUDE.md, PROGRESS.md, DECISIONS.md, the Prisma schema, the production and delivery
   domain services, and the notification code (in-app, and WhatsApp if follow-up 02 is built).
2. Same work loop: PLAN.md -> implement -> `pnpm typecheck && pnpm lint && pnpm test`
   (+ e2e) -> fix until green -> commit -> PROGRESS.md. One commit per part (A–E). No
   TODO/FIXME/placeholder. Ambiguity -> sensible default in DECISIONS.md, continue.
3. Section 5A data safety unchanged: additive migrations only, backfills inside the migration
   or an idempotent script run by `db:deploy`, no hard deletes, audit logs, no-delete triggers
   on new business tables, all status changes through the state machines.

## A. Divisions in the data model and permissions

- New table `factory_divisions(id, code uq, name_ar, is_active, sort)`, seeded from
  FACTORY_DIVISIONS (idempotent; production seed too).
- `categories.division_id` (FK). Backfill from the mapping; categories not listed get
  UNASSIGNED_CATEGORY_DIVISION. ADMIN can change a category's division in the catalog screen
  (audit-logged; affects only new requests).
- `production_requests.division_id` (FK, NOT NULL after backfill). Set automatically on create
  from the variant's model category. Backfill existing requests the same way. A request never
  changes division after creation; if a category is moved later, open requests keep theirs.
- `users.factory_division_id` (nullable). Rules for role FACTORY_MANAGER:
  - with a division -> sees and acts only on that division (demand, requests, rejections,
    returns with manufacturing defect, catalog of that division's categories);
  - without a division -> sees and acts on both divisions (for an overall factory manager if the
    company has one).
  - ADMIN assigns the division in the users screen. After this migration, every existing
    FACTORY_MANAGER has no division; show ADMIN a banner "حدّد قسم كل مدير مصنع" until each one
    is assigned or explicitly confirmed as "الاتنين".
- Server-side scoping (R14) everywhere: queries for factory screens, request pages, PDFs,
  photos, notifications and exports filter by division. Tests prove a division manager gets 403
  on the other division's request, PDF and photos.
- Branch managers do not choose a division; the request is routed automatically. The request
  form shows "هيروح لـ: قسم الانتريهات والركنات" (read-only) before sending.
- CEO and ADMIN see everything. WAREHOUSE_MANAGER sees the division name on every request and
  receipt.

## B. Promised delivery date on the contract

- `contracts.promised_delivery_date` (date, nullable in the DB for old contracts).
- Step 1 of "عقد جديد": "ميعاد التسليم المتفق عليه مع العميل" — required when
  PROMISED_DATE_REQUIRED is true, must be today or later. Editable later by the contract's
  BRANCH_MANAGER only (reason required, audit-logged, notifies sales and the managers of the
  divisions that have open requests on the contract).
- Production request form: "مطلوب قبل" defaults to promised_delivery_date minus
  PRODUCTION_BUFFER_DAYS (not earlier than today), still editable.
- Contract views (sales, branch manager, CEO) show: promised date, and **expected complete
  date** = the latest of: the expected ready dates of all open production requests on the
  contract (if any request has no expected date yet, show "لسه مستني تاريخ من المصنع"), plus
  "today" for pieces already reserved in stock. If expected complete > promised -> a clear
  "متأخر عن ميعاد العميل" badge.

## C. Coordination between the two divisions

**C1. Shared contracts.** A contract is "shared" when it has open production requests in more
than one division, or has a production request in one division while its other pieces are
already reserved (the contract still waits on that division).

**C2. On every request page (factory view)** add a "باقي العقد" panel: for each other part of
the same contract — the other division's requests (division, model, status, expected ready
date) and pieces already in stock ("جاهز في المخزن"). Customer name and phone are still never
shown to factory managers; contract number and branch only.

**C3. New factory tab "عقود مشتركة"** (for each division manager, scoped to contracts where his
division has an open request): one row per contract with promised date, my part (status,
expected date), the other part(s) (status, expected date) and a status chip:
- "الطرف التاني جاهز — العقد مستنيك" (the other side is READY/RECEIVED or in stock, mine is
  not READY) — sorted first;
- "فرق في المواعيد" when the two expected dates differ by more than COORDINATION_GAP_DAYS;
- "متأخر عن ميعاد العميل" when any part's expected date is after the promised date;
- "ماشيين مع بعض" otherwise.
On the demand screen ("المطلوب"), requests whose contract is waiting only on this division get
the chip "العقد مستنيك" and sort above others of the same priority.

**C4. Expected date is required to start.** When a division manager presses "ابدأ التصنيع" he
must enter (or confirm) the expected ready date. Changing it later stays possible (audit-logged).

**C5. Coordination notifications** (in-app; also WhatsApp if follow-up 02 exists — add the
events to the catalog with new `_v1` templates following the same template rules):
- `contract.waiting_on_division`: when one division's part becomes READY/RECEIVED and the other
  division's part of the same contract is not READY -> to the other division's manager(s):
  "عقد رقم {n} جاهز من قسم {x} ومستني جزء قسمك." (once per contract per day max).
- `contract.promise_at_risk`: when the expected complete date moves past the promised date
  (any expected date set/changed, or a request with no expected date 5 days before the
  promised date) -> to the contract's BRANCH_MANAGER and the late division's manager(s); a
  daily digest line for the CEO.
- `contract.dates_gap`: when the gap between the divisions' expected dates becomes larger than
  COORDINATION_GAP_DAYS -> to both division managers (once per change).
- All existing `production.*` notifications now go only to the managers of the request's
  division (plus division-less factory managers), never to the other division.

## D. Whole-contract delivery

**D1. Contract readiness.** A contract is "جاهز للتسليم" only when every remaining
requirement (required − delivered) is fully reserved (APPROVED allocations) and none of those
units is IN_TRANSIT. Otherwise its state shows what it waits for, by part: "مستني قسم الانتريهات
والركنات — متوقع 5 يناير", "مستني موافقة مدير الفرع", "ناقص — محتاج طلب تصنيع", etc.

**D2. Early parts wait.** Units reserved for an incomplete contract show to the warehouse as
"متسكّن — مستني باقي العقد" with what is missing. The warehouse home shows a list "عقود مستنية
اكتمال" (contract, branch, what is ready, what is missing and its expected date).

**D3. Delivery gate (replaces partial delivery in R9).**
- The delivery screen only lists contracts that are "جاهز للتسليم". Opening the delivery of an
  incomplete contract is refused with the exact missing parts and dates.
- On a ready contract, the warehouse must scan ALL remaining units; "سلّم" stays disabled until
  every unit is scanned (show "اتمسح 7 من 9"). Units located in a branch (display pieces) are
  part of the same check: the contract is ready only when every unit is either in the
  delivering location or already moved there by a received transfer. Delivery from two
  locations at once is not allowed; the warehouse first transfers the branch units in.
- Server-side enforcement in the delivery service, not only in the UI.
- **Exception (only if PARTIAL_DELIVERY_EXCEPTION = true):** the contract's BRANCH_MANAGER can
  press "موافقة على تسليم جزئي" with a required reason (for example the customer asked for it in
  writing). It allows ONE partial delivery of the units listed in that approval, expires after
  48 hours, is audit-logged and shown on the contract and the CEO dashboard. With the flag
  false, this button does not exist.
- Delivering the replacement of a returned piece (follow-up 01, C4 REPLACEMENT) is a full
  delivery of what remains, so it follows the same rule: everything that remains on the
  contract must be ready.
- Update the earlier tests that allowed partial delivery: they now expect refusal (or the
  exception path when the flag is on).

**D4. Readiness notification.** `contract.ready_for_delivery` fires only when the whole
contract becomes ready (not per part). When one part arrives but the contract is not complete,
sales and the branch manager get an informational in-app notification "جزء من عقد {n} وصل
المخزن ومستني باقي العقد" (WhatsApp OFF by default for this one).

## E. Screens, reports, seed, docs

- **Factory home** for a division manager shows his division name in the header. Division-less
  managers get a division filter (الكل / الانتريهات والركنات / النوم والسفرة والشبابي).
- **CEO dashboard:** a "المصنع" section split by division: open requests, started, ready not
  received, average days request -> ready (last 30 days), requests late vs needed-by, contracts
  waiting only on this division, rejections at receipt by division. Plus a "عقود متأخرة عن
  ميعاد العميل" list with the late division.
- **Branch manager:** the contract list gets columns "ميعاد التسليم" and "متوقع يكتمل" with the
  late badge; filter "متأخر".
- **Catalog:** category edit shows its division (ADMIN only).
- **Seed demo:** two division managers (one per division) + one division-less factory manager;
  categories mapped; shared contracts covering: both parts in progress on time, upholstery ready
  and wood still in progress ("العقد مستنيك"), a dates gap, one late vs promised, one fully
  ready, and one blocked delivery attempt.
- **Tests:**
  - routing: a request for a living-room model goes to UPH, bedroom to WOOD; backfill sets
    division for existing requests;
  - scoping: each division manager sees only his requests/PDFs/photos; division-less sees both;
  - notifications go to the right division only; waiting_on_division, promise_at_risk and
    dates_gap fire once per rule and are not duplicated;
  - contract readiness math (stock + two divisions + in-transit units);
  - delivery refused for an incomplete contract (server-side), "سلّم" requires all units,
    exception path only when the flag is true and only once within 48h;
  - promised date required on new contracts, edit only by branch manager with reason;
  - E2E (mobile): contract with a living room + bedroom, both short -> two requests routed to
    two divisions -> upholstery finishes and is received -> wood manager sees "العقد مستنيك" ->
    warehouse cannot deliver -> wood finishes and is received -> contract ready -> full delivery.
- **Docs:** CLAUDE.md rules (divisions, routing, whole-contract delivery); README (Arabic):
  the two divisions, how ADMIN assigns a manager to a division, the "عقود مشتركة" tab, the
  delivery rule and (if enabled) the partial exception; PROGRESS.md and DECISIONS.md.
- Final grep for TODO|FIXME|lorem|placeholder; all checks green. Print a summary: what
  changed, the migration/backfill, and what ADMIN must do after deploy (assign each factory
  manager to a division; check the category mapping).
