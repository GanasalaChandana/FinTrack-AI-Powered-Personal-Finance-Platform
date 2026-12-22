/**
 * What the Financial Health Score is worked out from. Shared by the Health page and the
 * dashboard card so both show the same score.
 */
import type { Budget, Goal, Transaction } from "@/lib/api";
import type { LinkedNetWorth } from "@/lib/netWorth";
import type { FinancialData } from "@/lib/utils/healthScore";
import { monthsCovered } from "@/lib/utils/insightsEngine";

interface ManualItem { value: number; type?: string }
export interface ManualMoney { assets: ManualItem[]; liabilities: ManualItem[]; debts: { balance: number; name?: string }[] }

/** Assets and debts typed in on the Net Worth and Debt Payoff pages. */
export function loadManualMoney(): ManualMoney {
  const read = (key: string) => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
  const nw = read("fintrack-net-worth"), debts = read("fintrack-debts");
  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  return { assets: list(nw?.assets), liabilities: list(nw?.liabilities), debts: list(debts) };
}

const sum = (values: (number | undefined | null)[]) => values.reduce<number>((s, v) => s + Math.abs(Number(v) || 0), 0);

export function buildHealthData(
  transactions: Transaction[], budgets: Budget[], goals: Goal[], manual: ManualMoney, linked: LinkedNetWorth,
): FinancialData {
  const is = (t: Transaction, type: string) => String(t.type ?? "").toLowerCase() === type;
  const months = monthsCovered(transactions);

  // A mortgage is left out: it's backed by the home, and would make every homeowner look over-indebted
  const mortgage = (s?: string | null) => /mortgage/i.test(s ?? "");
  const owed = sum(manual.liabilities.filter((l) => !mortgage(l.type)).map((l) => l.value)) +
    sum(linked.accounts.filter((a) => a.liability && !mortgage(`${a.subtype} ${a.name}`)).map((a) => a.balance));
  // The same debts are often on both pages, so take the larger list, not the total
  const totalDebt = Math.max(owed, sum(manual.debts.filter((d) => !mortgage(d.name)).map((d) => d.balance)));

  // Money that could be used tomorrow; an "Emergency Fund" goal is usually part of it
  const cash = sum(manual.assets.filter((a) => a.type === "Cash" || a.type === "Savings").map((a) => a.value)) +
    sum(linked.accounts.filter((a) => !a.liability && a.type.toLowerCase() === "depository").map((a) => a.balance));
  const goal = sum(goals.filter((g) => /emergency|rainy/i.test(g.name ?? "")).map((g) => g.currentAmount));

  return {
    monthlyIncome: sum(transactions.filter((t) => is(t, "income")).map((t) => t.amount)) / months,
    monthlyExpenses: sum(transactions.filter((t) => is(t, "expense")).map((t) => t.amount)) / months,
    totalSavings: cash,
    totalDebt,
    emergencyFund: Math.max(cash, goal),
    monthlyBudget: sum(budgets.map((b) => b.budget)),
    actualSpending: sum(budgets.map((b) => b.spent)),
    // Transactions don't say when a bill was due, so there's nothing to score
    onTimePayments: 0,
    totalPayments: 0,
  };
}
