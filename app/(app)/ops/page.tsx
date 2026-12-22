import { redirect } from "next/navigation";

/** The old «العمليات» list: its links are on «الرئيسية» and «المزيد» now (DECISIONS 123). */
export default function OpsPage() {
  redirect("/more");
}
