import { describe, expect, it } from "vitest";
import { cashFlowRows } from "./cashFlow";

const cats = [
  { name: "Housing", amount: 1500 }, { name: "Food & Dining", amount: 400 }, { name: "Shopping", amount: 200 },
];

describe("cashFlowRows", () => {
  it("steps down from income to what is left, with full names", () => {
    expect(cashFlowRows(3000, 2100, cats, 2)).toEqual([
      { name: "Income", value: 3000, start: 0, kind: "income" },
      { name: "Housing", value: 1500, start: 1500, kind: "expense" },
      { name: "Food & Dining", value: 400, start: 1100, kind: "expense" },
      { name: "All other categories", value: 200, start: 900, kind: "expense" },
      { name: "Left over", value: 900, start: 0, kind: "saved" },
    ]);
  });

  it("keeps the real amounts when more is spent than earned", () => {
    const rows = cashFlowRows(1000, 2100, cats);
    expect(rows.map((r) => [r.name, r.value, r.start])).toEqual([
      ["Income", 1000, 1100], ["Housing", 1500, 600], ["Food & Dining", 400, 200], ["Shopping", 200, 0], ["Overspent", -1100, 0],
    ]);
  });
});
