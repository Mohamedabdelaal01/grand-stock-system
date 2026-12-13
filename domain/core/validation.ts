import { z } from "zod";

/** R16: Egyptian mobile numbers 01[0125]xxxxxxxx. Arabic-Indic digits are normalized first. */
export const EG_MOBILE = /^01[0125]\d{8}$/;

export function normalizeDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export const phoneSchema = z
  .string()
  .transform((s) => normalizeDigits(s).replace(/[\s-]/g, ""))
  .refine((s) => EG_MOBILE.test(s), { message: "رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015" });

export const requestIdSchema = z.string().uuid({ message: "الطلب ناقص رقم تعريف — اعمل تحديث للصفحة" });
export const uuidSchema = z.string().uuid({ message: "اختيار غلط" });
export const reasonSchema = z.string().trim().min(3, { message: "اكتب السبب (3 حروف على الأقل)" }).max(500);
export const qtySchema = z.coerce.number().int({ message: "الكمية لازم تكون رقم صحيح" }).min(1, { message: "الكمية لازم تكون 1 على الأقل" }).max(500, { message: "الكمية كبيرة أوي" });
