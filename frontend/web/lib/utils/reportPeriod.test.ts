import { describe, expect, it } from "vitest";
import { budgetForPeriod, rangeStart } from "./reportPeriod";

describe("report periods", () => {
  it("starts where the server's ranges start", () => {
    const today = new Date(2026, 11, 22);
    expect(["last-7-days", "last-30-days", "last-3-months", "last-year"].map((r) => rangeStart(r, today)))
      .toEqual(["2026-12-15", "2026-11-22", "2026-09-22", "2025-12-22"]);
  });
  it("prefers the period's budget over the monthly one", () => {
    expect(budgetForPeriod({ budget: 1600, periodBudget: 19200 })).toBe(19200);
    expect(budgetForPeriod({ budget: 1600 })).toBe(1600);
  });
});
