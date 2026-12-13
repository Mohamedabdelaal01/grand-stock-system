"use client";

import { useState } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import type { ActionResult } from "@/lib/action";

/**
 * A button that asks a one-line confirmation (and optionally a reason) before running a
 * server action. Used for approve / reject / cancel / destructive actions.
 */
export function ConfirmAction<P extends Record<string, unknown>>({
  label,
  title,
  description,
  confirmLabel,
  action,
  payload,
  reason,
  success,
  variant = "secondary",
  confirmVariant = "primary",
  size,
  className,
}: {
  label: string;
  title: string;
  description?: string;
  confirmLabel?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  action: (input: any) => Promise<ActionResult<unknown>>;
  payload: P;
  reason?: "required" | "optional";
  success: string;
  variant?: ButtonProps["variant"];
  confirmVariant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const a = useAction(action, { success, onSuccess: () => { setOpen(false); setText(""); } });
  const needs = reason === "required";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent title={title} description={description}>
        {reason ? (
          <Field label={needs ? "السبب (مطلوب)" : "السبب (اختياري)"} htmlFor="reason" error={a.fieldErrors.reason}>
            <Textarea id="reason" value={text} onChange={(e) => setText(e.target.value)} rows={3} />
          </Field>
        ) : null}
        {a.error ? (
          <p role="alert" className="mb-3 rounded-[10px] bg-danger-tint px-3 py-2 text-danger">
            {a.error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button
            variant={confirmVariant}
            disabled={a.pending || (needs && text.trim().length < 3)}
            onClick={() => a.run({ ...payload, ...(reason ? { reason: text.trim() || undefined } : {}) })}
          >
            {a.pending ? "لحظة..." : confirmLabel ?? "تأكيد"}
          </Button>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            رجوع
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
