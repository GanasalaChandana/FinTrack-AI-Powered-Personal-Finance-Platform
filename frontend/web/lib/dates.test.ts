import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonths, localISO, parseDay, parseServerTime } from "./dates";
import { detectRecurringTransactions } from "./utils/recurringDetector";

// Run as a user in Chicago: on a UTC machine these mistakes are invisible
const tz = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/Chicago"; });
afterAll(() => { process.env.TZ = tz; });

describe("plain dates in a US time zone", () => {
  it("keeps the 1st of the month in its own month", () => {
    expect(new Date("2026-12-01").getMonth()).toBe(10); // the mistake being avoided
    expect([parseDay("2026-12-01").getMonth(), parseDay("2026-12-01").getDate()]).toEqual([11, 1]);
    expect(parseDay("2026-12-01T00:00:00Z").getDate()).toBe(1);
  });

  it("calls this evening today, not tomorrow", () => {
    expect(localISO(new Date("2026-12-23T02:30:00Z"))).toBe("2026-12-22");
  });

  it("adds months without spilling into the next one", () => {
    expect(localISO(addMonths(parseDay("2027-01-31"), 1))).toBe("2027-02-28");
    expect(localISO(addMonths(parseDay("2026-12-15"), 1))).toBe("2027-01-15");
  });

  it("reads server timestamps as UTC", () => {
    expect(parseServerTime("2026-12-22T19:00:00.123456").toISOString()).toContain("2026-12-22T19:00:00");
    expect(parseServerTime("2026-12-22T19:00:00Z").toISOString()).toContain("T19:00:00");
  });

  it("expects a bill from the 1st on the 1st", () => {
    const rent = ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"].map((date, i) =>
      ({ id: String(i), date, description: "Rent", amount: 1200, category: "Housing", type: "EXPENSE" as const }));
    const [r] = detectRecurringTransactions(rent as Parameters<typeof detectRecurringTransactions>[0]);
    expect(r.nextExpectedDate).toBe("2027-01-01");
    expect(r.pattern.dayOfMonth).toBe(1);
  });
});
