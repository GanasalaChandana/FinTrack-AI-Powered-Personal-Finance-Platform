"use client";

import { localISO } from "@/lib/dates";
import { useRouter } from "next/navigation";
import React, { useState, useEffect, useCallback } from "react";
import { DollarSign, TrendingUp, TrendingDown, Target, Wallet, PiggyBank, Loader2, Upload, BarChart3, Camera, Brain, RefreshCw, Activity, Plus, Calendar, RotateCcw, Landmark, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { useToast } from "@/components/ui/Toast";
import { PageContent, Section, Grid } from "@/components/layouts/PageHeader";
import { CardSkeleton } from "@/components/ui/Skeleton";

import { SpendingTrendChart } from "@/components/dashboard/SpendingTrendChart";
import { BudgetComparisonChart } from "@/components/dashboard/BudgetComparisonChart";
import { CategoryPieChart } from "@/components/dashboard/CategoryPieChart";
import { GoalProgressChart } from "@/components/dashboard/GoalProgressChart";
import { StatCard } from "@/components/dashboard/StatCard";
import { AnomalyInsightsCard } from "@/components/dashboard/AnomalyInsightsCard";
import { BudgetForecastCard } from "@/components/dashboard/BudgetForecastCard";
import { HealthScoreWidget } from "@/components/dashboard/HealthScoreWidget";
import { RecurringTransactionsCard } from "@/components/dashboard/RecurringTransactionsCard";
import { SpendingInsightsCard } from "@/components/dashboard/SpendingInsightsCard";
import { DailySpendCard } from "@/components/dashboard/DailySpendCard";
import { SpendingByDayCard } from "@/components/dashboard/SpendingByDayCard";
import { SavingsGoalsCard } from "@/components/dashboard/SavingsGoalsCard";
import { MonthEndForecastCard } from "@/components/dashboard/MonthEndForecastCard";
import { NextMonthPredictionCard } from "@/components/dashboard/NextMonthPredictionCard";
import { AITopInsightBanner } from "@/components/dashboard/AITopInsightBanner";
import { BillRemindersCard } from "@/components/dashboard/BillRemindersCard";
import { BudgetAlertsCard } from "@/components/dashboard/BudgetAlertsCard";
import { SavingsRateCard } from "@/components/dashboard/SavingsRateCard";
import { NoSpendStreakCard } from "@/components/dashboard/NoSpendStreakCard";
import { TransactionModal, type ModalTransaction } from "@/components/modals/TransactionModal";
import { CSVImportModal, type CSVRow } from "@/components/CSVImportModal";
import { EMPTY_LINKED, fetchLinkedNetWorth, hasLinked, manualNetWorth } from "@/lib/netWorth";
import { sampleCsv } from "@/lib/utils/sampleCsv";
import { withoutDuplicates } from "@/lib/utils/importDuplicates";
import { KeyboardShortcuts } from "@/components/KeyboardShortcuts";
import { OnboardingWizard, shouldShowOnboarding } from "@/components/OnboardingWizard";
import { getUser, isAuthenticated as checkAuth, transactionsAPI, budgetsAPI, goalsAPI, authAPI, type Budget, type Transaction, type Goal } from "@/lib/api";
import { errorMessage } from "@/lib/utils/errors";
import { formatMoney } from "@/lib/userPrefs";

// Note: Toast is now provided by ToastProvider in app layout

// ─────────────────────────────────────────────────────────────────────────────
// Date Range
// ─────────────────────────────────────────────────────────────────────────────

type DateRange = "30" | "90" | "180" | "365";
const DATE_RANGE_LABELS: Record<DateRange, string> = {
  "30": "30 days", "90": "90 days", "180": "6 months", "365": "1 year",
};

function DateRangePicker({ value, onChange }: { value: DateRange; onChange: (v: DateRange) => void }) {
  return (
    <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 rounded-lg p-1 inline-flex">
      <Calendar className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 ml-1.5 flex-shrink-0" />
      {(["30", "90", "180", "365"] as DateRange[]).map((range) => (
        <button
          key={range}
          onClick={() => onChange(range)}
          className={`px-3 py-1 rounded-md text-xs font-medium transition-all duration-150 ${
            value === range
              ? "bg-white dark:bg-neutral-700 text-indigo-600 dark:text-indigo-400 shadow-sm"
              : "text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
          }`}
        >
          {DATE_RANGE_LABELS[range]}
        </button>
      ))}
    </div>
  );
}

// Skeleton loaders are now imported from @/components/ui/Skeleton
function SkeletonChart() {
  return <CardSkeleton />;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const formatCurrency = (value: number) =>
  formatMoney(value);

const safePercentChange = (current: number, previous: number): number | null => {
  if (previous === 0 || isNaN(previous) || isNaN(current)) return null;
  return ((current - previous) / previous) * 100;
};

// ─────────────────────────────────────────────────────────────────────────────
// Data processing
// ─────────────────────────────────────────────────────────────────────────────

const processSpendingTrend = (transactions: Transaction[], days: number) => {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const now = new Date();
  const numMonths = days <= 30 ? 1 : days <= 90 ? 3 : days <= 180 ? 6 : 12;
  const data = [];

  for (let i = numMonths - 1; i >= 0; i--) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const monthTxns = transactions.filter((t) => t.date?.startsWith(monthKey));
    const income   = monthTxns.filter((t) => t.type === "income" || t.type === "INCOME").reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);
    const expenses = monthTxns.filter((t) => t.type === "expense" || t.type === "EXPENSE").reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);
    data.push({ month: MONTHS[date.getMonth()], income, expenses, savings: income - expenses });
  }
  return data;
};

