import { z } from "zod";
import { outsideItemSchema } from "./outside";
import { normalizeDigits, phoneSchema, qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";

export const contractLineSchema = z
  .object({
    variantId: uuidSchema,
    kind: z.enum(["SET", "PIECE"]),
    pieceSkuId: uuidSchema.nullish(),
    qty: qtySchema,
    fromDisplay: z.boolean().default(false),
    /** DECISIONS 93: take pieces (PIECE line) or the whole displayed set (SET line) of another showroom; the CEO approves. */
    borrowFrom: uuidSchema.nullish(),
  })
  .refine((l) => (l.kind === "SET" ? !l.pieceSkuId : !!l.pieceSkuId), {
    message: "اختار القطعة",
    path: ["pieceSkuId"],
  })
  .refine((l) => !l.borrowFrom || !l.fromDisplay, {
    message: "اختار يا معروض فرعك يا معروض فرع تاني",
    path: ["borrowFrom"],
  });

/** A Cairo calendar day typed in a date input (YYYY-MM-DD); empty means "not given". */
export const daySchema = z
  .string()
  .transform((s) => normalizeDigits(s).trim())
  .pipe(z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "التاريخ غلط" })]));

export const contractRequestSchema = z
  .object({
  requestId: requestIdSchema,
  contractNumber: z
    .string()
    .transform((s) => normalizeDigits(s).trim())
    .pipe(z.string().min(1, { message: "اكتب رقم العقد" }).max(30, { message: "رقم العقد طويل أوي" })),
  customerName: z.string().trim().min(2, { message: "اكتب اسم العميل" }).max(120),
  customerPhone: phoneSchema,
  notes: z.string().trim().max(1000).optional().nullable(),
  /** Follow-up 03 B: "ميعاد التسليم المتفق عليه مع العميل" (YYYY-MM-DD, Cairo day). */
  promisedDeliveryDate: daySchema.nullish(),
  lines: z.array(contractLineSchema).max(40).default([]),
  /** DECISIONS 119: «تصنيع» and «من المعرض – خارج السيستم» lines (made and handed over by the old system). */
  outside: z.array(outsideItemSchema).max(20).default([]),
  /**
   * What the review step showed as "موجود" for each piece of each line (lineRef = "<lineIndex>:<pieceSkuId>").
   * The server holds stock as usual, then reports any difference (TAKEN / BECAME_AVAILABLE).
   */
  snapshot: z
    .array(z.object({ lineRef: z.string().max(80), pieceSkuId: uuidSchema, expected: z.number().int().min(0).max(5000) }))
    .max(400)
    .optional(),
  })
  .refine((c) => c.lines.length + c.outside.length > 0, { message: "ضيف قطعة واحدة على الأقل", path: ["lines"] });

export type ContractRequestInput = z.input<typeof contractRequestSchema>;
export type ContractLineInput = z.infer<typeof contractLineSchema>;
