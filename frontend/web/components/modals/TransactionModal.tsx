"use client";

import { localISO } from "@/lib/dates";
import { useState, useEffect, useRef } from "react";
import { X, DollarSign, Calendar, Tag, FileText, CreditCard, TrendingUp, TrendingDown, Sparkles, Loader2, Clock, CheckCircle } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { getExpenseCategories, getIncomeCategories } from "@/lib/utils/categories";
import { currencySymbol } from "@/lib/userPrefs";

/** Where a suggested category came from (see the backend's CategoryRuleService) */
type SuggestionSource = "learned" | "model" | "keywords";

export interface ModalTransaction {
  id?: string | number;
  type: "income" | "expense";
  category: string;
  amount: number;
  date: string;
  merchant: string;
  description: string;
  status?: "completed" | "pending";
  notes?: string;
  tags?: string; // comma-separated e.g. "business,vacation"
  paymentMethod?: string; // e.g. "Visa •••• 1234", "Cash"
}

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (transaction: ModalTransaction) => Promise<void>;
  transaction?: ModalTransaction | null;
  mode?: "add" | "edit";
}

// Categories are loaded dynamically (preset + custom from localStorage)
// See lib/utils/categories.ts

// Local keyword lookup — runs first before hitting the ML API
const MERCHANT_KEYWORDS: { keywords: string[]; category: string }[] = [
  { keywords: ["starbucks", "coffee", "cafe", "dunkin", "tim hortons", "peet", "panera", "chipotle", "mcdonald", "burger", "pizza", "subway", "kfc", "taco", "wendys", "domino", "sushi", "restaurant", "diner", "grill", "bistro", "bakery", "donut", "smoothie", "juice", "instacart", "doordash", "ubereats", "grubhub", "postmates", "whole foods", "trader joe", "walmart grocery", "kroger", "safeway", "aldi", "publix", "costco food"], category: "Food & Dining" },
  { keywords: ["uber", "lyft", "taxi", "shell", "bp", "chevron", "exxon", "mobil", "gas", "fuel", "parking", "metro", "transit", "bus", "train", "airline", "delta", "united", "southwest", "american air"], category: "Transportation" },
  { keywords: ["netflix", "spotify", "hulu", "disney", "hbo", "apple tv", "youtube premium", "twitch", "cinema", "amc", "movie", "concert", "ticket", "steam", "playstation", "xbox", "nintendo", "gaming"], category: "Entertainment" },
  { keywords: ["amazon", "walmart", "target", "ebay", "etsy", "zara", "h&m", "nike", "adidas", "apple store", "best buy", "costco", "ikea", "home depot", "lowes", "tj maxx", "nordstrom", "macys"], category: "Shopping" },
  { keywords: ["at&t", "verizon", "t-mobile", "comcast", "xfinity", "spectrum", "electric", "water bill", "gas bill", "internet", "isp", "utility", "pg&e", "duke energy", "con ed"], category: "Bills & Utilities" },
  { keywords: ["cvs", "walgreens", "pharmacy", "hospital", "clinic", "doctor", "dental", "optometry", "medical", "health center", "urgent care", "lab"], category: "Healthcare" },
  { keywords: ["planet fitness", "gym", "anytime fitness", "24 hour fitness", "yoga", "crossfit", "equinox", "la fitness", "peloton"], category: "Health & Fitness" },
  { keywords: ["rent", "mortgage", "apartment", "property", "landlord", "hoa"], category: "Housing" },
  { keywords: ["udemy", "coursera", "skillshare", "linkedin learning", "book", "barnes", "tuition", "school", "university", "college"], category: "Education" },
  { keywords: ["hotel", "marriott", "hilton", "airbnb", "expedia", "booking.com", "flight", "travel", "vacation", "resort"], category: "Travel" },
  { keywords: ["state farm", "geico", "allstate", "progressive", "insurance", "premium"], category: "Insurance" },
  { keywords: ["haircut", "salon", "spa", "beauty", "barber", "nail"], category: "Personal Care" },
];

