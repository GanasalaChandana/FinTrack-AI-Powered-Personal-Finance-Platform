import { describe, it, expect } from "vitest";
import { withoutDuplicates } from "./importDuplicates";

const tx = (date: string, merchant: string, amount: number, type = "expense") => ({ date, merchant, amount, type });

describe("withoutDuplicates", () => {
  const file = [tx("2026-09-07", "TARGET T-1032 IRVING TX", 27.06), tx("2026-09-25", "ANTHROPIC* CLAUDE SUB", 20), tx("2026-09-26", "Employer", 2750, "income")];

  it("skips a file that was already imported, even if the PDF named the merchant differently", () => {
    const saved = [tx("2026-09-07", "Target", 27.06, "EXPENSE"), tx("2026-09-25", "Anthropic", 20, "EXPENSE"), tx("2026-09-26", "Employer", 2750, "INCOME")];
    expect(withoutDuplicates(file, saved)).toEqual({ fresh: [], duplicates: 3 });
  });

  it("keeps repeat purchases: only as many as are already saved are left out", () => {
    const coffee = tx("2026-09-06", "Starbucks", 5.9);
    expect(withoutDuplicates([coffee, coffee], []).fresh).toHaveLength(2);
    expect(withoutDuplicates([coffee, coffee], [coffee])).toEqual({ fresh: [coffee], duplicates: 1 });
  });

  it("doesn't confuse a different day, amount, merchant or direction", () => {
    const saved = [tx("2026-09-08", "Target", 27.06), tx("2026-09-07", "Target", 27.07), tx("2026-09-07", "Walmart", 27.06), tx("2026-09-07", "Target", 27.06, "income")];
    expect(withoutDuplicates([file[0]], saved).duplicates).toBe(0);
  });
});
