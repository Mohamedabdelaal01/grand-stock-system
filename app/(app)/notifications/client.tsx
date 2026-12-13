"use client";

import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { markNotificationsReadAction } from "@/app/actions/me";
import { cn } from "@/lib/utils";

export function MarkAllRead() {
  const qc = useQueryClient();
  const a = useAction(markNotificationsReadAction, { success: "تمام", onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  return (
    <Button variant="secondary" disabled={a.pending} onClick={() => a.run({})}>
      علّم الكل مقروء
    </Button>
  );
}

export function NotificationLink({ id, href, unread, children }: { id: string; href: string | null; unread: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const open = async () => {
    if (unread) {
      await markNotificationsReadAction({ requestId: crypto.randomUUID(), ids: [id] });
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    }
    if (href) router.push(href);
    else router.refresh();
  };
  return (
    <button
      type="button"
      onClick={open}
      className={cn(
        "block w-full rounded-[10px] border px-4 py-3 text-start",
        unread ? "border-ink-2 bg-surface" : "border-sand bg-cream text-ink-2",
      )}
    >
      {unread ? <span className="sr-only">جديد: </span> : null}
      {children}
    </button>
  );
}
