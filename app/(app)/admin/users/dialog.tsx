"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { saveUserAction } from "@/app/actions/admin";

const ROLES = {
  SALES: "سيلز", BRANCH_MANAGER: "مدير فرع", WAREHOUSE_MANAGER: "مدير المخزن", COUNTER: "عدّاد جرد",
  FACTORY_MANAGER: "مدير المصنع", CEO: "مدير الشركة", ADMIN: "أدمن",
} as const;
type RoleKey = keyof typeof ROLES;

type U = { id: string; nameAr: string; phone: string; username: string; role: RoleKey; locationId: string | null; isActive: boolean; factoryDivision: string };

export function UserDialog({
  locations,
  divisions,
  user,
  self,
}: {
  locations: { id: string; nameAr: string; type: string }[];
  divisions: { id: string; nameAr: string }[];
  user?: U;
  self?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    nameAr: user?.nameAr ?? "", phone: user?.phone ?? "", username: user?.username ?? "", role: (user?.role ?? "SALES") as RoleKey,
    locationId: user?.locationId ?? "", isActive: user?.isActive ?? true, password: "", factoryDivision: user?.factoryDivision ?? "",
  });
  const a = useAction(saveUserAction, { success: user ? "اتحفظ" : "اتضاف المستخدم — هيغيّر الباسورد أول ما يدخل", onSuccess: () => { setOpen(false); setF((x) => ({ ...x, password: "" })); } });
  const branchRole = f.role === "SALES" || f.role === "BRANCH_MANAGER";
  const locRole = branchRole || f.role === "WAREHOUSE_MANAGER" || f.role === "COUNTER";
  const opts = locations.filter((l) => (branchRole ? l.type === "BRANCH" : true));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={user ? "ghost" : "primary"} size={user ? "sm" : "md"}>
          {user ? "تعديل" : <><Plus className="size-4" aria-hidden /> مستخدم جديد</>}
        </Button>
      </DialogTrigger>
      <DialogContent title={user ? `تعديل ${user.nameAr}` : "مستخدم جديد"}>
        <Field label="الاسم" htmlFor="un" error={a.fieldErrors.nameAr}><Input id="un" value={f.nameAr} onChange={(e) => set("nameAr", e.target.value)} /></Field>
        <Field label="رقم الموبايل" htmlFor="up" error={a.fieldErrors.phone}><Input id="up" value={f.phone} onChange={(e) => set("phone", e.target.value)} dir="ltr" inputMode="tel" className="text-start" placeholder="01xxxxxxxxx" /></Field>
        <Field label="اسم المستخدم" htmlFor="uu" error={a.fieldErrors.username}><Input id="uu" value={f.username} onChange={(e) => set("username", e.target.value)} dir="ltr" className="text-start" autoCapitalize="none" /></Field>
        <Field label="الدور" htmlFor="ur">
          <Select id="ur" value={f.role} disabled={self} onChange={(e) => set("role", e.target.value as RoleKey)}>
            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        {locRole ? (
          <Field label={branchRole ? "الفرع" : "المكان"} htmlFor="ul">
            <Select id="ul" value={f.locationId} onChange={(e) => set("locationId", e.target.value)}>
              <option value="">{branchRole ? "اختار الفرع" : "من غير مكان"}</option>
              {opts.map((l) => <option key={l.id} value={l.id}>{l.nameAr}</option>)}
            </Select>
          </Field>
        ) : null}
        {f.role === "FACTORY_MANAGER" ? (
          <Field label="قسم المصنع" htmlFor="ud" hint="مدير القسم بيشوف طلبات قسمه بس. اختار «الاتنين» لمدير مصنع عام.">
            <Select id="ud" value={f.factoryDivision} onChange={(e) => set("factoryDivision", e.target.value)}>
              <option value="">لسه ما اتحددش</option>
              {divisions.map((d) => <option key={d.id} value={d.id}>{d.nameAr}</option>)}
              <option value="BOTH">الاتنين (مدير مصنع عام)</option>
            </Select>
          </Field>
        ) : null}
        <Field label={user ? "باسورد جديد (سيبه فاضي لو مش عايز تغيّره)" : "باسورد مبدئي"} htmlFor="upw" hint="8 حروف على الأقل. المستخدم هيغيّره أول ما يدخل.">
          <Input id="upw" type="text" value={f.password} onChange={(e) => set("password", e.target.value)} dir="ltr" className="text-start" autoComplete="new-password" />
        </Field>
        {user && !self ? (
          <label className="mb-4 flex min-h-12 items-center gap-2">
            <input type="checkbox" className="size-5 accent-ink" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
            الحساب شغّال (لو اتشال، هيخرج فوراً ومش هيقدر يدخل)
          </label>
        ) : null}
        {a.error ? <p role="alert" className="mb-3 text-danger">{a.error}</p> : null}
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ id: user?.id, ...f, locationId: f.locationId || null, password: f.password || null })}>
          {a.pending ? "بيتحفظ..." : "احفظ"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
