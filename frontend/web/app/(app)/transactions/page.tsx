// frontend/web/app/(app)/transactions/page.tsx
"use client";

import { localISO, parseDay } from "@/lib/dates";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { Download, Plus, Edit2, Trash2, DollarSign, TrendingUp, TrendingDown, Sparkles, X as Close, Check, Filter, Copy, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";

import {
  transactionsAPI,
  type Transaction as ApiTransaction,
} from "@/lib/api";
import { detectRecurring } from "@/lib/utils/recurringDetection";
import { parseNLQuery, applyNLFilter, type NLFilter } from "@/lib/utils/nlSearch";

import { BulkActions } from "./BulkActions";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { PageHeader, PageContent } from "@/components/layouts/PageHeader";
import { TransactionModal, type ModalTransaction } from "@/components/modals/TransactionModal";
import { exportCsv, exportPdf, exportXlsx, type ExportRow } from "@/lib/exportTransactions";
import { errorMessage } from "@/lib/utils/errors";
import { userCurrency, dateLocale } from "@/lib/userPrefs";

/* =========================
   Types
   ========================= */

type TxType = "income" | "expense";
type TxStatus = "completed" | "pending";

type CategoryId =
  | "all"
  | "food"
  | "transport"
  | "shopping"
  | "entertainment"
  | "bills"
  | "health"
  | "income"
  | "other";

interface Category {
  id: CategoryId;
  name: string;
  icon: string;
  badgeBg: string;
  badgeText: string;
}

interface Transaction extends Omit<ApiTransaction, "category" | "type" | "tags" | "status" | "paymentMethod"> {
  category: Exclude<CategoryId, "all">;
  // The real category from the server ("Housing", "Salary", …); `category` is only
  // the display bucket, and saving the bucket would overwrite the real name.
  categoryName?: string;
  type: TxType;
  status: TxStatus;
  paymentMethod: string;
  tags: string[];
  notes?: string;
  aiSuggested: boolean;
  merchant?: string;
}

interface TxFilters {
  search?: string;
  type?: "all" | TxType;
  category?: string;
  sort?: "date-desc" | "date-asc" | "amount-desc" | "amount-asc";
  dateFrom?: string;
  dateTo?: string;
  minAmount?: number;
  maxAmount?: number;
}

/* =========================
   Constants
   ========================= */

const PAGE_SIZE = 10;

/* =========================
   Helpers
   ========================= */

const dtUS = (d: Date, opts?: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(dateLocale(), opts).format(d);

// "2026-10-12" alone is parsed as UTC midnight, which shows the previous day
// west of UTC — treat date-only strings as local dates instead.
const parseDate = (iso: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);

const formatAbsolute = (iso: string) =>
  dtUS(parseDate(iso), { month: "short", day: "numeric", year: "numeric" });

const useIsMounted = () => {
  const [m, setM] = React.useState(false);
  React.useEffect(() => setM(true), []);
  return m;
};

const formatRelativeClientOnly = (iso: string) => {
  const d = parseDate(iso);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return formatAbsolute(iso);
};

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: userCurrency(),
    minimumFractionDigits: 2,
  }).format(Math.abs(value));

const mapCategoryToUI = (category: string): Exclude<CategoryId, "all"> => {
  const map: Record<string, Exclude<CategoryId, "all">> = {
    "Food & Dining": "food",
    Transportation: "transport",
    Shopping: "shopping",
    Entertainment: "entertainment",
    "Bills & Utilities": "bills",
    Healthcare: "health",
    Income: "income",
    Salary: "income",
    Freelance: "income",
    Business: "income",
    Investment: "income",
  };
  return map[category] || "other";
};

const mapCategoryToBackend = (
  category: Exclude<CategoryId, "all">,
  type: TxType,
  original?: string,
): string => {
  // Still in the same bucket → keep the real name (e.g. "Housing", "Salary")
  if (original && mapCategoryToUI(original) === category) return original;
  if (type === "income") return "Income";
  const map: Record<Exclude<CategoryId, "all">, string> = {
    food: "Food & Dining",
    transport: "Transportation",
    shopping: "Shopping",
    entertainment: "Entertainment",
    bills: "Bills & Utilities",
    health: "Healthcare",
    income: "Income",
    other: "Other",
  };
  return map[category] || "Other";
};

const fromBackendType = (
  type: "INCOME" | "EXPENSE" | "income" | "expense",
): TxType =>
  type === "INCOME" || type === "income" ? "income" : "expense";

/* =========================
   Data
   ========================= */

const CATEGORIES: Category[] = [
  { id: "all", name: "All Categories", icon: "📊", badgeBg: "bg-gray-100", badgeText: "text-gray-700" },
  { id: "food", name: "Food & Dining", icon: "🍔", badgeBg: "bg-blue-100", badgeText: "text-blue-700" },
  { id: "transport", name: "Transportation", icon: "🚗", badgeBg: "bg-purple-100", badgeText: "text-purple-700" },
  { id: "shopping", name: "Shopping", icon: "🛍️", badgeBg: "bg-pink-100", badgeText: "text-pink-700" },
  { id: "entertainment", name: "Entertainment", icon: "🎮", badgeBg: "bg-orange-100", badgeText: "text-orange-700" },
  { id: "bills", name: "Bills & Utilities", icon: "💡", badgeBg: "bg-green-100", badgeText: "text-green-700" },
  { id: "health", name: "Healthcare", icon: "⚕️", badgeBg: "bg-red-100", badgeText: "text-red-700" },
  { id: "income", name: "Income", icon: "💰", badgeBg: "bg-emerald-100", badgeText: "text-emerald-700" },
  { id: "other", name: "Other", icon: "📦", badgeBg: "bg-gray-100", badgeText: "text-gray-700" },
];

const QUICK_DATE_FILTERS = [
  { label: "Today", days: 0 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "This Year", days: 365 },
];
/* =========================
   Main Component
   ========================= */


// Words that make a multi-word search a natural-language filter ("food last month")
const NL_TRIGGERS = /\b(last|this|past|over|under|between|more than|less than|expensive|income|expense|spent|food|travel|entertainment|shopping|month|week|year|days?)\b/i;

