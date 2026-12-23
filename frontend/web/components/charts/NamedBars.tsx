export interface NamedBarRow {
  name: string;
  /** Negative values are drawn by size and written with their minus sign */
  value: number;
  /** Where the bar begins, for charts that step down from one row to the next */
  start?: number;
  color?: string;
}

/** Horizontal bars with each full name and amount written out (no cut-off labels). */
export function NamedBars({ rows, format, onSelect }: {
  rows: NamedBarRow[];
  format: (value: number) => string;
  /** Makes each row a button */
  onSelect?: (name: string) => void;
}) {
  const max = Math.max(...rows.map((r) => (r.start ?? 0) + Math.abs(r.value)), 0);
  const pct = (v: number) => (max > 0 ? (v / max) * 100 : 0);
  const Row = onSelect ? "button" : "div";
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`}>
          <Row
            {...(onSelect ? { type: "button" as const, onClick: () => onSelect(r.name) } : {})}
            className={`grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[11rem_minmax(0,1fr)_6rem] items-center gap-x-4 gap-y-1.5 rounded-lg py-2 text-left ${
              onSelect ? "w-[calc(100%+1rem)] px-2 -mx-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 transition-colors" : ""
            }`}
          >
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200 break-words">{r.name}</span>
            <span className="sm:order-last text-xs font-semibold tabular-nums text-right text-gray-600 dark:text-gray-300">{format(r.value)}</span>
            <span aria-hidden="true" className="col-span-2 sm:col-span-1 block h-2.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
              <span
                className={`block h-full rounded-full ${r.color ? "" : "bg-indigo-500"}`}
                style={{
                  marginLeft: `${Math.min(pct(r.start ?? 0), 99)}%`,
                  width: `${r.value === 0 ? 0 : Math.max(pct(Math.abs(r.value)), 1)}%`,
                  backgroundColor: r.color,
                }}
              />
            </span>
          </Row>
        </li>
      ))}
    </ul>
  );
}
