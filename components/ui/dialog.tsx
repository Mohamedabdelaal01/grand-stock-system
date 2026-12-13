"use client";

import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-ink/40" />
      <D.Content
        dir="rtl"
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-[16px] border border-sand bg-surface p-5 shadow-xl safe-bottom",
          "sm:inset-auto sm:start-1/2 sm:top-1/2 sm:w-[min(92vw,520px)] sm:-translate-y-1/2 sm:translate-x-1/2 sm:rounded-[10px]",
          className,
        )}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <D.Title className="text-lg font-bold">{title}</D.Title>
          <D.Close aria-label="اقفل" className="-m-2 rounded-full p-2 text-ink-2 hover:bg-band">
            <X className="size-5" />
          </D.Close>
        </div>
        {description ? (
          <D.Description className="mb-4 text-ink-2">{description}</D.Description>
        ) : (
          <D.Description className="sr-only">{title}</D.Description>
        )}
        {children}
      </D.Content>
    </D.Portal>
  );
}
