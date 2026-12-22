/**
 * Reading bank CSVs. Banks disagree on almost everything: some put a summary above the
 * table (Bank of America), some have no header row (Wells Fargo), some split money in and
 * out into two columns (Capital One, Citi), and some cards list purchases as positive
 * numbers (Amex, Discover) where most banks make them negative.
 */
import Papa from "papaparse";
import { isDayFirst, toIsoDate } from "@/lib/utils/csvDates";

export interface ParsedCsv { headers: string[]; rows: Record<string, string>[] }

export interface ColumnMap {
  date: string;
  merchant: string;
  description: string;
  /** The amount, or only the money going out when `credit` is set. */
  amount: string;
  /** Money coming in, when the bank keeps it in a column of its own. */
  credit: string;
  type: string;
  category: string;
  paymentMethod: string;
}

export const EMPTY_MAP: ColumnMap = { date: "", merchant: "", description: "", amount: "", credit: "", type: "", category: "", paymentMethod: "" };

export interface BankRow {
  date: string;
  merchant: string;
  description: string;
  amount: number;
  type: "income" | "expense";
  category: string;
  paymentMethod: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const MONEY_OUT = /^(amount )?(debits?|withdrawals?|money out|paid out)( amount)?$/;
const MONEY_IN = /^(amount )?(credits?|deposits?|money in|paid in)( amount)?$/;

/** "$1,234.50", "(12.00)", "12.00-" and "1.234,50" as a signed number; 0 if it isn't one. */
export function parseMoney(raw: string): number {
  const s = raw.trim();
  const negative = /^\(.*\)$/.test(s) || /^[^\d]*[-−]/.test(s) || /[-−]$/.test(s);
  let digits = s.replace(/[^\d.,]/g, "");
  digits = /,\d{1,2}$/.test(digits) ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  const n = parseFloat(digits) || 0;
  return negative ? -n : n;
}

const looksLikeMoney = (s: string) => /^[-−+($€£₹\s]*\d[\d.,]*[)\s-]*$/.test(s) && !toIsoDate(s);

/** Names for a file with no header row, or null if the first row isn't a transaction. */
function inferHeaders(lines: string[][]): string[] | null {
  const first = lines[0];
  const date = first.findIndex((c) => toIsoDate(c));
  const amount = first.findIndex((c) => looksLikeMoney(c));
  if (date < 0 || amount < 0) return null;
  const sample = lines.slice(0, 20);
  const width = first.map((_, i) => (i === date || i === amount ? -1 : sample.reduce((n, l) => n + (l[i] ?? "").length, 0)));
  const text = width.indexOf(Math.max(...width));
  return first.map((_, i) => (i === date ? "Date" : i === amount ? "Amount" : i === text ? "Description" : `Column ${i + 1}`));
}

export function parseBankCsv(text: string): ParsedCsv {
  const lines = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" }).data.map((l) => l.map((c) => c.trim()));
  if (lines.length === 0) throw new Error("CSV file is empty.");

  // The header is the first row naming both a date and an amount; anything above it is a summary
  const isHeader = (l: string[]) =>
    l.some((c) => /\b(date|posted)\b/.test(norm(c)) && !/\d/.test(c)) &&
    l.some((c) => /\b(amount|debits?|credits?|withdrawals?|deposits?|value|total|money|paid|payment|sum)\b/.test(norm(c)) && !/\d/.test(c));
  const found = lines.slice(0, 25).findIndex(isHeader);
  const inferred = found < 0 ? inferHeaders(lines) : null;
  const headers = inferred ?? lines[Math.max(found, 0)].map((h, i) => h || `Column ${i + 1}`);
  const body = inferred ? lines : lines.slice(Math.max(found, 0) + 1);
  if (body.length === 0) throw new Error("CSV has no data rows (only a header).");
  return { headers, rows: body.map((l) => Object.fromEntries(headers.map((h, i) => [h, l[i] ?? ""]))) };
}

const ALIASES: Record<Exclude<keyof ColumnMap, "credit">, string[]> = {
  date:        ["date","transaction date","trans date","post date","settlement date","value date","posted","booked date","trn date"],
  merchant:    ["merchant","payee","name","description","reference","memo","narration","beneficiary","to"],
  description: ["description","details","transaction description","memo","note","narration","remarks"],
  amount:      ["amount","transaction amount","debit","credit","value","sum","total","net amount","payment"],
  type:        ["type","transaction type","credit debit","debit credit","cr dr","dr cr","direction"],
  category:    ["category","tag","label","group","type"],
  // Not plain "payment" — some banks call the amount column that
  paymentMethod: ["payment method","payment type","payment mode","paid with","account","account name","card","card name","card number","method","source","instrument"],
};

export function detectColumns(headers: string[]): ColumnMap {
  const best = (field: keyof typeof ALIASES): string => {
    for (const alias of ALIASES[field]) {
      const match = headers.find((h) => norm(h) === alias);
      if (match) return match;
    }
    for (const alias of ALIASES[field]) {
      const match = headers.find((h) => norm(h) && (norm(h).includes(alias) || alias.includes(norm(h))));
      if (match) return match;
    }
    return "";
  };
  const map: ColumnMap = {
    date: best("date"), merchant: best("merchant"), description: best("description"), amount: best("amount"), credit: "",
    type: best("type"), category: best("category"), paymentMethod: best("paymentMethod"),
  };
  const out = headers.find((h) => MONEY_OUT.test(norm(h)));
  const into = headers.find((h) => MONEY_IN.test(norm(h)));
  if (out && into && !headers.some((h) => /^(transaction |net )?amount$/.test(norm(h)))) {
    map.amount = out;
    map.credit = into;
  }
  // Never reuse a column already picked for another field
  if ([map.amount, map.credit].includes(map.type)) map.type = "";
  if ([map.date, map.merchant, map.description, map.amount, map.credit, map.type, map.category].includes(map.paymentMethod)) map.paymentMethod = "";
  // "Type" (expense/income) is not a category: leave category empty so it's worked out from the merchant
  if (map.category && [map.type, map.amount, map.credit].includes(map.category)) map.category = "";
  return map;
}

/** A card statement's own line for being paid: "ONLINE PAYMENT - THANK YOU". */
const CARD_THANKS = /payment\b.*thank you/i;
/** The same, plus wording that on money coming in can only be a card being paid. */
const CARD_PAID = /payment\b.*thank you|auto-?pay|(mobile|online) (pymt|pmt)/i;
const INCOME_WORDS = /payroll|salary|direct dep|deposit|dividend|interest/i;

/** Does this file write purchases as positive numbers, as Amex and Discover do? */
function purchasesArePositive(rows: { amount: number; text: string }[]): boolean {
  const thanks = rows.find((r) => r.amount !== 0 && CARD_THANKS.test(r.text));
  if (thanks) return thanks.amount < 0;
  if (rows.some((r) => r.amount > 0 && INCOME_WORDS.test(r.text))) return false;
  // People buy things more often than they are paid
  return rows.filter((r) => r.amount > 0).length > rows.filter((r) => r.amount < 0).length;
}

export interface MappedRows {
  rows: BankRow[];
  /** Rows without a readable date or amount. */
  unread: number;
  /** Card payments left out: paying the card isn't spending or income. */
  cardPayments: number;
}

/**
 * @param categorize picks a category from the bank's own one and the merchant
 * @param swap       turn income into expenses and back, when the guess was wrong
 */
export function mapRows(
  rows: Record<string, string>[], map: ColumnMap,
  categorize: (bankCategory: string, merchant: string, description: string) => string, swap = false,
): MappedRows {
  const dayFirst = isDayFirst(rows.map((r) => r[map.date] ?? ""));
  const get = (r: Record<string, string>, col: string) => (col ? (r[col] ?? "").trim() : "");

  const read = rows.map((r) => {
    const merchant = get(r, map.merchant) || get(r, map.description);
    const description = get(r, map.description) || merchant;
    const kind = get(r, map.type).toLowerCase();
    let amount = parseMoney(get(r, map.amount));
    let type: BankRow["type"] | null = null;
    if (map.credit) {
      type = amount !== 0 ? "expense" : "income";
      if (amount === 0) amount = parseMoney(get(r, map.credit));
    } else if (kind.includes("credit") || kind.includes("income") || kind === "cr") type = "income";
    else if (kind.includes("debit") || kind.includes("expense") || kind === "dr") type = "expense";
    return { r, date: toIsoDate(get(r, map.date), dayFirst), merchant, description, amount, type };
  });

  const usable = read.filter((x) => x.date && x.amount !== 0);
  const positive = purchasesArePositive(usable.filter((x) => !x.type).map((x) => ({ amount: x.amount, text: `${x.merchant} ${x.description}` })));

  const mapped = usable.map((x): BankRow => {
    let type = x.type ?? (x.amount > 0 === positive ? "expense" : "income");
    if (swap) type = type === "income" ? "expense" : "income";
    return {
      date: x.date, merchant: x.merchant, description: x.description, amount: Math.abs(x.amount), type,
      category: categorize(get(x.r, map.category), x.merchant, x.description),
      paymentMethod: get(x.r, map.paymentMethod).slice(0, 100),
    };
  });
  const kept = mapped.filter((x) => !(x.type === "income" && CARD_PAID.test(`${x.merchant} ${x.description}`)));
  return { rows: kept, unread: rows.length - usable.length, cardPayments: mapped.length - kept.length };
}
