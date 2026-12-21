"use client";

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const MAX_MB = 10;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Up to `max` photos for a rejection or a return (B4). Each photo is uploaded as soon as it is
 * picked; the parent gets the attachment ids and sends them with its own action.
 */
export function PhotoPicker({
  id,
  kind,
  value,
  onChange,
  max = 3,
}: {
  id: string;
  kind: "REJECTION_PHOTO" | "RETURN_PHOTO" | "UNIT_PHOTO" | "MAINTENANCE_PHOTO";
  value: string[];
  onChange: (ids: string[]) => void;
  max?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const room = max - value.length;
    const list = [...files].slice(0, room);
    if (files.length > room) setError(`أقصى عدد ${max} صور`);
    setBusy(true);
    const added: string[] = [];
    try {
      for (const f of list) {
        if (!TYPES.includes(f.type)) {
          setError("الصورة لازم تكون JPG أو PNG أو WebP");
          continue;
        }
        if (f.size > MAX_MB * 1024 * 1024) {
          setError(`الصورة أكبر من ${MAX_MB} ميجا`);
          continue;
        }
        const fd = new FormData();
        fd.append("file", f);
        fd.append("kind", kind);
        const r = await fetch("/api/attachments", { method: "POST", body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) setError(j.error ?? "ما اترفعتش — جرّب تاني");
        else added.push(j.id);
      }
    } catch {
      setError("ما اترفعتش — النت فيه مشكلة، جرّب تاني");
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
      if (added.length) onChange([...value, ...added]);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {value.map((pid, i) => (
          <span key={pid} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/attachments/${pid}`} alt={`صورة ${i + 1}`} className="size-16 rounded-[10px] border border-sand object-cover" />
            <button
              type="button"
              aria-label={`شيل صورة ${i + 1}`}
              className="absolute -end-2 -top-2 grid size-7 place-items-center rounded-full bg-ink text-cream"
              onClick={() => onChange(value.filter((x) => x !== pid))}
            >
              <X className="size-4" />
            </button>
          </span>
        ))}
        {value.length < max ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => ref.current?.click()}>
            <Camera /> {busy ? "بيترفع..." : "ضيف صورة"}
          </Button>
        ) : null}
      </div>
      <input
        ref={ref}
        id={id}
        type="file"
        accept={TYPES.join(",")}
        multiple
        className="sr-only"
        aria-label="صور"
        onChange={(e) => pick(e.target.files)}
      />
      {error ? (
        <p role="alert" className="mt-1 text-[15px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
