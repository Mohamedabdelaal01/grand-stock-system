"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { PhotoPicker } from "@/components/domain/photo-picker";
import { useAction } from "@/hooks/use-action";
import { addUnitPhotosAction } from "@/app/actions/ops";

/** Photos of this piece (e.g. a display piece in another colour), shown to every branch. */
export function UnitPhotos({ unitId, photoIds, canAdd, max }: { unitId: string; photoIds: string[]; canAdd: boolean; max: number }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const a = useAction(addUnitPhotosAction, {
    success: "الصور اتحفظت",
    onSuccess: () => {
      setPicked([]);
      router.refresh();
    },
  });
  const room = max - photoIds.length;
  if (!photoIds.length && !canAdd) return null;
  return (
    <div className="rounded-[10px] border border-sand bg-surface p-4" data-testid="unit-photos">
      <p className="mb-2 font-medium">صور القطعة</p>
      {photoIds.length ? (
        <div className="flex flex-wrap gap-2">
          {photoIds.map((pid, i) => (
            <a key={pid} href={`/api/attachments/${pid}`} target="_blank" rel="noopener" aria-label={`صورة ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/attachments/${pid}`} alt={`صورة ${i + 1}`} className="size-24 rounded-[10px] border border-sand object-cover" />
            </a>
          ))}
        </div>
      ) : (
        <p className="text-[15px] text-ink-2">مفيش صور. صوّر القطعة لو لونها مختلف عشان الفروع التانية تشوفها.</p>
      )}
      {canAdd && room > 0 ? (
        <div className="mt-3 space-y-2">
          <PhotoPicker id={`up${unitId}`} kind="UNIT_PHOTO" max={room} value={picked} onChange={setPicked} />
          {picked.length ? (
            <Button variant="primary" disabled={a.pending} onClick={() => a.run({ unitId, photoIds: picked })}>
              {a.pending ? "بيتحفظ..." : "احفظ الصور"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
