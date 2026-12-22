/**
 * Bank CSVs write dates many ways (12/01/2026, 1/12/26, 01-Dec-2026, 20261201); the API
 * only takes YYYY-MM-DD. Slash dates are read month-first, as US banks write them, unless
 * a date in the same file can only be day-first (25/12/2026).
 */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMERIC = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/;

function iso(y: number, m: number, d: number): string {
  const year = y < 100 ? 2000 + y : y;
  const date = new Date(Date.UTC(year, m - 1, d));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return real ? date.toISOString().slice(0, 10) : "";
}

/** True when the file's dates only make sense as day/month/year. */
export function isDayFirst(dates: string[]): boolean {
  const parts = dates.flatMap((s) => { const m = NUMERIC.exec(s.trim()); return m ? [[+m[1], +m[2]]] : []; });
  return parts.some(([a]) => a > 12) && !parts.some(([, b]) => b > 12);
}

/** The date as YYYY-MM-DD, or "" if it can't be read. A time after the date is ignored. */
export function toIsoDate(raw: string, dayFirst = false): string {
  const s = raw.trim();
  let m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = NUMERIC.exec(s);
  if (m) return dayFirst ? iso(+m[3], +m[2], +m[1]) : iso(+m[3], +m[1], +m[2]);
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  m = /^(\d{1,2})[\s-]([a-z]{3,9})\.?,?[\s-](\d{4}|\d{2})(?!\d)/i.exec(s); // 01-Dec-2026
  if (m) return iso(+m[3], month(m[2]), +m[1]);
  m = /^([a-z]{3,9})\.?\s(\d{1,2}),?\s(\d{4})(?!\d)/i.exec(s); // Dec 1, 2026
  return m ? iso(+m[3], month(m[1]), +m[2]) : "";
}
