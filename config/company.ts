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
} as const;

export type Settings = typeof settings;

/**
 * Follow-up 02, Section 0. Defaults; the matching environment variables override them
 * (see .env.example). The production domain is a subdomain of the company website, which is a
 * live Shopify store: only this one subdomain is ever pointed at the system.
 */
export const deployment = {
  productionDomain: "stock.grandfurnitureeg.com",
} as const;
