"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ModelImage } from "@/components/domain/model-image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import {
  createVariantAction, saveCategoryAction, saveFinishAction, saveModelAction, savePieceTypeAction, setVariantPiecesAction,
} from "@/app/actions/admin";

type Opt = { id: string; nameAr: string };

function ActiveToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="mb-4 flex min-h-12 items-center gap-2">
      <input type="checkbox" className="size-5 accent-ink" checked={value} onChange={(e) => onChange(e.target.checked)} />
      شغّال (لو اتشال مش هيظهر في الاختيارات الجديدة، والقديم بيفضل زي ما هو)
    </label>
  );
}

function Trigger({ isNew, label }: { isNew: boolean; label: string }) {
  return (
    <DialogTrigger asChild>
      <Button variant={isNew ? "primary" : "ghost"} size="sm">
        {isNew ? <Plus className="size-4" aria-hidden /> : null}
        {label}
      </Button>
    </DialogTrigger>
  );
}

export function EditCategory({
  category,
  divisions,
}: {
  category?: { id: string; nameAr: string; sort: number; isActive: boolean; divisionId: string | null };
  /** Only passed to ADMIN (follow-up 03): which factory division makes this category. */
  divisions?: Opt[];
}) {
  const [open, setOpen] = useState(false);
  const [division, setDivision] = useState(category?.divisionId ?? "");
  const [name, setName] = useState(category?.nameAr ?? "");
  const [sort, setSort] = useState(String(category?.sort ?? 0));
  const [active, setActive] = useState(category?.isActive ?? true);
  const a = useAction(saveCategoryAction, { success: "اتحفظت", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Trigger isNew={!category} label={category ? "تعديل" : "فئة جديدة"} />
      <DialogContent title={category ? "تعديل فئة" : "فئة جديدة"}>
        <Field label="الاسم" htmlFor="cn" error={a.fieldErrors.nameAr}><Input id="cn" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="الترتيب" htmlFor="cs"><Input id="cs" value={sort} onChange={(e) => setSort(e.target.value)} dir="ltr" inputMode="numeric" className="w-24 text-center" /></Field>
        {divisions ? (
          <Field label="قسم المصنع" htmlFor="cd" hint="الطلبات الجديدة بس هي اللي بتروح للقسم الجديد؛ الطلبات المفتوحة بتفضل مع قسمها.">
            <Select id="cd" value={division} onChange={(e) => setDivision(e.target.value)}>
              <option value="">{category ? "زي ما هو" : "حسب الإعدادات"}</option>
              {divisions.map((d) => <option key={d.id} value={d.id}>{d.nameAr}</option>)}
            </Select>
          </Field>
        ) : null}
        {category ? <ActiveToggle value={active} onChange={setActive} /> : null}
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ id: category?.id, nameAr: name, sort: Number(sort) || 0, isActive: active, divisionId: division || null })}>احفظ</Button>
      </DialogContent>
    </Dialog>
  );
}

export function EditPieceType({ pieceType }: { pieceType?: { id: string; nameAr: string; isActive: boolean } }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(pieceType?.nameAr ?? "");
  const [active, setActive] = useState(pieceType?.isActive ?? true);
  const a = useAction(savePieceTypeAction, { success: "اتحفظ", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Trigger isNew={!pieceType} label={pieceType ? "تعديل" : "نوع قطعة جديد"} />
      <DialogContent title={pieceType ? "تعديل نوع قطعة" : "نوع قطعة جديد"} description="مثلاً: كنبة 3، كومودينو، تسريحة">
        <Field label="الاسم" htmlFor="pn" error={a.fieldErrors.nameAr}><Input id="pn" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {pieceType ? <ActiveToggle value={active} onChange={setActive} /> : null}
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ id: pieceType?.id, nameAr: name, isActive: active })}>احفظ</Button>
      </DialogContent>
    </Dialog>
  );
}