export default function TransactionManager() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMounted = useIsMounted();

  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [transactions, setTransactions] = React.useState<Transaction[]>([]);
  const [filteredTransactions, setFilteredTransactions] = React.useState<Transaction[]>([]);
  const [selectedTransactions, setSelectedTransactions] = React.useState<string[]>([]);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editForm, setEditForm] = React.useState<Partial<Transaction>>({});
  const [editTagsStr, setEditTagsStr] = React.useState("");

  const [showAdd, setShowAdd] = React.useState(false);
  // Phone cards edit through the full form instead of inline table cells
  const [modalEditTx, setModalEditTx] = React.useState<ModalTransaction | null>(null);
  const [nlFilter, setNlFilter] = React.useState<NLFilter | null>(null);
  // Initialize filters from URL params (supports ?category=Food&type=expense&search=starbucks)
  const [activeFilters, setActiveFilters] = React.useState<TxFilters>(() => {
    // From the router: coming from another page, window.location still has that page's address here
    const params = searchParams;
    return {
      sort: "date-desc",
      ...(params?.get("search") ? { search: params.get("search")! } : {}),
      ...(params?.get("type") ? { type: params.get("type") as TxFilters["type"] } : {}),
      ...(params?.get("category") ? { category: params.get("category")! } : {}),
      ...(params?.get("dateFrom") ? { dateFrom: params.get("dateFrom")! } : {}),
      ...(params?.get("dateTo") ? { dateTo: params.get("dateTo")! } : {}),
    };
  });
  const [showFilters, setShowFilters] = React.useState(() => {
    // Auto-expand filters panel if URL has filter params
    if (typeof window === "undefined") return false;
    const p = new URLSearchParams(window.location.search);
    return !!(p.get("category") || p.get("type") || p.get("dateFrom") || p.get("dateTo"));
  });

  // ✅ Pagination state
  const [currentPage, setCurrentPage] = React.useState(1);

  const [prefillTx, setPrefillTx] = React.useState<ModalTransaction | null>(null);
  const { toast } = useToast();

  // Same normalisation as the backend's CategoryRuleService.key
  const merchantKey = (t: { merchant?: string | null; description?: string }) =>
    (t.merchant || t.description || "").toLowerCase().replace(/#\s*\d+/g, " ").replace(/\s+/g, " ").trim();

  /**
   * After a category change: the backend now uses the new category for this
   * merchant's future transactions. Offer to update the existing ones too.
   */
  const offerApplyToMerchant = (edited: Transaction, previousCategory: string, newCategoryLabel: string, backendCategory: string) => {
    const key = merchantKey(edited);
    if (!key || previousCategory === edited.category) return;
    const others = transactions.filter((t) => t.id !== edited.id && merchantKey(t) === key && t.category !== edited.category);
    const name = edited.merchant || edited.description;
    if (others.length === 0) {
      toast.success(`Saved. Future ${name} transactions will be ${newCategoryLabel}.`);
      return;
    }
    toast.success(`Saved. Future ${name} transactions will be ${newCategoryLabel}.`, 10000, {
      label: `Apply to ${others.length} more`,
      onClick: async () => {
        try {
          const { updated } = await transactionsAPI.recategorizeMerchant(edited.merchant || edited.description, backendCategory);
          await loadTransactions();
          toast.success(`Updated ${updated} ${name} transaction${updated === 1 ? "" : "s"}`);
        } catch {
          toast.error("Couldn't update the other transactions");
        }
      },
    });
  };
  const [highlightId, setHighlightId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    if (!localStorage.getItem("user")) {
      router.replace("/register?mode=signin");
      return;
    }
    void loadTransactions();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on mount / route change only; the loader is recreated every render
  }, [router]);

  // Handle ?highlight=<id> from command palette — scroll to and briefly highlight that row
  React.useEffect(() => {
    const id = searchParams?.get("highlight");
    if (!id) return;
    setHighlightId(id);
    // Scroll to the highlighted row
    // Table row on larger screens, card on phones (whichever is visible)
    const row = document.getElementById(`txn-${id}`);
    const el = row && row.offsetParent ? row : document.getElementById(`txn-m-${id}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    // Auto-clear after 3 seconds
    const timer = setTimeout(() => {
      setHighlightId(null);
      // Remove from URL without reload
      const params = new URLSearchParams(window.location.search);
      params.delete("highlight");
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }, 3000);
    return () => clearTimeout(timer);
  }, [searchParams]);

  // Sync active filters → URL params (without triggering a page reload)
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (activeFilters.search) params.set("search", activeFilters.search);
    if (activeFilters.type && activeFilters.type !== "all") params.set("type", activeFilters.type);
    if (activeFilters.category) params.set("category", activeFilters.category);
    if (activeFilters.dateFrom) params.set("dateFrom", activeFilters.dateFrom);
    if (activeFilters.dateTo) params.set("dateTo", activeFilters.dateTo);
    const qs = params.toString();
    const newUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", newUrl);
  }, [activeFilters]);

  const normalizeTransaction = (t: ApiTransaction): Transaction => ({
    id: t.id!,
    userId: t.userId,
    amount: t.amount,
    description: t.description,
    merchant: t.merchant || t.description || "Unknown",
    category: mapCategoryToUI(t.category),
    categoryName: t.category || "Other",
    date: t.date,
    type: fromBackendType(t.type),
    recurring: t.recurring,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    status: (t.status === "pending" ? "pending" : "completed") as TxStatus,
    paymentMethod: (t.paymentMethod as string) || "",
    tags: t.tags ? t.tags.split(",").map((s) => s.trim()).filter(Boolean) : [],
    notes: t.notes || undefined,
    aiSuggested: false,
  });

  const loadTransactions = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const data = await transactionsAPI.getAll();
      if (!Array.isArray(data)) throw new Error("Invalid response format");
      const transformed: Transaction[] = data.map(normalizeTransaction);
      setTransactions(transformed);
      setFilteredTransactions(transformed);
    } catch (err) {
      console.error("❌ Failed to load transactions:", err);
      if (errorMessage(err)?.includes("401") || errorMessage(err)?.includes("Unauthorized")) {
        setError("Authentication failed. Please sign in again.");
        setTimeout(() => {
          localStorage.removeItem("user");
          router.replace("/register?mode=signin");
        }, 2000);
      } else {
        setError(errorMessage(err) || "Failed to load transactions");
      }
      setTransactions([]);
      setFilteredTransactions([]);
    } finally {
      setIsLoading(false);
    }
  };

  const getCategoryInfo = React.useCallback(
    (id: CategoryId): Category => CATEGORIES.find((c) => c.id === id)!,
    [],
  );

  // The badge shows the real category ("Housing"), not just its bucket ("Other")
  const categoryLabel = (t: Transaction, cat: Category) =>
    t.categoryName && t.categoryName !== "Income" ? t.categoryName : cat.name;

  const totals = React.useMemo(() => {
    const income = filteredTransactions.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0);
    const expenses = filteredTransactions.filter((t) => t.type === "expense").reduce((s, t) => s + Math.abs(t.amount), 0);
    return { income, expenses, net: income - expenses };
  }, [filteredTransactions]);

  // ✅ Recurring merchant detection
  const recurringMerchants = React.useMemo(() => {
    const summary = detectRecurring(transactions as unknown as ApiTransaction[]); // only reads merchant/date/amount/type
    return new Set(summary.items.map((i) => i.merchant.toLowerCase().trim()));
  }, [transactions]);

  const isRecurring = (t: Transaction) =>
    recurringMerchants.has((t.merchant || t.description || "").toLowerCase().trim());

  // ✅ Pagination derived values
  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / PAGE_SIZE));
  const paginatedTransactions = React.useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredTransactions.slice(start, start + PAGE_SIZE);
  }, [filteredTransactions, currentPage]);

  const toExportRows = (list: Transaction[]): ExportRow[] =>
    list.map((t) => ({
      date: t.date.slice(0, 10),
      merchant: t.merchant || "Unknown",
      description: t.description || "",
      category: t.categoryName || getCategoryInfo(t.category).name,
      amount: Math.abs(t.amount),
      type: t.type === "income" ? "income" : "expense",
      paymentMethod: t.paymentMethod || "",
      status: t.status || "",
      recurring: isRecurring(t),
      tags: Array.isArray(t.tags) ? t.tags.join(", ") : (t.tags || ""),
      notes: t.notes || "",
    }));

  // One path for all exports (toolbar + bulk selection)
  const exportTransactions = async (list: Transaction[], format: "csv" | "excel" | "pdf", label: string) => {
    const today = localISO();
    const rows = toExportRows(list);
    if (format === "csv") exportCsv(rows, `transactions${label}-${today}.csv`);
    else if (format === "excel") await exportXlsx(rows, `transactions${label}-${today}.xlsx`);
    else exportPdf(rows, formatCurrency);
    toast.success(format === "pdf" ? "PDF print dialog opened" : `Exported ${list.length} transactions as ${format === "csv" ? "CSV" : "Excel"}`);
  };

  const runExport = async (format: "csv" | "excel" | "pdf") => {
    try {
      await exportTransactions(filteredTransactions, format, "");
    } catch (err) {
      toast.error(`Export failed: ${errorMessage(err) || "unknown error"}`);
    }
  };
  const handleExportCSV = () => runExport("csv");
  const handleExportExcel = () => runExport("excel");
  const handleExportPDF = () => runExport("pdf");

  const onToggleSelect = (id: string) => {
    setSelectedTransactions((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const onToggleSelectAll = (checked: boolean) => {
    // ✅ Select all on current page only
    setSelectedTransactions(checked ? paginatedTransactions.map((t) => t.id!) : []);
  };

  const handleBulkDelete = async () => {
    if (selectedTransactions.length === 0) return;
    try {
      await Promise.all(selectedTransactions.map((id) => transactionsAPI.delete(id)));
      setTransactions((prev) => prev.filter((t) => !selectedTransactions.includes(t.id!)));
      setFilteredTransactions((prev) => prev.filter((t) => !selectedTransactions.includes(t.id!)));
      setSelectedTransactions([]);
      toast.success(`Deleted ${selectedTransactions.length} transactions`);
    } catch {
      toast.error("Failed to delete transactions");
    }
  };

  const handleEdit = (transaction: Transaction) => {
    setEditingId(transaction.id!);
    setEditForm(transaction);
    setEditTagsStr((transaction.tags || []).join(", "));
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditForm({});
    setEditTagsStr("");
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    try {
      const uiType = (editForm.type ?? "expense") as TxType;
      const backendCategory = mapCategoryToBackend(editForm.category as Exclude<CategoryId, "all">, uiType, editForm.categoryName);
      const tagsArr = editTagsStr.split(",").map((s) => s.trim()).filter(Boolean);
      const updated = await transactionsAPI.update(editingId, {
        date: editForm.date!,
        description: editForm.description!,
        merchant: editForm.merchant || null, // the backend overwrites merchant — omitting it erased it
        paymentMethod: editForm.paymentMethod || null,
        category: backendCategory,
        amount: editForm.amount!,
        type: uiType.toUpperCase() as "INCOME" | "EXPENSE",
        status: editForm.status ?? "completed",
        notes: editForm.notes || null,
        tags: tagsArr.join(",") || null,
      });
      const normalized = normalizeTransaction(updated);
      const updateFn = (list: Transaction[]) =>
        list.map((t) =>
          t.id === editingId
            ? {
                ...normalized,
                status: editForm.status || t.status,
                paymentMethod: editForm.paymentMethod || "",
                merchant: editForm.merchant || normalized.merchant,
                notes: editForm.notes || normalized.notes,
                tags: tagsArr.length > 0 ? tagsArr : normalized.tags,
              }
            : t,
        );
      const before = transactions.find((t) => t.id === editingId);
      setTransactions(updateFn);
      setFilteredTransactions(updateFn);
      setEditingId(null);
      setEditForm({});
      setEditTagsStr("");
      if (before && before.category !== normalized.category) {
        offerApplyToMerchant({ ...normalized, merchant: editForm.merchant || normalized.merchant }, before.category, normalized.categoryName || backendCategory, backendCategory);
      } else {
        toast.success("Transaction updated successfully");
      }
    } catch {
      toast.error("Failed to update transaction");
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this transaction?")) return;
    try {
      await transactionsAPI.delete(id);
      setTransactions((prev) => prev.filter((t) => t.id !== id));
      setFilteredTransactions((prev) => prev.filter((t) => t.id !== id));
      setSelectedTransactions((prev) => prev.filter((x) => x !== id));
      toast.success("Transaction deleted");
    } catch {
      toast.error("Failed to delete transaction");
    }
  };

  const handleEditInModal = (t: Transaction) => {
    setModalEditTx({
      id: t.id,
      type: t.type,
      category: mapCategoryToBackend(t.category, t.type, t.categoryName),
      amount: Math.abs(t.amount),
      date: t.date.slice(0, 10),
      merchant: t.merchant || "",
      description: t.description,
      status: t.status ?? "completed",
      notes: t.notes || "",
      tags: (t.tags || []).join(","),
      paymentMethod: t.paymentMethod || "",
    });
  };

  const handleModalEditSave = async (tx: { type: string; category: string; amount: number; date: string; merchant: string; description: string; status?: string; notes?: string; tags?: string; paymentMethod?: string }) => {
    const id = modalEditTx?.id;
    if (!id) return;
    try {
      const tagsArr = (tx.tags || "").split(",").map((x) => x.trim()).filter(Boolean);
      const updated = await transactionsAPI.update(String(id), {
        date: tx.date,
        description: tx.description,
        merchant: tx.merchant,
        category: tx.category, // the form already uses backend category names
        amount: Math.abs(tx.amount),
        type: tx.type.toUpperCase() as "INCOME" | "EXPENSE",
        status: tx.status ?? "completed",
        notes: tx.notes || null,
        paymentMethod: tx.paymentMethod || null,
        tags: tagsArr.join(",") || null,
      });
      const normalized = normalizeTransaction(updated);
      const updateFn = (list: Transaction[]) =>
        list.map((t) =>
          t.id === id
            ? { ...normalized, status: (tx.status as TxStatus | undefined) || t.status, merchant: tx.merchant || normalized.merchant, tags: tagsArr.length > 0 ? tagsArr : normalized.tags }
            : t,
        );
      const before = transactions.find((t) => t.id === id);
      setTransactions(updateFn);
      setFilteredTransactions(updateFn);
      setModalEditTx(null);
      if (before && before.category !== normalized.category) {
        offerApplyToMerchant({ ...normalized, merchant: tx.merchant || normalized.merchant }, before.category, normalized.categoryName || tx.category, tx.category);
      } else {
        toast.success("Transaction updated successfully");
      }
    } catch (err) {
      toast.error("Failed to update transaction");
      throw err; // keep the form open
    }
  };

  const handleDuplicate = (transaction: Transaction) => {
    setPrefillTx({
      type: transaction.type,
      category: mapCategoryToBackend(transaction.category, transaction.type, transaction.categoryName),
      amount: Math.abs(transaction.amount),
      date: localISO(),
      merchant: transaction.merchant || "",
      description: transaction.description,
      paymentMethod: transaction.paymentMethod || "",
    });
    setShowAdd(true);
    toast.info("Transaction duplicated — ready to save");
  };

  const handleAddSave = async (tx: { type: string; category: string; amount: number; date: string; merchant: string; description: string; status?: string; notes?: string; tags?: string; paymentMethod?: string }) => {
    const created = await transactionsAPI.create({
      date: tx.date,
      description: tx.description.trim() || tx.merchant.trim(),
      amount: Math.abs(tx.amount),
      category: tx.category,
      type: tx.type.toUpperCase() as "INCOME" | "EXPENSE",
      merchant: tx.merchant.trim(),
      ...(tx.status ? { status: tx.status } : {}),
      ...(tx.notes ? { notes: tx.notes } : {}),
      ...(tx.tags ? { tags: tx.tags } : {}),
      ...(tx.paymentMethod ? { paymentMethod: tx.paymentMethod } : {}),
    });
    const newTx: Transaction = { ...normalizeTransaction(created), merchant: tx.merchant.trim() };
    setTransactions((prev) => [newTx, ...prev]);
    setFilteredTransactions((prev) => [newTx, ...prev]);
    setPrefillTx(null);
    toast.success("Transaction added successfully");
  };

  const applyQuickDateFilter = (days: number) => {
    const today = new Date();
    const fromDate = new Date();
    fromDate.setDate(today.getDate() - days);
    setActiveFilters((prev) => ({
      ...prev,
      dateFrom: days === 0 ? localISO(today) : localISO(fromDate),
      dateTo: localISO(today),
    }));
  };

  const clearFilters = () => {
    setActiveFilters({ sort: "date-desc" });
    setFilteredTransactions(transactions);
  };

  const activeFilterCount = React.useMemo(() => {
    let count = 0;
    if (activeFilters.search) count++;
    if (activeFilters.type && activeFilters.type !== "all") count++;
    if (activeFilters.category) count++;
    if (activeFilters.dateFrom) count++;
    if (activeFilters.dateTo) count++;
    if (activeFilters.minAmount) count++;
    if (activeFilters.maxAmount) count++;
    return count;
  }, [activeFilters]);

  // NL search keywords that trigger smart parsing

  // Filter + sort effect
  React.useEffect(() => {
    let filtered = [...transactions];
    const searchTerm = activeFilters.search || "";

    // ── Natural-language search ───────────────────────────────────────────────
    const isNL = searchTerm.trim().split(/\s+/).length > 1 && NL_TRIGGERS.test(searchTerm);
    if (searchTerm && isNL) {
      const parsed = parseNLQuery(searchTerm);
      setNlFilter(parsed);
      filtered = applyNLFilter(filtered, parsed);
    } else {
      setNlFilter(null);
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        filtered = filtered.filter((t) =>
          (t.merchant || "").toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          (t.categoryName || t.category || "").toLowerCase().includes(q)
        );
      }
      // Standard filters (only when not using NL mode)
      if (activeFilters.type && activeFilters.type !== "all") {
        filtered = filtered.filter((t) => t.type === activeFilters.type);
      }
      if (activeFilters.category) {
        const catId = mapCategoryToUI(activeFilters.category);
        filtered = filtered.filter((t) => t.category === catId);
      }
      if (activeFilters.dateFrom) filtered = filtered.filter((t) => t.date >= activeFilters.dateFrom!);
      if (activeFilters.dateTo)   filtered = filtered.filter((t) => t.date <= activeFilters.dateTo!);
      if (activeFilters.minAmount !== undefined) filtered = filtered.filter((t) => Math.abs(t.amount) >= activeFilters.minAmount!);
      if (activeFilters.maxAmount !== undefined) filtered = filtered.filter((t) => Math.abs(t.amount) <= activeFilters.maxAmount!);
    }

    const sort = activeFilters.sort || "date-desc";
    filtered = filtered.sort((a, b) => {
      switch (sort) {
        case "date-desc":   return +parseDay(b.date) - +parseDay(a.date);
        case "date-asc":    return +parseDay(a.date) - +parseDay(b.date);
        case "amount-desc": return Math.abs(b.amount) - Math.abs(a.amount);
        case "amount-asc":  return Math.abs(a.amount) - Math.abs(b.amount);
        default: return 0;
      }
    });

    setFilteredTransactions(filtered);
    setSelectedTransactions([]);
    setCurrentPage(1);
  }, [transactions, activeFilters]);

  /* =========================
     Loading / Error states
     ========================= */

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-600 dark:text-gray-300">Loading transactions...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800 flex items-center justify-center">
        <div className="text-center max-w-md mx-auto p-6">
          <div className="bg-red-50 dark:bg-red-900/20 border-2 border-red-200 dark:border-red-800/50 rounded-xl p-6 mb-4">
            <p className="text-red-600 dark:text-red-400 font-semibold mb-2">⚠️ Error Loading Transactions</p>
            <p className="text-red-700 dark:text-red-400 text-sm">{error}</p>
          </div>
          <button onClick={loadTransactions} className="px-6 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-semibold">
            Try Again
          </button>
        </div>
      </div>
    );
  }

  /* =========================
     Main UI
     ========================= */

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800">
      <PageContent className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <PageHeader
          title="Transactions"
          description={`${filteredTransactions.length} of ${transactions.length} transactions${activeFilterCount > 0 ? ` (${activeFilterCount} active)` : ""}`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-col gap-1">
                <Input
                  placeholder='Search or ask: "food last month", "over $100"…'
                  value={activeFilters.search || ""}
                  onChange={(e) => setActiveFilters((prev) => ({ ...prev, search: e.target.value }))}
                  size="sm"
                  icon={<Sparkles className="w-4 h-4 text-violet-400" />}
                  className="min-w-[260px]"
                />
                {nlFilter && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-900/30 px-2 py-0.5 rounded-full w-fit">
                    <Sparkles className="w-3 h-3" />
                    {nlFilter.description}
                  </span>
                )}
              </div>
              <Button
                variant={showFilters || activeFilterCount > 0 ? "secondary" : "ghost"}
                size="sm"
                icon={<Filter className="w-4 h-4" />}
                onClick={() => setShowFilters(!showFilters)}
              >
                <span className="sr-only sm:not-sr-only">Filters</span>
                {activeFilterCount > 0 && ` (${activeFilterCount})`}
              </Button>
              <Button variant="primary" size="sm" icon={<Download className="w-4 h-4" />} onClick={handleExportCSV}>
                CSV
              </Button>
              <Button variant="primary" size="sm" icon={<Download className="w-4 h-4" />} onClick={handleExportExcel}>
                Excel
              </Button>
              <Button variant="primary" size="sm" icon={<Download className="w-4 h-4" />} onClick={handleExportPDF}>
                PDF
              </Button>
              <Button variant="primary" size="sm" icon={<Plus className="w-4 h-4" />} onClick={() => setShowAdd(true)}>
                <span className="sr-only sm:not-sr-only">Add Transaction</span>
                <span aria-hidden="true" className="sm:hidden">Add</span>
              </Button>
            </div>
          }
        />

        <main>
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Total Income</span>
              <div className="w-8 h-8 bg-gradient-to-br from-green-500 to-green-600 rounded-lg flex items-center justify-center">
                <TrendingUp className="w-4 h-4 text-white" />
              </div>
            </div>
            <div className="text-2xl font-bold text-green-600">{formatCurrency(totals.income)}</div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">From filtered results</p>
          </div>

          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Total Expenses</span>
              <div className="w-8 h-8 bg-gradient-to-br from-red-500 to-red-600 rounded-lg flex items-center justify-center">
                <TrendingDown className="w-4 h-4 text-white" />
              </div>
            </div>
            <div className="text-2xl font-bold text-red-600">{formatCurrency(totals.expenses)}</div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">From filtered results</p>
          </div>

          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-gray-600 dark:text-gray-300">Net Amount</span>
              <div className={`w-8 h-8 bg-gradient-to-br ${totals.net >= 0 ? "from-blue-500 to-blue-600" : "from-gray-500 to-gray-600"} rounded-lg flex items-center justify-center`}>
                <DollarSign className="w-4 h-4 text-white" />
              </div>
            </div>
            <div className={`text-2xl font-bold ${totals.net >= 0 ? "text-blue-600" : "text-gray-600"}`}>
              {totals.net < 0 ? "-" : ""}{formatCurrency(totals.net)}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">From filtered results</p>
          </div>
        </div>

        {/* Bulk Actions */}
        {selectedTransactions.length > 0 && (
          <BulkActions
            selectedCount={selectedTransactions.length}
            onBulkDelete={handleBulkDelete}
            onBulkCategorize={async (categoryId) => {
              try {
                const selectedTxs = filteredTransactions.filter((t) => selectedTransactions.includes(t.id!));
                await Promise.all(
                  selectedTxs.map((transaction) =>
                    // Send every field: the backend overwrites merchant/notes/tags,
                    // so leaving them out erased them on each re-categorize.
                    transactionsAPI.update(transaction.id!, {
                      date: transaction.date,
                      description: transaction.description,
                      merchant: transaction.merchant || null,
                      category: mapCategoryToBackend(categoryId as Exclude<CategoryId, "all">, transaction.type, transaction.categoryName),
                      amount: Math.abs(transaction.amount),
                      type: transaction.type.toUpperCase() as "INCOME" | "EXPENSE",
                      status: transaction.status ?? "completed",
                      notes: transaction.notes || null,
                      tags: (transaction.tags || []).join(",") || null,
                      paymentMethod: transaction.paymentMethod || null,
                    }),
                  ),
                );
                await loadTransactions();
                setSelectedTransactions([]);
                toast.success(`Updated category for ${selectedTxs.length} transaction${selectedTxs.length > 1 ? "s" : ""}`);
              } catch {
                toast.error("Failed to update categories");
              }
            }}
            onBulkExport={async (format) => {
              const selectedTxs = filteredTransactions.filter((t) => selectedTransactions.includes(t.id!));
              try {
                await exportTransactions(selectedTxs, format, "-selected");
                setSelectedTransactions([]);
              } catch (err) {
                toast.error(`Export failed: ${errorMessage(err) || "unknown error"}`);
              }
            }}
            onBulkDuplicate={() => {
              if (selectedTransactions.length === 1) {
                const transaction = filteredTransactions.find((t) => t.id === selectedTransactions[0]);
                if (transaction) handleDuplicate(transaction);
              } else {
                toast.info("Please select exactly one transaction to duplicate");
              }
            }}
            onClearSelection={() => setSelectedTransactions([])}
          />
        )}

        {/* Advanced Filters Panel */}
        {showFilters && (
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-6 mb-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Advanced Filters</h3>
              {activeFilterCount > 0 && (
                <button onClick={clearFilters} className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                  Clear all filters
                </button>
              )}
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">Quick Date Range</label>
              <div className="flex flex-wrap gap-2">
                {QUICK_DATE_FILTERS.map((filter) => (
                  <button
                    key={filter.label}
                    onClick={() => applyQuickDateFilter(filter.days)}
                    className="px-3 py-1.5 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 rounded-lg text-sm font-medium transition-colors"
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">Type</label>
                <select value={activeFilters.type || "all"} onChange={(e) => setActiveFilters((prev) => ({ ...prev, type: e.target.value as "all" | TxType }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100">
                  <option value="all">All Types</option>
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">Category</label>
                <select value={activeFilters.category || ""} onChange={(e) => setActiveFilters((prev) => ({ ...prev, category: e.target.value }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100">
                  <option value="">All Categories</option>
                  {CATEGORIES.filter((c) => c.id !== "all").map((cat) => (
                    <option key={cat.id} value={cat.name}>{cat.icon} {cat.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">Sort By</label>
                <select value={activeFilters.sort} onChange={(e) => setActiveFilters((prev) => ({ ...prev, sort: e.target.value as TxFilters["sort"] }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100">
                  <option value="date-desc">Date (Newest First)</option>
                  <option value="date-asc">Date (Oldest First)</option>
                  <option value="amount-desc">Amount (High to Low)</option>
                  <option value="amount-asc">Amount (Low to High)</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">From Date</label>
                <input type="date" value={activeFilters.dateFrom || ""} onChange={(e) => setActiveFilters((prev) => ({ ...prev, dateFrom: e.target.value }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100" />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">To Date</label>
                <input type="date" value={activeFilters.dateTo || ""} onChange={(e) => setActiveFilters((prev) => ({ ...prev, dateTo: e.target.value }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100" />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">Min Amount</label>
                <input type="number" step="0.01" placeholder="0.00" value={activeFilters.minAmount || ""} onChange={(e) => setActiveFilters((prev) => ({ ...prev, minAmount: e.target.value ? parseFloat(e.target.value) : undefined }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100" />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">Max Amount</label>
                <input type="number" step="0.01" placeholder="0.00" value={activeFilters.maxAmount || ""} onChange={(e) => setActiveFilters((prev) => ({ ...prev, maxAmount: e.target.value ? parseFloat(e.target.value) : undefined }))} className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-gray-100" />
              </div>
            </div>
          </div>
        )}

        {/* Table */}
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
          {/* Phones: one card per transaction (the 8-column table needs sideways scrolling) */}
          <ul className="md:hidden divide-y divide-gray-100 dark:divide-gray-700">
            {paginatedTransactions.map((t) => {
              const cat = getCategoryInfo(t.category);
              const selected = selectedTransactions.includes(t.id!);
              return (
                <li
                  key={t.id}
                  id={`txn-m-${t.id}`}
                  className={`p-4 ${highlightId === t.id ? "bg-yellow-50 dark:bg-yellow-900/20" : selected ? "bg-blue-50 dark:bg-blue-900/20" : ""}`}
                >
                  <div className="flex items-start gap-3">
                    <label className="pt-2.5 -ml-1 pl-1 pr-1 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={`Select ${t.merchant || "transaction"}`}
                        checked={selected}
                        onChange={() => onToggleSelect(t.id!)}
                        className="w-5 h-5 text-blue-600 rounded border-gray-300 dark:border-gray-600 focus:ring-2 focus:ring-blue-500"
                      />
                    </label>
                    <div className={`w-10 h-10 bg-gradient-to-br ${t.type === "income" ? "from-green-500 to-green-600" : "from-blue-500 to-blue-600"} rounded-lg flex items-center justify-center text-white font-bold text-lg flex-shrink-0`}>
                      {(t.merchant || "?").charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-gray-900 dark:text-gray-100 truncate">{t.merchant || "Unknown"}</p>
                        <p className={`text-base font-bold whitespace-nowrap ${t.type === "income" ? "text-green-600" : "text-red-600"}`}>
                          {t.type === "income" ? "+" : ""}{formatCurrency(t.amount)}
                        </p>
                      </div>
                      {t.description && (
                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{t.description}</p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-gray-500 dark:text-gray-400">
                          {isMounted ? formatRelativeClientOnly(t.date) : formatAbsolute(t.date)}
                        </span>
                        {t.paymentMethod && (
                          <span className="text-gray-500 dark:text-gray-400">· 💳 {t.paymentMethod}</span>
                        )}
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${cat.badgeBg} ${cat.badgeText}`}>
                          <span>{cat.icon}</span>{categoryLabel(t, cat)}
                        </span>
                        {t.status !== "completed" && (
                          <span className="inline-flex px-2 py-0.5 rounded-full font-semibold bg-yellow-100 dark:bg-amber-900/20 text-yellow-700 dark:text-amber-400">Pending</span>
                        )}
                        {isRecurring(t) && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full font-medium bg-violet-100 dark:bg-violet-900/20 text-violet-700 dark:text-violet-400">
                            <RefreshCw className="w-2.5 h-2.5" />Recurring
                          </span>
                        )}
                        {t.tags?.map((tag, i) => (
                          <span key={i} className="px-1.5 py-0.5 rounded-full font-semibold bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400">#{tag}</span>
                        ))}
                      </div>
                      {t.notes && (
                        <p className="mt-1 text-xs text-gray-400 dark:text-gray-500 italic truncate">📝 {t.notes}</p>
                      )}
                      <div className="mt-2 -mb-1 flex justify-end gap-1">
                        <button onClick={() => handleEditInModal(t)} className="p-2.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg" aria-label="Edit" title="Edit">
                          <Edit2 className="w-4 h-4 text-gray-600 dark:text-gray-300" />
                        </button>
                        <button onClick={() => handleDuplicate(t)} className="p-2.5 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg" aria-label="Duplicate" title="Duplicate">
                          <Copy className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        </button>
                        <button onClick={() => handleDelete(t.id!)} className="p-2.5 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg" aria-label="Delete" title="Delete">
                          <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-700 border-b-2 border-gray-200 dark:border-gray-600">
                <tr>
                  <th className="px-3 sm:px-4 py-4 text-left">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={paginatedTransactions.length > 0 && paginatedTransactions.every((t) => selectedTransactions.includes(t.id!))}
                      onChange={(e) => onToggleSelectAll(e.target.checked)}
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 dark:border-gray-600 focus:ring-2 focus:ring-blue-500"
                    />
                  </th>
                  <th className="px-3 sm:px-4 py-4 text-left text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Date</th>
                  <th className="px-3 sm:px-4 py-4 text-left text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Merchant</th>
                  <th className="px-3 sm:px-4 py-4 text-left text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Category</th>
                  <th className="hidden 2xl:table-cell px-3 sm:px-4 py-4 text-left text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Payment</th>
                  <th className="px-3 sm:px-4 py-4 text-right text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Amount</th>
                  <th className="px-3 sm:px-4 py-4 text-center text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Status</th>
                  <th className="px-3 sm:px-4 py-4 text-center text-xs font-bold text-gray-600 dark:text-gray-300 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {paginatedTransactions.map((t) => {
                  const cat = getCategoryInfo(t.category);
                  const isEditing = editingId === t.id;

                  return (
                    <tr
                      key={t.id}
                      id={`txn-${t.id}`}
                      className={`transition-colors ${highlightId === t.id ? "bg-yellow-50 dark:bg-yellow-900/20 ring-2 ring-yellow-400 ring-inset" : selectedTransactions.includes(t.id!) ? "bg-blue-50 dark:bg-blue-900/20" : "hover:bg-gray-50 dark:hover:bg-gray-700/50"}`}
                    >
                      <td className="px-3 sm:px-4 py-4">
                        <input
                          type="checkbox"
                          aria-label={`Select ${t.merchant || "transaction"}`}
                          checked={selectedTransactions.includes(t.id!)}
                          onChange={() => onToggleSelect(t.id!)}
                          className="w-4 h-4 text-blue-600 rounded border-gray-300 dark:border-gray-600 focus:ring-2 focus:ring-blue-500"
                        />
                      </td>

                      <td className="px-3 sm:px-4 py-4 whitespace-nowrap">
                        {isEditing ? (
                          <input type="date" value={editForm.date} onChange={(e) => setEditForm((prev) => ({ ...prev, date: e.target.value }))} className="px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" />
                        ) : (
                          <>
                            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                              {isMounted ? formatRelativeClientOnly(t.date) : formatAbsolute(t.date)}
                            </div>
                            <div className="hidden sm:block text-xs text-gray-500 dark:text-gray-400">{dtUS(parseDate(t.date))}</div>
                          </>
                        )}
                      </td>

                      <td className="px-3 sm:px-4 py-4">
                        {isEditing ? (
                          <div className="space-y-2 min-w-[200px]">
                            <input type="text" value={editForm.merchant || ""} onChange={(e) => setEditForm((prev) => ({ ...prev, merchant: e.target.value }))} className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" placeholder="Merchant" />
                            <input type="text" value={editForm.description} onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))} className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" placeholder="Description" />
                            <input type="text" value={editTagsStr} onChange={(e) => setEditTagsStr(e.target.value)} className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" placeholder="Tags: business, vacation" />
                            <input type="text" value={editForm.notes || ""} onChange={(e) => setEditForm((prev) => ({ ...prev, notes: e.target.value }))} className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" placeholder="Private notes..." />
                            <input type="text" maxLength={100} value={editForm.paymentMethod || ""} onChange={(e) => setEditForm((prev) => ({ ...prev, paymentMethod: e.target.value }))} className="w-full px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-indigo-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" placeholder="Payment method (e.g. Visa •••• 1234)" aria-label="Payment method" />
                          </div>
                        ) : (
                          <div className="flex items-start gap-3">
                            <div className={`w-10 h-10 bg-gradient-to-br ${t.type === "income" ? "from-green-500 to-green-600" : "from-blue-500 to-blue-600"} rounded-lg flex items-center justify-center text-white font-bold text-lg flex-shrink-0`}>
                              {(t.merchant || "?").charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-medium text-gray-900 dark:text-gray-100 whitespace-nowrap">{t.merchant || "Unknown"}</span>
                                {isRecurring(t) && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-xs font-medium bg-violet-100 dark:bg-violet-900/20 text-violet-700 dark:text-violet-400">
                                    <RefreshCw className="w-2.5 h-2.5" />
                                    Recurring
                                  </span>
                                )}
                              </div>
                              <div className="text-sm text-gray-500 dark:text-gray-400 truncate max-w-[180px] sm:max-w-[260px]" title={t.description}>{t.description}</div>
                              {t.paymentMethod && (
                                <div className="2xl:hidden text-xs text-gray-400 dark:text-gray-500 truncate max-w-[180px] sm:max-w-[260px]">💳 {t.paymentMethod}</div>
                              )}
                              {/* Amount column is off-screen on phones and tablets — show it here too */}
                              <div className={`lg:hidden text-sm font-bold ${t.type === "income" ? "text-green-600" : "text-red-600"}`}>
                                {t.type === "income" ? "+" : ""}{formatCurrency(t.amount)}
                              </div>
                              {t.aiSuggested && (
                                <div className="flex items-center gap-1 mt-0.5">
                                  <Sparkles className="w-3 h-3 text-purple-600" />
                                  <span className="text-xs text-purple-600 font-medium">Auto-suggested</span>
                                </div>
                              )}
                              {t.tags && t.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {t.tags.map((tag, i) => (
                                    <span key={i} className="inline-flex items-center px-1.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400">
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {t.notes && (
                                <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5 italic truncate max-w-[200px]" title={t.notes}>
                                  📝 {t.notes}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="px-3 sm:px-4 py-4">
                        {isEditing ? (
                          <select value={editForm.category} onChange={(e) => setEditForm((prev) => ({ ...prev, category: e.target.value as Exclude<CategoryId, "all"> }))} className="px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100">
                            {CATEGORIES.filter((c) => c.id !== "all").map((cat) => (
                              <option key={cat.id} value={cat.id}>{cat.icon} {cat.name}</option>
                            ))}
                          </select>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${cat.badgeBg} ${cat.badgeText}`}>
                            <span>{cat.icon}</span>
                            {categoryLabel(t, cat)}
                          </span>
                        )}
                      </td>

                      <td className="hidden 2xl:table-cell px-3 sm:px-4 py-4 text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">{t.paymentMethod || <span className="text-gray-400 dark:text-gray-500">—</span>}</td>

                      <td className="px-3 sm:px-4 py-4 text-right">
                        {isEditing ? (
                          <input type="number" step="0.01" value={Math.abs(editForm.amount as number || 0)} onChange={(e) => setEditForm((prev) => ({ ...prev, amount: parseFloat(e.target.value) }))} className="w-24 px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-sm text-right focus:ring-2 focus:ring-blue-500 outline-none bg-white dark:bg-gray-700 dark:text-gray-100" />
                        ) : (
                          <div className={`text-base font-bold ${t.type === "income" ? "text-green-600" : "text-red-600"}`}>
                            {t.type === "income" ? "+" : ""}{formatCurrency(t.amount)}
                          </div>
                        )}
                      </td>

                      <td className="px-3 sm:px-4 py-4 text-center">
                        {isEditing ? (
                          <div className="flex gap-1 justify-center">
                            <button
                              onClick={() => setEditForm((prev) => ({ ...prev, status: "completed" }))}
                              className={`px-2 py-1 rounded-full text-xs font-semibold transition-colors ${editForm.status === "completed" ? "bg-green-100 dark:bg-emerald-900/20 text-green-700 dark:text-emerald-400 ring-1 ring-green-400" : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 hover:bg-green-50 dark:hover:bg-emerald-900/20"}`}
                            >
                              ✓ Completed
                            </button>
                            <button
                              onClick={() => setEditForm((prev) => ({ ...prev, status: "pending" }))}
                              className={`px-2 py-1 rounded-full text-xs font-semibold transition-colors ${editForm.status === "pending" ? "bg-yellow-100 dark:bg-amber-900/20 text-yellow-700 dark:text-amber-400 ring-1 ring-yellow-400" : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 hover:bg-yellow-50 dark:hover:bg-amber-900/20"}`}
                            >
                              ⏱ Pending
                            </button>
                          </div>
                        ) : (
                          <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-semibold ${t.status === "completed" ? "bg-green-100 dark:bg-emerald-900/20 text-green-700 dark:text-emerald-400" : "bg-yellow-100 dark:bg-amber-900/20 text-yellow-700 dark:text-amber-400"}`}>
                            {t.status === "completed" ? "Completed" : "Pending"}
                          </span>
                        )}
                      </td>

                      <td className="px-3 sm:px-4 py-4">
                        {isEditing ? (
                          <div className="flex items-center justify-center gap-2">
                            <button onClick={handleSaveEdit} className="p-2 hover:bg-green-50 dark:hover:bg-emerald-900/20 rounded-lg transition-colors" title="Save">
                              <Check className="w-4 h-4 text-green-600 dark:text-emerald-400" />
                            </button>
                            <button onClick={handleCancelEdit} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors" title="Cancel">
                              <Close className="w-4 h-4 text-gray-600 dark:text-gray-300" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-2">
                            <button onClick={() => handleEdit(t)} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors" title="Edit">
                              <Edit2 className="w-4 h-4 text-gray-600 dark:text-gray-300" />
                            </button>
                            <button onClick={() => handleDuplicate(t)} className="p-2 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors" title="Duplicate">
                              <Copy className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                            </button>
                            <button onClick={() => handleDelete(t.id!)} className="p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors" title="Delete">
                              <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredTransactions.length === 0 ? (
            <Alert variant="info" title="No transactions found">
              <div className="space-y-3">
                <p>
                  {activeFilterCount > 0 ? "Try adjusting your filters or search query" : "Get started by adding your first transaction"}
                </p>
                {activeFilterCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                )}
              </div>
            </Alert>
          ) : (
            /* ✅ Pagination footer */
            <div className="flex flex-col items-center gap-3 px-3 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-700/50 sm:flex-row sm:justify-between sm:px-6">
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Showing{" "}
                <span className="font-semibold text-gray-900 dark:text-gray-100">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredTransactions.length)}
                </span>{" "}
                of <span className="font-semibold text-gray-900 dark:text-gray-100">{filteredTransactions.length}</span> transactions
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="flex items-center gap-1 px-3 py-1.5 border-2 border-gray-200 dark:border-gray-700 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white dark:hover:bg-gray-700 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="sr-only sm:not-sr-only">Previous</span>
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                    .reduce<(number | "...")[]>((acc, p, idx, arr) => {
                      if (idx > 0 && p - (arr[idx - 1] as number) > 1) acc.push("...");
                      acc.push(p);
                      return acc;
                    }, [])
                    .map((item, idx) =>
                      item === "..." ? (
                        <span key={`ellipsis-${idx}`} className="px-2 text-gray-400 dark:text-gray-500 text-sm">...</span>
                      ) : (
                        <button
                          key={item}
                          onClick={() => setCurrentPage(item as number)}
                          className={`w-8 h-8 rounded-lg text-sm font-medium transition-colors ${
                            currentPage === item
                              ? "bg-blue-600 text-white"
                              : "border-2 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-700"
                          }`}
                        >
                          {item}
                        </button>
                      ),
                    )}
                </div>
                <button
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="flex items-center gap-1 px-3 py-1.5 border-2 border-gray-200 dark:border-gray-700 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white dark:hover:bg-gray-700 transition-colors"
                >
                  <span className="sr-only sm:not-sr-only">Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
      </PageContent>

      {/* Add Transaction Modal — unified with AI auto-categorization */}
      <TransactionModal
        isOpen={showAdd}
        onClose={() => { setShowAdd(false); setPrefillTx(null); }}
        onSave={handleAddSave}
        transaction={prefillTx}
        mode="add"
      />

      {/* Edit form (used by the phone cards) */}
      <TransactionModal
        isOpen={!!modalEditTx}
        onClose={() => setModalEditTx(null)}
        onSave={handleModalEditSave}
        transaction={modalEditTx}
        mode="edit"
      />

      <style jsx global>{`
        @keyframes slide-in {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        .animate-slide-in { animation: slide-in 0.3s ease-out; }
      `}</style>
    </div>
  );
}