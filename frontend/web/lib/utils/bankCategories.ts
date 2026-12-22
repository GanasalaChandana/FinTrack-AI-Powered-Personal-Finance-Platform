/** What banks call their categories, in FinTrack's names, so imported rows count toward budgets. */
const BANK_CATEGORIES: Record<string, string> = {
  "dining": "Food & Dining", "restaurant": "Food & Dining", "restaurants": "Food & Dining", "food & drink": "Food & Dining",
  "groceries": "Food & Dining", "supermarkets": "Food & Dining",
  "gas": "Transportation", "gasoline": "Transportation", "gas/automotive": "Transportation", "automotive": "Transportation",
  "merchandise": "Shopping", "department stores": "Shopping", "warehouse clubs": "Shopping",
  "bills & utilities": "Bills & Utilities", "phone/cable": "Bills & Utilities", "utilities": "Bills & Utilities",
  "health & wellness": "Healthcare", "health care": "Healthcare", "medical services": "Healthcare",
  "airfare": "Travel", "lodging": "Travel", "car rental": "Travel", "other travel": "Travel", "travel/ entertainment": "Travel",
};

/** FinTrack's name for a bank's category. Names it doesn't know (such as your own) are kept. */
export function fromBankCategory(name: string): string {
  return BANK_CATEGORIES[name.trim().toLowerCase()] ?? name.trim();
}