export function EditFinish({ finish }: { finish?: { id: string; code: string; nameAr: string; isActive: boolean } }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(finish?.nameAr ?? "");
  const [code, setCode] = useState(finish?.code ?? "");
  const [active, setActive] = useState(finish?.isActive ?? true);
  const a = useAction(saveFinishAction, { success: "اتحفظ", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Trigger isNew={!finish} label={finish ? "تعديل" : "تشطيب جديد"} />
      <DialogContent title={finish ? "تعديل تشطيب" : "تشطيب جديد"} description="اللون أو الخامة، مثلاً: جوز غامق">
        <Field label="الاسم" htmlFor="fn" error={a.fieldErrors.nameAr}><Input id="fn" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="الكود (إنجليزي، مش بيتغير)" htmlFor="fc" error={a.fieldErrors.code}>
          <Input id="fc" value={code} disabled={!!finish} onChange={(e) => setCode(e.target.value.toUpperCase())} dir="ltr" className="text-start font-mono" placeholder="WAL-D" />
        </Field>
        {finish ? <ActiveToggle value={active} onChange={setActive} /> : null}
        <Button variant="primary" disabled={a.pending} onClick={() => a.run({ id: finish?.id, code, nameAr: name, isActive: active })}>احفظ</Button>
      </DialogContent>
    </Dialog>
  );
}

export function EditModel({
  categories,
  model,
  suppliers = [],
  supplierCategoryIds = [],
}: {
  categories: Opt[];
  model?: { id: string; code: string; nameAr: string; categoryId: string; description: string | null; imageUrl: string | null; isActive: boolean; defaultSupplier?: string | null };
  /** DECISIONS 118: the supplier list, for upholstery categories only. */
  suppliers?: string[];
  supplierCategoryIds?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(model?.nameAr ?? "");
  const [code, setCode] = useState(model?.code ?? "");
  const [cat, setCat] = useState(model?.categoryId ?? categories[0]?.id ?? "");
  const [desc, setDesc] = useState(model?.description ?? "");
  const [image, setImage] = useState(model?.imageUrl ?? "");
  const [active, setActive] = useState(model?.isActive ?? true);
  const [supplier, setSupplier] = useState(model?.defaultSupplier ?? "");
  const supplierOn = supplierCategoryIds.includes(cat);
  const supplierOptions = supplier && !suppliers.includes(supplier) ? [...suppliers, supplier] : suppliers;
  const a = useAction(saveModelAction, { success: "اتحفظ", onSuccess: () => setOpen(false) });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Trigger isNew={!model} label={model ? "تعديل" : "موديل جديد"} />
      <DialogContent title={model ? "تعديل موديل" : "موديل جديد"}>
        <Field label="الاسم" htmlFor="mn" error={a.fieldErrors.nameAr}><Input id="mn" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="الكود (إنجليزي، مش بيتغير)" htmlFor="mc" error={a.fieldErrors.code}>
          <Input id="mc" value={code} disabled={!!model} onChange={(e) => setCode(e.target.value.toUpperCase())} dir="ltr" className="text-start font-mono" placeholder="MILANO" />
        </Field>
        <Field label="الفئة" htmlFor="mcat">
          <Select id="mcat" value={cat} onChange={(e) => setCat(e.target.value)}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.nameAr}</option>)}
          </Select>
        </Field>
        <Field label="وصف (اختياري)" htmlFor="md"><Textarea id="md" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        <Field label="رابط الصورة (اختياري)" htmlFor="mi" error={a.fieldErrors.imageUrl} hint="انسخ رابط صورة المنتج من الموقع">
          <Input id="mi" value={image} onChange={(e) => setImage(e.target.value)} dir="ltr" inputMode="url" className="text-start" placeholder="https://" />
        </Field>
        {image.startsWith("https://") ? <ModelImage url={image} name={name} size="lg" className="mb-4" /> : null}
        {supplierOn ? (
          <Field label="المورد اللي بيعمله" htmlFor="msup" error={a.fieldErrors.defaultSupplier} hint="طلب التصنيع الجديد للموديل ده بيتختار له المورد ده لوحده. سيبه «بيتختار في كل طلب» لو أكتر من مورد بيعمله.">
            <Select id="msup" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">بيتختار في كل طلب</option>
              {supplierOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </Select>
          </Field>
        ) : null}
        {model ? <ActiveToggle value={active} onChange={setActive} /> : null}
        <Button variant="primary" disabled={a.pending || !cat} onClick={() => a.run({ id: model?.id, code, nameAr: name, categoryId: cat, description: desc.trim() || null, imageUrl: image.trim(), isActive: active, ...(supplierOn ? { defaultSupplier: supplier } : {}) })}>احفظ</Button>
      </DialogContent>
    </Dialog>
  );
}

