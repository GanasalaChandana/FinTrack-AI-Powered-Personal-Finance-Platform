import { addMonths, localISO } from "@/lib/dates";

/** First day of a report range, matching the ranges the server uses. */
export function rangeStart(range: string, today = new Date()): string {
  const days = { "last-7-days": 7, "last-30-days": 30 }[range];
  if (days) return localISO(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  const months = { "last-3-months": 3, "last-6-months": 6, "last-year": 12 }[range] ?? 1;
  return localISO(addMonths(today, -months));
}

/** Budgets are monthly: what was budgeted for the whole period, which is what its spending compares with. */
export const budgetForPeriod = (c: { budget: number; periodBudget?: number }): number => c.periodBudget ?? c.budget ?? 0;
