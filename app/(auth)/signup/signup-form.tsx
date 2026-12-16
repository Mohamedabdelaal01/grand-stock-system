"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { signupAction, type SignupState } from "../actions";

export function SignupForm({ branches }: { branches: { id: string; nameAr: string }[] }) {
  const [state, action, pending] = useActionState<SignupState, FormData>(signupAction, null);
  if (state?.done) {
    return (
      <div role="status" data-testid="signup-done">
        <p className="mb-3 rounded-[10px] bg-success-tint px-3 py-3 text-[15px] text-success">
          طلبك وصل لمدير {state.done.branchName}. أول ما يوافق تقدر تدخل باسم المستخدم والباسورد اللي اخترتهم.
        </p>
        <Button asChild variant="secondary" className="w-full">
          <Link href="/login">رجوع للدخول</Link>
        </Button>
      </div>
    );
  }
  const fe = state?.fieldErrors ?? {};
  return (
    <form action={action} noValidate>
      <Field label="اسمك" htmlFor="nameAr" error={fe.nameAr}>
        <Input id="nameAr" name="nameAr" autoComplete="name" required />
      </Field>
      <Field label="رقم الموبايل" htmlFor="phone" error={fe.phone}>
        <Input id="phone" name="phone" autoComplete="tel" inputMode="tel" dir="ltr" required className="text-start" />
      </Field>
      <Field label="اسم المستخدم (إنجليزي)" htmlFor="username" error={fe.username} hint="مثال: ahmed.fsl">
        <Input id="username" name="username" autoComplete="username" dir="ltr" required className="text-start" />
      </Field>
      <Field label="الفرع" htmlFor="branchId" error={fe.branchId}>
        <Select id="branchId" name="branchId" required defaultValue="">
          <option value="" disabled>
            اختار فرعك
          </option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nameAr}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="الباسورد" htmlFor="password" error={fe.password}>
        <Input id="password" name="password" type="password" autoComplete="new-password" dir="ltr" required className="text-start" />
      </Field>
      <Field label="اكتب الباسورد تاني" htmlFor="confirm" error={fe.confirm}>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" dir="ltr" required className="text-start" />
      </Field>
      {state?.error ? (
        <p role="alert" className="mb-4 rounded-[10px] bg-danger-tint px-3 py-2 text-[15px] text-danger">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "لحظة..." : "ابعت الطلب"}
      </Button>
    </form>
  );
}