type Piece = { pieceTypeId: string; qtyPerSet: number };

/** New finish for a model with its set pieces, or edit an existing variant's pieces. */
export function VariantEditor({
  modelId, modelName, finishes, pieceTypes, variant,
}: {
  modelId: string;
  modelName: string;
  finishes: Opt[];
  pieceTypes: Opt[];
  variant?: { id: string; finishName: string; isActive: boolean; pieces: Piece[] };
}) {
  const [open, setOpen] = useState(false);
  const [finish, setFinish] = useState(finishes[0]?.id ?? "");
  const [pieces, setPieces] = useState<Piece[]>(variant?.pieces ?? []);
  const [active, setActive] = useState(variant?.isActive ?? true);
  const [add, setAdd] = useState("");
  const create = useAction(createVariantAction, { success: "اتضاف التشطيب", onSuccess: () => { setOpen(false); setPieces([]); } });
  const update = useAction(setVariantPiecesAction, { success: "اتحفظت قطع الطقم", onSuccess: () => setOpen(false) });
  const pending = create.pending || update.pending;
  const name = (id: string) => pieceTypes.find((p) => p.id === id)?.nameAr ?? "";
  const available = pieceTypes.filter((p) => !pieces.some((x) => x.pieceTypeId === p.id));
  if (!variant && finishes.length === 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Trigger isNew={!variant} label={variant ? "قطع الطقم" : "تشطيب جديد"} />
      <DialogContent title={variant ? `${modelName} — ${variant.finishName}` : `تشطيب جديد لـ ${modelName}`} description="اختار القطع اللي بتكوّن الطقم وعدد كل قطعة.">
        {!variant ? (
          <Field label="التشطيب" htmlFor="vf">
            <Select id="vf" value={finish} onChange={(e) => setFinish(e.target.value)}>
              {finishes.map((f) => <option key={f.id} value={f.id}>{f.nameAr}</option>)}
            </Select>
          </Field>
        ) : null}
        <ul className="mb-3 space-y-2">
          {pieces.map((p) => (
            <li key={p.pieceTypeId} className="flex items-center justify-between gap-2">
              <label htmlFor={`q-${p.pieceTypeId}`} className="flex-1">{name(p.pieceTypeId)}</label>
              <Input id={`q-${p.pieceTypeId}`} className="w-20 text-center num" dir="ltr" inputMode="numeric" value={String(p.qtyPerSet)}
                onChange={(e) => setPieces((ps) => ps.map((x) => (x.pieceTypeId === p.pieceTypeId ? { ...x, qtyPerSet: Math.max(1, Math.min(50, Number(e.target.value.replace(/\D/g, "")) || 1)) } : x)))} />
              <Button variant="ghost" size="icon" aria-label={`شيل ${name(p.pieceTypeId)}`} onClick={() => setPieces((ps) => ps.filter((x) => x.pieceTypeId !== p.pieceTypeId))}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        {available.length ? (
          <div className="mb-4 flex gap-2">
            <label htmlFor="addp" className="sr-only">ضيف قطعة</label>
            <Select id="addp" value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">ضيف قطعة للطقم...</option>
              {available.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}
            </Select>
            <Button disabled={!add} onClick={() => { setPieces((ps) => [...ps, { pieceTypeId: add, qtyPerSet: 1 }]); setAdd(""); }}>ضيف</Button>
          </div>
        ) : null}
        {variant ? <ActiveToggle value={active} onChange={setActive} /> : null}
        {(create.error || update.error) ? <p role="alert" className="mb-3 text-danger">{create.error ?? update.error}</p> : null}
        <Button
          variant="primary"
          disabled={pending || pieces.length === 0 || (!variant && !finish)}
          onClick={() => (variant ? update.run({ variantId: variant.id, isActive: active, pieces }) : create.run({ modelId, finishId: finish, pieces }))}
        >
          احفظ
        </Button>
      </DialogContent>
    </Dialog>
  );
}