const processBudgetComparison = (budgets: Budget[], transactions: Transaction[] = []) => {
  if (!Array.isArray(budgets) || budgets.length === 0) return [];

  const now = new Date();
  const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const spendingByCategory = new Map<string, number>();
  transactions
    .filter((t) => (t.type === "expense" || t.type === "EXPENSE") && t.date?.startsWith(thisMonthKey))
    .forEach((t) => {
      const cat = (t.category ?? "").trim().toLowerCase();
      if (cat) spendingByCategory.set(cat, (spendingByCategory.get(cat) ?? 0) + Math.abs(t.amount ?? 0));
    });

  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

  return budgets
    .filter((b) => b.category?.trim() && b.budget > 0)
    .map((b) => {
      const category = b.category.trim();
      const budget   = b.budget;
      const apiSpent = b.spent;

      const catNorm = normalize(category);
      let txSpent = spendingByCategory.get(category.toLowerCase()) ?? 0;
      if (txSpent === 0) {
        for (const [key, val] of spendingByCategory.entries()) {
          const keyNorm = normalize(key);
          if (keyNorm === catNorm || keyNorm.includes(catNorm) || catNorm.includes(keyNorm)) {
            txSpent = val;
            break;
          }
        }
      }

      const spent = apiSpent > 0 ? apiSpent : txSpent;
      return { category, budget, spent, remaining: Math.max(budget - spent, 0) };
    });
};

const processCategoryBreakdown = (transactions: Transaction[], days: number) => {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = localISO(cutoff);

  const categoryMap = new Map<string, number>();
  transactions
    .filter((t) => (t.type === "expense" || t.type === "EXPENSE") && t.date >= cutoffStr)
    .forEach((t) => {
      const current = categoryMap.get(t.category) ?? 0;
      categoryMap.set(t.category, current + Math.abs(t.amount ?? 0));
    });

  const colors = ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#ec4899"];
  return Array.from(categoryMap.entries())
    .map(([name, value], index) => ({ name, value, color: colors[index % colors.length] }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
};

type SpendingPoint = React.ComponentProps<typeof SpendingTrendChart>["data"][number];

const buildSparkline = (trendData: SpendingPoint[], key: "income" | "expenses" | "savings") =>
  trendData.map((m) => ({ v: m[key] }));

// ✅ FIXED: Calculate stats directly from transactions within date range
const calculateStats = (transactions: Transaction[], days: number, _goalsList: Goal[]) => {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = localISO(cutoff);

  const filtered = transactions.filter((t) => t.date >= cutoffStr);

  const totalIncome = filtered
    .filter((t) => t.type === "income" || t.type === "INCOME")
    .reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);

  const totalExpenses = filtered
    .filter((t) => t.type === "expense" || t.type === "EXPENSE")
    .reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);

  const totalSavings = totalIncome - totalExpenses;

  // Previous period for % change
  const prevCutoff = new Date(cutoff);
  prevCutoff.setDate(prevCutoff.getDate() - days);
  const prevCutoffStr = localISO(prevCutoff);

  const prevFiltered = transactions.filter(
    (t) => t.date >= prevCutoffStr && t.date < cutoffStr
  );

  const prevIncome = prevFiltered
    .filter((t) => t.type === "income" || t.type === "INCOME")
    .reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);

  const prevExpenses = prevFiltered
    .filter((t) => t.type === "expense" || t.type === "EXPENSE")
    .reduce((s, t) => s + Math.abs(t.amount ?? 0), 0);

  // Only compare when the history reaches back to the start of the previous
  // period; otherwise it's compared with a mostly empty period (e.g. "+426%"
  // for someone whose data starts a few days before it).
  const earliest = transactions.reduce((m, t) => (t.date && t.date < m ? t.date : m), "9999-12-31");
  const comparable = earliest <= prevCutoffStr;
  const incomeChange   = comparable ? safePercentChange(totalIncome, prevIncome) : null;
  const expensesChange = comparable ? safePercentChange(totalExpenses, prevExpenses) : null;

  // Net worth comes from the Net Worth page (what you own minus what you owe), not from here
  const netWorth = 0;

  return { totalIncome, totalExpenses, totalSavings, netWorth, incomeChange, expensesChange };
};

