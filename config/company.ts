/**
 * Single source of the editable business variables (mega prompt, Section 0).
 * Change values here only; seed.ts and the domain services read from this file.
 */
export const company = {
  nameAr: "جراند للأثاث",
  nameEn: "Grand Furniture",
  website: "https://grandfurnitureeg.com",
  /** Official logo, served locally (source: the owner's upload of the site logo). */
  logoPath: "/brand/grand-logo.png",
  branches: [
    { code: "FSL", name: "فرع فيصل" },
    { code: "NSR", name: "فرع مدينة نصر" },
    { code: "MAD", name: "فرع زهراء المعادي" },
    { code: "HLW", name: "فرع حلوان" },
    { code: "AIN", name: "فرع عين شمس" },
    { code: "ALX", name: "فرع رشدي - الإسكندرية" },
  ],
  warehouses: [{ code: "WH1", name: "المخزن الرئيسي" }],
  factory: { code: "FAC", name: "المصنع" },
  transit: { code: "TRN", name: "في الطريق" },
} as const;

export const settings = {
  /** Temporary hold while waiting for branch-manager approval. */
  approvalHoldHours: 24,
  /** Approved reservations never auto-expire; alert after this many days. */
  reservationAgingDays: 30,
  /** Showroom display pieces can be reserved for a contract. */
  displayUnitsReservable: true,
  /** Uniqueness scope of contract numbers. */
  contractNumberScope: "branch" as "branch" | "company",
  /** Count variances above this many units need CEO approval. */
  countApprovalThreshold: 3,
  pdfMaxMb: 15,
  digits: "latin" as "latin" | "arabic-indic",
  timezone: "Africa/Cairo",
  /** Follow-up 03: sales must enter the delivery date agreed with the customer. */
  promisedDateRequired: true,
  /** Production "مطلوب قبل" defaults to the promised date minus this many days. */
  productionBufferDays: 3,
  /** Flag a shared contract when its divisions' expected dates differ by more than this. */
  coordinationGapDays: 3,
  /** true = the branch manager may approve one partial delivery (with a reason, 48 h). */
  partialDeliveryException: false,
  /** Warn the model's factory division when the main warehouse's free full sets drop under this (0 = off). */
  lowStockSets: 2,
  /** A contract delivered more than this many days out holds nothing: it goes to the factory (0 = off). */
  farContractDays: 10,
  /** …and reserves itself this many days before the promised delivery date. */
  farReserveDays: 3,
  /**
   * Owner 2026-12-18: sets a factory division can finish in one working day (0 = no limit, no
   * queue). A single piece counts as its share of the set; pieces in `capacityExcludedPieces`
   * (bought in, not made) count as nothing.
   */
  factoryDailySets: { UPH: 0, WOOD: 10 } as { UPH: number; WOOD: number },
  /** Days the factory does not work (0 = Sunday … 5 = Friday, 6 = Saturday). */
  factoryOffDays: [5] as number[],
  /**
   * Owner 2026-12-19 (DECISIONS 101): days the factory takes for a piece that is not in stock,
   * counted from the contract day. The earliest delivery the contract form offers is the latest of
   * these over the short pieces (and the end of the division's queue, when it has a daily limit).
   */
  leadDaysWoodStandard: 7,
  /** …a wood piece (نوم / سفرة / أطفال وشبابي) in a custom colour. */
  leadDaysWoodCustom: 15,
  /** …an upholstery piece (انتريهات / ركنات), standard or custom colour. */
  leadDaysUph: 10,
  /**
   * Owner 2026-12-21 (DECISIONS 119): a contract with a «تصنيع» line (made and handed over by the
   * old system) is delivered whole, never before this many days from the contract day.
   */
  outsideMadeDays: 30,
  /**
   * Owner 2026-12-21: a displayed piece (model not on the system) the customer won't take now is not
   * held in the showroom — a new one is made like it, in this many days ("بتخلص في ١٥ يوم").
   */
  displayRemakeDays: 15,
  /** Days before the customer's delivery the salesperson is reminded to collect 100% (0 = off). */
  paymentReminderDays: 5,
  /**
   * Owner 2026-12-21 (DECISIONS 111): days before the customer's delivery the upholstery manager
   * sees a request still not in from its supplier (factory page + one reminder a day). 0 = off.
   */
  supplierFollowUpDays: 3,
  /**
   * Owner 2026-12-19 (DECISIONS 102): who makes a production request, picked per request in the
   * factory sheet (the owner's old delivery sheet's "المورد" list). ADMIN edits it in settings.
   */
  /**
   * Owner 2026-12-19 (DECISIONS 105): staff can't stick labels on the pieces yet, so nobody scans a
   * QR or types a serial. Off: counts are by quantity per piece, delivery and returns pick pieces
   * from a list, and serials and QR codes are hidden. Every unit is still tracked one by one inside,
   * so turning this on later brings the labels back (the print queue keeps every new unit).
   */
  labelsEnabled: false as boolean,
  /**
   * Owner 2026-12-19 (DECISIONS 106): the bays inside the main warehouse, from the old warehouse
   * sheet's "أماكن التسكين". A piece in the warehouse may carry one; ADMIN edits the list.
   */
  warehouseBins: ["ب1", "ب2", "ب3", "ب4", "ب5", "ح1", "ح2", "ح3", "ح4", "ح5", "مكتب", "ح مكتب"] as string[],
  /** …who hands a delivery over to the customer (the sheet's "مسئولي التسليم"). */
  deliveryStaff: ["يوسف", "حسام", "احمد اسماعيل", "محمد صلاح", "ياسين"] as string[],
  /** …who carries it (the sheet's "مسئولي الشحن": drivers, the company car, an outside car). */
  /** Owner 2026-12-21 (DECISIONS 114): who goes to the customer for maintenance (ADMIN edits the list). */
  maintenanceStaff: [] as string[],
  shippers: ["شريف", "هاني", "سعيد", "عمرو فايز", "الشركه", "عربيه غريبه"] as string[],
  /**
   * Owner 2026-12-21 (DECISIONS 117): sets an upholstery supplier finishes in a week, counted like
   * `factoryDailySets` (a full set = 1, a single piece = its share). A supplier missing here, or 0,
   * has no limit. ADMIN edits it beside the supplier list.
   */
  supplierWeeklySets: { "عهد": 50, "ايوب": 25, "حمزه": 6 } as Record<string, number>,
  suppliers: ["المصنع", "ايوب", "عهد", "النمراوي", "حسام", "علي", "نوح", "الفايد", "كريم", "محمد علي", "حمزه", "زغلول", "عيش", "الجحر", "ابو النور"] as string[],
} as const;

