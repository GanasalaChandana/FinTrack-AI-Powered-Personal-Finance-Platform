/** Horizontal bars, largest first, with each full name and amount written out (no cut-off labels). */
export function NamedBars({ rows, format, onSelect }: {
  rows: { name: string; value: number }[];
  format: (value: number) => string;
  /** Makes each row a button */
  onSelect?: (name: string) => void;
}) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  const Row = onSelect ? "button" : "div";
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => (
        <li key={`${r.name}-${i}`}>
          <Row
            {...(onSelect ? { type: "button" as const, onClick: () => onSelect(r.name) } : {})}
            className={`grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[11rem_minmax(0,1fr)_5.5rem] items-center gap-x-4 gap-y-1.5 rounded-lg py-2 text-left ${
              onSelect ? "w-[calc(100%+1rem)] px-2 -mx-2 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 transition-colors" : ""
            }`}
          >
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-200 break-words">{r.name}</span>
            <span className="sm:order-last text-xs font-semibold tabular-nums text-right text-gray-600 dark:text-gray-300">{format(r.value)}</span>
            <span aria-hidden="true" className="col-span-2 sm:col-span-1 block h-2.5 rounded-full bg-gray-100 dark:bg-gray-700">
              <span className="block h-full rounded-full bg-indigo-500" style={{ width: `${max > 0 ? Math.max((r.value / max) * 100, 1) : 0}%` }} />
            </span>
          </Row>
        </li>
      ))}
    </ul>
  );
}
