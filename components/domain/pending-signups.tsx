import { Section, Code } from "@/components/domain/page";
import { ConfirmAction } from "@/components/domain/confirm-action";
import { decideSignupAction } from "@/app/actions/admin";
import { timeAgo } from "@/lib/format";

type Pending = { id: string; nameAr: string; phone: string; username: string; createdAt: Date; location: { nameAr: string } | null };

/** Sales who registered themselves and wait for approval (owner 2026-12-16). */
export function PendingSignups({ users }: { users: Pending[] }) {
  if (!users.length) return null;
  return (
    <Section id="signups" title="حسابات سيلز جديدة مستنية موافقتك">
      <ul className="space-y-2" data-testid="pending-signups">
        {users.map((u) => (
          <li key={u.id} className="rounded-[10px] border border-sand bg-surface px-3 py-3">
            <p className="font-bold">{u.nameAr}</p>
            <p className="text-[15px] text-ink-2">
              <Code>{u.username}</Code> — <span dir="ltr">{u.phone}</span> — {u.location?.nameAr ?? ""} — {timeAgo(u.createdAt)}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <ConfirmAction label="وافق" variant="primary" title={`تفعّل حساب ${u.nameAr}؟`} description="هيقدر يدخل ويسجّل عقود في فرعه" confirmLabel="وافق" action={decideSignupAction} payload={{ userId: u.id, approve: true }} success="الحساب اتفعّل" />
              <ConfirmAction label="ارفض" variant="danger" title="ترفض طلب الحساب؟" description="هيشوف سبب الرفض لما يحاول يدخل" confirmLabel="ارفض" confirmVariant="dangerSolid" reason="required" action={decideSignupAction} payload={{ userId: u.id, approve: false }} success="اترفض" />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
