import type { Tx } from "@/lib/db";

type Seq = "unit_serial_seq" | "reservation_code_seq" | "production_code_seq" | "transfer_code_seq" | "count_code_seq" | "return_code_seq" | "maintenance_code_seq";

async function next(tx: Tx, seq: Seq): Promise<number> {
  const rows = await tx.$queryRawUnsafe<{ v: bigint }[]>(`SELECT nextval('${seq}') AS v`);
  return Number(rows[0]!.v);
}

const pad = (n: number, w = 6) => String(n).padStart(w, "0");
const year = () => new Date().getUTCFullYear();

export const codes = {
  unitSerial: async (tx: Tx) => `U-${pad(await next(tx, "unit_serial_seq"))}`,
  reservation: async (tx: Tx) => `RSV-${year()}-${pad(await next(tx, "reservation_code_seq"))}`,
  production: async (tx: Tx) => `PRQ-${year()}-${pad(await next(tx, "production_code_seq"))}`,
  transfer: async (tx: Tx) => `TRF-${year()}-${pad(await next(tx, "transfer_code_seq"))}`,
  count: async (tx: Tx) => `CNT-${year()}-${pad(await next(tx, "count_code_seq"), 4)}`,
  customerReturn: async (tx: Tx) => `RET-${year()}-${pad(await next(tx, "return_code_seq"))}`,
  maintenance: async (tx: Tx) => `MNT-${year()}-${pad(await next(tx, "maintenance_code_seq"))}`,
};
