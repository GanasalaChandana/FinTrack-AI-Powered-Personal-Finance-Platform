/**
 * Transaction dates are plain days ("2026-12-01"). `new Date("2026-12-01")` reads that as
 * midnight UTC, which in the Americas is still 30 November, and `toISOString()` turns this
 * evening into tomorrow. These two keep a day the same day wherever the user is.
 */

/** A plain date (or the date part of a timestamp) as local midnight. */
export const parseDay = (s: string): Date => new Date(`${String(s ?? "").slice(0, 10)}T00:00:00`);

/** YYYY-MM-DD for the user's own day; today by default. */
export const localISO = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** `date` moved by whole months, staying in the month it lands in (31 Jan + 1 → 28 Feb). */
export function addMonths(date: Date, months: number): Date {
  const last = new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), last));
}

/** Server timestamps are UTC but carry no zone, so a browser would read them as local time. */
export const parseServerTime = (s: string): Date => new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s}Z`);
