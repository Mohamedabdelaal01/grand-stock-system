"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action";

/**
 * Run a server action with an idempotency key per form mount (R15). The key is kept until
 * the server confirms success, so a retry after a network error re-uses it and can never
 * double-apply. Success is shown only after the commit is confirmed (D2).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = (input: any) => Promise<ActionResult<any>>;
type In<A extends AnyAction> = Omit<Parameters<A>[0], "requestId">;
type Out<A extends AnyAction> = Awaited<ReturnType<A>> extends ActionResult<infer O> ? O : never;

export function useAction<A extends AnyAction, I = In<A>, O = Out<A>>(
  action: A,
  opts: { success?: string | ((o: O) => string); onSuccess?: (o: O) => void; onError?: (e: string, fieldErrors?: Record<string, string>) => void } = {},
) {
  const key = useRef<string>(crypto.randomUUID());
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const run = useCallback(
    (input: I) =>
      new Promise<O | null>((resolve) => {
        start(async () => {
          setError(null);
          setFieldErrors({});
          let res: ActionResult<O>;
          try {
            res = (await action({ ...input, requestId: key.current })) as ActionResult<O>;
          } catch {
            res = { ok: false, error: "ما اتسجلش — النت فيه مشكلة، جرّب تاني" };
          }
          if (res.ok) {
            key.current = crypto.randomUUID();
            const msg = typeof opts.success === "function" ? opts.success(res.data) : opts.success;
            if (msg) toast.success(msg);
            opts.onSuccess?.(res.data);
            resolve(res.data);
          } else {
            setError(res.error);
            setFieldErrors(res.fieldErrors ?? {});
            toast.error(res.error);
            opts.onError?.(res.error, res.fieldErrors);
            resolve(null);
          }
        });
      }),
    [action, opts],
  );
  return { run, pending, error, fieldErrors, setError };
}