// Income keyword lookup
const INCOME_KEYWORDS: { keywords: string[]; category: string }[] = [
  { keywords: ["salary", "payroll", "paycheck", "direct deposit", "employer", "wages", "compensation"], category: "Salary" },
  { keywords: ["freelance", "client", "invoice", "consulting", "contract", "upwork", "fiverr", "project"], category: "Freelance" },
  { keywords: ["dividend", "interest", "investment", "stock", "etf", "robinhood", "fidelity", "schwab", "vanguard"], category: "Investments" },
  { keywords: ["refund", "return", "cashback", "reimbursement", "amazon refund"], category: "Refunds" },
  { keywords: ["rental", "airbnb", "tenant", "rent income"], category: "Rental Income" },
  { keywords: ["bonus", "award", "incentive", "commission"], category: "Bonus" },
  { keywords: ["transfer", "zelle", "venmo", "paypal", "wire"], category: "Transfers" },
];

function incomeKeywordMatch(text: string): string | null {
  const lower = text.toLowerCase();
  for (const { keywords, category } of INCOME_KEYWORDS) {
    if (keywords.some((k) => lower.includes(k))) return category;
  }
  return null;
}

function keywordMatch(text: string): string | null {
  const lower = text.toLowerCase();
  for (const { keywords, category } of MERCHANT_KEYWORDS) {
    if (keywords.some((k) => lower.includes(k))) return category;
  }
  return null;
}


