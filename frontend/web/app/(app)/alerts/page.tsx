"use client";

import { parseDay, parseServerTime } from "@/lib/dates";
import { useRouter } from "next/navigation";
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Bell, BellOff, TrendingUp, AlertTriangle, CheckCircle2, Zap, ShoppingBag, CreditCard, Target, Sparkles, RefreshCw, Settings, ChevronRight, Trash2, Check, X, Loader2, DollarSign, Clock, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { PageHeader, PageContent } from "@/components/layouts/PageHeader";
import { apiRequest, getUser, isAuthenticated, transactionsAPI, type Transaction } from "@/lib/api";
import { setSynced } from "@/lib/userData";
import { userCurrency, withCurrency } from "@/lib/userPrefs";

// ── Types ─────────────────────────────────────────────────────────────────────

type Severity = "high" | "medium" | "low";
type AlertType =
  | "budget_exceeded"
  | "unusual_spending"
  | "large_transaction"
  | "recurring_detected"
  | "savings_opportunity"
  | "income_received"
  | "spending_spike"
  | "category_limit"
  | "top_merchant"
  | "low_spending";

interface SmartAlert {
  id: string;
  backendId?: number;   // DB primary key — present once saved to backend
  type: AlertType;
  severity: Severity;
  title: string;
  message: string;
  amount?: number;
  category?: string;
  merchant?: string;
  read: boolean;
  createdAt: Date;
  icon: LucideIcon;
  actionLabel?: string;
}

// ── Backend API helpers ────────────────────────────────────────────────────────

const API_BASE_URL = ""; // same-origin: /api/* is proxied to the backend (session cookies)

function getAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const userId = localStorage.getItem("userId");
  return {
    "Content-Type": "application/json",
    "X-Requested-With": "fintrack",
    ...(userId && { "X-User-Id": userId }),
  };
}

interface BackendAlert {
  id:        number;
  title:     string;
  message:   string;
  type:      string;
  severity:  string;
  category?: string;
  status:    string;
  read:      boolean;
  createdAt: string;
}

async function fetchBackendAlerts(): Promise<BackendAlert[]> {
  const res = await fetch(`${API_BASE_URL}/api/alerts`, { headers: getAuthHeaders() });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function saveAlertToBackend(alert: SmartAlert, userId: string): Promise<BackendAlert | null> {
  try {
    const body = {
      userId,
      title:    alert.title,
      message:  alert.message,
      type:     alert.type.toUpperCase(),
      severity: alert.severity,
      category: alert.category ?? null,
      status:   "ACTIVE",
      priority: alert.severity.toUpperCase(),
      read:     false,
    };
    const res = await fetch(`${API_BASE_URL}/api/alerts`, {
      method:  "POST",
      headers: getAuthHeaders(),
      body:    JSON.stringify(body),
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

async function acknowledgeBackendAlert(backendId: number): Promise<void> {
  await fetch(`${API_BASE_URL}/api/alerts/${backendId}/acknowledge`, {
    method:  "POST",
    headers: getAuthHeaders(),
  });
}

async function acknowledgeAllBackendAlerts(): Promise<void> {
  await fetch(`${API_BASE_URL}/api/alerts/acknowledge-all`, {
    method:  "POST",
    headers: getAuthHeaders(),
  });
}

/** Types this page generates from transactions (the server only adds monthly budget alerts). */
const GENERATED_TYPES = new Set([
  "LARGE_TRANSACTION", "CATEGORY_LIMIT", "RECURRING_DETECTED", "INCOME_RECEIVED",
  "SAVINGS_OPPORTUNITY", "BUDGET_EXCEEDED", "TOP_MERCHANT", "SPENDING_SPIKE",
]);

function isGeneratedHere(a: BackendAlert): boolean {
  if (!GENERATED_TYPES.has((a.type ?? "").toUpperCase())) return false;
  return !/^budget (warning|exceeded)\b/i.test(a.title); // those come from the server's budget check
}

async function deleteBackendAlert(backendId: number): Promise<void> {
  await fetch(`${API_BASE_URL}/api/alerts/${backendId}`, {
    method:  "DELETE",
    headers: getAuthHeaders(),
  });
}

interface AlertRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  threshold?: number;
}

// Which rule produces which kind of alert (server budget alerts aren't tied to a rule)
const RULE_FOR_TYPE: Record<string, string> = {
  large_transaction: "large_txn", category_limit: "category", recurring_detected: "recurring",
  income_received: "income", savings_opportunity: "savings", budget_exceeded: "budget_over",
  top_merchant: "top_merchant", spending_spike: "spike",
};
const RULES_KEY = "fintrack:alert-rules"; // {ruleId: enabled}, saved to the account

function loadRuleSwitches(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(RULES_KEY) ?? "{}"); } catch { return {}; }
}

/** Off rules hide their alerts; alerts that no rule produces always show. */
function ruleAllows(type: string, rules: AlertRule[]): boolean {
  const ruleId = RULE_FOR_TYPE[type.toLowerCase()];
  return !ruleId || rules.find((r) => r.id === ruleId)?.enabled !== false;
}

// ── Formatters ────────────────────────────────────────────────────────────────

const fmt = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency", currency: userCurrency(), minimumFractionDigits: 2,
  }).format(v);