export type Settings = typeof settings;

/**
 * Follow-up 03, Section 0: the factory has two divisions, each with its own manager. A production
 * request goes to the division of its model's category. Category names are the real names in the
 * database (see DECISIONS.md for the mapping).
 */
export const factoryDivisions = [
  { code: "UPH", name: "قسم الانتريهات والركنات", shortName: "الانتريهات والركنات", categories: ["انتريهات", "ركنات"] },
  { code: "WOOD", name: "قسم غرف النوم والسفرة والشبابي", shortName: "النوم والسفرة والشبابي", categories: ["غرف نوم", "غرف سفرة", "غرف أطفال وشبابي"] },
] as const;

/**
 * Divisions whose models are sold in the standard finish or in a colour the customer picks: the
 * contract form lets the salesperson type the colour per piece (تنجيد / قشرة / دهان + code).
 * Owner, 2026-12-14: every category (انتريهات وركنات and نوم / سفرة / شبابي).
 */
/**
 * Owner 2026-12-19 (DECISIONS 102): the factory sheet's supplier column is for these divisions
 * only (upholstery goes to outside workshops); the wood division gets the sheet without it.
 */
export const supplierDivisions = ["UPH"] as const;
export const customColorDivisions = ["UPH", "WOOD"] as const;
/**
 * Divisions, and extra categories, whose full sets the salesperson may reshape per contract (a
 * انتريه with one فوتيه; a bedroom without its بوف, owner 2026-12-15).
 */
export const adjustableSetDivisions = ["UPH"] as const;
export const adjustableSetCategories = ["غرف نوم"] as const;
/** The standard finish every website model is imported with. */
export const standardFinish = { code: "STD", name: "استاندر" } as const;

/** Owner 2026-12-21 (DECISIONS 119): a single «تصنيع» piece takes this share of a set's factory room. */
export const outsidePieceShare = 0.2;
/** Owner 2026-12-18: piece types bought from suppliers; they never use factory capacity. */
export const capacityExcludedPieces = ["بوف"] as const;

/** Division for categories not listed above (for example مكملات). */
export const unassignedCategoryDivision = "WOOD" as const;

/**
 * Follow-up 02, Section 0. Defaults; the matching environment variables override them
 * (see .env.example). The production domain is a subdomain of the company website, which is a
 * live Shopify store: only this one subdomain is ever pointed at the system.
 */
export const deployment = {
  productionDomain: "stock.grandfurnitureeg.com",
} as const;

/**
 * WhatsApp notifications (follow-up 02, Section 0). Every value can be overridden by the
 * environment variable of the same name (see .env.example).
 */
export const whatsapp = {
  /** Stays false until the Meta setup in the README is done. */
  enabled: false,
  /** "log" = writes the message to the delivery row and the log, never calls the network. */
  driver: "log" as "log" | "cloud",
  graphVersion: "v26.0",
  ceoMode: "summary" as "summary" | "everything",
  /** Africa/Cairo, before showrooms open at 11:00. */
  dailySummaryTime: "10:45",
  /** Africa/Cairo; non-urgent messages wait until it ends. */
  quietHours: "00:30-10:30",
  coalesceWindowSeconds: 90,
  coalesceMinEvents: 4,
  monthlyLimit: 20000,
  /** Per delivered message, shown on screen as an estimate. */
  estCostUsd: 0.0045,
} as const;
