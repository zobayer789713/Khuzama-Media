import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  Calendar,
  CreditCard,
  DollarSign,
  Layers,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UploadCloud,
  Wallet,
  X,
} from 'lucide-react';
import { SpendingBarChart, TrendAreaChart } from './Charts';
import { CampaignThumbnail } from './CampaignThumbnail';
import { useAuth } from '../lib/authContext';
import {
  computeMonthlyLedger,
  computeWebsiteSalesMetrics,
  formatMonthLabel,
  getCurrentMonthKey,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
  sortCampaignsByPriority,
} from '../lib/accountFilters';
import { formatBdt, formatCompact, formatCurrency, formatDateShort, formatNumber } from '../lib/format';
import {
  formatFirestoreActionError,
  syncAccountCampaignsToFirestore,
  syncAllMetaAccountsFromToken,
} from '../services/firestoreService';
import type {
  AdAccount,
  Campaign,
  Client,
  DollarPurchase,
  FacebookPage,
  SpendingHistory,
  WorkspacePricing,
} from '../types';

export type AdminSection = 'dashboard' | 'accounts' | 'personal' | 'campaigns' | 'profit' | 'clients' | 'users' | 'activity';

interface AdminDashboardProps {
  accounts: AdAccount[];
  allAccounts: AdAccount[];
  campaigns: Campaign[];
  clients: Client[];
  pages: FacebookPage[];
  history: SpendingHistory[];
  pricing: WorkspacePricing | null;
  dollarPurchases: DollarPurchase[];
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
  searchQuery,
  onNavigate,
}) => {
  const { can } = useAuth();
  const canOpenAccounts = can('viewAdAccounts') || can('manageAdAccounts');
  const canOpenCampaigns = can('viewCampaigns') || can('manageCampaigns');
  const canOpenProfit = canOpenAccounts || canOpenCampaigns || can('viewDashboard');
  const canManageAccounts = can('manageAdAccounts');
  const canManageCampaigns = can('manageCampaigns');

  const [pullingMeta, setPullingMeta] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [pullSuccess, setPullSuccess] = useState<string | null>(null);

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

  // Ad Account Service metrics
  const totalAdAccounts = accounts.length;
  const activeAccounts = accounts.filter((a) => a.status === 'Active').length;
  const underReviewAccounts = accounts.filter((a) => a.status === 'In Review').length;
  const totalRemainingLimit = accounts.reduce((sum, a) => sum + Math.max(0, a.remainingLimit), 0);
  const totalAllocatedBudget = accounts.reduce((sum, a) => sum + a.spendingLimit, 0);
  const lifetimeAccountSpend = accounts.reduce((sum, a) => sum + a.amountSpent, 0);
  const totalSpendingToday = accounts.reduce((sum, a) => sum + (a.spentToday || 0), 0);
  const totalSpendingThisMonth = accounts.reduce((sum, a) => sum + (a.spentThisMonth || 0), 0);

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
  const recentlyActiveCampaigns = sortCampaignsByPriority(filteredCampaigns).slice(0, 6);

  // Monthly Profit Calculations from Real Dollar Purchases & Per-Client Selling Rates (BDT)
  const currentMonthKey = getCurrentMonthKey();
  const currentMonthLabel = formatMonthLabel(currentMonthKey);
  const monthlyLedger = computeMonthlyLedger({
    monthKey: currentMonthKey,
    dollarPurchases,
    accounts,
    campaigns,
    pages,
    clients,
  });
  const accSpentUsd = monthlyLedger.accountSpendUsd;
  const accBuyingCostBdt = monthlyLedger.accountCostBdt;
  const accSalesRevenueBdt = monthlyLedger.accountSalesBdt;
  const accProfitBdt = monthlyLedger.accountProfitBdt;

  const cmpSpentUsd = monthlyLedger.campaignSpendUsd;
  const cmpBuyingCostBdt = monthlyLedger.campaignCostBdt;
  const cmpSalesRevenueBdt = monthlyLedger.campaignSalesBdt;
  const cmpProfitBdt = monthlyLedger.campaignProfitBdt;

  const totalProfitBdt = monthlyLedger.totalProfitBdt;
  const totalSalesRevenueBdt = monthlyLedger.totalSalesBdt;
  const profitMarginPct = totalSalesRevenueBdt > 0 ? (totalProfitBdt / totalSalesRevenueBdt) * 100 : 0;

  const financialStats = [
    { label: 'Total Spending Limit', value: formatCurrency(totalAllocatedBudget), icon: ShieldCheck, tone: 'blue' },
    { label: 'Remaining Spending', value: formatCurrency(totalRemainingLimit), icon: Wallet, tone: 'emerald' },
    { label: 'Total Spending Lifetime', value: formatCurrency(lifetimeAccountSpend), icon: TrendingUp, tone: 'slate' },
    { label: 'Spending This Month', value: formatCurrency(totalSpendingThisMonth), icon: Calendar, tone: 'indigo' },
    { label: 'Total Spending Today', value: formatCurrency(totalSpendingToday), icon: DollarSign, tone: 'blue' },
    { label: 'Total Active Campaigns', value: formatNumber(activeCampaignsCount), icon: Activity, tone: 'amber' },
  ] as const;

  const iconToneMap: Record<string, string> = {
    blue: 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400',
    indigo: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400',
    slate: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    emerald: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400',
    amber: 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400',
  };

  return (
    <div className="space-y-8">
      {/* Eye-Catching Executive Portfolio Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#13294B] to-[#1877F2] p-6 sm:p-8 text-white shadow-lg">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-blue-400/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-20 left-1/3 h-56 w-56 rounded-full bg-sky-300/10 blur-3xl"
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-200">
              Agency Operations Command Center
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Meta Ads Portfolio Overview
            </h1>
            <p className="mt-2 text-sm text-blue-100/90 leading-relaxed">
              Monitor client spending caps, sync official Meta Marketing API insights, and share isolated mobile dashboards in one place.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {(canManageAccounts || canManageCampaigns) && (
              <button
                type="button"
                onClick={handlePullAllMetaData}
                disabled={pullingMeta}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-600 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`h-4 w-4 ${pullingMeta ? 'animate-spin' : ''}`} />
                {pullingMeta ? 'Pulling Meta Data…' : 'Pull Meta Data'}
              </button>
            )}
            {canOpenAccounts && (
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-slate-900 shadow-sm hover:bg-blue-50 transition-colors whitespace-nowrap"
              >
                <UploadCloud className="h-4 w-4 text-blue-600" />
                Import / Manage Accounts
              </button>
            )}
            {canOpenCampaigns && (
              <button
                type="button"
                onClick={() => onNavigate('campaigns')}
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 backdrop-blur-xs px-4 py-2.5 text-xs font-bold text-white hover:bg-white/20 transition-colors whitespace-nowrap"
              >
                <BarChart3 className="h-4 w-4" />
                Campaign Insights
              </button>
            )}
          </div>
        </div>
      </section>

      {pullError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{pullError}</span>
          </div>
          <button type="button" onClick={() => setPullError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {pullSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span>{pullSuccess}</span>
          <button type="button" onClick={() => setPullSuccess(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Service Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Ad Account Service */}
        <div className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs hover:shadow-md hover:border-blue-300 dark:hover:border-blue-700 transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-blue-700 text-white shadow-sm">
                  <CreditCard className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">Ad Account Service</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Client ad accounts, spending limits &amp; pullbacks
                  </p>
                </div>
              </div>
              {canOpenAccounts && (
                <button
                  type="button"
                  onClick={() => onNavigate('accounts')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Manage Accounts
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-4 border-t border-slate-100 dark:border-slate-800 pt-5">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Ad Accounts</div>
                <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">{totalAdAccounts}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Active Accounts</div>
                <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{activeAccounts}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Under Review</div>
                <div className="mt-1 text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">{underReviewAccounts}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Remaining Spending</div>
                <div className="mt-1 text-lg font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                  {formatCurrency(totalRemainingLimit)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Spending Limit</div>
                <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(totalAllocatedBudget)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Lifetime Spending</div>
                <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(lifetimeAccountSpend)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Ad Campaign Service */}
        <div className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs hover:shadow-md hover:border-blue-300 dark:hover:border-blue-700 transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-slate-800 to-slate-950 dark:from-indigo-600 dark:to-blue-700 text-white shadow-sm">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">Ad Campaign Service</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Facebook Page campaign analytics &amp; client reports
                  </p>
                </div>
              </div>
              {canOpenCampaigns && (
                <button
                  type="button"
                  onClick={() => onNavigate('campaigns')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Open Campaigns
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="mt-6 grid grid-cols-2 sm:grid-cols-3 gap-4 border-t border-slate-100 dark:border-slate-800 pt-5">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Clients</div>
                <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">{totalClients}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Facebook Pages</div>
                <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">{totalPages}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Active Campaigns</div>
                <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{activeCampaignsCount}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Campaign Spending</div>
                <div className="mt-1 text-lg font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                  {formatCurrency(totalCampaignSpending)}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-xs text-slate-500 dark:text-slate-400">Total Campaign Results</div>
                <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatNumber(totalCampaignResults)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Monthly Dollar Purchases & Net Profit Summary (BDT) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {currentMonthLabel} Dollar Purchases &amp; Monthly Net Profit (BDT)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {currentMonthLabel} Net Profit ({profitMarginPct.toFixed(1)}% margin):{' '}
              <strong
                className={`font-mono ${
                  totalProfitBdt >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatBdt(totalProfitBdt)}
              </strong>{' '}
              · Avg Buy:{' '}
              <strong className="font-mono text-slate-800 dark:text-slate-200">
                {monthlyLedger.weightedBuyingRateBdt > 0
                  ? `৳${monthlyLedger.weightedBuyingRateBdt.toFixed(2)}/$`
                  : 'No batches logged'}
              </strong>{' '}
              · Bought this month: {formatCurrency(monthlyLedger.totalPurchasedUsd)}
            </p>
          </div>
          {canOpenProfit && (
            <button
              type="button"
              onClick={() => onNavigate('profit')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
            >
              Dollar Log &amp; Monthly Profit
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Ad Account Service Monthly Profit Card */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Ad Account Clients ({currentMonthLabel})
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {monthlyLedger.weightedBuyingRateBdt > 0
                  ? `Avg Buy ৳${monthlyLedger.weightedBuyingRateBdt.toFixed(2)}`
                  : 'Per-client sell rates'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Month Spend</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(accSpentUsd)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Buying Cost</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatBdt(accBuyingCostBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Client Bill</div>
                <div className="mt-0.5 text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums font-mono">
                  {formatBdt(accSalesRevenueBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Net Profit</div>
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

          {/* Ad Campaign Service Monthly Profit Card (Khuzama Media) */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Ad Campaign Clients ({KHUZAMA_CAMPAIGN_ACCOUNT_NAME})
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {monthlyLedger.weightedBuyingRateBdt > 0
                  ? `Avg Buy ৳${monthlyLedger.weightedBuyingRateBdt.toFixed(2)}`
                  : 'Page client rates'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Month Spend</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatCurrency(cmpSpentUsd)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Buying Cost</div>
                <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                  {formatBdt(cmpBuyingCostBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Client Bill</div>
                <div className="mt-0.5 text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums font-mono">
                  {formatBdt(cmpSalesRevenueBdt)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Net Profit</div>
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

      {/* Dashboard Financial Overview */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Financial Overview</h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">All values normalized in USD</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {financialStats.map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 leading-snug">
                    {stat.label}
                  </span>
                  <div className={`flex h-7 w-7 items-center justify-center rounded-lg shrink-0 ${iconToneMap[stat.tone]}`}>
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                </div>
                <div className="mt-2.5 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Graphs Row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Monthly Spending</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Spend distribution across active periods and accounts
              </p>
            </div>
            <TrendingUp className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <SpendingBarChart data={monthlyChartData} primaryLabel="Spend" />
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Spending Limit History</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Recent budget cap adjustments and pullbacks
              </p>
            </div>
            <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <TrendAreaChart
            data={historyTrendData}
            primaryLabel="Updated Cap"
            secondaryLabel="Adjustment"
          />
        </div>
      </section>

      {/* Operational Lists Row */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Transactions */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Transactions</h3>
            {canOpenAccounts && (
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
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
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{tx.accountName}</div>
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
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recently Updated Ad Accounts</h3>
            {canOpenAccounts && (
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                Open service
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
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/60 rounded-lg px-1.5 transition-colors disabled:hover:bg-transparent disabled:cursor-default"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{acc.accountName}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {acc.clientName} · {acc.status}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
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

        {/* Recently Active Campaigns */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recently Active Campaigns</h3>
            {canOpenCampaigns && (
              <button
                type="button"
                onClick={() => onNavigate('campaigns')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                View reports
              </button>
            )}
          </div>
          {recentlyActiveCampaigns.length === 0 ? (
            <div className="py-8 text-center">
              <Building2 className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">No campaigns synced or created yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentlyActiveCampaigns.map((cmp) => {
                const sales = computeWebsiteSalesMetrics(cmp);
                return (
                <button
                  key={cmp.id}
                  type="button"
                  disabled={!canOpenCampaigns}
                  onClick={() => canOpenCampaigns && onNavigate('campaigns', { pageId: cmp.pageId })}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/60 rounded-lg px-1.5 transition-colors disabled:hover:bg-transparent disabled:cursor-default"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CampaignThumbnail src={cmp.thumbnailUrl} alt={cmp.campaignName} size="sm" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{cmp.campaignName}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {cmp.pageName} · {cmp.status}
                      </div>
                      {sales.isWebsiteSales && (
                        <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {sales.hasVideoData ? `Hook ${sales.hookRate.toFixed(1)}% · ` : ''}
                          {sales.hasThruPlayData ? `Hold ${sales.holdRate.toFixed(1)}% · ` : ''}
                          CTR {sales.displayCtr.toFixed(2)}%
                          {sales.hasRoas ? ` · ROAS ${sales.roas.toFixed(2)}x` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(cmp.amountSpent)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {sales.isWebsiteSales && sales.hasRoas
                        ? `${sales.roas.toFixed(2)}x ROAS`
                        : `${formatCompact(cmp.results)} results`}
                    </div>
                  </div>
                </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
