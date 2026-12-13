/**
 * D4 retention: keep every backup from the last 35 days, then the first backup of each month
 * for 24 months; everything older is pruned. Keys look like
 * `db/YYYY/MM/DD/<YYYYMMDDTHHMMSSZ>-<reason>.dump.age`.
 */
export function backupDate(key: string): Date | null {
  const m = key.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-[A-Z_]+\.dump\.age$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as number[];
  return new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!));
}

export function selectForDeletion(keys: string[], now = new Date()): string[] {
  const DAY = 86_400_000;
  const dated = keys
    .map((k) => ({ k, d: backupDate(k) }))
    .filter((x): x is { k: string; d: Date } => x.d !== null)
    .sort((a, b) => a.d.getTime() - b.d.getTime());
  const keepMonth = new Set<string>();
  const out: string[] = [];
  const horizon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 24, 1));
  for (const { k, d } of dated) {
    if (now.getTime() - d.getTime() <= 35 * DAY) continue;
    const month = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    if (d >= horizon && !keepMonth.has(month)) {
      keepMonth.add(month);
      continue;
    }
    out.push(k);
  }
  return out;
}

export function backupKey(at: Date, reason: string): string {
  const iso = at.toISOString();
  const stamp = iso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `db/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(8, 10)}/${stamp}-${reason}.dump.age`;
}
