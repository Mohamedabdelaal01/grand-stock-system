"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { loginAction, type FormState } from "../actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(loginAction, null);
  return (
    <form action={action} noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <Field label="رقم الموبايل أو اسم المستخدم" htmlFor="login">
        <Input id="login" name="login" autoComplete="username" inputMode="text" dir="ltr" required className="text-start" />
      </Field>
      <Field label="الباسورد" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" dir="ltr" required className="text-start" />
      </Field>
      {state?.error ? (
        <p role="alert" className="mb-4 rounded-[10px] bg-danger-tint px-3 py-2 text-[15px] text-danger">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "لحظة..." : "دخول"}
      </Button>
      <p className="mt-4 text-[15px] text-ink-2">نسيت الباسورد؟ كلّم مدير السيستم يعملك باسورد جديد.</p>
      <p className="mt-2 text-[15px] text-ink-2">
        سيلز جديد؟{" "}
        <Link href="/signup" className="font-medium text-ink underline underline-offset-4">
          سجّل حساب
        </Link>
      </p>
    </form>
  );
}
