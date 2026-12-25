# Decisions

Defaults and judgment calls made while building, so nobody has to rediscover them.

## Business defaults
1. **Locations.** 6 branches as on the website (FSL فيصل, NSR مدينة نصر, MAD زهراء المعادي,
   HLW حلوان, AIN عين شمس, ALX رشدي - الإسكندرية), one warehouse **WH1 "المخزن الرئيسي"**, one
   factory **FAC "المصنع"**, plus a virtual **TRN "في الطريق"** for units in transit. The owner
   confirmed 1 warehouse + 1 factory + 6 branches (one manager each, sales under him) and kept
   the default names (editable any time in الإدارة ← الفروع والمخازن, or `config/company.ts`).
2. **Settings** (config/company.ts, overridable in الإدارة ← الإعدادات): hold 24h, aging alert
   30 days, display units reservable, contract numbers unique per branch, count approval
   threshold 3, PDF max 15 MB, Latin digits, Africa/Cairo. `digits` stays config-only: the UI
   always shows Latin digits and accepts Arabic-Indic input everywhere.
3. **Contract numbers** are unique per branch (CONTRACT_NUMBER_SCOPE=branch). The same
   salesperson re-entering an OPEN contract number adds lines to it; anyone else gets an error.
4. **Delivered units keep commitment RESERVED** with status DELIVERED, so the contract and the
   unit history keep pointing at each other.
5. **Freed-stock offers (R8)** are made only for IN_STOCK units, not display pieces, so a
   showroom is never emptied by an automatic offer.
6. **Transfers** keep removed items as rows with a `removed` flag (no deletes).
7. **A transfer closes itself** when the last unit is scanned in; "قفل الاستلام" closes it
   early and marks the rest missing.
8. **Production detail `/production/[id]`** is one page for every role; what you can do on it
   depends on your role. After a full receipt the page keeps a "اطبع الملصقات" button for the
   received units.
9. **Dashboard** is CEO/ADMIN only (enforced in the query, not just the page). Reports are
   offered per role and scoped to the user's branch/area.

## Technical
10. **Next.js 16 with `cacheComponents` off.** Pages are dynamic and per user; freshness comes
    from SSE + `router.refresh()` (debounced) instead of a cache layer.
11. **Realtime**: Postgres LISTEN/NOTIFY → one SSE stream per tab → refresh. 20 s polling
    fallback when the stream is down.
12. **Idempotency**: an `idempotency_keys` table keyed by the client's `requestId` (uuid per
    form mount / per scan). Kept 30 days.
13. **Forms** use controlled React state + zod on the server (react-hook-form was dropped as
    unused weight). shadcn-style components are hand-written in `components/ui` for RTL.
14. **Logo** comes from the owner's uploaded file, converted and served locally from
    `/public/brand/grand-logo.png` (`company.logoPath`), so the app never depends on the
    website being up.
15. **Labels page** lives outside the app shell (`/labels`) so it prints clean A4 sheets
    (3 × 8, QR SVG, "start after N used labels").
16. **Manual backup** ("خد نسخة احتياطية دلوقتي") runs in the web process, fire-and-forget,
    refusing to start if another DB backup started within 30 minutes.
17. **Backups pick pg_dump/pg_restore matching the server's major version**; the image ships
    clients 16, 17 and 18 side by side (`PG_BIN_DIR` overrides). A newer client can emit
    settings an older server rejects.
18. **One Docker image** for web, both crons and the pre-deploy step; it keeps full
    `node_modules` and sources so tsx jobs, migrations and the restore tool run inside it.
    No railway.json: the dashboard settings are documented in README.
19. **The restore test runs Sundays** (Cairo time) or always with `BACKUP_RESTORE_TEST=always`;
    PRE_DEPLOY backups skip PDFs, pruning and the integrity check to keep deploys fast.
20. **Primary bucket URL style**: virtual-hosted by default; `S3_FORCE_PATH_STYLE=true` for
    older Railway buckets. The off-site client uses path style whenever an endpoint is set
    (R2, B2, MinIO).
21. **E2E** runs against the production build on a Pixel 7 viewport with a fresh `grand_e2e`
    database and the demo data; tests read the DB only to pick data, every change goes
    through the UI. `PW_CHROMIUM` lets a machine use an already-installed Chromium.
22. **Demo data** (`SEED_DEMO=true`) is created through the domain services, not raw inserts,
    so it is consistent with every rule. Password `Demo@2026` for all demo users.

## Follow-up 01

23. **Live review trigger**: stock events from a contract submit carry the piece ids; events
    without ids (other screens) re-check too. The re-check is debounced 400 ms and is the same
    read-only preview, so it never holds anything.
24. **Change screen wording for a branch manager**: the title is "اتسجل، بس فيه تغيير" and the
    last line points to the contract page, because a manager registers directly instead of
    sending to themselves. Sales see the exact wording of the spec.
25. **Snapshot scope**: one entry per contract line and piece (`lineRef = "<line>:<piece>"`), the
    same key the review rows use. A changed count is reported only when the snapshot was sent.
26. **Rework clears `ready_at`** so the factory's "ready" time measures the last round; the
    first start time is kept. `rework_count` counts receipts that rejected something.
27. **Rejection reasons are an enum** (`RejectionReason`) with Arabic labels in
    `domain/production/labels.ts`; "سبب تاني" needs a note of at least 3 letters (form, service
    and a DB CHECK).
28. **Photos are uploaded first, then linked** in the same transaction as the rejection/return,
    like request PDFs. Unlinked photos are visible only to their uploader and are removed by the
    housekeeping job after a day, as unlinked PDFs already are.
29. **"جودة المصنع"** is visible to the CEO, admin and the factory manager (it has no customer
    data); the month is the Cairo calendar month.
30. **Where a returned piece lands**: a branch manager receives it at their own branch, the
    warehouse at its own warehouse (or the first active one). Moving it later is a normal transfer.
31. **`qty_required` may be 0** (CHECK relaxed from ≥ 1 to ≥ 0) so "من غير بديل" keeps the line
    and its history instead of deleting it; the contract counts as delivered when every line has
    delivered ≥ required.
32. **Replacement reopens the contract** through `assertReopenForReplacement` in
    `domain/contracts/state.ts` (DELIVERED or OPEN only); the requirement's `qty_delivered` drops
    by one and the usual shortage flow (production or "سكّن من المخزون") takes over.
33. **The factory sees only factory-defect returns** (`MANUFACTURING_DEFECT` items), never the
    contract, customer or branch; photos of those items are downloadable by the factory.
