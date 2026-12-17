"use client";

import { useRef } from "react";
import { switchUserAction } from "@/app/(auth)/actions";

type Option = { id: string; label: string; group: string };

/**
 * A bar to act as another account (lib/auth/switch.ts): the tester as anyone ("جرّب كـ"), the CEO
 * as a branch manager ("اشتغل مكان"). Everything done meanwhile is recorded with the real person.
 */
export function RoleSwitcher({ options, currentId, actingFor, scope }: { options: Option[]; currentId: string; actingFor: string | null; scope: "all" | "branch-managers" }) {
  const verb = scope === "all" ? "جرّب كـ" : "اشتغل مكان";
  const form = useRef<HTMLFormElement>(null);
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <form ref={form} action={switchUserAction} className="no-print flex flex-wrap items-center gap-2 border-b border-transit bg-transit-tint px-4 py-2 text-[15px] text-transit" data-testid="role-switcher">
      <label htmlFor="act-as" className="font-medium">
        {actingFor ? `${actingFor} شغال مكان:` : `${verb}:`}
      </label>
      <select
        id="act-as"
        name="userId"
        defaultValue={actingFor ? currentId : ""}
        onChange={() => form.current?.requestSubmit()}
        className="h-10 min-w-0 flex-1 basis-56 rounded-[10px] border border-sand bg-surface px-2 text-ink sm:max-w-md"
      >
        <option value="">حسابي أنا</option>
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {options.filter((o) => o.group === g).map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
      {actingFor ? (
        <button type="submit" name="back" value="1" className="rounded-full border border-transit px-3 py-1.5 hover:bg-surface">
          ارجع لحسابي
        </button>
      ) : null}
    </form>
  );
}
