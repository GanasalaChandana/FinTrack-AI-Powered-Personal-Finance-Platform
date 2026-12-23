export interface CashFlowRow { name: string; value: number; start: number; kind: "income" | "expense" | "saved" | "overspent" }

/**
 * Income, then each of the largest categories starting where the one before ended, then what's left.
 * When spending is higher than income, every bar moves right by the shortfall so nothing falls off
 * the left edge, and the last row is that shortfall as a negative amount.
 */
export function cashFlowRows(income: number, totalExpenses: number, categories: { name: string; amount: number }[], top = 5): CashFlowRow[] {
  const net = income - totalExpenses;
  const shift = Math.max(0, -net);
  const rows: CashFlowRow[] = [{ name: "Income", value: income, start: shift, kind: "income" }];
  let left = shift + income;
  const spend = (name: string, amount: number) => {
    left -= amount;
    rows.push({ name, value: amount, start: Math.max(0, left), kind: "expense" });
  };
  const shown = categories.slice(0, top);
  shown.forEach((c) => spend(c.name, c.amount));
  const rest = totalExpenses - shown.reduce((s, c) => s + c.amount, 0);
  if (rest >= 0.005) spend("All other categories", rest);
  rows.push(net >= 0
    ? { name: "Left over", value: net, start: 0, kind: "saved" }
    : { name: "Overspent", value: net, start: 0, kind: "overspent" });
  return rows;
}
