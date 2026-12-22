// lib/utils/budgetForecast.ts
// Pure JS budget forecasting — no API calls needed

import { Transaction, Budget } from "@/lib/api";
import { localISO } from "@/lib/dates";

export interface CategoryForecast {
  category: string;
  spent: number;
  budget: number;
  projected: number;
  percentageUsed: number;
  atRisk: boolean;
  daysRemaining: number;
}

export interface MonthForecast {
  projectedTotal: number;
  budgetTotal: number;
  dailyBurnRate: number;
  daysElapsed: number;
  daysInMonth: number;
  daysRemaining: number;
  onTrack: boolean;
  surplus: number; // positive = under budget, negative = over budget
  categories: CategoryForecast[];
  categoriesAtRisk: CategoryForecast[];
}

/**
 * What the user usually spends between today's date and the end of the month: the average
 * of up to three earlier months. Null when there's no earlier month to go by.
 * (Multiplying the daily average instead counts rent paid on the 1st as if it were paid
 * again every few days.)
 */
export function usualRestOfMonth(transactions: Transaction[], now = new Date(), category?: string): number | null {
  const day = now.getDate();
  const expenses = transactions.filter((t) => String(t.type).toLowerCase() === "expense" && t.date);
  const earliest = expenses.reduce((m, t) => (t.date < m ? t.date : m), "9999");
  const rests: number[] = [];
  for (let i = 1; i <= 3; i++) {
    const key = localISO(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7);
    if (earliest.slice(0, 10) > `${key}-${String(day).padStart(2, "0")}`) break; // history starts after this point
    rests.push(expenses
      .filter((t) => t.date.startsWith(key) && Number(t.date.slice(8, 10)) > day && (category === undefined || t.category === category))
      .reduce((s, t) => s + Math.abs(t.amount), 0));
  }
  return rests.length ? rests.reduce((a, b) => a + b, 0) / rests.length : null;
}

export function forecastCurrentMonth(
  transactions: Transaction[],
  budgets: Budget[]
): MonthForecast {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const today = now.getDate();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysElapsed = Math.max(today - 1, 1); // avoid division by zero
  const daysRemaining = daysInMonth - today + 1;

  const currentMonthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;

  // Filter to current month expenses only
  const currentExpenses = transactions.filter((t) => {
    const isExpense =
      t.type === "expense" || t.type === "EXPENSE";
    return isExpense && t.date?.startsWith(currentMonthPrefix);
  });

  // Total spent this month
  const totalSpent = currentExpenses.reduce((sum, t) => sum + Math.abs(t.amount), 0);

  // Daily burn rate & projected total
  const dailyBurnRate = totalSpent / daysElapsed;
  const rest = usualRestOfMonth(transactions, now);
  const projectedTotal = rest === null ? dailyBurnRate * daysInMonth : totalSpent + rest;

  // Budget total
  const budgetTotal = budgets.reduce((sum, b) => sum + (b.budget || 0), 0);

  // Per-category forecast
  const spentByCategory: Record<string, number> = {};
  for (const t of currentExpenses) {
    const cat = t.category || "Uncategorized";
    spentByCategory[cat] = (spentByCategory[cat] || 0) + Math.abs(t.amount);
  }

  const categories: CategoryForecast[] = budgets
    .filter((b) => b.budget > 0)
    .map((b) => {
      const cat = b.category;
      const spent = spentByCategory[cat] || 0;
      const catRest = usualRestOfMonth(transactions, now, cat);
      const projected = catRest === null ? (spent / daysElapsed) * daysInMonth : spent + catRest;
      const budget = b.budget;
      const percentageUsed = budget > 0 ? (projected / budget) * 100 : 0;

      return {
        category: cat,
        spent,
        budget,
        projected,
        percentageUsed,
        atRisk: projected > budget,
        daysRemaining,
      };
    })
    .sort((a, b) => b.percentageUsed - a.percentageUsed);

  const categoriesAtRisk = categories.filter((c) => c.atRisk);
  const surplus = budgetTotal - projectedTotal;

  return {
    projectedTotal,
    budgetTotal,
    dailyBurnRate,
    daysElapsed,
    daysInMonth,
    daysRemaining,
    onTrack: projectedTotal <= budgetTotal,
    surplus,
    categories,
    categoriesAtRisk,
  };
}