const timeAgo = (d: Date): string => {
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
};

/** Where an alert's button goes. */
function alertLink(a: SmartAlert): string {
  const search = a.merchant ? `/transactions?search=${encodeURIComponent(a.merchant)}` : "/transactions";
  switch (a.type) {
    case "category_limit":      return a.category ? `/transactions?category=${encodeURIComponent(a.category)}` : "/transactions";
    case "income_received":     return "/transactions?type=income";
    case "savings_opportunity": return "/goals-budgets?tab=goals";
    case "budget_exceeded":     return "/goals-budgets?tab=budgets";
    default:                    return search;
  }
}

// ── Alert Generator — pure function, no backend needed ────────────────────────

function generateAlertsFromTransactions(transactions: Transaction[], largeThreshold = 500): SmartAlert[] {
  if (!transactions.length) return [];

  const alerts: SmartAlert[] = [];
  const now = new Date();
  let idCounter = 0;
  const nextId = () => `alert-${++idCounter}`;

  const expenses = transactions.filter(t => t.type === "expense");
  const income   = transactions.filter(t => t.type === "income");

  // ── 1. Large single transactions (over the user's threshold) — one per merchant ─
  // Group by merchant, keep only the largest transaction per merchant
  const largeByMerchant: Record<string, Transaction> = {};
  expenses
    .filter(t => t.amount >= largeThreshold)
    .forEach(t => {
      const key = t.merchant || t.description;
      if (!largeByMerchant[key] || t.amount > largeByMerchant[key].amount) {
        largeByMerchant[key] = t;
      }
    });

  Object.values(largeByMerchant)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .forEach(t => {
      const merchant = t.merchant || t.description;
      alerts.push({
        id: nextId(),
        type: "large_transaction",
        severity: t.amount >= largeThreshold * 2 ? "high" : "medium",
        title: `Large Transaction: ${merchant}`,
        message: `${merchant} charged ${fmt(t.amount)}${t.category ? ` in ${t.category}` : ""}.`,
        amount: t.amount,
        category: t.category,
        merchant,
        read: false,
        createdAt: t.date ? parseDay(t.date) : now,
        icon: CreditCard,
        actionLabel: "View Transaction",
      });
    });

  // ── 2. Top spending categories ────────────────────────────────────────────
  const categoryTotals: Record<string, number> = {};
  expenses.forEach(t => {
    const cat = t.category || "Uncategorized";
    categoryTotals[cat] = (categoryTotals[cat] || 0) + t.amount;
  });
  const totalSpend = Object.values(categoryTotals).reduce((s, v) => s + v, 0);

  Object.entries(categoryTotals)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 2)
    .forEach(([cat, amount]) => {
      const pct = totalSpend > 0 ? Math.round((amount / totalSpend) * 100) : 0;
      if (pct >= 25) {
        alerts.push({
          id: nextId(),
          type: "category_limit",
          severity: pct >= 40 ? "high" : "medium",
          title: `High Spending: ${cat}`,
          message: `${cat} accounts for ${pct}% of your total expenses (${fmt(amount)}). Consider reviewing this category.`,
          amount,
          category: cat,
          read: false,
          createdAt: now,
          icon: ShoppingBag,
          actionLabel: "See Breakdown",
        });
      }
    });

  // ── 3. Recurring merchants (same merchant 3+ times) ───────────────────────
  const merchantCounts: Record<string, { count: number; total: number; last: Transaction }> = {};
  expenses.forEach(t => {
    const key = t.merchant || t.description;
    if (!merchantCounts[key]) merchantCounts[key] = { count: 0, total: 0, last: t };
    merchantCounts[key].count++;
    merchantCounts[key].total += t.amount;
    merchantCounts[key].last = t;
  });

  Object.entries(merchantCounts)
    .filter(([, v]) => v.count >= 3)
    .sort(([, a], [, b]) => b.total - a.total)
    .slice(0, 2)
    .forEach(([merchant, v]) => {
      alerts.push({
        id: nextId(),
        type: "recurring_detected",
        severity: "low",
        // Named, so two of these stay two alerts when matched by title
        title: `Recurring Pattern: ${merchant}`,
        message: `You've made ${v.count} transactions at ${merchant} totalling ${fmt(v.total)}. This may be a subscription or habit.`,
        amount: v.total,
        category: v.last.category,
        merchant,
        read: false,
        createdAt: now,
        icon: RefreshCw,
        actionLabel: "Review Pattern",
      });
    });

  // ── 4. Income received ────────────────────────────────────────────────────
  const totalIncome = income.reduce((s, t) => s + t.amount, 0);
  if (income.length > 0) {
    const biggest = [...income].sort((a, b) => b.amount - a.amount)[0];
    alerts.push({
      id: nextId(),
      type: "income_received",
      severity: "low",
      title: "Income Recorded",
      message: `${fmt(biggest.amount)} received from ${biggest.merchant || biggest.description}. Total income: ${fmt(totalIncome)}.`,
      amount: biggest.amount,
      category: biggest.category,
      merchant: biggest.merchant || biggest.description,
      read: false,
      createdAt: biggest.date ? parseDay(biggest.date) : now,
      icon: DollarSign,
      actionLabel: "View Income",
    });
  }

  // ── 5. Savings opportunity (income > expenses) ────────────────────────────
  const totalExpenses = expenses.reduce((s, t) => s + t.amount, 0);
  const surplus = totalIncome - totalExpenses;
  if (surplus > 0 && totalIncome > 0) {
    const rate = Math.round((surplus / totalIncome) * 100);
    alerts.push({
      id: nextId(),
      type: "savings_opportunity",
      severity: "low",
      title: "Savings Opportunity",
      message: `You're saving ${rate}% of income (${fmt(surplus)} surplus). Consider moving excess to a savings goal.`,
      amount: surplus,
      read: false,
      createdAt: now,
      icon: Target,
      actionLabel: "Set Savings Goal",
    });
  } else if (surplus < 0) {
    alerts.push({
      id: nextId(),
      type: "budget_exceeded",
      severity: "high",
      title: "Expenses Exceed Income",
      message: `Your expenses (${fmt(totalExpenses)}) exceed your recorded income (${fmt(totalIncome)}) by ${fmt(Math.abs(surplus))}.`,
      amount: Math.abs(surplus),
      read: false,
      createdAt: now,
      icon: AlertTriangle,
      actionLabel: "Review Budget",
    });
  }

  // ── 6. Top merchant overall ───────────────────────────────────────────────
  const topMerchant = Object.entries(merchantCounts)
    .sort(([, a], [, b]) => b.total - a.total)[0];
  if (topMerchant && topMerchant[1].total > totalExpenses * 0.15) {
    alerts.push({
      id: nextId(),
      type: "top_merchant",
      severity: "medium",
      title: "Top Spending Merchant",
      message: `${topMerchant[0]} is your #1 expense (${fmt(topMerchant[1].total)}, ${topMerchant[1].count} transactions).`,
      amount: topMerchant[1].total,
      merchant: topMerchant[0],
      read: false,
      createdAt: now,
      icon: Zap,
      actionLabel: "View Merchant",
    });
  }

  // ── 7. Spending spike (single transaction > 20% of total) ────────────────
  const spike = expenses.find(t => totalExpenses > 0 && t.amount / totalExpenses > 0.2);
  if (spike) {
    alerts.push({
      id: nextId(),
      type: "spending_spike",
      severity: "medium",
      title: "Spending Spike",
      message: `${spike.merchant || spike.description} (${fmt(spike.amount)}) represents ${Math.round((spike.amount / totalExpenses) * 100)}% of your total spending.`,
      amount: spike.amount,
      category: spike.category,
      merchant: spike.merchant || spike.description,
      read: false,
      createdAt: spike.date ? parseDay(spike.date) : now,
      icon: TrendingUp,
      actionLabel: "Review Transaction",
    });
  }

  // Sort: high severity first, then by date
  const severityOrder: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return alerts
    .sort((a, b) =>
      severityOrder[a.severity] !== severityOrder[b.severity]
        ? severityOrder[a.severity] - severityOrder[b.severity]
        : b.createdAt.getTime() - a.createdAt.getTime()
    );
}

