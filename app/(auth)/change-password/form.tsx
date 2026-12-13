"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { changePasswordAction, type FormState } from "../actions";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(changePasswordAction, null);
  return (
    <form action={action}>
      <Field label="الباسورد الحالي" htmlFor="current">
        <Input id="current" name="current" type="password" autoComplete="current-password" dir="ltr" required />
      </Field>
      <Field label="الباسورد الجديد" htmlFor="next" hint="8 حروف على الأقل، فيه حروف وأرقام">
        <Input id="next" name="next" type="password" autoComplete="new-password" dir="ltr" required />
      </Field>
      <Field label="اكتبه تاني" htmlFor="confirm">
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" dir="ltr" required />
      </Field>
      {state?.error ? (
        <p role="alert" className="mb-4 rounded-[10px] bg-danger-tint px-3 py-2 text-[15px] text-danger">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "لحظة..." : "احفظ"}
      </Button>
    </form>
  );
}
