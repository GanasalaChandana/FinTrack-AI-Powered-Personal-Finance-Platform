import { describe, it, expect } from "vitest";
import { isDayFirst, toIsoDate } from "./csvDates";

describe("toIsoDate", () => {
  it.each([
    ["2026-12-01", "2026-12-01"], ["2026-12-01T10:30:00Z", "2026-12-01"], ["2026/12/1", "2026-12-01"], ["20261201", "2026-12-01"],
    ["12/01/2026", "2026-12-01"], ["12/2/26", "2026-12-02"], ["12/01/2026 10:30 AM", "2026-12-01"], ["12-01-2026", "2026-12-01"],
    ["01-Dec-2026", "2026-12-01"], ["1 December 2026", "2026-12-01"], ["Dec 1, 2026", "2026-12-01"], ["Sept 5, 2026", "2026-09-05"],
  ])("reads %s", (raw, want) => expect(toIsoDate(raw)).toBe(want));

  it.each(["", "Pending", "02/30/2026", "13/45/2026", "1 Foo 2026"])("returns nothing for %s", (raw) => expect(toIsoDate(raw)).toBe(""));

  it("reads a day-first file as day-first throughout", () => {
    const file = ["01/12/2026", "25/12/2026"];
    expect(file.map((d) => toIsoDate(d, isDayFirst(file)))).toEqual(["2026-12-01", "2026-12-25"]);
    expect(isDayFirst(["12/01/2026", "12/25/2026"])).toBe(false);
    expect(isDayFirst(["01/12/2026"])).toBe(false);
  });
});
