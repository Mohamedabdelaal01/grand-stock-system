import { z } from "zod";
import { normalizeDigits, phoneSchema, qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";

export const contractLineSchema = z
  .object({
    variantId: uuidSchema,
    kind: z.enum(["SET", "PIECE"]),
    pieceSkuId: uuidSchema.nullish(),
    qty: qtySchema,
    fromDisplay: z.boolean().default(false),
  })
  .refine((l) => (l.kind === "SET" ? !l.pieceSkuId : !!l.pieceSkuId), {
    message: "اختار القطعة",
    path: ["pieceSkuId"],
  });

export const contractRequestSchema = z.object({
  requestId: requestIdSchema,
  contractNumber: z
    .string()
    .transform((s) => normalizeDigits(s).trim())
    .pipe(z.string().min(1, { message: "اكتب رقم العقد" }).max(30, { message: "رقم العقد طويل أوي" })),
  customerName: z.string().trim().min(2, { message: "اكتب اسم العميل" }).max(120),
  customerPhone: phoneSchema,
  notes: z.string().trim().max(1000).optional().nullable(),
  lines: z.array(contractLineSchema).min(1, { message: "ضيف قطعة واحدة على الأقل" }).max(40),
  /**
   * What the review step showed as "موجود" for each piece of each line (lineRef = "<lineIndex>:<pieceSkuId>").
   * The server holds stock as usual, then reports any difference (TAKEN / BECAME_AVAILABLE).
   */
  snapshot: z
    .array(z.object({ lineRef: z.string().max(80), pieceSkuId: uuidSchema, expected: z.number().int().min(0).max(5000) }))
    .max(400)
    .optional(),
});

export type ContractRequestInput = z.input<typeof contractRequestSchema>;
export type ContractLineInput = z.infer<typeof contractLineSchema>;
