import { describe, expect, it } from "vitest";
import type { Budget, Goal, Transaction } from "@/lib/api";
import { buildHealthData } from "./healthData";
import { EMPTY_LINKED } from "./netWorth";
import { calculateFinancialHealthScore } from "./utils/healthScore";

const tx = (date: string, type: string, amount: number) => ({ date, type, amount, category: "X" }) as unknown as Transaction;
const txns = [tx("2026-10-01", "income", 5000), tx("2026-10-02", "expense", 2000), tx("2026-11-01", "INCOME", 5000), tx("2026-11-02", "EXPENSE", 2000)];
const none = { assets: [], liabilities: [], debts: [] };

describe("buildHealthData", () => {
  it("uses monthly averages, not totals for all time", () => {
    const d = buildHealthData(txns, [], [], none, EMPTY_LINKED);
    expect([d.monthlyIncome, d.monthlyExpenses]).toEqual([5000, 2000]);
  });

  it("counts debts from Net Worth, connected accounts and Debt Payoff, once, without the mortgage", () => {
    const manual = { assets: [], liabilities: [{ value: 1850, type: "Credit Card" }, { value: 300000, type: "Mortgage" }], debts: [{ balance: 1850 }] };
    const linked = { ...EMPTY_LINKED, accounts: [{ name: "Card", type: "credit", balance: 500, liability: true }] };
    expect(buildHealthData(txns, [], [], manual, linked).totalDebt).toBe(2350);
    expect(buildHealthData(txns, [], [], { ...none, debts: [{ balance: 900 }] }, EMPTY_LINKED).totalDebt).toBe(900);
  });

  it("counts cash, savings and an emergency goal as the emergency fund", () => {
    const manual = { ...none, assets: [{ value: 4200, type: "Cash" }, { value: 12500, type: "Savings" }, { value: 14000, type: "Vehicle" }] };
    const goal = [{ name: "Emergency Fund", currentAmount: 4200, targetAmount: 10000 } as Goal];
    expect(buildHealthData(txns, [], goal, manual, EMPTY_LINKED).emergencyFund).toBe(16700);
    expect(buildHealthData(txns, [], goal, none, EMPTY_LINKED).emergencyFund).toBe(4200);
  });

  it("doesn't claim a payment history it can't see, or that no recorded debt means debt-free", () => {
    const r = calculateFinancialHealthScore(buildHealthData(txns, [{ budget: 100, spent: 50 } as Budget], [], none, EMPTY_LINKED));
    expect(r.components.paymentHistory.maxScore).toBe(0);
    expect(r.strengths).not.toContain("Consistent payment history");
    expect(r.components.debtToIncome.description).toMatch(/No debts recorded/);
  });
});