// ─────────────────────────────────────────────────────────────────────────────
// Empty state card
// ─────────────────────────────────────────────────────────────────────────────

const EmptyStatCard = ({ title, description, action, actionLabel }: {
  title: string; description: string; action: () => void; actionLabel: string;
}) => (
  <div className="rounded-md border-2 border-dashed border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-6 text-center">
    <p className="mb-1 font-semibold text-neutral-400 dark:text-neutral-500">{title}</p>
    <p className="mb-3 text-sm text-neutral-400 dark:text-neutral-500">{description}</p>
    <Button variant="ghost" onClick={action} icon={<Plus className="h-3 w-3" />}>
      {actionLabel}
    </Button>
  </div>
);

// ─────────────────────────────────────────────────────────────────────────────
// Page component
// ─────────────────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const router = useRouter();
  const { toast } = useToast();

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading]             = useState(true);
  const [loadingData, setLoadingData]         = useState(false);
  const [userName, setUserName]               = useState<string>("");
  const [lastUpdated, setLastUpdated]         = useState<Date | null>(null);
  const [dateRange, setDateRange]             = useState<DateRange>("90");

  const [allTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [allBudgets, setAllBudgets]           = useState<Budget[]>([]);
  const [goals, setGoals]                     = useState<Goal[]>([]);
  const [hasTransactions, setHasTransactions] = useState(false);

  const [spendingTrendData, setSpendingTrendData]       = useState<SpendingPoint[]>([]);
  const [budgetComparisonData, setBudgetComparisonData] = useState<React.ComponentProps<typeof BudgetComparisonChart>["data"]>([]);
  const [categoryData, setCategoryData]                 = useState<React.ComponentProps<typeof CategoryPieChart>["data"]>([]);
  const [stats, setStats] = useState({
    totalIncome: 0, totalExpenses: 0, totalSavings: 0, netWorth: 0,
    incomeChange: null as number | null, expensesChange: null as number | null,
  });

  const [showCsvModal, setShowCsvModal]                   = useState(false);
  const [sampleLoading, setSampleLoading]                 = useState(false);
  // The monthly "upload your statement" email links to /dashboard?import=1
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("import") === "1") {
      setShowCsvModal(true);
      window.history.replaceState(null, "", "/dashboard");
    }
  }, []);
  const [showTransactionModal, setShowTransactionModal]   = useState(false);
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [showOnboarding, setShowOnboarding]               = useState(false);
  const [showResetConfirm, setShowResetConfirm]           = useState(false);
  const [isResetting, setIsResetting]                     = useState(false);
  const [isDemoAccount, setIsDemoAccount]                 = useState(false);
  // Assets minus liabilities from the Net Worth page; null until something is entered there
  const [netWorthTotal, setNetWorthTotal]                 = useState<number | null>(null);
  useEffect(() => {
    let linked = EMPTY_LINKED;
    const combine = () => {
      const manual = manualNetWorth();
      setNetWorthTotal(manual || hasLinked(linked)
        ? (manual?.assets ?? 0) + linked.assets - (manual?.liabilities ?? 0) - linked.liabilities
        : null);
    };
    combine();
    void fetchLinkedNetWorth().then((l) => { linked = l; combine(); });
    // The account's saved data arrives a moment after the page opens
    window.addEventListener("fintrack-user-data-loaded", combine);
    window.addEventListener("storage", combine);
    return () => { window.removeEventListener("fintrack-user-data-loaded", combine); window.removeEventListener("storage", combine); };
  }, []);
  useEffect(() => {
    try { setIsDemoAccount(localStorage.getItem("isDemo") === "true"); } catch { /* ignore */ }
  }, []);

  // ── Auth ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!checkAuth()) { router.replace("/register?mode=signin&reason=session_required"); return; }
    try {
      const u = getUser();
      if (u) setUserName(u.firstName || u.name || u.email?.split("@")[0] || "");
    } catch {}
    setIsAuthenticated(true);
    setIsLoading(false);
    // Show onboarding wizard for first-time users (skip for demo accounts)
    const isDemo = typeof window !== "undefined" && localStorage.getItem("isDemo") === "true";
    if (!isDemo && shouldShowOnboarding()) setShowOnboarding(true);
  }, [router]);

  // ── Keyboard shortcuts ───────────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.shiftKey && e.key === "?") { e.preventDefault(); setShowKeyboardShortcuts(true); return; }
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case "n": e.preventDefault(); setShowTransactionModal(true); break;
          case "d": e.preventDefault(); router.push("/dashboard"); break;
          case "b": e.preventDefault(); router.push("/goals-budgets?tab=budgets"); break;
          case "t": e.preventDefault(); router.push("/transactions"); break;
          case "r": e.preventDefault(); router.push("/reports"); break;
          case "g": e.preventDefault(); router.push("/goals-budgets?tab=goals"); break;
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [router]);

  // ── Fetch raw data ✅ FIXED: now also fetches goals ──────────────────────
  const fetchDashboardData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [transactions, budgets, goalsList] = await Promise.all([
        transactionsAPI.getAll().catch(() => [] as Transaction[]),
        budgetsAPI.getAll().catch(() => [] as Budget[]),
        goalsAPI.getAll().catch(() => [] as Goal[]),
      ]);

      setAllTransactions(Array.isArray(transactions) ? transactions : []);
      setAllBudgets(Array.isArray(budgets) ? budgets : []);
      setGoals(Array.isArray(goalsList) ? goalsList : []);
      setHasTransactions(Array.isArray(transactions) && transactions.length > 0);
      setLastUpdated(new Date());
    } catch (err) {
      console.error("fetchDashboardData error:", err);
      toast.error("Failed to refresh data");
    } finally {
      setLoadingData(false);
    }
  }, [toast]);

  useEffect(() => { if (isAuthenticated) fetchDashboardData(); }, [isAuthenticated, fetchDashboardData]);

  // Skeletons only before the first load. On a refresh the old numbers stay in
  // place until the new ones arrive — swapping them for (shorter) skeletons
  // collapsed the page and threw the user back to the top while scrolling.
  const initialLoading = loadingData && !lastUpdated;

  // ── Recompute derived data ✅ FIXED: stats from raw transactions ─────────
  useEffect(() => {
    const days = parseInt(dateRange);
    const trendData = processSpendingTrend(allTransactions, days);
    setSpendingTrendData(trendData);
    const budgetData = processBudgetComparison(allBudgets, allTransactions);
    setBudgetComparisonData(budgetData);
    setCategoryData(processCategoryBreakdown(allTransactions, days));
    setStats(calculateStats(allTransactions, days, goals));

    // Write budget alert count to localStorage so Navigation can show a badge
    const atRiskCount = budgetData.filter((b) => b.budget > 0 && b.spent / b.budget >= 0.75).length;
    if (typeof window !== "undefined") {
      localStorage.setItem("fintrack-budget-alerts", atRiskCount.toString());
      window.dispatchEvent(new Event("fintrack-budget-alerts-updated"));
    }
  }, [allTransactions, allBudgets, goals, dateRange]);

  // ── Sparklines — always 6-month window ───────────────────────────────────
  const sparklineTrend    = processSpendingTrend(allTransactions, 180);
  const incomeSparkline   = buildSparkline(sparklineTrend, "income");
  const expensesSparkline = buildSparkline(sparklineTrend, "expenses");
  const savingsSparkline  = buildSparkline(sparklineTrend, "savings");

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handleImportTransactions = async (rows: CSVRow[], clearFirst = true): Promise<void> => {
    // 1. Validate first — never wipe existing data for a file with nothing usable
    const norm = (v: unknown) => (v ?? "").toString().trim();
    const valid = rows.flatMap((row) => {
      const date        = norm(row["Date"]        ?? row["date"]);
      const merchant    = norm(row["Merchant"]    ?? row["merchant"]);
      const description = norm(row["Description"] ?? row["description"] ?? merchant);
      const category    = norm(row["Category"]    ?? row["category"]    ?? "Other");
      const rawAmount   = Number(row["Amount"]    ?? row["amount"]      ?? 0);
      const typeRaw     = norm(row["Type"]        ?? row["type"]);
      const type: "income" | "expense" =
        typeRaw.toLowerCase() === "income" || typeRaw.toLowerCase() === "credit" ? "income" : "expense";
      const amount = Math.abs(rawAmount || 0);
      const paymentMethod = norm(row["PaymentMethod"] ?? row["Payment Method"] ?? row["paymentMethod"]).slice(0, 100);
      return date && merchant && amount
        ? [{ date, merchant, description, amount, category, type, ...(paymentMethod && { paymentMethod }) }]
        : [];
    });
    if (valid.length === 0) {
      toast.error("No valid rows found (each row needs a date, merchant and amount). Nothing was changed.");
      return;
    }

    // 2. Leave out what's already saved (the same or an overlapping statement)
    let toImport = valid;
    let duplicates = 0;
    if (!clearFirst) {
      try {
        const existing = await transactionsAPI.getAll();
        ({ fresh: toImport, duplicates } = withoutDuplicates(valid, Array.isArray(existing) ? existing : []));
      } catch {
        toast.error("Couldn't check for transactions you already have, so nothing was imported. Please try again.");
        return;
      }
      if (toImport.length === 0) {
        toast.info(`Nothing new: all ${valid.length} transactions in this file are already in FinTrack.`);
        return;
      }
    }

    // 3. Only now clear, if asked
    if (clearFirst) {
      // Clear each independently so one failure doesn't block the others
      const [txErr, budgetErr, goalErr] = await Promise.all([
        transactionsAPI.clearAll().then(() => null).catch((e) => e),
        budgetsAPI.clearAll().then(() => null).catch((e) => e),
        goalsAPI.clearAll().then(() => null).catch((e) => e),
      ]);
      if (txErr)     toast.error("Failed to clear existing transactions");
      if (budgetErr) toast.error("Failed to clear existing budgets");
      if (goalErr)   toast.error("Failed to clear existing goals");
    }

    // 4. One request for all rows; the server saves them in the background
    //    (was one request per row, so a big file meant thousands of requests)
    let imported = 0;
    let importError: string | undefined;
    try {
      if (toImport.length > 50) toast.info(`Importing ${toImport.length} transactions…`);
      const job = await transactionsAPI.importAll(toImport);
      imported = job.imported;
      importError = job.error;
    } catch (e) {
      importError = errorMessage(e);
    }

    await fetchDashboardData();
    // Notify Goals & Budgets page to refetch so spent amounts stay in sync
    if (typeof window !== "undefined") window.dispatchEvent(new Event("fintrack-transactions-changed"));
    const skipped = rows.length - valid.length;
    const failed = toImport.length - imported;
    const already = duplicates > 0 ? ` · ${duplicates} already in FinTrack, not added again` : "";
    if (imported === 0) {
      toast.error(importError ? `Import failed: ${importError}` : "Import failed — no transactions could be saved. Please try again.");
    } else if (failed > 0 || skipped > 0) {
      toast.warning(`Imported ${imported} of ${rows.length} rows` +
        (failed > 0 ? ` · ${failed} failed to save` : "") +
        (skipped > 0 ? ` · ${skipped} skipped (missing date, merchant or amount)` : "") + already);
    } else {
      toast.success(`Imported ${imported} transactions` + (already || " — go to Goals & Budgets to set your own budgets!"));
    }
  };

  const handleSaveTransaction = async (transaction: ModalTransaction) => {
    const { id: _id, ...data } = transaction; // the modal's numeric id isn't the API's id
    try {
      // The dashboard's modal only adds; editing happens on the Transactions page
      await transactionsAPI.create(data);
      toast.success("Transaction added!");
      await fetchDashboardData();
      setShowTransactionModal(false);
      // Notify Goals & Budgets page to refetch so budget spent amounts stay in sync
      if (typeof window !== "undefined") window.dispatchEvent(new Event("fintrack-transactions-changed"));
    } catch {
      toast.error("Failed to save transaction. Please try again.");
    }
  };

  const handleAddTransaction = () => { setShowTransactionModal(true); };

  const importSampleData = async () => {
    setSampleLoading(true);
    const [header, ...lines] = sampleCsv().trim().split("\n");
    const keys = header.split(",");
    const rows = lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [keys[i], v]))) as unknown as CSVRow[];
    try { await handleImportTransactions(rows, false); } finally { setSampleLoading(false); }
  };

  const handleResetData = async () => {
    setIsResetting(true);
    try {
      await authAPI.resetData();
      toast.success(isDemoAccount ? "Demo data restored" : "All data cleared. Import a file or add transactions to start.");
      setShowResetConfirm(false);
      await fetchDashboardData();
    } catch {
      toast.error("Reset failed. Please try again.");
    } finally {
      setIsResetting(false);
    }
  };

  const hasAlerts = hasTransactions && (
    budgetComparisonData.some((b) => b.spent > b.budget) ||
    (stats.expensesChange !== null && stats.expensesChange > 20)
  );

  // ── Loading screen ────────────────────────────────────────────────────────
  if (isLoading || !isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 dark:bg-neutral-900">
        <div className="text-center">
          <Loader2 className="mx-auto mb-4 h-16 w-16 animate-spin text-primary-600" />
          <p className="text-neutral-600 dark:text-neutral-400">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      {showOnboarding && <OnboardingWizard onComplete={() => setShowOnboarding(false)} />}
      <KeyboardShortcuts isOpen={showKeyboardShortcuts} onClose={() => setShowKeyboardShortcuts(false)} />

      {/* ── Reset confirm dialog ── */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm px-4">
          <div className="bg-white dark:bg-neutral-800 rounded-2xl shadow-2xl p-6 max-w-sm w-full border border-neutral-200 dark:border-neutral-700 max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-xl bg-orange-100 dark:bg-orange-900/30">
                <RotateCcw className="w-5 h-5 text-orange-500" />
              </div>
              <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-50">
                {isDemoAccount ? "Reset the demo data?" : "Clear all your data?"}
              </h2>
            </div>
            <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-5 leading-relaxed">
              {isDemoAccount ? (
                <>This puts the demo account back to its sample transactions, budgets and goals.</>
              ) : (
                <>This will <span className="font-semibold text-red-500">permanently delete</span> all your
                transactions, budgets, goals and alerts. Your settings, debts and net worth stay.
                This cannot be undone.</>
              )}
            </p>
            <div className="flex gap-3">
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={() => setShowResetConfirm(false)}
                disabled={isResetting}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                className="flex-1 !bg-orange-500 hover:!bg-orange-600"
                onClick={handleResetData}
                isLoading={isResetting}
                icon={<RotateCcw className="w-4 h-4" />}
              >
                {isDemoAccount ? "Yes, Reset" : "Yes, Clear"}
              </Button>
            </div>
          </div>
        </div>
      )}
      <TransactionModal
        isOpen={showTransactionModal}
        onClose={() => setShowTransactionModal(false)}
        onSave={handleSaveTransaction}
        mode="add"
      />
      <CSVImportModal
        isOpen={showCsvModal}
        onClose={() => setShowCsvModal(false)}
        onImport={handleImportTransactions}
        title="Import Bank Transactions"
        description="Your bank statement (PDF) or your bank's CSV / OFX download."
        maxFileSize={10}
      />

      <div className="min-h-screen bg-neutral-50 dark:bg-neutral-900">
        {/* ── Header ── */}
        <header className="border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-800">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="text-3xl font-bold text-neutral-900 dark:text-neutral-50">
                  {userName ? `${hasTransactions || initialLoading ? "Welcome back" : "Welcome"}, ${userName}! 👋` : "Dashboard"}
                </h1>
                <p className="mt-1 text-neutral-600 dark:text-neutral-400">
                  Your financial overview at a glance
                  {lastUpdated && ` · Updated ${lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <Button
                  variant="secondary"
                  size="md"
                  icon={<RefreshCw className="w-4 h-4" />}
                  onClick={fetchDashboardData}
                  isLoading={loadingData}
                >
                  Refresh
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  icon={<RotateCcw className="w-4 h-4 text-orange-500" />}
                  onClick={() => setShowResetConfirm(true)}
                  title={isDemoAccount ? "Put the demo data back" : "Delete all transactions, budgets and goals"}
                >
                  <span className="text-orange-500 font-medium">{isDemoAccount ? "Reset Demo" : "Clear Data"}</span>
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  icon={<Plus className="w-4 h-4" />}
                  onClick={handleAddTransaction}
                >
                  Add Transaction
                </Button>
              </div>
            </div>
          </div>
        </header>

        {/* ── Main ── */}
        <main className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
          <PageContent>

            {/* First steps for an empty account: three clear ways in */}
            {!initialLoading && !hasTransactions && (
              <section aria-label="Get started" className="rounded-2xl border border-indigo-100 dark:border-indigo-900/50 bg-white dark:bg-neutral-800 p-5 sm:p-6">
                <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-50">Welcome to FinTrack! How do you want to start?</h2>
                <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 mb-4">Pick one. You can always add the others later.</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button onClick={() => router.push("/settings?tab=banks")}
                          style={{ border: "1px solid rgba(148,163,184,0.45)" }}
                          className="text-left rounded-xl p-4 hover:bg-indigo-50/50 dark:hover:bg-indigo-900/20 transition">
                    <Landmark className="w-6 h-6 text-indigo-500 mb-2" />
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">Connect your bank</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Transactions and balances update by themselves.</p>
                  </button>
                  <button onClick={() => setShowCsvModal(true)}
                          style={{ border: "2px solid #6366f1" }}
                          className="text-left rounded-xl p-4 bg-indigo-50/60 dark:bg-indigo-900/20 hover:bg-indigo-50 transition">
                    <Upload className="w-6 h-6 text-indigo-600 mb-2" />
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">Upload a bank statement</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Your monthly PDF, or a CSV from your bank. We show you where to find it.</p>
                  </button>
                  <button onClick={importSampleData} disabled={sampleLoading}
                          style={{ border: "1px solid rgba(148,163,184,0.45)" }}
                          className="text-left rounded-xl p-4 hover:bg-indigo-50/50 dark:hover:bg-indigo-900/20 transition disabled:opacity-60">
                    <Sparkles className="w-6 h-6 text-amber-500 mb-2" />
                    <p className="font-semibold text-neutral-900 dark:text-neutral-100">{sampleLoading ? "Adding sample data…" : "Try it with sample data"}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Two months of example transactions. Remove them anytime with Clear Data.</p>
                  </button>
                </div>
                <button onClick={handleAddTransaction} className="mt-3 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                  Or add a transaction by hand
                </button>
              </section>
            )}

            {/* ── AI Top Insight Banner — signature wow feature, first thing seen ── */}
            {!initialLoading && hasTransactions && (
              <AITopInsightBanner transactions={allTransactions} />
            )}

            {/* Date range picker */}
            {hasTransactions && (
              <div className="flex items-center justify-between flex-wrap gap-3">
                <span className="text-sm font-medium text-neutral-600 dark:text-neutral-400">Showing data for</span>
                <DateRangePicker value={dateRange} onChange={setDateRange} />
              </div>
            )}

            {/* ── Stat Cards ── */}
            {initialLoading ? (
              <Grid columns={4} gap="lg">
                {[0,1,2,3].map((i) => <CardSkeleton key={i} />)}
              </Grid>
            ) : (
              <Grid columns={4} gap="lg">
                {hasTransactions ? (
                  <>
                    <StatCard
                      title="Total Income"
                      value={formatCurrency(stats.totalIncome)}
                      change={stats.incomeChange}
                      icon={TrendingUp}
                      color="success"
                      sparklineData={incomeSparkline}
                      onClick={() => router.push("/transactions?type=income")}
                    />
                    <StatCard
                      title="Total Expenses"
                      value={formatCurrency(stats.totalExpenses)}
                      change={stats.expensesChange}
                      icon={TrendingDown}
                      color="error"
                      sparklineData={expensesSparkline}
                      onClick={() => router.push("/transactions?type=expense")}
                    />
                    <StatCard
                      title="Net Savings"
                      value={formatCurrency(stats.totalSavings)}
                      icon={PiggyBank}
                      color="primary"
                      sparklineData={savingsSparkline}
                    />
                    {netWorthTotal !== null ? (
                      <StatCard
                        title="Net Worth"
                        value={formatCurrency(netWorthTotal)}
                        icon={Wallet}
                        color="accent"
                        onClick={() => router.push("/net-worth")}
                      />
                    ) : (
                      <EmptyStatCard title="Net Worth" description="Add what you own and owe" action={() => router.push("/net-worth")} actionLabel="Set up net worth" />
                    )}
                  </>
                ) : (
                  <>
                    <EmptyStatCard title="Total Income"   description="No income recorded yet"          action={handleAddTransaction}                          actionLabel="Add income" />
                    <EmptyStatCard title="Total Expenses" description="No expenses recorded yet"        action={handleAddTransaction}                          actionLabel="Add expense" />
                    <EmptyStatCard title="Net Savings"    description="Add transactions to see savings" action={() => setShowCsvModal(true)}                   actionLabel="Import a bank file" />
                    {netWorthTotal !== null ? (
                      <StatCard title="Net Worth" value={formatCurrency(netWorthTotal)} icon={Wallet} color="accent" onClick={() => router.push("/net-worth")} />
                    ) : (
                      <EmptyStatCard title="Net Worth"      description="Add what you own and owe"        action={() => router.push("/net-worth")}               actionLabel="Set up net worth" />
                    )}
                  </>
                )}
              </Grid>
            )}

            {/* ── AI Insights Section ── */}
            {!initialLoading && hasTransactions && (
              <>
                {/* Section header — inline style gradient bypasses Tailwind purge */}
                <div
                  className="flex flex-col gap-2 px-5 py-3.5 rounded-2xl shadow-md sm:flex-row sm:items-center sm:gap-4"
                  style={{ background: 'linear-gradient(135deg, #4f46e5, #9333ea)' }}
                >
                  <div className="flex items-center gap-2.5 flex-shrink-0">
                    <div className="p-1.5 rounded-lg" style={{ background: 'rgba(255,255,255,0.2)' }}>
                      <Brain className="w-4 h-4 text-white" />
                    </div>
                    <span className="text-sm font-extrabold text-white tracking-wide">SMART INSIGHTS</span>
                  </div>
                  <div className="hidden w-px h-6 flex-shrink-0 sm:block" style={{ background: 'rgba(255,255,255,0.3)' }} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white">
                      Real-time analysis of your spending patterns
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: '#c7d2fe' }}>
                      Unusual spending · Budget forecast · Next-month estimate, worked out from your own transactions
                    </p>
                  </div>
                  <div className="ml-auto hidden flex-shrink-0 lg:block">
                    <span
                      className="text-xs font-semibold text-white px-3 py-1 rounded-full"
                      style={{ background: 'rgba(255,255,255,0.2)' }}
                    >
                      4 checks running
                    </span>
                  </div>
                </div>

                {/* Four across only on wide screens: at laptop width the sidebar leaves them too cramped */}
                <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-6">
                  <AnomalyInsightsCard transactions={allTransactions} />
                  <BudgetForecastCard transactions={allTransactions} budgets={allBudgets} />
                  <MonthEndForecastCard transactions={allTransactions} />
                  <NextMonthPredictionCard transactions={allTransactions} />
                </div>
              </>
            )}

            {/* ── Charts row 1 ── */}
            {initialLoading ? (
              <Grid columns={2} gap="lg">
                <SkeletonChart />
                <SkeletonChart />
              </Grid>
            ) : (
              <Grid columns={2} gap="lg">
                <Section title="Spending Trend">
                  <SpendingTrendChart data={spendingTrendData} />
                </Section>
                <Section title="Budget Overview">
                  <BudgetComparisonChart
                    data={budgetComparisonData}
                    onCategoryClick={(cat) => router.push(`/transactions?category=${encodeURIComponent(cat)}`)}
                    onAddBudget={() => router.push("/goals-budgets?tab=budgets")}
                  />
                </Section>
              </Grid>
            )}

            {/* ── Charts row 2 ── */}
            {!initialLoading && (
              <Grid columns={2} gap="lg">
                {categoryData.length > 0 ? (
                  <Section title="Spending by Category">
                    <CategoryPieChart data={categoryData} />
                  </Section>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-md border-2 border-dashed border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-8 text-center">
                    <BarChart3 className="mb-3 h-10 w-10 text-neutral-300 dark:text-neutral-600" />
                    <p className="font-semibold text-neutral-500 dark:text-neutral-400">Spending by Category</p>
                    <p className="mt-1 text-sm text-neutral-400 dark:text-neutral-500">Add expense transactions to see breakdown</p>
                    <Button onClick={handleAddTransaction} variant="primary" size="sm" className="mt-4" icon={<Plus className="w-4 h-4" />}>
                      Add Expense
                    </Button>
                  </div>
                )}

                {goals.length > 0 ? (
                  <Section title="Savings Goals Progress">
                    <GoalProgressChart goals={goals.map((g, i) => ({ id: g.id || String(i), name: g.name, target: g.targetAmount ?? 0, current: g.currentAmount ?? 0, icon: g.icon || "🎯", color: g.color || "from-primary-500 to-primary-600", }))} />
                  </Section>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-md border-2 border-dashed border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-8 text-center">
                    <Target className="mb-3 h-10 w-10 text-neutral-300 dark:text-neutral-600" />
                    <p className="font-semibold text-neutral-500 dark:text-neutral-400">Savings Goals Progress</p>
                    <p className="mt-1 text-sm text-neutral-400 dark:text-neutral-500">No active goals yet.</p>
                    <Button onClick={() => router.push("/goals-budgets?tab=goals")} variant="primary" size="sm" className="mt-4" icon={<Plus className="w-4 h-4" />}>
                      Create Goal
                    </Button>
                  </div>
                )}
              </Grid>
            )}

            {/* ── Secondary AI widgets (below charts) ── */}
            {!initialLoading && hasTransactions && (
              <>
                {/* Bill Reminders — full-width so all upcoming bills are visible */}
                <BillRemindersCard transactions={allTransactions} />
                <Grid columns={2} gap="lg">
                  <SpendingInsightsCard transactions={allTransactions} />
                  <BudgetAlertsCard budgets={budgetComparisonData} />
                </Grid>
                <Grid columns={2} gap="lg">
                  <RecurringTransactionsCard transactions={allTransactions} />
                  <SavingsGoalsCard />
                </Grid>
                <Grid columns={2} gap="lg">
                  <SavingsRateCard transactions={allTransactions} />
                  <NoSpendStreakCard transactions={allTransactions} />
                </Grid>
                <SpendingByDayCard transactions={allTransactions} />
                <Grid columns={2} gap="lg">
                  <HealthScoreWidget transactions={allTransactions} budgets={allBudgets} goals={goals} />
                  <DailySpendCard transactions={allTransactions} />
                </Grid>
              </>
            )}

            {/* ── Quick Actions ── */}
            <Section title="Quick Actions" description="Essential tools to manage your finances">
              <Grid columns={4} gap="md">
                {[
                  { icon: DollarSign, label: "Add Transaction", action: handleAddTransaction },
                  { icon: Upload,     label: "Import file",      action: () => setShowCsvModal(true) },
                  { icon: Wallet,     label: "Set Budget",       action: () => router.push("/goals-budgets?tab=budgets") },
                  { icon: BarChart3,  label: "View Reports",     action: () => router.push("/reports") },
                  { icon: Camera,     label: "Scan Receipt",     action: () => router.push("/receipts") },
                  { icon: Brain,      label: "Insights",      action: () => router.push("/insights") },
                  { icon: Activity,   label: "Health Score",     action: () => router.push("/health") },
                  { icon: RefreshCw,  label: "Recurring",        action: () => router.push("/recurring") },
                ].map(({ icon: Icon, label, action }) => (
                  <button
                    key={label}
                    onClick={action}
                    className="flex flex-col items-center gap-2 p-4 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors text-neutral-900 dark:text-neutral-50"
                  >
                    <Icon className="w-6 h-6" />
                    <span className="text-xs font-semibold text-center">{label}</span>
                  </button>
                ))}
              </Grid>
            </Section>

            {/* ── Financial Alerts ── */}
            {hasAlerts && (
              <Alert variant="warning" title="Financial Alerts">
                <ul className="space-y-2 text-sm">
                  {budgetComparisonData.filter((b) => b.spent > b.budget).map((b, i) => (
                    <li key={i}>
                      <span className="font-semibold">{b.category}</span> is over budget by {formatCurrency(b.spent - b.budget)}
                    </li>
                  ))}
                  {stats.expensesChange !== null && stats.expensesChange > 20 && (
                    <li>Your expenses increased by {stats.expensesChange.toFixed(1)}% this period</li>
                  )}
                </ul>
              </Alert>
            )}
          </PageContent>
        </main>
      </div>
    </>
  );
}