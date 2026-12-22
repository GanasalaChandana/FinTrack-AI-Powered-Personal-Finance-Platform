/**
 * Leaves out rows already in the account, so uploading the same statement twice, or two
 * that overlap, doesn't double the spending. A row is a duplicate when the date, amount,
 * direction and merchant match. Counts matter: two identical coffees on one day in the
 * file, with one already saved, leaves one to import.
 */
import { merchantName } from "@/lib/utils/pdfStatementParser";

interface Row { date?: string | null; amount?: number | null; type?: string | null; merchant?: string | null }

/** The first word of the tidied name, so "TARGET T-1032 IRVING TX" (CSV) matches "Target" (PDF). */
function merchantKey(merchant: string): string {
  const tidy = merchantName(merchant).toLowerCase();
  return tidy.split(/[^\p{L}\p{N}]+/u).find((w) => w && w !== "the") ?? tidy;
}

function keyOf(r: Row): string {
  return [
    String(r.date ?? "").slice(0, 10),
    Math.round(Math.abs(Number(r.amount) || 0) * 100),
    String(r.type ?? "").toLowerCase(),
    merchantKey(String(r.merchant ?? "")),
  ].join("|");
}

export function withoutDuplicates<T extends Row>(rows: T[], existing: Row[]): { fresh: T[]; duplicates: number } {
  const saved = new Map<string, number>();
  for (const e of existing) saved.set(keyOf(e), (saved.get(keyOf(e)) ?? 0) + 1);
  const fresh = rows.filter((r) => {
    const k = keyOf(r);
    const left = saved.get(k) ?? 0;
    if (left > 0) { saved.set(k, left - 1); return false; }
    return true;
  });
  return { fresh, duplicates: rows.length - fresh.length };
}