34. **"سكّن من المخزون"** uses the same allocator as contracts (warehouse first, then the
    contract's branch, then other branches; display only when ticked and allowed) and creates an
    approved MANAGER_DIRECT reservation, so the warehouse sees it in "التسليم" right away.
35. **A decision note is required** for both choices (min 3 letters, form + service + DB CHECK),
    so the CEO can read why a piece was or was not replaced.
36. **Every rejection sends the request back to the factory** (the request can't be complete
    while a rejected piece is missing). The demo therefore shows one request still being remade
    and one that was remade and received, rather than a rejection that leaves the request READY.

## Follow-up 02

37. **Production stays free of demo data**: `SEED_DEMO=false` on Railway, because no-delete
    triggers would keep demo rows forever. Trying the system with demo data needs a separate
    environment.
38. **Railway layout**: Amsterdam region (closest to Cairo among Railway's regions) for the
    database, the services and the bucket; the web service listens on a fixed `PORT=3000` so the
    public domains' target port matches the Dockerfile.
39. **domain:check "same deployment"** compares the build in `/api/health` (the deployed commit)
    with the web service's own health via `DOMAIN_CHECK_ORIGIN_URL` when set, else with the
    checker's own commit; when neither is known the build comparison is skipped and only "this is
    grand-stock" is checked.
40. **The last domain check is stored in `app_settings` (key `domain_check`)**; it is status, not
    a business row, and the settings reader ignores unknown keys.
41. **The redirect is a 308 for every method** and skips `/api/health*` (Railway's healthcheck
    hits the internal address) and `/api/webhooks/*` (Meta must reach the exact callback URL).
42. **The log driver skips the "approved template" check**: templates can only be approved by
    Meta, and the sync is refused until the domain is live, so with the log driver every message
    is "sent" to the log. The cloud driver sends only APPROVED templates (24 h wait, then SKIPPED).
43. **Coalescing needs the rows to be claimed together**: the worker debounces NOTIFY by 1.5 s, so
    a burst from one action is claimed in one pass. Rows already sent in the 90 s window count
    toward the 4-event threshold, so a long burst switches to one batch for the rest.
44. **The batch message is a new delivery row** (`id = group_id`, client key `batch:<group>:…`);
    the grouped rows keep their own keys with status GROUPED, so history stays complete.
45. **Unknown Meta error codes are retryable** (attempts still stop at 6), so a new code never
    drops a message silently. Codes are kept on the row and shown in Arabic on the admin page.
46. **A worker that died mid-send** leaves SENDING rows; after 5 minutes they go back to PENDING.
    Meta has no idempotency key, so this can duplicate a message in that rare case; losing it
    would be worse.
47. **The webhook answers 500 when processing fails** so Meta retries; inbound rows are deduped by
    message id and statuses never move backwards (read → delivered is ignored).
48. **Daily summary covers yesterday** (Cairo), sent at 10:45 before showrooms open; branch
    managers who switch it on get their branch's numbers, everyone else the company's.
49. **The first-login card shows even while WhatsApp is off**, so consent is collected before
    launch; the test message is queued only when WHATSAPP_ENABLED is true.
50. **Integrity alerts now go to the CEO too** (they were ADMIN only), to match the catalog's
    system events (ADMIN + CEO).
51. **"Ready for delivery" is computed after approvals, factory receipts and fills from stock**:
    when everything still owed on a contract is reserved, sales, the branch manager and the
    warehouse get `contract.ready_for_delivery`.

## Follow-up 03 (factory divisions, whole-contract delivery)

52. **Category → division mapping:** انتريهات and ركنات → UPH; غرف نوم, غرف سفرة and the kids'
    category → WOOD; anything not listed (today مكملات) → WOOD via
    `UNASSIGNED_CATEGORY_DIVISION`. ADMIN can move a category later; requests already made keep
    their division.
53. **"غرف أطفال" is renamed in place to "غرف أطفال وشبابي"** (same row, same id) when no
    شبابي category exists, so the spec's name is used without a duplicate category.
54. **Existing factory managers start without a division** (they see both) and ADMIN gets a
    banner until each one is set; "الاتنين" is the explicit choice for a general manager.
55. **Defaults:** PROMISED_DATE_REQUIRED true, PRODUCTION_BUFFER_DAYS 3, COORDINATION_GAP_DAYS 3,
    PARTIAL_DELIVERY_EXCEPTION false. Contracts made before the change keep a null promised date
    (no lateness computed for them).
56. **READY counts as "today"** for a division's expected date; a request still without a date
    makes the expected complete date unknown, and 5 days before the customer's date it raises
    promise_at_risk once (housekeeping).
57. **Chip order on "عقود مشتركة":** the other side ready > late vs the customer > dates gap >
    on track. A contract counts as shared when it has open requests in two divisions, or one
    division while other pieces are already reserved.
58. **Delivery happens from one place:** if a contract's units sit in a branch and the
    warehouse, the warehouse transfers them first; the deliverer is whoever holds that place
    (warehouse manager or the branch's manager). Scans are only checked; one call delivers all.
59. **The CEO's daily line is in-app only** (once a Cairo day, kept in app_settings
    `coordination.digest_day`), so the approved WhatsApp daily summary template is untouched.
60. **The partly-delivered demo contract is now a ready one** (partial delivery no longer exists
    without the exception); the demo has two division managers (`factory.uph`, `factory.wood`)
    and the old `factory` account is the general manager.


## Website catalog: pictures and custom colours

61. **A custom colour is a finish** (`C-<code>`, named "لون <code>"), created the first time a
    salesperson adds a انتريه/ركنة in that colour (`resolveColorVariants`). Its variant copies the
    standard (`STD`) variant's set. Stock, holds, shortages, production requests and freed-stock
    offers then stay per colour with no special cases. Only categories of the divisions in
    `customColorDivisions` (UPH) allow it; everything else uses the registered finishes.
62. **Different colours inside one set become one line per piece** in the contract (each piece in
    its own colour variant); a set in a single colour stays one SET line. An empty colour box
    means the standard finish.
63. **Model pictures are https links** (`product_models.image_url`, usually the website's
    Shopify CDN image), not files in our storage: set from the catalog form or the Excel import's
    optional 8th column. Re-importing fills or changes the picture of an existing model and the
    display name of an existing finish (the standard finish is "استاندر"); codes never change.
64. **A انتريه/ركنة set can differ per customer** (e.g. one فوتيه instead of two): in "طقم كامل"
    the form shows each piece's count. A changed count, like a mixed colour, turns the set into one
    PIECE line per piece; the catalog's set itself stays as defined.
65. **A colour is made of parts, per piece, in every category** (owner, 2026-12-14): تنجيد,
    قشرة or دهان, each with its code (a bed: تنجيد 512 + قشرة W12; a dining chair: دهان 7 +
    تنجيد 40). The parts are normalised and ordered (`domain/catalog/color-spec.ts`), so the same
    colour is always the same finish: code `C-<10 hex of sha256(key)>`, name "تنجيد 512 · قشرة W12".
    The first version's single "لون 512" (`C-512`) is still accepted and keeps its finish. The
    contract form, display/stock production requests and the opening balance all offer it; only
    انتريهات/ركنات let sales change piece counts in a full set (`adjustableSetDivisions`).
66. **Pieces that exist in an unknown colour** are recorded in the opening balance as "لون مختلف
    (من غير كود)" (`X-OTHER`, one finish per model); contracts and production requests need a code.
67. **Photos of a physical piece** (`UNIT_PHOTO`, linked to `stock_unit`): taken in the opening
    balance (every unit of the line gets them) or later on the unit page, by the warehouse anywhere
    or a branch manager for his own branch, at most 3 per unit. Any role that sees stock may open
    them (a unit carries no customer data). The stock card shows them per location, so sales know
    what each showroom displays and in which colour.
68. **A branch manager records his own showroom** (owner, 2026-12-14: pieces already on display at
    go-live): the opening balance opens for him as "رصيد المعرض", limited to his branch
    (`units.opening`, checked in `addOpeningBalance`), lines start as "معروضة", with colours and
    photos. He doesn't print labels: the units join the warehouse's label queue. Later display
    pieces keep the normal flow (DISPLAY request → receipt → transfer → scan).
69. **The demo can mirror production** (owner, 2026-12-14: "نسخة طبق الأصل"): `SEED_DEMO=accounts`
    seeds the same branches, the website catalog (`prisma/data/website-catalog.xlsx`, the file the
    owner imports in production) and the test accounts, with no sample products, stock or
    contracts. `SEED_DEMO=true` keeps the full sample data for screenshots and e2e.
70. **Dining rooms with two نيش** (owner, 2026-12-15): لوكس، ميرا، بودا، بيور جولد and ماريو have
    نيش × 2 in the standard set (website workbook + `prisma/data/website-catalog.xlsx`). Re-importing
    the workbook updates the count of an existing set piece and reports it (`summary.counts`); a
    single model can also be changed from the catalog page (piece counts per finish).
71. **بوف in every bedroom set, optional** (owner, 2026-12-15): the website workbook gives each غرفة
    نوم a بوف × 1, and bedroom sets become reshapeable in the contract form like انتريهات/ركنات
    (`adjustableSetCategories`): sales sets بوف (or كومود) to 0, 1 or 2 per contract; a changed
    count becomes one line per piece. The piece type بوف is also in the base seed.
72. **Cancelling a unit registered by mistake** (owner, 2026-12-15): the unit page gets
    "الغي القطعة (اتسجلت غلط)" with a required reason. It is the `ENTRY_VOID` movement into the
    new status `VOID` (one way, nothing deleted, history kept). Only FREE units in the warehouse, a
    showroom or damaged; a held/reserved unit is released from its contract first. Warehouse manager
    and ADMIN anywhere; a branch manager only for units that entered as his own showroom's opening
    balance and are still there (anything else may be real stock: count or transfer it instead).
    CEO and ADMIN get a notification; an unprinted label leaves the print queue. VOID units are out
    of every stock view, count, report and export like DELIVERED/LOST, and stay searchable on /units.
73. **The owner's real opening stock, loaded once** (owner, 2026-12-15: "دول كل اللي عندي في
    المخزون وامسح اي حاجة تانية"): `prisma/data/stock-load-2026-12-15.json` (35 full sets in WH1)
    is applied by the seed when `STOCK_LOAD_FILE` points at it (`domain/stock/load.ts`). It first
    re-imports the website catalog (so bedroom sets carry their بوف), then cancels every unit still
    stock anywhere (ENTRY_VOID, holds released first, IN_TRANSIT left alone and counted), then
    creates the full sets. The file's marker is an idempotency key: the load runs once per database,
    so the variable can stay set without repeating it.
74. **Stock page filter "الكل / المتاح بس"** (owner, 2026-12-15): two pills under the search on
    /stock. "المتاح بس" keeps models with at least one free piece (in stock or on display free);
    the choice stays in the URL with the search and category. Default stays "الكل".
75. **A full set on display counts on the stock card** (owner, 2026-12-15): a showroom whose free
    display pieces make a complete set shows "N طقم معروض" next to the sets in stock
    (`displaySetsByLocation`), instead of "مفيش طقم كامل متاح".
76. **Find a model by typing; add several at once** (owner, 2026-12-15): every model picker
    (contract form, production request, opening balance) is a search box (`ModelSearch`: name, code
    or category, Arabic-normalised, optional category filter) instead of category → model lists.
    In the contract form each pick becomes its own block (finish, full set or pieces, colours) and
    "ضيف الـN للعقد" adds them all; "قطع" is a checklist with a count per piece, so several pieces
    go in at once. A model with a single or استاندر finish starts on it.
77. **Search as you type; mouse picks work** (owner, 2026-12-15): the search forms on /stock,
    /contracts, /units and /audit (`LiveSearchForm`) update the list after a short pause while
    typing, at once on a filter change, and show everything again when the box is emptied; Enter
    and the button still work. In `ModelSearch` an option keeps focus on mouse down, so a slow
    click picks it instead of the list closing on blur first.
78. **Moving pieces between showrooms and the warehouse needs the receiver's yes** (owner,
    2026-12-15): the warehouse manager (from any place) or a branch manager (from his own
    showroom) picks pieces by model, with "+ طقم كامل", and the free units are chosen at the
    sending place. Unless the sender is also the receiver, the receiving side (the destination's
    branch manager, or the warehouse manager) is notified and accepts or rejects with a reason
    (rejected = cancelled, nothing moves). After acceptance the sender dispatches; the receiver
    scans or presses "استلمت كل القطع". A showroom gets the pieces on display, the warehouse in
    stock. Transfers carrying reserved units for delivery (DELIVERY) and the draft a DISPLAY
    receipt creates keep the old flow (no acceptance). Picked transfers can't be edited: cancel
    and make a new one.
79. **Low stock in the main warehouse warns the factory** (owner, 2026-12-15): housekeeping
    (every 15 min) counts free full sets per standard-finish model in WH1. Under `lowStockSets`
    (default 2, 0 = off, in /admin/settings) the model's division managers get one notification;
    it fires again only after the count recovered and dropped again. The first look at a model
    only records it, so models already low on day one don't all fire.
80. **Every piece stays linked to its contract** (owner, 2026-12-15): the contract page lists every
    unit ever allocated to it, by serial, with what happened (held/reserved where it is now,
    "اتسلّمت للعميل", "رجعت مرتجع" with condition and reason, "اتفكّت من العقد"). The unit page
    shows the contract it is on now, or the last one with the same states
    (`domain/queries/unit-trail.ts`, delivery marks `DELIVERED_RELEASE_REASON`).
81. **Cancelling after delivery** (owner, 2026-12-15): a partly delivered contract can be
    cancelled: the rest is released like a full cancel, requirements shrink to what was
    delivered and the contract closes as DELIVERED with the reason ("الباقي اتلغى"). Pieces the
    customer gives back go through a return; when every piece came back with no replacement the
    contract ends CANCELLED ("اتلغى بعد التسليم", `assertCancelAfterReturns`). Money is outside
    the system.
82. **One demo login for every role** (owner, 2026-12-16): the demo account `nour` (ADMIN,
    password Demo@2026, made by the demo seed) gets a "جرّب كـ" bar above every page and can act
    as any active user (any role, branch or factory division); "ارجع لحسابي" goes back. The
    choice is a cookie with the target's id and everything done meanwhile is recorded as that
    user. It works only for usernames in `DEMO_ROLE_SWITCH` (production too since 91). Nothing is ever deleted (no-delete rule): wrong
    data is cancelled or voided instead (cancel contract/transfer, "الغي القطعة", deactivate user).
83. **Sales register themselves** (owner, 2026-12-16): `/signup` (link on the login page) takes
    name, phone, username, password and branch, and makes a closed SALES account
    (`signup_status` PENDING, `is_active` false). The branch's manager (or ADMIN) approves or
    rejects with a reason in "المطلوب مني" / المستخدمين; the person learns the outcome when he
    logs in with the right password. A rejected request may be sent again (same row reused).
    3 requests per device per 10 minutes. Every other role is still made by ADMIN.
84. **Far contracts go to the factory** (owner, 2026-12-16): a new contract whose promised date is
    more than `farContractDays` (10) away holds nothing. After the branch manager approves it
    (immediately when he registers it) every missing piece becomes an automatic CONTRACT request
    (`is_auto`, no PDF, "مطلوب قبل" = promised − productionBufferDays) — even when the warehouse
    has the piece, because making it takes about as long. Freed-stock offers skip it. On
    `reserve_from` (promised − `farReserveDays`, 3) housekeeping reserves from free stock whatever
    is still not delivered/held/reserved (source FAR_AUTO) and alerts the branch manager, sales,
    warehouse and CEO about pieces nobody has. Factory output that arrives after the stock covered
    the piece stays FREE (replenishes the warehouse). Rejected = a normal shortage handled by hand.
    Moving the promised date moves `reserve_from`. Both numbers are admin settings (0 = off).
85. **Transfers wait for the CEO** (owner, 2026-12-16, replaces the receiver's acceptance of 78):
    every transfer between showrooms and the warehouse (`transfer.approve`, CEO) is accepted or
    rejected (reason) by the CEO before anything leaves; the sender and the receiving side are told
    either way. The receiving side only sees it coming and still confirms arrival ("استلمت كل
    القطع"). The CEO dashboard lists the waiting ones ("نقل مستني موافقتك"). The draft transfer a
    DISPLAY production receipt makes for its branch was already decided by the branch manager and
    does not wait.
86. **Tasks per account** (owner, 2026-12-16): ADMIN opens "الصلاحيات" on any account and turns any
    task of its role off (`users.perm_denies`) or gives it a task of another role
    (`users.perm_grants`) after a warning naming the role the task belongs to ("المهمة دي أصلاً
    لـمدير فرع، متأكد؟"). A given task follows that role's rules (`roleFor`/`grantRole` in
    `lib/permissions.ts`): a showroom account does branch tasks on its own branch only; any
    account does warehouse / factory / CEO / ADMIN tasks the way that role does them. Branch-only
    tasks can't be given to accounts with no branch. Menus, visibility scopes (contracts,
    production, returns, transfers, counts, reports, audit) and approval notifications follow the
    same rules. ADMIN can't turn off his own users page. Every change is audited
    ("user.permissions") and works from the account's next page.
87. **Display pieces** (owner, 2026-12-17): a contract may take display pieces from its OWN showroom
    freely, even when the warehouse has them ("من المعروض"). Another showroom's display is never
    taken piece by piece, because the showroom must not keep a broken set. Only its WHOLE
    displayed set may be taken, only for a full-set line that free stock can't give, and only after
    that showroom's manager approves: the review step offers "معروض <فرع>" per line; the set is
    HELD under its own reservation (source DISPLAY_BORROW, `approver_location_id`) that appears in
    that manager's "المطلوب مني" and expires like any hold. On approval it is reserved on the
    contract and a DELIVERY draft transfer to the contract's branch is opened for him to send
    (no CEO step: the showroom's manager already decided). Refused, expired or cancelled → the set
    stays on display and the branch is told; if the contract's shortages were already approved the
    pieces go to the factory (88).
88. **Shortages go to the factory on their own** (owner, 2026-12-17): when the branch manager
    approves a contract's held pieces, or registers the contract himself, every missing piece
    becomes an automatic CONTRACT request (`is_auto`, like 84), one per model.
    `contracts.shortages_approved_at` remembers the agreement. A sales contract that holds nothing
    waits in "المطلوب مني" for "ابعت النواقص للمصنع" (also on the contract page). The PDF form stays
    for requests the manager wants to describe himself.
89. **نواقص مخزون** (owner, 2026-12-17): the factory's "المطلوب" page lists, per division, standard
    models whose pieces in the main warehouse no longer make whole sets: sets = the most-present
    piece's count, missing = what each piece lacks for that many sets minus what open STOCK
    requests to the warehouse already bring (manual ones included). The division's manager presses
    "صنّع" (never automatic) → a STOCK request to the warehouse (`is_restock`), received like any.
90. **The CEO decides borrowed display sets** (owner, 2026-12-17, replaces "that showroom's
    manager approves" in 87): a branch asking for another showroom's whole displayed set waits for
    the CEO (task `borrow.decide`), on his dashboard ("أطقم معروضة مستنية موافقتك", counted in the
    اللوحة badge). That showroom's manager no longer sees it in "المطلوب مني": he is told when it
    is asked for, refused, expired or cancelled, and on approval he gets the delivery transfer to
    send (no second CEO step: needsAcceptance false). The housekeeping reminder goes to the CEO.
91. **Acting in place of another account** (owner, 2026-12-17): the CEO gets an "اشتغل مكان" bar
    listing branch managers only, and acts as one fully (his inbox, approvals, production
    requests). The tester account of 82 now works on production too: env `ROLE_SWITCH_USERS`
    (old name `DEMO_ROLE_SWITCH` still read), and only for an ADMIN account, so a self-registered
    sales user with the same username gets nothing. The allowed target is re-checked on every
    request, not only when switching. Every audit row written while acting keeps the account
    acted as in `user_id` and the real person in `audit_logs.acting_user_id`; starting and ending
    are audited (`auth.act_as`, `auth.act_as_end`), and the log reads "X مكان Y". On production
    the owner creates the `nour` account himself (Admin → المستخدمين, role ADMIN) so its password
    is his alone.
92. **ADMIN decides who gets WhatsApp** (owner, 2026-12-17, replaces "opt-in is the person's own
    act"): Admin → واتساب → "مين يستلم واتساب" has a switch per account (`users.whatsapp_allowed`,
    off for everyone until ADMIN turns it on) and its WhatsApp number. Turning it on opts the person
    in and queues one test message, unless they had stopped it themselves. The first-login card is
    gone and nobody can turn WhatsApp on for themselves. The person can still stop it (settings or
    «وقف», Meta's rule); ADMIN sees "وقّفها بنفسه" and can't override it. «شغّل» from an account
    ADMIN did not turn on is recorded but sends nothing ("هتوصلك لما الإدارة تشغّلها"). The worker
    skips such deliveries as `not_allowed`. Audited as `whatsapp.allow` / `whatsapp.disallow`.
93. **Pieces from another showroom's display** (owner, 2026-12-17 evening, replaces "never piece by
    piece" and the delivery transfer of 87/90): a contract may take single pieces or a whole
    displayed set from any other showroom, offered even when the warehouse has them ("لا تمام
    عادي"): in the review step (per line, "معروض <فرع>") and on the contract page's shortages for
    the branch's manager ("من معرض تاني", per piece or "كل الناقص من معرض" per model,
    `borrowShortageFromDisplay`). The pieces are HELD under a DISPLAY_BORROW reservation until the
    CEO approves; that showroom's manager is only told. Approved pieces stay where they are (no
    transfer): the customer gets them from that showroom. A contract is ready when everything is
    reserved and nothing is in transit, wherever the pieces are; each place then hands over its
    own part (the warehouse its pieces, a branch manager those in his showroom), and the contract
    closes when the last place delivers. The lending showroom's manager sees the contract
    (`scopeContracts`) and gets the ready notice. Refilling the showroom stays manual (its manager
    asks for a display request), as the owner chose.
94. **Phone notifications instead of WhatsApp** (owner, 2026-12-17/18: asked for a free way, chose
    "إشعارات الموبايل ببلاش" on a card, then "(أ)"): every in-app notification also goes to the
    phones of its person as a Web Push notification, if they turned it on on that phone. Anyone
    can turn it on for their own notifications (no ADMIN switch); the device stays the real
    person's while acting as another account. Same words and link as the in-app row; tapping
    opens that page. The per-event switches on "إعدادات الإشعارات" apply (an event switched off is
    not sent; one off by default for the role needs a switch on). Quiet hours hold non-urgent ones
    like WhatsApp; urgent go at once. Android: Chrome asks once. iPhone (iOS 16.4+): only from the
    home-screen icon, so the card shows how (manifest + apple-touch-icon added). Turning it on
    sends a first "اشتغلت" message. Devices live in `push_subscriptions` (never deleted: turned off
    or "gone" from the push service = disabled), messages in `push_deliveries`, sent by the
    notifications worker (`pushTick`, retries with backoff, 5 attempts). Keys: VAPID_PUBLIC_KEY /
    VAPID_PRIVATE_KEY (`pnpm push:keys`), subject = APP_URL; without them nothing shows. The
    WhatsApp card on the settings page only shows once WhatsApp is enabled. The Twilio driver that
    was built first is parked unmerged (project files, whatsapp-twilio/).
95. **"اتمسح" button on delivery** (owner, 2026-12-18): on the delivery page every piece has an
    "اتمسح" button that ticks it without the camera or typing the serial. The rest is unchanged
    (every piece of the place's part must be ticked or scanned before "سلّم"); the delivery's
    audit row lists the pieces ticked by hand (`byHand`).
96. **Reports as pages, downloaded in the same look** (owner, 2026-12-18: the raw Excel list was
    "مش عملي ومش احترافي"; "اه ويكون بينفع يتحمل عادي"; "ولما يتحمل يبقي بنفس التفنيطة ونفس
    المنظر"): each report (المخزون، العقود، طلبات التصنيع، التحويلات، الجرد) opens as a page at
    `/reports/<kind>` with summary tiles (a tile shows only that part), filters and a view switch:
    stock أطقم / قطع منفردة, contracts عقد عقد / بالفرع, production طلب طلب / بالموديل, transfers
    and counts one by one / بالمكان. The sets view gives per model and place the full free sets
    (from the catalog's pieces per set), the free pieces left over, and what is reserved, held,
    on display (a whole displayed set is said as "طقم كامل"), in transit or damaged; every number
    opens its serials. Each unit counts in one part only, in the unit badge's order (damaged,
    transit, reserved, held, display, free). Every builder returns one `ReportDoc`
    (`domain/reports/doc.ts`); the page (`ReportView`) and the Excel (`reportWorkbook`) are both
    drawn from it, so the file has the same title, tiles, cards/tables, colours and order, plus a
    "السيريالات" sheet for stock. "نزّل Excel" exports exactly the view and filters on screen;
    "نزّل PDF" is the browser's print sheet with a print header (logo, time, filters). Scopes are
    unchanged (branch manager: his branch; warehouse manager: warehouse places; factory: its
    division's requests). Downloads are audited (`export.report` with view and filters).
97. **Daily factory capacity and the production queue** (owner, 2026-12-18: the wood factory
    makes at most 10 sets a day). Settings: `factoryDailySets` per division (WOOD 10, UPH 0 =
    no limit) and `factoryOffDays` (Friday by default), both in الإدارة ← الإعدادات. A full set
    counts 1; a single piece counts as its share of the set (1 ÷ the set's made pieces, so a
    5-piece bedroom's wardrobe is 0.2; in a table + 8 chairs + buffet each chair is 0.1);
    pieces bought in (`capacityExcludedPieces`, today only "بوف") count 0. All room types weigh
    the same. Each division with a limit has one queue: started requests (IN_PROGRESS) first,
    then URGENT, then `production_requests.queue_pos` (NULL = by created_at). The plan
    (`domain/factory/capacity.ts`, computed on every read, nothing stored) fills working days
    from today up to the limit and spills the rest into the next working day; what turned READY
    today is taken off today's room. `production.reorder` (factory manager of the division,
    CEO) moves a waiting request one place up or to the top inside its priority; the whole
    group is renumbered and audited. Screens: a card on /factory (today X of 10), /factory/schedule
    (today, the coming days, the queue with planned days and "قدّم / للأول"), the request page
    (place in the queue and planned day; it pre-fills the start date). Contract form: the first
    step shows the earliest delivery of one new set per division; the review shows, for the short
    pieces, the day the factory would finish them at the end of today's queue plus
    `productionBufferDays`, and warns (does not block) when the promised date is earlier.
98. **Four dates on every contract** (owner, 2026-12-19): the contract page and the contracts
    report (page + Excel) show "خلص في المصنع" (latest `ready_at` of the contract's production
    requests), "وصل المخزن" (latest production receipt), "استلمه العميل" (`delivered_at`, or the
    latest DELIVER movement while part is delivered) and "ميعاد العميل" (promised date). A date
    with "(جزء)" means some of it happened and the rest hasn't yet; "لسه" = not yet; "من المخزون" =
    nothing on the contract went to the factory. Computed on read in `domain/contracts/milestones.ts`.
99. **Shorter catalog on the demo** (owner, 2026-12-19): the demo is wiped (fresh database) and
    re-seeded with `SEED_DEMO=accounts` plus `DEMO_CATALOG_FILE=prisma/data/demo-catalog.xlsx`,
    the website workbook cut to the owner's 29 models (his "ركنة لاين" = ركنة لايرز, confirmed on a
    card). Production still uses `prisma/data/website-catalog.xlsx` unchanged; if a model's rows
    change there, change them in the demo file too.
100. **Only the owner's models on production** (owner, 2026-12-19): deploy once with
    `CATALOG_KEEP_MODELS=<comma-separated model codes>` on the web service; the seed calls
    `keepOnlyModels`, which turns off (never deletes) every other active model, audited. Units of a
    turned-off model stay on record, unless `CATALOG_KEEP_VOID_REASON` is also set: then their live
    units are cancelled (ENTRY_VOID with that reason, holds released, labels dropped). The owner chose
    that for production: the 20 opening sets of his 8 dropped models were registered by mistake. Clear both variables after that deploy: left on, it would turn
    off any model added or turned back on later. A model comes back with the normal catalog edit.
101. **Delivery date from the factory days, 100% payment reminder, custom colours always made**
    (owner, 2026-12-19, "نفذ" after the understanding was confirmed). (1) The contract form no
    longer asks for the date on the first step: after the pieces, the review shows "أقرب ميعاد
    تسليم متاح" and the date input starts on it; an earlier day is refused (form and
    `createContractRequest`, PROMISED_TOO_EARLY); a later day is fine. `domain/contracts/earliest.ts`:
    all held → tomorrow; a short piece → today + `leadDaysWoodStandard` (7) / `leadDaysWoodCustom`
    (15) / `leadDaysUph` (10, standard or custom); a division with a daily limit → not before the
    day after its queue finishes the pieces; the latest wins. Worked out as if holding from stock,
    so a far contract gets the same earliest day. A branch manager moving the date later
    (`updatePromisedDate`) is not limited. (2) `paymentReminderDays` (5) before the promised day the
    contract's salesperson gets "حصّل 100% من العميل" (housekeeping, `payment_reminded_at`, once per
    date; moving the date clears it). (3) A custom colour piece (finish C-… / X-OTHER) is always
    made for its contract: never picked from the warehouse or any showroom (`pickFreeUnits`,
    borrow queries), never offered when freed (R8), "من المعروض" and fill-from-stock refuse it.
    All four numbers are in الإدارة ← الإعدادات.
102. **Factory "طلبات الفروع" as a sheet, with a supplier per upholstery request** (owner, 2026-12-19,
    from his old delivery sheet "تأكيد تسليمات"). `/factory` now opens on a sheet for both divisions:
    one row per production request (open ones + those closed in the last 30 days, `factorySheet`),
    columns in the old sheet's order: العقد، الموديل، الحالة، ميعاد التسليم (the contract's promised
    day, the same one sales picked, else "needed by")، المورد، القطع، الفرع، متوقع يجهز، ملاحظة،
    اتطلب يوم. Whoever has `production.advance` edits in place: status offers only the machine's
    next steps (تحت التصنيع asks for the expected date when none is set, ملغي asks for the reason,
    `production.cancel`); supplier, expected day and note save on change. Every column has an
    Excel-style filter (sort, search, tick values with counts, filtered by the other columns); date
    columns also take a range (متأخر، النهارده، بكرة، الـ 7 / 30 يوم الجاية، آخر 7 أيام، من / لحد).
    The old grouped view is still there as "بالموديل" (`?view=models`).
    Supplier: only for `supplierDivisions` (UPH, انتريهات وركنات: outside workshops); the wood view
    has no supplier column and a wood row shows "—". New column `production_requests.supplier`
    (free text, so a name removed from the list stays on old requests), list in settings
    `suppliers` (default = the old sheet's list: المصنع، ايوب، عهد، النمراوي …), edited by ADMIN in
    الإعدادات; `setProductionSupplier` refuses other divisions, names not on the list and cancelled
    requests, audited, nobody notified. Shown on the request page and in the production report.
103. **Upholstery is ordered from the supplier with one button; the status moves by itself**
    (owner, 2026-12-19). In the factory sheet (and on the request page) a NEW انتريهات / ركنات
    request has "اتطلب من المورد" (needs a supplier; the request page picks it in the same step).
    `orderFromSupplier` stamps `production_requests.supplier_ordered_at`, sets IN_PROGRESS
    (`started_at`), expected day = today + `leadDaysUph` unless a later one is set, closes R8 offers,
    notifies the branch, audited (`production.supplier_order`). From then nothing is manual: no
    status dropdown, no "جاهز", `advanceProduction` refuses it; the warehouse sees it in "مستني
    استلام" and receives it straight from IN_PROGRESS (`isReceivable`: READY, or IN_PROGRESS with
    `supplier_ordered_at`). A partial receipt stays IN_PROGRESS; complete → RECEIVED. The sheet's
    status then reads where it went (`sheetStatusText`): "اتسلّم في المخزن", or for a showroom
    display "في الطريق لـ <فرع>" until that showroom receives the transfer, then "اتسلّم في <فرع>".
    Cancel (NEW only, from the sheet's status list or the request page) is unchanged. Wood keeps
    the manual steps. The sheet's "تاريخ كتابة العقد" column (owner's wording) is the day the contract was written (the
    request's own day when there is no contract); a new column "اتطلب من المورد" holds the
    order day, with the same date filters.
104. **Upholstery never goes "ready" by hand; the warehouse sees what each supplier is making**
    (owner 2026-12-19: the supplier sends the pieces straight to the warehouse). For the UPH
    division `advanceProduction` refuses both steps (start and ready): the only way forward is
    "اتطلب من المورد", then the warehouse receipt. A one-time migration marks UPH requests that
    were already started by hand as ordered on their start day, so the warehouse can receive
    them. The warehouse home has a section "جايلي من موردين الانتريهات" (`warehouseFeed().fromSuppliers`)
    with a chip per supplier and its count to filter (`?supplier=`): model, pieces still due,
    supplier, order day, expected day (red when past), branch and destination; opening one is
    where the warehouse records the arrival. "جاهز في المصنع" now lists wood READY only. Demo seed
    and tests drive requests through `prisma/demo-flow.ts` (`startRequest` / `markReady`), which
    follows the division's real path.
105. **No QR labels or serials for now: one admin switch** (owner, 2026-12-19: "مش هيعرفو دلوقتي
    يعملو الموضوع دا"). Setting `labelsEnabled` (الإعدادات → «الملصقات والسيريال»), default off.
    Units are still created one by one with a serial and a print-queue row, so turning it on later
    brings the labels back with nothing to redo. While off:
    - Counts open in `count_sessions.mode = QUANTITY`: the counter types how many of each piece
      (`count_quantities`, one row per piece, editable while OPEN, last number counts). The list
      is the pieces recorded at the place (names only, numbers stay hidden in a blind count) plus
      «قطعة مش في القايمة». Submit (`computeQuantityVariances`, pure): fewer → that many MISSING
      units, free ones first; more → LOST units of that piece come back (UNEXPECTED), the rest are
      EXTRA (approval creates a new unit with COUNT_ADJUST_FOUND; ON_DISPLAY in a showroom). A
      listed piece nobody typed counts 0. Same R12 threshold. Scanned sessions keep working.
    - Delivery: no scanner; «اتسلّمت» per piece (recorded as ticked by hand, DECISIONS 94).
      Transfers: no scanner; «استلمت كل القطع» or «وصلت» per piece. Returns: «راجعة» on the list
      of pieces the customer has (`returnableUnits`).
    - No serial or QR on screen (`<Serial>` reads the switch from `LabelsProvider` in the app
      layout), no print buttons, no «طباعة ملصقات» link; `/labels` explains the switch. Reports
      drop serial chips and the serial column (`withoutSerials`); the full Excel backup export
      keeps serials. Unit search also matches the piece name.
106. **Warehouse bays, missing parts, who handed over and who carried** (owner 2026-12-19, after
    comparing the warehouse's old Google Sheet: "نفذ اللي تشوفه صح"; the owner's team enters the
    data, nothing is imported). Three things the sheet tracked that the system did not:
    - **Bay (باكية)**: `stock_units.bin`, from the admin list `warehouseBins` (default ب1–ب5،
      ح1–ح5، مكتب، ح مكتب, الإعدادات → «المخزن والتسليم»). Only for pieces in a WAREHOUSE place
      with status IN_STOCK/DAMAGED. Picked on the opening balance (warehouse places only) and on the
      factory receipt, changed on the unit page or several at once on `/warehouse/bins` (a chip per
      bay with its count, plus «من غير مكان»). Each change appends a `BIN_CHANGE` movement (same
      place/status) and an audit row (`units.bin`, WAREHOUSE_MANAGER/ADMIN). `moveUnit` clears the
      bay when the piece leaves the shelf (another place, transfer, delivery, lost, void). A bay
      removed from the list stays on its pieces (shown as "مش في القايمة") but takes no new ones.
      The delivery list shows each piece's bay so the team knows where to pull it from.
    - **Missing part (ناقصها جزء)**: a whole missing piece is simply not entered; a piece that is
      here without a small part (برواز، رف، قرصة) gets a `unit_missing_parts` row (note, who,
      when), open until «اتستكمل» (who, when, optional note). Recorded on the opening balance per
      row or on the unit page; listed on `/warehouse/parts` (and the warehouse home tile).
      `units.parts`: WAREHOUSE_MANAGER and ADMIN anywhere, BRANCH_MANAGER on his showroom's pieces
      only. Delivering a piece with an open missing part is allowed but the delivery page shows a
      red warning. Rows are never deleted.
    - **Hand-over (مين سلّم ومين شحن)**: every `deliverContract` appends a `contract_deliveries`
      row (place, user, piece count, optional `handedBy` from `deliveryStaff`, optional
      `shippedBy` from `shippers`, both admin lists). Append-only (no update, no delete). Shown on
      the delivery page («اتسلّم قبل كده») and the contract page («التسليم للعميل»).
    Factory stages (the sheet's empty «مراحل التصنيع» tab) were left out: nobody filled them.
107. **Showrooms are all display, the warehouse has none; the warehouse manager keeps to the
    warehouse; "طقم كامل" in the opening balance** (owner 2026-12-19: "الفروع ملهاش مخزون الفروع
    كله معروض … مدير المخزن ملهوش علاقة غير بالمخزن"). `openingStatus`: a sound piece entered
    for a showroom is ON_DISPLAY (the Excel "سليمة" too), ON_DISPLAY is refused for the
    warehouse; the form asks سليمة / تالفة in the warehouse and nothing in a showroom.
    `openingPlaces`: the warehouse manager records the warehouse only (a showroom is its branch
    manager's, ADMIN anywhere); the Excel import follows the same rule. Counts open on a
    WAREHOUSE only (`createCountSession`). The unit page lost «حطها في العرض» / «شيلها من
    العرض» (`changeCondition` takes MARK_DAMAGED / REPAIRED only); a repaired showroom piece goes
    back ON_DISPLAY. The opening form's «طقم كامل» adds one set by the catalog's count per piece
    (− takes one back, the line shows how many whole sets), and a model with one colour picks
    it. Transfers, returns and receipts are unchanged.

108. **Contracts page in tabs: short, complete, due, delivered** (owner 2026-12-21: "عايز العقود
    اللي اتسلمت تظهر للمدير المخزن … ظاهرله كل العقود واللي ناقص فيها و اللي كاملة و اللي
    اتسلمت واللي المفروض تتسلم"). /contracts (already in the warehouse manager's side menu)
    swaps the status drop-down for tabs with counts: المفتوحة · ناقصة · كاملة وجاهزة · المفروض
    تتسلّم · اتسلّمت · ملغية · الكل (`contractViews`, same scope as the list, so every role gets
    them for its own contracts). كاملة = `contractStates().ready`; ناقصة = every other open one;
    المفروض تتسلّم = open with the customer's date passed or within `DUE_DAYS` (7), earliest
    first. Search stays inside the chosen tab; an empty result points to «الكل». Old
    `?status=` links still work. A delivered contract's card shows the day it was handed over.
109. **The factory sees the warehouse stock beside its requests, and what each model lacks**
    (owner 2026-12-21: "مدير المصنع بتاع الاخشاب يظهرله الاستوك برضو في الجنب و كل موديل ناقصه
    كام واحدة علشان يكمل الاستوك"). The factory page («المطلوب») has a «المخزون» panel: on a
    computer it sits beside the requests (sticky), on a phone it is folded on top with the count of
    short models. One row per standard model of the division (custom colours are made to order):
    free full sets in the main warehouse «في المخزن X من Y طقم», what is missing as whole sets plus
    loose pieces («ناقص: 1 طقم كامل + كومودينو × 1»), loose pieces, pieces already ordered for
    the warehouse, and «صنّع». Y is the model's own target (`variants.stock_target_sets`, set by the
    CEO / ADMIN from the panel, action `stock.target`, audited) or the shared `lowStockSets`
    setting (default 2, now labelled «المخزن الرئيسي لازم يبقى فيه من كل موديل»), so one number
    drives both the low-stock alert and the target. `restockPlan(pieces, target)`: sets = the larger
    of the target and the most-present piece (a broken set above the target still completes);
    missing per piece = sets × per-set − free − already ordered. «صنّع» stays manual (DECISIONS 89)
    and orders exactly that. The UPH division gets the same panel (it had «نواقص مخزون» before).
110. **Upholstery: the warehouse receives only after «المورد بعته»** (owner 2026-12-21, on a card,
    after trying it on the demo: the warehouse could record an upholstery request minutes after
    «اتطلب من المورد», with the supplier's day still weeks away). Partly reverses 103/104: after
    the order, the upholstery manager has one more step, «المورد بعته» (request page button, or
    the sheet's status list «عند المورد / المورد بعته»), which is `advanceProduction` to READY
    (only once ordered; starting by hand is still refused). `isReceivable` is READY only, for
    both divisions; the receipt refuses an ordered request still IN_PROGRESS with "لسه عند
    المورد". The warehouse managers get "المورد (…) بعت طلب … — سجّل الاستلام لما يوصل", the
    branch "المورد بعت طلب … للمخزن". A partial receipt of an upholstery shipment sends the
    request back to IN_PROGRESS (the rest is still at the supplier; no rework count unless pieces
    were rejected) until «المورد بعته» again; the warehouse receipt still closes it RECEIVED by
    itself (owner: "يتعمل اوتوماتيك … فيتشال من عنده"), so it leaves the manager's open list.
    Labels for an ordered request: IN_PROGRESS "عند المورد", READY "المورد بعته — في الطريق
    للمخزن". The warehouse home's supplier section lists what was sent first (oldest send first),
    marked «المورد بعته — سجّل الاستلام», then what is still «لسه عند المورد»; "جاهز في المصنع"
    keeps requests not ordered from a supplier. Requests already ordered before this change wait
    for «المورد بعته» like new ones.

111. **Upholstery manager follows up with the supplier 3 days before the customer's day** (owner
    2026-12-21: "قبل استلام العميل قبلها ب ٣ ايام يخش علي التابة دي يظهرله الحاجات اللي فاضلها ٣
    ايام والمفروض تيجي من المورد علشان يتابع مع المورد"). Setting `supplierFollowUpDays` (default
    3, admin settings, 0 = off). The factory page (when upholstery is shown) opens with «تابع مع
    المورد»: every upholstery request still NEW / IN_PROGRESS / READY whose customer day (the
    contract's promised date, else the request's "needed by") is within that many days or already
    passed, late first, with the pieces still to come (ordered − received), the supplier and the
    day it was ordered, «<supplier> بعته — في الطريق للمخزن» once «المورد بعته» was pressed (110), or
    «لسه ما اتطلبش من المورد» in red. Chips filter by supplier so the
    manager calls each one about his list; a card opens the request. Housekeeping
    (`supplierFollowUpSweep`) sends each upholstery manager one in-app/phone line a Cairo day,
    from 9 AM, only when the list is not empty (count, how many late, how many not ordered),
    linking to `/factory#supplier-follow-up`. No WhatsApp template (a new template needs Meta
    approval). Read model and sweep in `domain/production/supplier-follow-up.ts`, scoped by
    `scopeProduction` (a wood manager never sees it).

112. **The upholstery manager moves the customer's date after the supplier, with a reason**
    (owner 2026-12-21: "بعد ما يأكد عايزه لو هينفع يغير معاد التسليم تاني ويذكر السبب علشان يظهر
    لمدير الفرع و السيلز"). Read as the customer's delivery date (the one the follow-up list
    counts down to). Each card of «تابع مع المورد» that is on a contract has «غيّر ميعاد التسليم»
    (date ≥ today + reason, `changeDateFromSupplier`, production.advance in the request's own
    division, upholstery only, request still open). It moves the contract's promised date through
    the same core as the branch manager's edit (`applyPromisedDate` in
    `domain/contracts/promised-date.ts`: lock, audit with the reason, payment reminder re-armed, far
    reserve day moved, coordination), and tells the contract branch's managers and the salesperson
    («… — كلّم العميل», body names the supplier and the reason) plus other factory divisions still
    owing pieces; never the person who did it. The contract page lists every date change from the
    audit log («ميعاد التسليم اتغيّر»: from → to, reason, who, when; `promisedDateChanges`). The
    branch manager keeps his own edit on the contract page.

113. **The branch manager edits an open contract** (owner 2026-12-21: "اعمله", after "العميل غيّر
    رأيه أو غيّر اللون"). «عدّل العقد» on the contract page, for the contract branch's manager while
    the contract is OPEN (`contract.edit`). One screen: the customer's name and phone, «شيل» on each
    piece still owed (never more than required − delivered), and new pieces or sets added the same
    way as the contract form. A colour change is «شيل» the old colour + add the new one in ONE save.
    A reason is required whenever pieces change. Taking a piece off releases its extra allocations
    (pending first, newest first; freed units run R8), shrinks NEW factory lines and cancels NEW
    requests left empty; a started request whose pieces are no longer owed is not stopped: it turns
    into a STOCK request (the warehouse receives it as free stock) and the factory is told. Taking
    everything off is refused («الغي العقد» / «الغي الباقي» exist for that). Additions go through
    the same registration as a new contract (`registerContractRequest`: held / short, the earliest
    day; if it is after the promised date the review warns and the manager moves the date). R2 now
    also lets the branch's manager add lines to a salesperson's OPEN contract by its number. Each
    save writes an append-only `contract_changes` row (summary lines), audit `contract.edit`, and
    tells the salesperson; the contract page lists «التعديلات».

114. **After-sales maintenance** (owner 2026-12-21: "تمام اعملها"). The piece stays with the
    customer (a piece that comes back is a return). «طلب صيانة» on a contract with delivered
    pieces: its salesperson, its branch's manager or the warehouse manager picks the pieces (≤
    delivered), the kind (عيب تصنيع / كسر أو خدش / تركيب أو ضبط / حاجة تانية), the problem and up
    to 3 photos. The branch's manager or the warehouse manager sets who goes (admin list
    `maintenanceStaff`, or a typed name) and the day (≥ today; again to move it), then «خلصت» with
    what was done, or cancels with a reason. Codes `MNT-YYYY-000001`. `/maintenance` lists them by
    tab (مستني ميعاد / اتحدد ميعاد / خلصت / الكل) in each role's scope (`scopeMaintenance`); the CEO
    sees all. A manufacturing defect tells the factory managers of the piece's division (piece,
    model and problem only; never the customer or the contract number). Tables
    `maintenance_requests` + `maintenance_request_items` (no delete).

115. **Upholstery suppliers report** (owner 2026-12-21: "تمام اعمله"). `/reports/suppliers`, for
    the CEO / ADMIN and the upholstery factory manager (a wood-only manager doesn't get it). A
    request counts for its supplier from «اتطلب من المورد»; it is "sent" at «المورد بعته» (or the
    warehouse receipt for older requests). Per supplier: ordered, pieces, still there, still there
    and past the customer's day, sent, sent after the customer's day, average days from ordered to
    sent, and «في الميعاد» %. Late suppliers first. The customer's day = the contract's promised
    date, else the request's needed-by day. List view: one row per request. Period = the day it
    was ordered.

116. **Branch and salesperson performance report** (owner 2026-12-21: "اعمله"). `/reports/
    performance`: contracts written in the period (default this month), per branch (CEO / ADMIN)
    and per salesperson (the branch manager sees his branch only): written, pieces, still open,
    delivered, delivered after the customer's day, past the day and still not delivered,
    cancelled, and «اتسلّمت في الميعاد» %. No money (the system holds no prices).

117. **Weekly capacity per upholstery supplier** (owner 2026-12-21: "متوسط طاقة انتاج المورد عهد
    الاسبوعية ٥٠ موديل"). Read as 50 sets a week, counted like the factory's daily limit (97): a full
    انتريه / ركنة = 1, a single piece = its share, بوف = 0. Setting `supplierWeeklySets` (supplier →
    sets a week; missing or 0 = no limit; default `{ "عهد": 50, "ايوب": 25, "حمزه": 6 }`, owner
    gave ايوب and حمزة the same day), edited in الإدارة ← الإعدادات
    beside the supplier list. What a supplier has = his upholstery requests ordered and not sent
    yet (IN_PROGRESS with `supplier_ordered_at`), oldest order first; `planQueue` spreads his week
    over the working days of `factoryOffDays` (`domain/factory/supplier-capacity.ts`, computed on
    read). (1) «اتطلب من المورد» sets the expected day to the latest of: the old rule (today +
    `leadDaysUph`, or a later day already set) and the day this order would be done behind what he
    has. (2) The factory page (when upholstery shows) has «شغل الموردين»: per supplier with a limit,
    "عنده X طقم من Y في الأسبوع", a bar (red past a week's work) and the day he clears it; suppliers
    without a limit are listed only when they hold orders. (3) Picking a supplier (request page, and
    the sheet's supplier list for NEW requests) shows each one's load; on the request page the day
    it would be done there, and a red warning (never a block) when that is after the customer's day.
    The contract form's earliest delivery is unchanged (the supplier is picked later).

118. **Each upholstery model has its supplier** (owner 2026-12-21: "انتريه باريس بتاع المورد عهد …
    ركنة بسمة بيعملها ايوب وبيعملها عهد برضو فدي ممكن تبقي يدوي"). `product_models.default_supplier`
    (NULL = picked by hand). A new production request of an upholstery model starts with that
    supplier (`insertProductionRequest`, every path: manual, far, shortage, «صنّع»); the upholstery
    manager can still change it before «اتطلب من المورد». Edited in the catalog (model dialog,
    «المورد اللي بيعمله», upholstery categories only, must be on the settings supplier list); the
    model card shows it. The migration sets the owner's list by model code: عهد — LIVING-PARIS,
    LIVING-NIGHT, LIVING-WARDA, CORNER-ZARA, CORNER-KARMA, CORNER-LAYERS; ايوب — LIVING-CHAMPION,
    LIVING-CALIVAR, LIVING-NERO; محمد علي — LIVING-NINJA, LIVING-NEW-WARDA; CORNER-BASMA by hand.
    Open NEW upholstery requests with no supplier take their model's. A database seeded later
    from scratch starts without them (set them in the catalog).

119. **Standard only: custom work stays in the old system, the new one counts its factory room**
    (owner 2026-12-21: "السيستم دا للاستاندرات فقط … يتحسبو في الانتاج بس انها بتاخد مساحة من
    قدرة المصنع … هيسلموها من السيستم القديم اللي هو الشيت"). The contract form (new and edit)
    offers no «لون خاص» and lists no custom-colour variants (`catalogTree({ standardOnly })`); the
    service still accepts old custom variants. A contract may carry outside lines
    (`contract_outside_items`, `domain/contracts/outside.ts`):
    - «تصنيع» (MADE): category, whole sets (qty) or pieces picked with a count each (owner: "اختار
      القطع وعدد كل واحدة"; names from the category's models plus one typed «قطعة تانية», stored
      in `pieces` jsonb, qty = their total), note. Never held, received or delivered. It takes
      room in its division — wood: the daily queue (`divisionSchedule`, a set = 1, a piece = a
      fifth, `outsidePieceShare`); upholstery: the supplier's week once the upholstery manager
      picks him and presses «اتطلب من المورد» (`orderOutsideFromSupplier`, `supplierLoads`) — from
      the moment the contract counts (near contract at once; far one after its branch manager's
      approval) until «خلصت» / «المورد بعته» (`finishOutside`). Owner: "لو في العقد حتة تصنيع خاص
      هيبقي تسليم العقد كله بعد ٣٠ يوم": the earliest delivery of the whole contract is
      `outsideMadeDays` (30, admin settings) from the contract day.
    - «من المعرض – خارج السيستم» (DISPLAY): a displayed set of a model not on the system, sold as
      it is, whole sets only (owner: "مينفعش يستلم المعروض قطع بيستلمه طقم كامل"), from the own or any other showroom (owner: "تبقي موجودة في كل الفروع و مش موجود عدد
      ليها … ويقدر معرض ياخدها من معرض تاني"). No count, no factory room, no date rule; another
      showroom's manager is told. Closed with the contract's delivery. Owner ("مهو كدا هيفضل ممسوك ٣٠
      يوم مش هينفع … بيتطلبلها امر تصنيع … بتخلص في ١٥ يوم"): a displayed piece is never held while
      the contract waits. In a contract with «تصنيع», or when sales picks «يتعمله جديد زيه», it is
      stored as «تصنيع» («زي المعروض في …», `resolveOutside`), the display stays and its manager is
      not told; alone it moves the contract to `displayRemakeDays` (15). Taken as it is, the
      contract's date can't be past `farContractDays`.
    Owner ("وانا بسلم العقد مظهرليش المنتج التاني اللي برا السيستم"): the delivery that completes
    the contract lists its outside lines and each must be ticked «اتسلّم» (`handOverOutsideItems`,
    `handed_over_at`); a contract that is all outside lines is closed from its page with
    «اتسلّم للعميل» (`handOverOutside`, warehouse or the branch's manager) once nothing is left to
    make, or by housekeeping on its day. The factory page shows them as «طلبات المخصوص», a sheet
    like the requests sheet (now «طلبات الفروع الاستاندر»): same column filters, supplier column for
    انتريهات وركنات, status «خلصت» / «المورد بعته» (`factoryOutsideItems`); «طلبات التصنيع» has two
    tabs, «طلبات الاستاندر» and «طلبات المخصوص» (`outsideRequests`, scoped like contracts). No
    customer data. Cancelling the contract cancels them. A contract with outside lines only owes the warehouse nothing (neither "ناقصة" nor
    "جاهزة"); housekeeping closes it DELIVERED on its promised day once every «تصنيع» line arrived.
    Owner 2026-12-21 (gap review, "اعمل اللي انت اقترحته"): everything in a contract is in the
    warehouse `farReserveDays` (3) before the customer's day, and not weeks earlier.
    - Start day (`domain/factory/start-day.ts`, `workStartDay`): customer's day − `farReserveDays` −
      the lead days of the work (wood standard / wood custom / upholstery). It applies to NEW
      requests of far contracts and to every «تصنيع» line. The wood queue (`planQueue` `notBefore`)
      plans them from that day, so they take no room before it and near work fills the days
      before; the schedule lists the queue by start day. The sheets show «اطلبه من المورد يوم …»
      (`SheetRow.startOn`, outside rows `startOn`); ordering earlier is still allowed.
    - «وصل المخزن» (`markOutsideArrived`, `production.receive`, columns `arrived_at/by`): the
      warehouse records a «تصنيع» line arrived, from the warehouse home («تصنيع خاص جاي للمخزن»,
      `outsideOnTheWay`) or the contract page. No counts, no serials. A line the factory didn't
      finish is finished with it.
    - `contractState` counts «تصنيع» lines not arrived (`outsideWaiting`): the contract isn't ready,
      can't be delivered, and the ready notice fires when the last one arrives. Hand-over
      (`handOverOutsideItems`, `closeOutsideOnly`) refuses a line that hasn't arrived.

120. **Demo time machine** (owner 2026-12-21: "عايز اخلي النهارده ٣٠ … كأني في الة زمن"). On the demo
    an ADMIN sets the system's today (`/admin/time-machine`, `setToday`): a whole-day offset in
    app_settings `clockOffsetMs` (a coming day starts at noon Cairo), never before the real day, at most a year ahead, audited.
    `domain/core/clock.ts` patches the global `Date` (`Date.now()` / `new Date()` move; dates
    built from a value don't) in the web process (instrumentation.ts), the notifications worker
    and the housekeeping job; each reads the offset every few seconds. The browser's clock moves
    too (inline script in the app layout) and every page shows a yellow bar with the system's
    day. Changing the day runs the daily jobs once (`housekeeping()`, the demo has no cron), and
    «شغّل مهام اليوم تاني» runs them again. Needs env TIME_MACHINE=on and refuses on the production
    domain (`timeMachineAllowed`), so production can't move. E2E runs with it on (server.sh).

121. **What the month load test changed** (owner 2026-12-22 chose «صلّح التلاتة» after the test in
    `scripts/sim/month.ts`: a month of random contracts with factory and supplier delays).
    - Early warning: `contract.promise_at_risk` now fires as soon as a part is expected after the day
      it must be in the warehouse (`warehouseBy`: far contracts `farReserveDays` before the customer's
      day, others the day before), not only after the customer's day. The early one says «ممكن
      يتأخر» and also reaches the CEO in the app. Housekeeping checks it daily (`behindSweep`: an
      expected date that passed counts as today; `plannedLateSweep`: work with no date yet uses its
      planned finish in the division queue). Still once per slip.
    - A full start day pulls far work to the nearest earlier day with room (`planQueue`), instead
      of pushing it after the start day.
    - `contract.dates_gap` fires once per contract (it repeated on every date change).
    - Before → after on the test: late contracts were warned on/after the customer's day; now 2 days
      before (supplier delays show only when the supplier's day passes) and about 11 days before
      when the wood queue is over capacity.
    - Admin › آلة الزمن › «املى الديمو بعقود تجربة» (`domain/admin/demo-load.ts`, demo only) fills the
      demo with TST-… contracts to try the same on the demo.

122. **A contract's pieces are locked once it goes into manufacturing** (owner 2026-12-22: "العقد
    مينفعش يتعدل بعد ما بيخش تصنيع"). `manufacturingStarted` (`domain/contracts/edit-lock.ts`) is true
    once a production request of the contract is IN_PROGRESS or later (the factory started it, or it
    was ordered from the supplier), or a «تصنيع» line was ordered from its supplier / finished /
    arrived — and, for wood «تصنيع» lines, which have no start button, once their start day has come
    while they count in the queue. From then `editContract` refuses pieces taken off or added
    (CONTRACT_IN_MANUFACTURING) and the edit page shows only the customer's name and phone, which
    stay editable (a judgment call: they change nothing at the factory). Requests still NEW do not
    lock: the edit shrinks or cancels them as before. Cancelling the contract is unchanged.

123. **Simple for every role** (owner 2026-12-22: "نسهل الاستخدام في السيستم بالكامل لكل دور … كل الحاجات
    اللي بيتم استخدامها بشكل دوري ومتكرر برا في الجنب والباقي اللي مبيستخدمش كتير في حتة لوحدها").
    No business rule, permission or date changes: only what is shown, where, and in which words.
    - Menu (`lib/nav.ts`): per role `DAILY` (at most five, always in the side menu; the first four are
      the phone's bottom tabs) and `RARE`, folded in «حاجات تانية» on a computer and on the page «المزيد»
      (`/more`) on a phone, by subject, each with one line saying what it is for. Which page is daily
      is a judgment call, easy to move between the two lists.
    - Every role opens on `/home`: «مستنيك دلوقتي» (what waits for him, most urgent first, each opening
      the list it counted), up to four big buttons for his daily work, and what to watch.
      `/me` and `/ops` moved there and to `/more`.
    - `/help` «إزاي أعمل…؟»: the questions each role asks, answered in a few steps using the words on
      the buttons. A unit test fails if a button it names is no longer on any screen.
    - A contract says where it is in one plain line (`contractStep`, one answer for the list and the
      page), and the page starts with that line and the one button the reader needs now. Dates in
      full, holds, edits, requests and pieces by number are folded in «تفاصيل أكتر».
    - Contracts list: four main filters (open, ready, due soon, missing); the rest under «أكتر».
    - Warehouse page is only «استلام بضاعة»: from the factory, from suppliers, transfers, «تصنيع خاص».
      What is still at the suppliers is folded.
    - Factory on a phone: a card per request with its next step as a button; the full sheet with its
      column filters stays on a computer. Quick lists (new / working / overdue / ready) on both.
      «خلص» and «المورد بعته» on a card ask once before saving.

124. **«تصنيع» lines get what standard requests get** (owner 2026-12-22, on the open items of the gap
    review: "اعمل اللي تشوفه صح"). DECISIONS 119 left the «تصنيع» lines out of four things that only
    looked at production requests; all four now see both.
    - Supplier follow-up (111): the list «تابع مع المورد» and its one line a day also carry upholstery
      «تصنيع» lines the warehouse has not recorded as arrived, and «غيّر ميعاد التسليم» works from their
      card (`changeDateFromOutside`, same rights and notices as `changeDateFromSupplier`). The list
      now opens for three reasons (`SupplierDueRow.why`): the customer's day is within
      `supplierFollowUpDays`, the supplier's own expected day is, or the day to order from the supplier
      has come and nobody ordered («اطلبه من المورد النهارده», from `workStartDay`). The factory home
      counts the third kind under «طلبات تتطلب من المورد» only, never twice.
    - Suppliers report (115): a «تصنيع» line counts for its supplier from «اتطلب من المورد» (sent =
      «المورد بعته», received = «وصل المخزن»), late against the customer's day like a request.
    - The alert on the warehouse day (customer's day − `farReserveDays`, 84): ONE alert per contract
      names the standard pieces nobody has and every «تصنيع» line not in the warehouse with where it
      stands. Branch manager, sales, warehouse managers and the CEO get it; each factory division
      that owes a line gets its own lines only.
    - A moved customer's date also reaches the divisions that still owe a «تصنيع» line.
    - «خلصت» on a «تصنيع» line no longer tells the branch to bring the customer's date forward: a
      contract leaves its date only by the branch manager's own decision, and «العقد جاهز للتسليم» is
      the notice that everything is in.
    - Contract edit (113): outside lines can be taken off (status CANCELLED, never deleted) and
      added in the same save as pieces, with the same reason rule and the same lock once
      manufacturing started (122). Judgment calls: a line already ordered, finished or arrived cannot
      be taken off; «تصنيع» is added only to a contract that waits for its date (a far contract, whose
      pieces are not held yet) — a contract whose pieces are held is told to register a new contract,
      so nothing sits held for the weeks the custom work takes; a displayed set added to a waiting
      contract is made again like a new one (as at registration); a date the new work cannot meet is
      only reported («أقرب ميعاد…»), the branch manager moves it, as for added standard pieces. The
      factory division hears of an added or removed «تصنيع» line, the showroom of a displayed one.

125. **Upholstery suppliers in the customer's date, warnings in two stages, a floor on moving a
    date earlier** (owner 2026-12-22: "اعمل اللي تشوفه صح" on two open points — "الميعاد اللي بيطلع
    للبياع مش بيحسب حمل المورد، وتأخير المورد بيبان قبل ميعاد العميل بيومين بس" and "تقديم ميعاد العقد
    من غير حد أدنى: لو حد قدّم ميعاد عقد فيه تصنيع، الشغل مش هيلحق"). On the demo first, like 119–122.
    - **Supplier plan** (`supplierPlan` in `domain/factory/supplier-capacity.ts`, computed on read;
      pure part `planSuppliers`). A supplier with a weekly number (117) is planned with what he has
      (orders placed and not sent) and with what is still to be ordered from him: NEW upholstery
      requests that name him (the model's supplier, 118, or the manager's pick), far work from its
      order day (`workStartDay`), anything else from today. Each waiting order is done the lead days
      after its order day — today, when that day passed — or later behind his other work.
      `supplierFinishIfAdded` is the day a new order placed today would be done there.
    - **Earliest delivery** (replaces the last sentence of 117). Short upholstery pieces of a model
      whose supplier has a weekly number are never promised before the day after he would finish
      them (`earliestFor` → `earliestDelivery({ supplierReadyDays })`); the review says «علشان المورد
      (…) هيخلّص القطع دي يوم … على حسب الشغل اللي عنده». A model without a supplier, or a supplier
      without a weekly number, keeps the lead days only: nobody knows whose week to count. The same
      `PROMISED_TOO_EARLY` check enforces it.
    - **Warnings** (amends 121).
      - Two stages, each once per slip, always through `raiseRisk`: «ممكن يتأخر» (early,
        `risk_notified_at`) and «هيتأخر» (a part expected after the customer's day, or still
        without a date 5 days before it; `late_notified_at`). Under 121 one flag served both, so a
        contract warned early got no alert when it then became late. No «ممكن يتأخر» after
        «هيتأخر»; back on time re-arms each. The migration marks contracts already alerted as
        alerted for both, except those whose only alert was an early warning.
      - `warehouseBy` is still `farReserveDays` before the customer's day for a far contract and
        the day before for any other, but never before `contracts.earliest_when_promised`: the
        first day the work allowed when the date was agreed (`earliest.day` at registration, the
        floor below when a date is set or moved earlier; NULL on older contracts = the old rule).
        A date picked at the earliest day has no days to spare, and asking for them warned on
        every such contract the moment its work got a date (an upholstery order placed the same
        day is expected exactly on the customer's day).
      - The daily sweep (`plannedLateSweep`) also reads the supplier plan: an upholstery request
        not ordered yet is warned when its planned finish passes that day — the day after its
        order day when it is left unplaced («لسه ما اتطلبش من المورد»; before, nothing said so
        until 5 days before the customer), or from the start when the supplier's week cannot fit it
        («المورد مش هيلحق على حسب الشغل اللي عنده»). Only the divisions whose own plan misses the
        day are named and told. A warning that came from a plan keeps its flag while a part has no
        date or a «تصنيع» line is open, so another event on the contract does not repeat it.
      - «هيتأخر» names the divisions whose work is expected after the customer's day. Work with
        no date yet is named only when nothing dated is late or the customer's day is 5 days away
        or less (`lateDivisions`): far work still waiting for its start day was named, and its
        manager told, for another division's delay.
    - **Floor on the customer's date** (`promisedDateFloor`, `domain/contracts/date-floor.ts`,
      checked in `applyPromisedDate`, so it covers the branch manager's change and the upholstery
      manager's change after the supplier). A first date, or a date moved earlier, is refused
      before the latest of: a started request's expected day; for work not started or pieces still
      short, today + its lead days and the day after the wood queue (planned without its start
      day, `divisionSchedule({ asapContractId })`) or its supplier would finish it; a «تصنيع» line
      still open, its own day + `outsideMadeDays` (`displayRemakeDays` when it is a displayed set
      made again). A far contract not reserved yet is not held by pieces the warehouse has free
      (it takes them on its reserve day). READY requests and finished «تصنيع» lines hold nothing.
      The error (`PROMISED_BEFORE_FLOOR`) and the date dialog («أقرب ميعاد ممكن: … — السبب»,
      `promisedDateFloorAction`) say the day and what decides it. Moving later is never limited.
    - **Limits.** A supplier's own delay on an order already placed still shows only when he says
      so (follow-up, 111 and 124) or his day passes: the day after it, which is 2 days before the
      customer for a far contract (work is planned to arrive `farReserveDays` = 3 days before) and
      the customer's day itself for a contract promised at its earliest day. More notice needs
      more days in the warehouse (`farReserveDays`) or a later earliest day: the owner's call.
      A supplier far over his week: a later contract ordered at once is ahead of a far contract
      still waiting for its order day (he works in the order he is asked); the plan shows it and
      the far contract is warned from that day («المورد مش هيلحق…», 17–18 days ahead in the run
      below), but nothing reorders the work or pulls the order day earlier. Pieces added by a
      contract edit do not move `earliest_when_promised`. Wood work not started is judged by the
      queue plan, not by lead days. The far contract's «ناقص» alert on its reserve day (far.ts) is
      unchanged and still fires for a far contract promised at its earliest day.
    - **Month simulation, old code against new** (`scripts/sim/month.ts`, one seed, the same 138
      contracts and opening stock, the owner's model suppliers, 20% of the work finished 2–7 days
      late on purpose; differences of a few contracts are the draw, not the code). With the real
      weekly numbers (50/25/6) the suppliers are never full, so the dates given are the same:
      late contracts 5 → 7, all of them work finished late on purpose plus one «تصنيع» line
      (covered by 124, not in this branch); contracts warned 23 → 20, warned although nothing went
      wrong 5 → 2, on time but warned 13 → 9; every late contract now also gets «هيتأخر» (before:
      none after its early warning). With the weekly numbers cut to a fifth (10/5/2): 21 contracts
      got an earliest day later than the lead days (none with the real numbers), dates came out
      1.7 days later on average, so fewer fell inside the run (delivered 93 → 85); late 9 → 8,
      warned although nothing went wrong 18 → 9, alerts 191 → 164. First notice for a contract that ended late:
      2 days before the customer in both, except contracts promised at their earliest day, which
      the old rule warned on the day they were ordered (true or not) and the new one on the day
      after the supplier's day.

126. **No branch takes from another branch without the company manager** (owner 2026-12-25: "لازم
    موافقة مدير الشركة ان الفرع الفلاني هياخد من ارضية فرع تاني", then "مينفعش فرع ياخد من فرع تاني
    اصلا الا بموافقة مدير الشركة").
    - **Sets that are not on the system** («من المعرض – خارج السيستم») from another showroom. Before,
      that showroom's manager was only told the set was sold. Now the line waits
      (`approval_requested_at`): the company manager (permission `borrow.decide`) gets a notification
      and a card on «لوحة الأرقام», «فرع … هياخد من أرضية فرع …», with «وافق» / «ارفض» (reason
      required), also on the contract page. Until he answers the contract is not ready, can't be
      delivered or closed by hand, and housekeeping does not close it on the customer's day.
      Refused: the line is CANCELLED with his reason, the set stays on display, and the branch
      changes or cancels the contract (an outside-only contract left with nothing stays open for
      that; it is never closed as delivered). There is no time limit, unlike a hold: nothing else is
      blocked, and it stays on his counter. A set from the contract's own showroom, and one that is made
      again («يتعمله جديد زيه»), ask nobody: nothing leaves another branch.
      The migration puts sets already waiting on open contracts on his list too.
    - **System pieces.** Display pieces already needed him (93). Three ways did not:
      1. a piece recorded as stock (not display) in another showroom — a customer return, a piece
         found in a count — was the last choice of the automatic hold (`pickFreeUnits`: registration,
         «سكّن من المخزون», a far contract's reserve day). Now only the warehouses and the contract's
         own showroom count; the piece is offered under «من معرض تاني» and goes through the same request;
      2. such a piece, once freed, was offered to every branch short of it (R8). Now only to the
         branch it stands in; an older offer is hidden and refused;
      3. a transfer with reason DELIVERY skipped the acceptance. The form never sends that reason,
         but the server took it. Anything leaving a showroom now needs him.
    - Unchanged: the warehouse's own stock is open to every branch, and a transfer from the warehouse
      to a showroom asks him as before.