export function TransactionModal({ isOpen, onClose, onSave, transaction, mode = "add" }: TransactionModalProps) {
  const [formData, setFormData] = useState<ModalTransaction>({
    type: "expense",
    category: "",
    amount: 0,
    date: localISO(),
    merchant: "",
    description: "",
    status: "completed",
    notes: "",
    tags: "",
    paymentMethod: "",
  });
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [predicting, setPredicting] = useState(false);
  const [aiSuggested, setAiSuggested] = useState(false);
  const [suggestion, setSuggestion] = useState<{ source: SuggestionSource; confidence?: number } | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Dynamic categories (preset + custom) — refreshed when modal opens
  const [expenseCategories, setExpenseCategories] = useState<string[]>(getExpenseCategories());
  const [incomeCategories] = useState<string[]>(getIncomeCategories());

  // Escape closes the modal, like every other dialog
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    // Re-read custom categories whenever the modal opens
    if (isOpen) setExpenseCategories(getExpenseCategories());
  }, [isOpen]);

  useEffect(() => {
    if (transaction && mode === "edit") {
      setFormData(transaction);
      setAiSuggested(false); setSuggestion(null);
    } else if (mode === "add") {
      // Support prefill for duplicate — strip the id
      setFormData(transaction
        ? { ...transaction, id: undefined }
        : { type: "expense", category: "", amount: 0, date: localISO(), merchant: "", description: "", status: "completed", notes: "", tags: "", paymentMethod: "" }
      );
      setAiSuggested(false); setSuggestion(null);
    }
  }, [transaction, mode, isOpen]);

  // Auto-categorize when merchant or description changes (expenses + income):
  // an instant keyword guess, then the user's own history from the backend
  // (a category they chose for this merchant, or the model trained on their
  // transactions), which wins over the generic keywords.
  useEffect(() => {
    if (mode === "edit") return;

    const text = [formData.merchant, formData.description].filter(Boolean).join(" ").trim();
    if (text.length < 2) return;

    const apply = (category: string, source: SuggestionSource, confidence?: number) => {
      setFormData((prev) => {
        if (prev.category && !aiSuggested) return prev; // the user picked one: keep it
        return { ...prev, category };
      });
      setAiSuggested(true);
      setSuggestion({ source, confidence });
    };

    const local = formData.type === "income" ? incomeKeywordMatch(text) : keywordMatch(text);
    if (local) apply(local, "keywords");

    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(async () => {
      setPredicting(true);
      try {
        const r = await apiRequest<{ category: string; source: SuggestionSource; confidence: number }>(
          "/api/transactions/classify",
          {
            method: "POST",
            body: JSON.stringify({
              merchant: formData.merchant,
              description: formData.description,
              amount: formData.amount || undefined,
              type: formData.type.toUpperCase(),
            }),
          }
        );
        const useful = r?.category && r.category !== "Uncategorized" && r.category !== "Other";
        // History beats keywords; the backend's own keyword guess only fills a blank
        if (useful && (r.source !== "keywords" || !local)) {
          const list = formData.type === "expense" ? expenseCategories : incomeCategories;
          const matched = list.find((c) => c.toLowerCase() === r.category.toLowerCase());
          apply(matched || r.category, r.source, r.confidence);
        }
      } catch { /* suggestions are optional */ }
      setPredicting(false);
    }, 600);

    return () => { if (debounceTimer.current) clearTimeout(debounceTimer.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the text/type changes
  }, [formData.merchant, formData.description, formData.type, mode]);

  const categories = formData.type === "expense" ? expenseCategories : incomeCategories;

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!formData.merchant.trim()) newErrors.merchant = "Merchant is required";
    if (formData.amount <= 0) newErrors.amount = "Amount must be greater than 0";
    if (!formData.category) newErrors.category = "Category is required";
    if (!formData.date) newErrors.date = "Date is required";
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setLoading(true);
    try {
      await onSave(formData);
      onClose();
    } catch (error) {
      console.error("Failed to save transaction:", error);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const inputClass = (field: string) =>
    `w-full rounded-lg border ${errors[field] ? "border-red-300" : "border-gray-300 dark:border-gray-600"} bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-4 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20`;

  return (
    // Scrollable overlay: the form is taller than a phone screen, and a fixed,
    // centered box cut off its Save button with no way to scroll to it.
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 overflow-y-auto bg-black/50">
     <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-gray-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-700 p-4 sm:p-6">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
            {mode === "edit" ? "Edit Transaction" : "Add New Transaction"}
          </h2>
          <button aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-600"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-6">
          {/* Type Toggle */}
          <div className="mb-6">
            <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
              Transaction Type
            </label>
            <div className="grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => { setFormData({ ...formData, type: "expense", category: "" }); setAiSuggested(false); }}
                className={`flex items-center justify-center gap-2 rounded-xl p-4 font-semibold transition-all ${
                  formData.type === "expense"
                    ? "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 ring-2 ring-red-500"
                    : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                }`}
              >
                <TrendingDown className="h-5 w-5" />
                Expense
              </button>
              <button
                type="button"
                onClick={() => { setFormData({ ...formData, type: "income", category: "" }); setAiSuggested(false); }}
                className={`flex items-center justify-center gap-2 rounded-xl p-4 font-semibold transition-all ${
                  formData.type === "income"
                    ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 ring-2 ring-green-500"
                    : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                }`}
              >
                <TrendingUp className="h-5 w-5" />
                Income
              </button>
            </div>
          </div>

          {/* Form Grid */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Merchant */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Merchant / Source
              </label>
              <div className="relative">
                <DollarSign className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  name="merchant"
                  value={formData.merchant}
                  onChange={(e) => setFormData({ ...formData, merchant: e.target.value })}
                  className={inputClass("merchant")}
                  placeholder="e.g., Starbucks, Salary"
                />
              </div>
              {errors.merchant && <p className="mt-1 text-sm text-red-600">{errors.merchant}</p>}
            </div>

            {/* Amount */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Amount
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400">{currencySymbol()}</span>
                <input
                  type="number"
                  step="0.01"
                  name="amount"
                  value={formData.amount || ""}
                  onChange={(e) => setFormData({ ...formData, amount: parseFloat(e.target.value) || 0 })}
                  className={inputClass("amount")}
                  placeholder="0.00"
                />
              </div>
              {errors.amount && <p className="mt-1 text-sm text-red-600">{errors.amount}</p>}
            </div>

            {/* Category */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Category
                </label>
                {predicting && (
                  <span className="flex items-center gap-1 text-xs text-indigo-500">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Suggesting...
                  </span>
                )}
                {!predicting && aiSuggested && formData.category && (
                  <span
                    className="flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-0.5 rounded-full"
                    title={suggestion?.source === "model" ? "Predicted by a model trained on your own transactions" : undefined}
                  >
                    <Sparkles className="h-3 w-3" />
                    {suggestion?.source === "learned" ? "Your category for this merchant"
                      : suggestion?.source === "model" ? `From your history · ${Math.round((suggestion.confidence ?? 0) * 100)}%`
                      : "Suggested"}
                  </span>
                )}
              </div>
              <div className="relative">
                <Tag className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                <select
                  name="category"
                  value={formData.category}
                  onChange={(e) => { setFormData({ ...formData, category: e.target.value }); setAiSuggested(false); }}
                  className={`w-full appearance-none rounded-lg border ${
                    errors.category ? "border-red-300" : "border-gray-300 dark:border-gray-600"
                  } bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-10 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20`}
                >
                  <option value="">Select a category</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                  {formData.category && !categories.includes(formData.category) && (
                    <option value={formData.category}>{formData.category}</option>
                  )}
                </select>
              </div>
              {errors.category && <p className="mt-1 text-sm text-red-600">{errors.category}</p>}
            </div>

            {/* Date */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Date
              </label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                <input
                  type="date"
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className={inputClass("date")}
                />
              </div>
              {errors.date && <p className="mt-1 text-sm text-red-600">{errors.date}</p>}
            </div>


            {/* Status */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Status
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, status: "completed" })}
                  className={`flex items-center justify-center gap-2 rounded-lg p-3 text-sm font-semibold transition-all ${
                    formData.status === "completed"
                      ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 ring-2 ring-green-500"
                      : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                  }`}
                >
                  <CheckCircle className="h-4 w-4" />
                  Completed
                </button>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, status: "pending" })}
                  className={`flex items-center justify-center gap-2 rounded-lg p-3 text-sm font-semibold transition-all ${
                    formData.status === "pending"
                      ? "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 ring-2 ring-yellow-500"
                      : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                  }`}
                >
                  <Clock className="h-4 w-4" />
                  Pending
                </button>
              </div>
            </div>

            {/* Payment method */}
            <div>
              <label htmlFor="tx-payment-method" className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Payment Method (Optional)
              </label>
              <div className="relative">
                <CreditCard className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                <input
                  id="tx-payment-method"
                  type="text"
                  maxLength={100}
                  list="tx-payment-method-options"
                  value={formData.paymentMethod || ""}
                  onChange={(e) => setFormData({ ...formData, paymentMethod: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-4 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  placeholder="e.g. Visa •••• 1234, Cash, Checking"
                />
                <datalist id="tx-payment-method-options">
                  <option value="Cash" />
                  <option value="Debit Card" />
                  <option value="Credit Card" />
                  <option value="Checking" />
                  <option value="Bank Transfer" />
                  <option value="UPI" />
                  <option value="PayPal" />
                </datalist>
              </div>
            </div>

            {/* Tags */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
                Tags (Optional)
              </label>
              <div className="relative">
                <Tag className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={formData.tags || ""}
                  onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-4 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  placeholder="business, vacation, tax-deductible"
                />
              </div>
              {formData.tags && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {formData.tags.split(",").map((t) => t.trim()).filter(Boolean).map((tag, i) => (
                    <span key={i} className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400">
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Description */}
          <div className="mt-6">
            <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
              Description (Optional)
            </label>
            <div className="relative">
              <FileText className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
              <textarea
                name="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                rows={2}
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-4 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder="Brief description for categorization context..."
              />
            </div>
          </div>

          {/* Notes */}
          <div className="mt-4">
            <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
              Private Notes (Optional)
            </label>
            <div className="relative">
              <FileText className="absolute left-3 top-3 h-5 w-5 text-gray-400 opacity-60" />
              <textarea
                value={formData.notes || ""}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={2}
                className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 py-3 pl-10 pr-4 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                placeholder="Reimbursable, client name, receipt #, personal memo..."
              />
            </div>
          </div>

          {/* Actions */}
          <div className="mt-8 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border-2 border-gray-300 dark:border-gray-600 px-6 py-2.5 font-semibold text-gray-700 dark:text-gray-300 transition-colors hover:bg-gray-50 dark:hover:bg-gray-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-gradient-to-r from-blue-600 to-purple-600 px-6 py-2.5 font-semibold text-white shadow-lg transition-all hover:from-blue-700 hover:to-purple-700 disabled:opacity-50"
            >
              {loading ? "Saving..." : mode === "edit" ? "Update" : "Add Transaction"}
            </button>
          </div>
        </form>
      </div>
     </div>
    </div>
  );
}
