import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  ChevronRight,
  CreditCard,
  FileImage,
  Inbox,
  Info,
  Layers,
  Megaphone,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  UploadCloud,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { SpendingBarChart, TrendAreaChart } from './Charts';
import { CampaignThumbnail } from './CampaignThumbnail';
import { useAuth } from '../lib/authContext';
import {
  computeMonthlyLedger,
  computeWebsiteSalesMetrics,
  formatMonthLabel,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
  resolveCampaignResultMetric,
  sortCampaignsByPriority,
} from '../lib/accountFilters';
import {
  formatBdt,
  formatCompact,
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
  formatScheduleDateTime,
} from '../lib/format';
import {
  formatFirestoreActionError,
  syncAccountCampaignsToFirestore,
  syncAllMetaAccountsFromToken,
} from '../services/firestoreService';
import type {
  AdAccount,
  Campaign,
  Client,
  ClientRequest,
  DollarPurchase,
  FacebookPage,
  SpendingHistory,
  WorkspacePricing,
} from '../types';

export type AdminSection =
  | 'dashboard'
  | 'accounts'
  | 'personal'
  | 'campaigns'
  | 'employees_payment'
  | 'requests'
  | 'profit'
  | 'clients'
  | 'users'
  | 'activity';

interface AdminDashboardProps {
  accounts: AdAccount[];
  allAccounts: AdAccount[];
  campaigns: Campaign[];
  clients: Client[];
  pages: FacebookPage[];
  history: SpendingHistory[];
  pricing: WorkspacePricing | null;
  dollarPurchases: DollarPurchase[];
  clientRequests?: ClientRequest[];
  searchQuery: string;
  onNavigate: (section: AdminSection, opts?: { accountId?: string; pageId?: string }) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  accounts,
  allAccounts,
  campaigns,
  clients,
  pages,
  history,
  pricing,
  dollarPurchases,
  clientRequests = [],
  searchQuery,
  onNavigate,
}) => {
  const { user, teamUser, can, isStrictAdmin } = useAuth();
  const canOpenAccounts = can('viewAdAccounts') || can('manageAdAccounts');
  const canOpenCampaigns = can('viewCampaigns') || can('manageCampaigns');
  const canOpenProfit = isStrictAdmin;
  const canViewProfit = isStrictAdmin;
  const canManageAccounts = can('manageAdAccounts');
  const canManageCampaigns = can('manageCampaigns');

  const [pullingMeta, setPullingMeta] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [pullSuccess, setPullSuccess] = useState<string | null>(null);

  const isOwnerAccount = user?.email?.trim().toLowerCase() === 'hridoy.az789@gmail.com';
  const rawDisplayName = isOwnerAccount
    ? 'Al Zobayer Hridoy'
    : teamUser?.displayName?.trim() ||
      user?.displayName?.trim() ||
      (user?.email ? user.email.split('@')[0] : 'Admin');
  const greetingName = rawDisplayName;
  const cardHolderName = rawDisplayName.toUpperCase();

  const handlePullAllMetaData = async () => {
    setPullingMeta(true);
    setPullError(null);
    setPullSuccess(null);
    try {
      let totalAccounts = 0;
      let importedAccounts = 0;
      let updatedAccounts = 0;
      let removedAccounts = 0;

      if (canManageAccounts) {
        const accRes = await syncAllMetaAccountsFromToken(allAccounts);
        totalAccounts = accRes.totalFound;
        importedAccounts = accRes.importedCount;
        updatedAccounts = accRes.updatedCount;
        removedAccounts = accRes.removedCount;
      }

      let syncedCampaigns = 0;
      let syncedPages = 0;
      const syncWarnings: string[] = [];

      if (canManageCampaigns) {
        try {
          const cmpRes = await syncAccountCampaignsToFirestore({
            adAccountId: KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
            existingPages: pages,
            existingCampaigns: campaigns,
            pricing,
          });
          syncedCampaigns += cmpRes.campaignsCount;
          syncedPages += cmpRes.pagesCount;
        } catch (cmpErr: any) {
          syncWarnings.push(
            `${KHUZAMA_CAMPAIGN_ACCOUNT_NAME}: ${formatFirestoreActionError(cmpErr, 'skipped')}`
          );
        }
      }

      if (syncWarnings.length > 0) {
        setPullError(syncWarnings.join(' | '));
      }

      if (totalAccounts > 0 || syncedCampaigns > 0 || syncWarnings.length === 0) {
        setPullSuccess(
          `Synced ${totalAccounts} selected Meta Ad Account(s) (${importedAccounts} new, ${updatedAccounts} updated${
            removedAccounts > 0 ? `, ${removedAccounts} removed` : ''
          })` +
            (canManageCampaigns && syncWarnings.length === 0
              ? ` and ${syncedCampaigns} ${KHUZAMA_CAMPAIGN_ACCOUNT_NAME} (${KHUZAMA_CAMPAIGN_ACCOUNT_ID}) campaign(s) across ${syncedPages} Facebook Page(s).`
              : '.')
        );
      }
    } catch (err: any) {
      setPullError(formatFirestoreActionError(err, 'Failed to pull data from Meta Marketing API.'));
    } finally {
      setPullingMeta(false);
    }
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredAccounts = q
    ? accounts.filter(
        (a) =>
          a.accountName.toLowerCase().includes(q) ||
          a.clientName.toLowerCase().includes(q) ||
          a.metaAccountId.toLowerCase().includes(q)
      )
    : accounts;

  const filteredCampaigns = q
    ? campaigns.filter(
        (c) =>
          c.campaignName.toLowerCase().includes(q) ||
          c.pageName.toLowerCase().includes(q) ||
          (c.metaCampaignId || '').toLowerCase().includes(q)
      )
    : campaigns;

  // Ad Account Service metrics (agency accounts only; personal accounts excluded)
  const totalAdAccounts = accounts.length;
  const activeAccounts = accounts.filter((a) => a.status === 'Active').length;
  const underReviewAccounts = accounts.filter((a) => a.status === 'In Review').length;
  const zeroBudgetAccounts = accounts.filter((a) => a.remainingLimit <= 0.01 && a.status === 'Active').length;
  const personalCount = allAccounts.filter((a) => Boolean(a.isPersonalClient)).length;
  const totalRemainingLimit = accounts.reduce((sum, a) => sum + Math.max(0, a.remainingLimit), 0);
  const totalAllocatedBudget = accounts.reduce((sum, a) => sum + a.spendingLimit, 0);
  const lifetimeAccountSpend = accounts.reduce((sum, a) => sum + a.amountSpent, 0);
  const totalSpendingToday = accounts.reduce((sum, a) => sum + (a.spentToday || 0), 0);
  const totalSpendingThisMonth = accounts.reduce((sum, a) => sum + (a.spentThisMonth || 0), 0);
  const totalOutstandingBalance = accounts.reduce((sum, a) => sum + Number(a.outstandingBalance || 0), 0);

  // Ad Campaign Service metrics
  const totalClients = clients.length;
  const totalPages = pages.length;
  const activeCampaignsCount = campaigns.filter((c) => c.status === 'Active').length;
  const totalCampaignSpending = campaigns.reduce((sum, c) => sum + c.amountSpent, 0);
  const totalCampaignResults = campaigns.reduce((sum, c) => sum + c.results, 0);

  // Monthly spending graph data
  const monthlyBarMap = new Map<string, { spent: number; limit: number }>();
  for (const c of campaigns) {
    if (c.dailySeries && c.dailySeries.length > 0) {
      for (const pt of c.dailySeries) {
        const label = pt.date.slice(0, 7);
        const cur = monthlyBarMap.get(label) || { spent: 0, limit: 0 };
        cur.spent += pt.spend;
        monthlyBarMap.set(label, cur);
      }
    }
  }

  let monthlyChartData = Array.from(monthlyBarMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-6)
    .map(([ym, vals]) => ({
      label: new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      primary: Number(vals.spent.toFixed(2)),
    }));

  if (monthlyChartData.length === 0 && accounts.length > 0) {
    monthlyChartData = accounts.slice(0, 6).map((a) => ({
      label: a.accountName,
      primary: a.spentThisMonth || a.amountSpent,
    }));
  }

  const historyTrendData = [...history]
    .reverse()
    .slice(-10)
    .map((h) => ({
      label: new Date(h.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      primary: h.newLimit,
      secondary: Math.abs(h.deltaAmount),
    }));

  const recentTransactions = history.slice(0, 5);
  const recentlyUpdatedAccounts = filteredAccounts.slice(0, 5);
  const recentlyActiveCampaigns = sortCampaignsByPriority(filteredCampaigns).slice(0, 8);

  // Monthly Profit Calculations (BDT — strictly admin-only, personal accounts excluded)
  const currentMonthKey = getCurrentMonthKey();
  const currentMonthLabel = formatMonthLabel(currentMonthKey);
  const monthlyLedger = canViewProfit
    ? computeMonthlyLedger({
        monthKey: currentMonthKey,
        dollarPurchases,
        accounts,
        campaigns,
        pages,
        clients,
      })
    : null;
  const accSpentUsd = monthlyLedger?.accountSpendUsd ?? 0;
  const accBuyingCostBdt = monthlyLedger?.accountCostBdt ?? 0;
  const accSalesRevenueBdt = monthlyLedger?.accountSalesBdt ?? 0;
  const accProfitBdt = monthlyLedger?.accountProfitBdt ?? 0;

  const cmpSpentUsd = monthlyLedger?.campaignSpendUsd ?? 0;
  const cmpBuyingCostBdt = monthlyLedger?.campaignCostBdt ?? 0;
  const cmpSalesRevenueBdt = monthlyLedger?.campaignSalesBdt ?? 0;
  const cmpProfitBdt = monthlyLedger?.campaignProfitBdt ?? 0;

  const totalProfitBdt = monthlyLedger?.totalProfitBdt ?? 0;
  const totalSalesRevenueBdt = monthlyLedger?.totalSalesBdt ?? 0;
  const profitMarginPct = totalSalesRevenueBdt > 0 ? (totalProfitBdt / totalSalesRevenueBdt) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Greeting & Primary Action Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
            Welcome back, {greetingName}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Your ad spend, account limits, and campaign performance at a glance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {(canManageAccounts || canManageCampaigns) && (
            <button
              type="button"
              onClick={handlePullAllMetaData}
              disabled={pullingMeta}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] px-4 py-2.5 text-xs font-semibold text-white shadow-xs disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${pullingMeta ? 'animate-spin' : ''}`} />
              {pullingMeta ? 'Pulling Meta Data…' : 'Sync Meta Data'}
            </button>
          )}
          {canOpenAccounts && (
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <UploadCloud className="h-3.5 w-3.5 text-[#1668C4] dark:text-blue-400" />
              Manage Accounts
            </button>
          )}
        </div>
      </div>

      {/* Alerts */}
      {pullError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span className="break-words">{pullError}</span>
          </div>
          <button type="button" onClick={() => setPullError(null)} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {pullSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span className="break-words">{pullSuccess}</span>
          <button type="button" onClick={() => setPullSuccess(null)} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Pending Client Requests (Campaign & Top-Up) Highlight Card */}
      {(() => {
        const pendingRequests = clientRequests.filter(
          (r) => r.status === 'Pending' || r.status === 'In Progress'
        );
        if (pendingRequests.length === 0) return null;
        return (
          <section className="rounded-2xl border border-amber-300/80 dark:border-amber-500/35 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                  <Inbox className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Pending Client Requests ({pendingRequests.length})
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    নতুন Campaign Request বা Top-Up পেমেন্ট প্রুফ রিভিউয়ের জন্য অপেক্ষা করছে
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('requests')}
                className="inline-flex items-center gap-1 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] px-3.5 py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                সবগুলো দেখুন
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-1">
              {pendingRequests.slice(0, 4).map((req) => {
                const isTopUp = req.requestType === 'topup_request';
                return (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => onNavigate('requests')}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-xl transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          isTopUp
                            ? 'bg-[#E6F1FC] dark:bg-sky-500/15 text-[#1668C4] dark:text-sky-300'
                            : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                        }`}
                      >
                        {isTopUp ? <Wallet className="h-4 w-4" /> : <Megaphone className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                          <span className="truncate">{req.targetName}</span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            · {isTopUp ? 'Top-Up' : 'Campaign Request'}
                          </span>
                          {typeof req.requestedAmount === 'number' && (
                            <span className="font-mono text-xs font-bold text-[#1668C4] dark:text-sky-300 tabular-nums">
                              · {req.amountCurrency === 'USD' ? '$' : '৳'}
                              {req.requestedAmount.toLocaleString()}
                            </span>
                          )}
                          {req.hasPaymentProof && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              · <FileImage className="h-3 w-3" /> Proof
                            </span>
                          )}
                        </div>
                        {req.note && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xl">
                            {req.note}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0 hidden sm:inline">
                      {formatDateTime(req.createdAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Signature 2-Column Hero: Agency Virtual Spend Card + Portfolio Position */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Matte-Black Payoneer / Mastercard Style Virtual Card */}
        <div className="xl:col-span-6 relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#23262b] via-[#15171b] to-[#0c0d10] border border-white/10 p-6 sm:p-7 text-white surface-card flex flex-col justify-between min-h-[268px] shadow-xl">
          {/* Subtle top-right metallic sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-48 w-48 rounded-full bg-white/[0.08] blur-2xl"
          />

          {/* Geometric triangle mosaic (inspired by matte-black Payoneer Mastercard) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 600 340"
            className="pointer-events-none absolute inset-0 h-full w-full"
            fill="none"
            preserveAspectRatio="xMidYMid slice"
          >
            {/* Subtle graphite triangles across upper-right */}
            <polygon points="295,68 355,68 325,120" fill="rgba(255,255,255,0.045)" />
            <polygon points="355,68 415,68 385,120" stroke="rgba(255,255,255,0.07)" strokeWidth="1.5" />
            <polygon points="325,120 385,120 355,172" stroke="rgba(255,255,255,0.06)" strokeWidth="1.5" />
            <polygon points="385,120 445,120 415,172" fill="rgba(255,255,255,0.035)" />
            <polygon points="415,68 475,68 445,120" fill="rgba(255,255,255,0.05)" />
            <polygon points="475,68 535,68 505,120" stroke="rgba(255,255,255,0.065)" strokeWidth="1.5" />
            <polygon points="445,120 505,120 475,172" fill="rgba(255,255,255,0.03)" />
            <polygon points="265,120 325,120 295,172" stroke="rgba(255,255,255,0.055)" strokeWidth="1.5" />
            <polygon points="505,120 565,120 535,172" fill="rgba(255,255,255,0.045)" />

            {/* Top-right vibrant lime outline + amber-gold bowtie accent triangles */}
            <polygon points="484,48 518,32 518,64" stroke="#9CE04B" strokeWidth="2.4" strokeLinejoin="round" />
            <polygon points="518,48 552,32 552,64" fill="#FBBF24" />

            {/* Bottom-left subtle graphite + crimson & cobalt accent triangles */}
            <polygon points="-8,212 38,242 -8,272" stroke="rgba(255,255,255,0.08)" strokeWidth="1.4" />
            <polygon points="20,256 62,232 62,280" fill="#EF2B2D" opacity="0.9" />
            <polygon points="62,280 96,264 96,304" fill="#1D6CE0" opacity="0.72" />
          </svg>

          {/* Top Row: Stylized Brand Wordmark + Active Status */}
          <div className="relative flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="relative flex items-center">
                <svg viewBox="0 0 28 28" className="h-6 w-6 mr-1.5 shrink-0" fill="none">
                  <path
                    d="M5 20.5C9.5 17 15.5 10 23.5 6.5"
                    stroke="url(#kmCardSweep)"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M6 9.5L13 18.5L22 7.5"
                    stroke="#FFFFFF"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <defs>
                    <linearGradient id="kmCardSweep" x1="5" y1="20" x2="23" y2="6" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#FF3D00" />
                      <stop offset="1" stopColor="#FF9E00" />
                    </linearGradient>
                  </defs>
                </svg>
                <span className="text-[17px] sm:text-lg font-extrabold italic tracking-wide uppercase font-display text-white">
                  KHUZAMA<span className="text-[#FF6B1A] not-italic ml-1">MEDIA</span>
                </span>
              </div>
            </div>

            <span className="text-[11px] font-medium text-neutral-300 tracking-wide uppercase pr-14 sm:pr-20">
              {activeAccounts} ACTIVE
            </span>
          </div>

          {/* Middle Row: Gold EMV Chip + Contactless + Embossed Balance & Number */}
          <div className="relative my-5 space-y-3.5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {/* Realistic metallic gold EMV smart chip */}
                <div className="h-9 w-12 rounded-lg bg-gradient-to-br from-[#F9E79F] via-[#E5BE52] to-[#B78B28] border border-[#FFF5C0]/60 shadow-inner relative overflow-hidden shrink-0">
                  <div className="absolute inset-x-0 top-[33%] h-px bg-[#6E4F0E]/45" />
                  <div className="absolute inset-x-0 top-[66%] h-px bg-[#6E4F0E]/45" />
                  <div className="absolute inset-y-0 left-[32%] w-px bg-[#6E4F0E]/45" />
                  <div className="absolute inset-y-0 right-[32%] w-px bg-[#6E4F0E]/45" />
                  <div className="absolute left-[32%] right-[32%] top-[28%] bottom-[28%] rounded-[2px] border border-[#6E4F0E]/40 bg-[#E6C25A]/50" />
                </div>
                <Wifi className="h-4 w-4 rotate-90 text-neutral-400" />
              </div>

              <div className="text-right">
                <p className="text-[10px] font-medium tracking-[0.14em] uppercase text-neutral-400">
                  AVAILABLE BALANCE
                </p>
                <p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white tabular-nums font-display">
                  {formatCurrency(totalRemainingLimit)}
                </p>
              </div>
            </div>

            {/* Embossed-style card number & spend summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 min-w-0">
              <p className="font-mono text-sm sm:text-[15px] tracking-[0.14em] sm:tracking-[0.22em] text-neutral-200/90 tabular-nums select-none">
                5412 &nbsp;•••• &nbsp;•••• &nbsp;0645
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-neutral-400 tabular-nums">
                <span>CAP {formatCurrency(totalAllocatedBudget)}</span>
                <span aria-hidden="true">·</span>
                <span>SPENT {formatCurrency(lifetimeAccountSpend)}</span>
              </div>
            </div>
          </div>

          {/* Bottom Row: Uppercase Cardholder Name + Mastercard Interlocking Circles */}
          <div className="relative flex items-end justify-between gap-4 pt-1">
            <div className="min-w-0 pl-2">
              <p className="text-sm sm:text-base font-bold uppercase tracking-[0.12em] text-white truncate font-display drop-shadow-xs">
                {cardHolderName}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-neutral-300/90">
                USD CURRENCY
              </p>
            </div>

            {/* Iconic Mastercard-style dual interlocking circles */}
            <div className="flex flex-col items-center shrink-0 select-none">
              <svg viewBox="0 0 64 40" className="h-9 w-14" aria-hidden="true">
                <circle cx="24" cy="20" r="16" fill="#EB001B" />
                <circle cx="40" cy="20" r="16" fill="#F79E1B" />
                <path
                  d="M32 7.36A15.96 15.96 0 0 0 26 20c0 5.15 2.43 9.73 6 12.64A15.96 15.96 0 0 0 38 20c0-5.15-2.43-9.73-6-12.64Z"
                  fill="#FF5F00"
                />
              </svg>
              <span className="-mt-0.5 text-[10px] font-semibold tracking-wide text-neutral-200 lowercase">
                mastercard
              </span>
            </div>
          </div>
        </div>

        {/* Right: Portfolio Position Breakdown Card */}
        <div className="xl:col-span-6 rounded-3xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 sm:p-7 surface-card flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Portfolio position
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Total spending cap across agency accounts
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-500/15 text-[#1668C4] dark:text-blue-400">
                  <Wallet className="h-4 w-4" />
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Layers className="h-4 w-4" />
                </span>
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <TrendingUp className="h-4 w-4" />
                </span>
              </div>
            </div>

            <div className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums font-display">
              {formatCurrency(totalAllocatedBudget)}
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-600 dark:text-slate-400">Remaining budget (Baki)</span>
                <span className="font-semibold text-[#1668C4] dark:text-blue-400 tabular-nums font-mono">
                  {formatCurrency(totalRemainingLimit)}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-600 dark:text-slate-400">Lifetime spent</span>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(lifetimeAccountSpend)}
                </span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-600 dark:text-slate-400">Meta billing due</span>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(totalOutstandingBalance)}
                </span>
              </div>
              {canViewProfit && (
                <div className="flex items-center justify-between py-2">
                  <span className="text-slate-600 dark:text-slate-400">
                    {currentMonthLabel} net profit
                  </span>
                  <span
                    className={`font-semibold tabular-nums font-mono ${
                      totalProfitBdt >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatBdt(totalProfitBdt)}
                  </span>
                </div>
              )}
            </div>
          </div>

          {underReviewAccounts > 0 ? (
            <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/70 dark:border-amber-900/50 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
              <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                Meta is currently reviewing <strong>{underReviewAccounts}</strong> ad account
                {underReviewAccounts === 1 ? '' : 's'}. Review status updates on your next Meta sync.
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
              <span>
                {personalCount > 0
                  ? `${personalCount} personal client account${personalCount === 1 ? '' : 's'} tracked separately${canViewProfit ? ' (excluded from profit)' : ''}.`
                  : 'All agency ad accounts are ready. No accounts pending review.'}
              </span>
              {personalCount > 0 && canOpenAccounts && (
                <button
                  type="button"
                  onClick={() => onNavigate('personal')}
                  className="font-semibold text-[#1668C4] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 4-Column Airy KPI Strip */}
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">Spent today</span>
            <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display truncate">
            {formatCurrency(totalSpendingToday)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            Month {formatCurrency(totalSpendingThisMonth)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Working balance
            </span>
            <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Wallet className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-xl sm:text-2xl font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-display truncate">
            {formatCurrency(totalRemainingLimit)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            Left across {totalAdAccounts} agency account{totalAdAccounts === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Ad accounts
            </span>
            <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Layers className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
            {formatNumber(totalAdAccounts)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {activeAccounts} active · {zeroBudgetAccounts} low cap
            {underReviewAccounts > 0 ? ` · ${underReviewAccounts} review` : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Active campaigns
            </span>
            <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Activity className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
            {formatNumber(activeCampaignsCount)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {totalPages} Facebook pages · {formatCompact(totalCampaignResults)} results
          </p>
        </div>
      </section>

      {/* Main Service Overview Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 surface-card flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-500/15 text-[#1668C4] dark:text-blue-400">
                  <CreditCard className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Ad Account Service
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Client ad accounts, allocations &amp; pullbacks
                  </p>
                </div>
              </div>
              {canOpenAccounts && (
                <button
                  type="button"
                  onClick={() => onNavigate('accounts')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open accounts
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-4 border-t border-slate-100 dark:border-slate-800 pt-4">
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Total accounts</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {totalAdAccounts}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Active</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {activeAccounts}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Under review</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  {underReviewAccounts}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 surface-card flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Ad Campaign Service
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Facebook Page campaign analytics &amp; client links
                  </p>
                </div>
              </div>
              {canOpenCampaigns && (
                <button
                  type="button"
                  onClick={() => onNavigate('campaigns')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open campaigns
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-4 border-t border-slate-100 dark:border-slate-800 pt-4">
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Clients</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {totalClients}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Campaign spend</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-[#1668C4] dark:text-blue-400 tabular-nums truncate">
                  {formatCurrency(totalCampaignSpending)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">Total results</div>
                <div className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white tabular-nums truncate">
                  {formatCompact(totalCampaignResults)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Monthly Profit Snapshot (strictly admin-only) */}
      {canViewProfit && monthlyLedger && (
      <section className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 surface-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {currentMonthLabel} profit summary (BDT)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Net profit ({profitMarginPct.toFixed(1)}% margin):{' '}
              <strong
                className={`font-mono ${
                  totalProfitBdt >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatBdt(totalProfitBdt)}
              </strong>{' '}
              · Avg buy:{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">
                {monthlyLedger.weightedBuyingRateBdt > 0
                  ? `৳${monthlyLedger.weightedBuyingRateBdt.toFixed(2)}/$`
                  : 'Not logged'}
              </strong>{' '}
              · Bought: {formatCurrency(monthlyLedger.totalPurchasedUsd)}
            </p>
          </div>
          {canOpenProfit && (
            <button
              type="button"
              onClick={() => onNavigate('profit')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              Dollar log &amp; profit
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800 pt-4">
          <div className="pb-4 lg:pb-0 lg:pr-6 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Ad Account Clients ({currentMonthLabel})
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Spend</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(accSpentUsd)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Cost</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatBdt(accBuyingCostBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Client bill</div>
                <div className="mt-0.5 text-sm font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-mono">
                  {formatBdt(accSalesRevenueBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Profit</div>
                <div
                  className={`mt-0.5 text-sm font-bold tabular-nums font-mono ${
                    accProfitBdt >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatBdt(accProfitBdt)}
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 lg:pt-0 lg:pl-6 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Ad Campaign Clients ({KHUZAMA_CAMPAIGN_ACCOUNT_NAME})
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Spend</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(cmpSpentUsd)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Cost</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatBdt(cmpBuyingCostBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Client bill</div>
                <div className="mt-0.5 text-sm font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-mono">
                  {formatBdt(cmpSalesRevenueBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Profit</div>
                <div
                  className={`mt-0.5 text-sm font-bold tabular-nums font-mono ${
                    cmpProfitBdt >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatBdt(cmpProfitBdt)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 surface-card">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Monthly spending</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Spend distribution across recent periods and accounts
              </p>
            </div>
            <TrendingUp className="h-4 w-4 text-[#1668C4] dark:text-blue-400" />
          </div>
          <SpendingBarChart data={monthlyChartData} primaryLabel="Spend" />
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 surface-card">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Spending limit history
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Recent budget allocations and pullbacks
              </p>
            </div>
            <Layers className="h-4 w-4 text-[#1668C4] dark:text-blue-400" />
          </div>
          <TrendAreaChart
            data={historyTrendData}
            primaryLabel="Updated Cap"
            secondaryLabel="Adjustment"
          />
        </div>
      </section>

      {/* Operational Lists Row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Recent Transactions */}
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card min-w-0">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent allocations</h3>
            {canOpenAccounts && (
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:underline"
              >
                View all
              </button>
            )}
          </div>
          {recentTransactions.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No spending limit transactions recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentTransactions.map((tx) => (
                <div key={tx.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {tx.accountName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {tx.updateType} · {formatDateShort(tx.createdAt)}
                    </div>
                  </div>
                  <div
                    className={`text-sm font-semibold tabular-nums font-mono whitespace-nowrap ${
                      tx.deltaAmount >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {tx.deltaAmount >= 0 ? '+' : '-'}
                    {formatCurrency(Math.abs(tx.deltaAmount))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recently Updated Ad Accounts */}
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card min-w-0">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent ad accounts</h3>
            {canOpenAccounts && (
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:underline"
              >
                Open all
              </button>
            )}
          </div>
          {recentlyUpdatedAccounts.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No ad accounts registered yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentlyUpdatedAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  disabled={!canOpenAccounts}
                  onClick={() => canOpenAccounts && onNavigate('accounts', { accountId: acc.id })}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/50 rounded-lg px-1.5 transition-colors disabled:hover:bg-transparent disabled:cursor-default"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {acc.accountName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {acc.clientName} · {acc.status}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums font-mono">
                      {formatCurrency(acc.remainingLimit)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      of {formatCurrency(acc.spendingLimit)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Full-Width Serial Campaign Feed (Matches Mobile Stacked Card View on PC & Mobile, Zero Side Scroll) */}
      <section className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-6 surface-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Campaigns ({filteredCampaigns.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live &amp; recent Khuzama Media campaigns in full-width serial order
            </p>
          </div>
          {canOpenCampaigns && (
            <button
              type="button"
              onClick={() => onNavigate('campaigns')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors"
            >
              View all campaigns
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {recentlyActiveCampaigns.length === 0 ? (
          <div className="py-10 text-center">
            <Building2 className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              No campaigns synced or created yet.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {recentlyActiveCampaigns.map((cmp) => {
              const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
              const resultMetric = resolveCampaignResultMetric(cmp);
              const sales = resultMetric.mode === 'order' ? computeWebsiteSalesMetrics(cmp) : null;
              const statusColorCls =
                cmp.status === 'Active'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : cmp.status === 'Paused'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400';

              return (
                <article
                  key={cmp.id}
                  onClick={() => canOpenCampaigns && onNavigate('campaigns', { pageId: cmp.pageId })}
                  className={`w-full rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 p-4 sm:p-5 transition-colors ${
                    canOpenCampaigns ? 'hover:border-blue-300 dark:hover:border-blue-700 cursor-pointer' : ''
                  } ${cmp.status === 'Completed' ? 'opacity-80' : ''}`}
                >
                  {/* Top Row: Thumbnail + Status/Objective + Title + Page */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <CampaignThumbnail
                        src={cmp.thumbnailUrl}
                        alt={cmp.campaignName}
                        size="md"
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold">
                          <span className={statusColorCls}>{cmp.status}</span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                            {cmp.objective}
                          </span>
                        </div>
                        <h4 className="mt-1 text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug break-words">
                          {cmp.campaignName}
                        </h4>
                        <div className="mt-0.5 text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          {cmp.pageName} · {cmp.metaCampaignId || cmp.id}
                        </div>
                      </div>
                    </div>

                    {canOpenCampaigns && (
                      <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0 mt-1" />
                    )}
                  </div>

                  {/* Core Metrics Grid (Responsive Serial Layout) */}
                  <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border-t border-slate-200/70 dark:border-slate-800 pt-3">
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Spent
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(cmp.amountSpent)}
                      </div>
                      <div className="text-[11px] font-medium font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                        Mo: {formatCurrency(monthSpend)}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                        {resultMetric.resultLabel}
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                        {formatNumber(resultMetric.resultCount)}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                        {resultMetric.costLabel}
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(resultMetric.costValue)}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Reach
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                        {formatCompact(cmp.reach)}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Impressions
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                        {formatCompact(cmp.impressions)}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                        {sales
                          ? `${formatCompact(sales.displayOutboundClicks)} outbound`
                          : `${cmp.ctr.toFixed(2)}% CTR`}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Budget
                      </div>
                      <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(cmp.budget)}
                        <span className="text-xs font-normal text-slate-400 dark:text-slate-500">
                          /{cmp.budgetType === 'daily' ? 'd' : 'tot'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Website Sales Video & Revenue Strip */}
                  {sales && (
                    <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-3 py-2.5">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          Hook Rate
                        </div>
                        <div
                          className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                            sales.hasVideoData && sales.hookRate >= 30
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : sales.hasVideoData && sales.hookRate >= 20
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {sales.hasVideoData ? `${sales.hookRate.toFixed(2)}%` : '—'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          Hold Rate
                        </div>
                        <div
                          className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                            sales.hasThruPlayData && sales.holdRate >= 25
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : sales.hasThruPlayData && sales.holdRate >= 15
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {sales.hasThruPlayData ? `${sales.holdRate.toFixed(2)}%` : '—'}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          CTR · Outbound
                        </div>
                        <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                          {sales.displayCtr.toFixed(2)}%
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatCompact(sales.displayOutboundClicks)} outbound
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          ROAS
                        </div>
                        <div
                          className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                            sales.hasRoas && sales.roas >= 2
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {sales.hasRoas ? `${sales.roas.toFixed(2)}x` : '—'}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Footer Schedule */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-slate-800 pt-2.5">
                    <span>Start: {formatScheduleDateTime(cmp.startDate)}</span>
                    <span>End: {formatScheduleDateTime(cmp.endDate, 'Ongoing')}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