// ── Severity Config ───────────────────────────────────────────────────────────

const SEVERITY_CONFIG: Record<Severity, {
  label: string; bg: string; text: string; border: string;
  dot: string; badgeBg: string; badgeText: string;
}> = {
  high: {
    label: "High", bg: "bg-red-50 dark:bg-red-900/20", text: "text-red-700 dark:text-red-400", border: "border-red-200 dark:border-red-800/50",
    dot: "bg-red-500", badgeBg: "bg-red-100 dark:bg-red-900/40", badgeText: "text-red-700 dark:text-red-400",
  },
  medium: {
    label: "Medium", bg: "bg-amber-50 dark:bg-amber-900/20", text: "text-amber-700 dark:text-amber-400", border: "border-amber-200 dark:border-amber-800/40",
    dot: "bg-amber-400", badgeBg: "bg-amber-100 dark:bg-amber-900/40", badgeText: "text-amber-700 dark:text-amber-400",
  },
  low: {
    label: "Low", bg: "bg-blue-50 dark:bg-blue-900/20", text: "text-blue-700 dark:text-blue-400", border: "border-blue-200 dark:border-blue-800/40",
    dot: "bg-blue-400", badgeBg: "bg-blue-100 dark:bg-blue-900/40", badgeText: "text-blue-600 dark:text-blue-400",
  },
};

