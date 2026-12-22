import { describe, it, expect } from "vitest";
import { detectColumns, mapRows, parseBankCsv, parseMoney } from "./bankCsv";

// Made-up transactions in each bank's download layout
const read = (csv: string, swap = false) => {
  const { headers, rows } = parseBankCsv(csv);
  const m = mapRows(rows, detectColumns(headers), (c) => c || "Other", swap);
  return { ...m, list: m.rows.map((r) => `${r.date} ${r.merchant} ${r.type === "income" ? "+" : "-"}${r.amount}`) };
};

describe("bank CSV layouts", () => {
  it("Chase card: purchases negative, the card payment left out", () => {
    const r = read("Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/01/2026,12/02/2026,TARGET,Shopping,Sale,-27.06,\n12/03/2026,12/03/2026,Payment Thank You-Mobile,,Payment,300.00,\n12/04/2026,12/05/2026,TARGET,Shopping,Return,10.00,");
    expect(r.list).toEqual(["2026-12-01 TARGET -27.06", "2026-12-04 TARGET +10"]);
    expect(r.cardPayments).toBe(1);
  });

  it("Chase checking: paying a card stays as money out", () => {
    expect(read("Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\nDEBIT,12/01/2026,CARD AUTOPAY,-300.00,ACH_DEBIT,700.00,\nCREDIT,12/02/2026,EMPLOYER PAYROLL,2750.00,ACH_CREDIT,3450.00,").list)
      .toEqual(["2026-12-01 CARD AUTOPAY -300", "2026-12-02 EMPLOYER PAYROLL +2750"]);
  });

  it("Capital One: separate Debit and Credit columns", () => {
    const r = read("Transaction Date,Posted Date,Card No.,Description,Category,Debit,Credit\n2026-12-01,2026-12-02,1234,CHIPOTLE,Dining,11.10,\n2026-12-03,2026-12-03,1234,CAPITAL ONE MOBILE PYMT,Payment/Credit,,200.00\n2026-12-04,2026-12-05,1234,TARGET REFUND,Merchandise,,15.00");
    expect(r.list).toEqual(["2026-12-01 CHIPOTLE -11.1", "2026-12-04 TARGET REFUND +15"]);
    expect(r.unread).toBe(0);
  });

  it("Citi: credits are negative in their own column", () => {
    expect(read('Status,Date,Description,Debit,Credit\nCleared,12/01/2026,"COSTCO, TX",84.12,\nCleared,12/02/2026,COSTCO RETURN,,-20.00').list)
      .toEqual(["2026-12-01 COSTCO, TX -84.12", "2026-12-02 COSTCO RETURN +20"]);
  });

  it("Amex: purchases positive, with line breaks inside quotes", () => {
    const r = read('Date,Description,Amount,Extended Details,Address,Category\n12/01/2026,STARBUCKS,5.90,"LINE ONE\nLINE TWO","1 MAIN ST\nAUSTIN",Restaurant\n12/02/2026,ONLINE PAYMENT - THANK YOU,-300.00,,,\n12/03/2026,DELTA REFUND,-120.00,,,Travel');
    expect(r.list).toEqual(["2026-12-01 STARBUCKS -5.9", "2026-12-03 DELTA REFUND +120"]);
  });

  it("Discover: purchases positive", () => {
    expect(read("Trans. Date,Post Date,Description,Amount,Category\n12/01/2026,12/01/2026,SHELL,40.00,Gasoline\n12/02/2026,12/02/2026,ALDI,31.20,Supermarkets\n12/03/2026,12/03/2026,CASHBACK,-5.00,Awards").list)
      .toEqual(["2026-12-01 SHELL -40", "2026-12-02 ALDI -31.2", "2026-12-03 CASHBACK +5"]);
  });

  it("Bank of America: a summary above the table", () => {
    const r = read('Description,,Summary Amt.\nBeginning balance as of 12/01/2026,,"1,000.00"\nTotal credits,,"2,750.00"\n\nDate,Description,Amount,Running Bal.\n12/01/2026,Beginning balance as of 12/01/2026,,"1,000.00"\n12/02/2026,EMPLOYER PAYROLL,"2,750.00","3,750.00"\n12/03/2026,RENT,"-1,200.00","2,550.00"');
    expect(r.list).toEqual(["2026-12-02 EMPLOYER PAYROLL +2750", "2026-12-03 RENT -1200"]);
  });

  it("Wells Fargo: no header row", () => {
    expect(read('"12/01/2026","-45.00","*","","PURCHASE AUTHORIZED ON 12/01 KROGER"\n"12/02/2026","-12.00","*","","NETFLIX"').list)
      .toEqual(["2026-12-01 PURCHASE AUTHORIZED ON 12/01 KROGER -45", "2026-12-02 NETFLIX -12"]);
  });

  it("U.S. Bank: DEBIT/CREDIT in a Transaction column", () => {
    expect(read('"Date","Transaction","Name","Memo","Amount"\n"2026-12-01","DEBIT","WALGREENS","x","-9.99"\n"2026-12-02","CREDIT","MOBILE DEPOSIT","y","50.00"').list)
      .toEqual(["2026-12-01 WALGREENS -9.99", "2026-12-02 MOBILE DEPOSIT +50"]);
  });

  it("paychecks only: positive stays income", () => {
    expect(read("Date,Description,Amount\n12/01/2026,ACME PAYROLL,2000\n12/15/2026,ACME PAYROLL,2000").list[0]).toContain("+2000");
  });

  it("can be swapped by hand when the guess is wrong", () => {
    const csv = "Date,Description,Amount\n12/01/2026,A CLIENT,500\n12/02/2026,B CLIENT,700";
    expect(read(csv).list[0]).toContain("-500");
    expect(read(csv, true).list[0]).toContain("+500");
  });

  it("explains an empty file", () => {
    expect(() => parseBankCsv("")).toThrow(/empty/);
    expect(() => parseBankCsv("Date,Description,Amount\n")).toThrow(/no data rows/);
  });
});

describe("parseMoney", () => {
  it.each([["$1,234.50", 1234.5], ["(12.00)", -12], ["-$5.25", -5.25], ["$-5.25", -5.25], ["12.00-", -12], ["1.234,50", 1234.5], ["1,500", 1500], ["", 0], ["n/a", 0]])(
    "reads %s", (raw, want) => expect(parseMoney(raw)).toBeCloseTo(want));
});