// ── Default Alert Rules ───────────────────────────────────────────────────────

const DEFAULT_RULES: AlertRule[] = [
  { id: "large_txn",    name: "Large Transaction Alert",    description: "Alert when a transaction is at or above your threshold", enabled: true },
  { id: "category",     name: "Category Concentration",     description: "Alert when one category exceeds 25% of spending", enabled: true,  threshold: 25 },
  { id: "recurring",    name: "Recurring Pattern Detection", description: "Detect merchants with 3+ transactions",          enabled: true,  threshold: 3 },
  { id: "income",       name: "Income Tracking",            description: "Notify when income is recorded",                 enabled: true },
  { id: "savings",      name: "Savings Opportunity",        description: "Alert when you have a monthly surplus",          enabled: true },
  { id: "spike",        name: "Spending Spike Detection",   description: "Alert when a single expense is >20% of total",  enabled: true,  threshold: 20 },
  { id: "budget_over",  name: "Over-Budget Warning",        description: "Alert when expenses exceed income",              enabled: true },
  { id: "top_merchant", name: "Top Merchant Insight",       description: "Highlight your #1 spending merchant",           enabled: true },
];

// ── Main Component ─────────────────────────────────────────────────────────────

export default function AlertsPage() {
  const router = useRouter();
  const [isAuth, setIsAuth] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<SmartAlert[]>([]);
  const [filter, setFilter] = useState<"all" | "unread" | "read">("all");
  const [severityFilter, setSeverityFilter] = useState<"all" | Severity>("all");
  const [showRules, setShowRules] = useState(false);
  const [rules, setRules] = useState<AlertRule[]>(() => {
    const saved = typeof window !== "undefined" ? loadRuleSwitches() : {};
    return DEFAULT_RULES.map((r) => (r.id in saved ? { ...r, enabled: !!saved[r.id] } : r));
  });
  const rulesRef = useRef(rules); // read by fetchAndGenerate; updated in toggleRule
  const [largeThreshold, setLargeThreshold] = useState(500); // from Settings → Notifications
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // ── Auth ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    // ClientLayout + AuthGate (layout) already redirect unauthenticated users.
    // This guard is a safety net; always clear the checking state.
    setIsCheckingAuth(false);
    if (!isAuthenticated()) {
      router.replace("/login");
      return;
    }
    setIsAuth(true);
  }, [router]);

  // ── Fetch + generate + sync to backend ────────────────────────────────────
  const fetchAndGenerate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const userId = typeof window !== "undefined" ? localStorage.getItem("userId") ?? "" : "";

      // Fetch transactions and existing backend alerts in parallel
      const uid = getUser()?.id;
      const [txns, loadedAlerts, notifSettings] = await Promise.all([
        transactionsAPI.getAll(),
        fetchBackendAlerts().catch(() => [] as BackendAlert[]),
        uid ? apiRequest<{ largeTransactionThreshold?: number }>(`/api/notifications/settings/${uid}`).catch(() => null) : Promise.resolve(null),
      ]);
      setTransactions(txns);
      let backendAlerts = loadedAlerts;
      const threshold = Number(notifSettings?.largeTransactionThreshold) > 0 ? Number(notifSettings?.largeTransactionThreshold) : 500;
      setLargeThreshold(threshold);

      // Generate client-side alerts from transactions, only for rules that are on
      const rulesNow = rulesRef.current;
      const generated = generateAlertsFromTransactions(txns, threshold).filter((a) => ruleAllows(a.type, rulesNow));

      // Alerts this page creates are snapshots of the transactions at the time. When the
      // data changes (an import, a deletion) a saved one can describe money that's no longer
      // there, so: drop saved ones nothing generates any more, and replace ones whose numbers
      // changed. Budget alerts from the server's hourly check are left alone.
      const keyOf = (title: string, type: string) => `${title}|${type.toUpperCase()}`;
      const current = new Map(generated.map((g) => [keyOf(g.title, g.type), g]));
      const fresh: BackendAlert[] = [];
      const stale: BackendAlert[] = [];
      for (const ba of backendAlerts) {
        if (!isGeneratedHere(ba)) { fresh.push(ba); continue; }
        const now = current.get(keyOf(ba.title, ba.type ?? ""));
        if (now && withCurrency(ba.message) === now.message) fresh.push(ba);
        else stale.push(ba);
      }
      void Promise.all(stale.map((ba) => deleteBackendAlert(ba.id).catch(() => undefined)));
      backendAlerts = fresh;

      // Build a set of already-persisted alert keys (title+type) to avoid duplicates
      const existingKeys = new Set(backendAlerts.map((a) => `${a.title}|${a.type}`));

      // Save only new alerts to backend (non-blocking, best-effort)
      const savePromises = generated
        .filter((a) => !existingKeys.has(`${a.title}|${a.type.toUpperCase()}`))
        .map(async (a) => {
          const saved = await saveAlertToBackend(a, userId);
          return saved ? { ...a, backendId: saved.id } : a;
        });
      const savedResults = await Promise.all(savePromises);

      // Merge: backend alerts (with persisted read state) + newly generated ones
      const backendMapped: SmartAlert[] = backendAlerts.map((ba) => {
        // Find matching generated alert to get the icon
        const match = generated.find((g) => g.title === ba.title);
        return {
          id:        `backend-${ba.id}`,
          backendId: ba.id,
          type:      (ba.type?.toLowerCase() ?? "large_transaction") as AlertType,
          severity:  (ba.severity?.toLowerCase() ?? "low") as Severity,
          title:     ba.title,
          message:   withCurrency(ba.message),
          category:  ba.category ?? undefined,
          read:      ba.read || ba.status === "READ",
          createdAt: ba.createdAt ? parseServerTime(ba.createdAt) : new Date(),
          icon:      match?.icon ?? Bell,
          actionLabel: match?.actionLabel,
          amount:    match?.amount,
          merchant:  match?.merchant,
        };
      });

      // New alerts just saved this session (not in backend list yet)
      const newlySaved = savedResults.filter((a) => !existingKeys.has(`${a.title}|${a.type.toUpperCase()}`));

      // Combine: backend (persistent) first, then new ones
      const severityOrder: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
      const merged = [...backendMapped, ...newlySaved].sort((a, b) =>
        severityOrder[a.severity] !== severityOrder[b.severity]
          ? severityOrder[a.severity] - severityOrder[b.severity]
          : b.createdAt.getTime() - a.createdAt.getTime()
      );

      // Alerts saved earlier for rules that are now off stay hidden
      setAlerts((merged.length > 0 ? merged : generated).filter((a) => ruleAllows(a.type, rulesNow)));
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transactions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuth) void fetchAndGenerate();
  }, [isAuth, fetchAndGenerate]);

  // ── Derived counts ─────────────────────────────────────────────────────────
  const counts = useMemo(() => ({
    all:    alerts.length,
    unread: alerts.filter(a => !a.read).length,
    high:   alerts.filter(a => a.severity === "high").length,
    medium: alerts.filter(a => a.severity === "medium").length,
    low:    alerts.filter(a => a.severity === "low").length,
  }), [alerts]);

  // ── Filtered alerts ────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    return alerts.filter(a => {
      const readMatch = filter === "all" || (filter === "unread" ? !a.read : a.read);
      const sevMatch  = severityFilter === "all" || a.severity === severityFilter;
      return readMatch && sevMatch;
    });
  }, [alerts, filter, severityFilter]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const markRead = useCallback((id: string) => {
    setAlerts(prev => prev.map(a => {
      if (a.id !== id) return a;
      if (a.backendId) void acknowledgeBackendAlert(a.backendId).catch(() => {});
      return { ...a, read: true };
    }));
  }, []);

  const markAllRead = useCallback(() => {
    void acknowledgeAllBackendAlerts().catch(() => {});
    setAlerts(prev => prev.map(a => ({ ...a, read: true })));
  }, []);

  const dismiss = useCallback((id: string) => {
    setAlerts(prev => {
      const alert = prev.find(a => a.id === id);
      if (alert?.backendId) void deleteBackendAlert(alert.backendId).catch(() => {});
      return prev.filter(a => a.id !== id);
    });
  }, []);

  const dismissAll = useCallback(() => {
    setAlerts(prev => {
      prev.forEach(a => {
        if (a.backendId) void deleteBackendAlert(a.backendId).catch(() => {});
      });
      return [];
    });
  }, []);

  const toggleRule = (id: string) => {
    const next = rules.map(r => r.id === id ? { ...r, enabled: !r.enabled } : r);
    setRules(next);
    rulesRef.current = next;
    setSynced(RULES_KEY, JSON.stringify(Object.fromEntries(next.map((r) => [r.id, r.enabled]))));
    void fetchAndGenerate(); // hide (or bring back) that kind of alert right away
  };

  // ── Loading / Auth ─────────────────────────────────────────────────────────
  if (isCheckingAuth || !isAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-primary-500 animate-spin" />
      </div>
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <PageContent className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
      <div className="space-y-6">

        <PageHeader
          
          title="Financial Alerts"
          
          description={
            loading
              ? "Analysing your transactions..."
              : counts.unread > 0
                ? `${counts.unread} unread alert${counts.unread !== 1 ? "s" : ""} · Updated ${lastUpdated ? timeAgo(lastUpdated) : "—"}`
                : `All caught up! 🎉 · Updated ${lastUpdated ? timeAgo(lastUpdated) : "—"}`
          }
          actions={
            <div className="flex items-center gap-3">
              <Button
                onClick={() => void fetchAndGenerate()}
                disabled={loading}
                variant="secondary"
                size="sm"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              <Button
                onClick={() => setShowRules(r => !r)}
                variant={showRules ? "primary" : "secondary"}
                size="sm"
              >
                <Settings className="w-4 h-4" />
                Alert Rules
              </Button>
            </div>
          }
        />

        {/* ── Severity Summary Cards ───────────────────────────────────────── */}
        <div className="grid grid-cols-3 gap-3">
          {(["high", "medium", "low"] as Severity[]).map(sev => {
            const cfg = SEVERITY_CONFIG[sev];
            const count = counts[sev];
            return (
              <button key={sev}
                onClick={() => setSeverityFilter(severityFilter === sev ? "all" : sev)}
                className={`rounded-3xl border p-4 text-left transition-all ${
                  severityFilter === sev
                    ? `${cfg.bg} ${cfg.border} ring-2 ring-offset-1 ${
                        sev === "high" ? "ring-red-400" : sev === "medium" ? "ring-amber-400" : "ring-blue-400"
                      }`
                    : "bg-white dark:bg-gray-800 border-gray-100 dark:border-gray-700 hover:border-gray-200 dark:hover:border-gray-600"
                }`}>
                <div className="flex items-center justify-between mb-2">
                  <div className={`w-2.5 h-2.5 rounded-full ${cfg.dot}`} />
                  {severityFilter === sev && (
                    <div className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${cfg.badgeBg} ${cfg.badgeText}`}>
                      Filtered
                    </div>
                  )}
                </div>
                <p className={`text-2xl font-extrabold ${count > 0 ? cfg.text : "text-gray-300 dark:text-gray-600"}`}>{count}</p>
                <p className="text-xs font-semibold text-gray-400 dark:text-gray-500 mt-0.5">{cfg.label} Severity</p>
              </button>
            );
          })}
        </div>

        {/* ── Alert Rules Panel ────────────────────────────────────────────── */}
        {showRules && (
          <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
            <div className="h-1 w-full bg-gradient-to-r from-indigo-500 to-violet-500" />
            <div className="p-6">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">Alert Rules</h3>
                  <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">Toggle which patterns generate alerts</p>
                </div>
                <button aria-label="Close" onClick={() => setShowRules(false)}
                  className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700 transition">
                  <X className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                </button>
              </div>
              <div className="space-y-3">
                {rules.map(rule => (
                  <div key={rule.id}
                    className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 dark:bg-gray-700/50 rounded-2xl">
                    <div>
                      <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{rule.name}</p>
                      <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">{rule.description}
                        {rule.id === "large_txn" ? (
                          <span className="text-indigo-500 ml-1">(threshold: {fmt(largeThreshold)}, set in Settings → Notifications)</span>
                        ) : rule.threshold ? (
                          <span className="text-indigo-500 ml-1">
                            (threshold: {rule.id === "category" || rule.id === "spike" ? `${rule.threshold}%` : `${rule.threshold}x`})
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <button aria-label={rule.name} onClick={() => toggleRule(rule.id)}
                      className={`relative inline-flex w-11 h-6 rounded-full transition-colors flex-shrink-0 ${
                        rule.enabled ? "bg-indigo-600" : "bg-gray-200 dark:bg-gray-600"
                      }`}>
                      <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        rule.enabled ? "translate-x-5" : "translate-x-0"
                      }`} />
                    </button>
                  </div>
                ))}
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-4 text-center">
                Changes apply right away and are saved to your account.
              </p>
            </div>
          </div>
        )}

        {/* ── Filter Bar ───────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-1 bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-1">
            {(["all", "unread", "read"] as const).map(f => (
              <button key={f}
                onClick={() => setFilter(f)}
                className={`px-4 py-2 rounded-xl text-sm font-semibold capitalize transition-all ${
                  filter === f ? "bg-indigo-600 text-white shadow-sm" : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700/50"
                }`}>
                {f}
                {f === "unread" && counts.unread > 0 && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    filter === "unread" ? "bg-white/20 text-white" : "bg-red-100 text-red-600"
                  }`}>{counts.unread}</span>
                )}
              </button>
            ))}
          </div>

          {alerts.length > 0 && (
            <div className="flex items-center gap-2">
              {counts.unread > 0 && (
                <button onClick={markAllRead}
                  className="inline-flex items-center gap-1.5 py-2 sm:py-0 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition">
                  <Check className="w-3.5 h-3.5" /> Mark all read
                </button>
              )}
              <button onClick={dismissAll}
                className="inline-flex items-center gap-1.5 py-2 sm:py-0 text-xs font-semibold text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 transition">
                <Trash2 className="w-3.5 h-3.5" /> Clear all
              </button>
            </div>
          )}
        </div>

        {/* ── Alert List ───────────────────────────────────────────────────── */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <div className="w-12 h-12 border-4 border-indigo-200 border-t-indigo-500 rounded-full animate-spin" />
            <p className="text-sm text-gray-400 dark:text-gray-500 font-semibold">Analysing transactions…</p>
          </div>
        ) : error ? (
          <Alert variant="error" title="Failed to load alerts">
            <Button onClick={() => void fetchAndGenerate()} variant="danger" size="sm">
              Try Again
            </Button>
          </Alert>
        ) : transactions.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm p-12 text-center">
            <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center mx-auto mb-4">
              <BellOff className="w-8 h-8 text-indigo-300 dark:text-indigo-400" />
            </div>
            <h3 className="text-base font-bold text-gray-700 dark:text-gray-200 mb-1">No Transactions Found</h3>
            <p className="text-sm text-gray-400 dark:text-gray-500">Add transactions first — alerts are generated automatically from your spending data.</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm p-12 text-center">
            <div className="w-16 h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8 text-emerald-400" />
            </div>
            <h3 className="text-base font-bold text-gray-700 dark:text-gray-200 mb-1">
              {filter === "unread" ? "No unread alerts" : filter === "read" ? "No read alerts" : "No alerts"}
            </h3>
            <p className="text-sm text-gray-400 dark:text-gray-500">
              {severityFilter !== "all"
                ? `No ${severityFilter} severity alerts match your filter.`
                : "You're all caught up! 🎉"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map(alert => {
              const cfg = SEVERITY_CONFIG[alert.severity];
              const Icon = alert.icon;
              return (
                <div key={alert.id}
                  className={`group relative bg-white dark:bg-gray-800 rounded-3xl border shadow-sm overflow-hidden transition-all hover:shadow-md ${
                    !alert.read ? `border-l-4 ${
                      alert.severity === "high" ? "border-l-red-400 border-gray-100 dark:border-gray-700"
                      : alert.severity === "medium" ? "border-l-amber-400 border-gray-100 dark:border-gray-700"
                      : "border-l-blue-400 border-gray-100 dark:border-gray-700"
                    }` : "border-gray-100 dark:border-gray-700"
                  }`}>
                  <div className="p-5">
                    <div className="flex items-start gap-4">
                      {/* Icon */}
                      <div className={`w-10 h-10 rounded-2xl flex items-center justify-center flex-shrink-0 ${cfg.bg}`}>
                        <Icon className={`w-5 h-5 ${cfg.text}`} />
                      </div>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className={`text-sm font-bold ${alert.read ? "text-gray-600 dark:text-gray-400" : "text-gray-900 dark:text-gray-100"}`}>
                              {alert.title}
                            </h4>
                            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${cfg.badgeBg} ${cfg.badgeText}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                              {cfg.label}
                            </span>
                            {!alert.read && (
                              <span className="w-2 h-2 rounded-full bg-indigo-500 flex-shrink-0 mt-0.5" />
                            )}
                          </div>

                          {/* Actions */}
                          <div className="flex items-center gap-1 flex-shrink-0 transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                            {!alert.read && (
                              <button onClick={() => markRead(alert.id)}
                                title="Mark as read"
                                className="p-2.5 sm:p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition">
                                <Check className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                              </button>
                            )}
                            <button onClick={() => dismiss(alert.id)}
                              title="Dismiss"
                              className="p-2.5 sm:p-1.5 rounded-lg hover:bg-red-50 transition">
                              <X className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500 hover:text-red-400" />
                            </button>
                          </div>
                        </div>

                        <p className={`text-sm mt-1 ${alert.read ? "text-gray-400 dark:text-gray-500" : "text-gray-600 dark:text-gray-300"}`}>
                          {alert.message}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mt-3">
                          <div className="flex items-center gap-3 flex-wrap">
                            {!!alert.amount && (
                              <span className={`text-xs font-bold ${cfg.text}`}>
                                {fmt(alert.amount)}
                              </span>
                            )}
                            {alert.category && (
                              <span className="text-xs text-gray-400 dark:text-gray-500 bg-slate-100 dark:bg-gray-700 px-2 py-0.5 rounded-full">
                                {alert.category}
                              </span>
                            )}
                            <span className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
                              <Clock className="w-3 h-3" />
                              {timeAgo(alert.createdAt)}
                            </span>
                          </div>

                          {alert.actionLabel && (
                            <button
                              onClick={() => { markRead(alert.id); router.push(alertLink(alert)); }}
                              className={`-my-2 inline-flex flex-shrink-0 items-center gap-1 py-2 text-xs font-bold transition ${cfg.text} hover:opacity-80`}>
                              {alert.actionLabel}
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ── Summary Footer ───────────────────────────────────────────────── */}
        {!loading && transactions.length > 0 && alerts.length > 0 && (
          <div className="bg-white dark:bg-gray-800 rounded-3xl border border-indigo-100 dark:border-indigo-800/40 shadow-sm overflow-hidden">
            <div className="h-1 w-full" style={{ background: "linear-gradient(to right,#6366f1,#8b5cf6,#a855f7)" }} />
            <div className="p-5 flex items-start gap-4">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center flex-shrink-0">
                <Sparkles className="w-5 h-5 text-indigo-500 dark:text-indigo-400" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-1">Alert Summary</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  Generated <strong>{alerts.length} alerts</strong> from{" "}
                  <strong>{transactions.length} transactions</strong>.{" "}
                  {counts.high > 0 && (
                    <span className="text-red-600 dark:text-red-400 font-semibold">{counts.high} high-severity item{counts.high !== 1 ? "s" : ""} need your attention. </span>
                  )}
                  Alerts are recalculated each time you refresh.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageContent>
  );
}