import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { CampaignThumbnail } from './CampaignThumbnail';
import { TrendAreaChart } from './Charts';
import {
  computeWebsiteSalesMetrics,
  filterDailySeriesByPeriod,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  resolveCampaignResultMetric,
  resolveDailyPointResults,
  sortCampaignsByPriority,
  summarizeCampaignCostMetric,
} from '../lib/accountFilters';
import {
  formatCompact,
  formatCurrency,
  formatNumber,
  formatScheduleDateTime,
} from '../lib/format';
import { fetchShareAccountDataApi, formatFirestoreActionError } from '../services/firestoreService';
import type { AdAccount, CampaignStatus, SharedCampaignItem } from '../types';

type PeriodFilter = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'this_month';

type SyncedAccountPayload = NonNullable<Awaited<ReturnType<typeof fetchShareAccountDataApi>>['account']>;

interface CachedLiveResult {
  fetchedAt: number;
  campaigns: SharedCampaignItem[];
  currency: string;
  timezoneName: string;
  serverAppliedPeriod: boolean;
}

const liveCache = new Map<string, CachedLiveResult>();
const LIVE_CACHE_TTL_MS = 2 * 60 * 1000;

interface AccountCampaignsModalProps {
  account: AdAccount;
  onClose: () => void;
  onAccountSynced?: (accountData: SyncedAccountPayload) => void;
}

export const AccountCampaignsModal: React.FC<AccountCampaignsModalProps> = ({
  account,
  onClose,
  onAccountSynced,
}) => {
  const [campaigns, setCampaigns] = useState<SharedCampaignItem[]>([]);
  const [currency, setCurrency] = useState<string>(account.currency || 'USD');
  const [accountTimezone, setAccountTimezone] = useState<string>(account.timezoneName || 'Asia/Dhaka');
  const [serverAppliedPeriod, setServerAppliedPeriod] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);

  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const currentMonthKey = getCurrentMonthKey();

  const loadLiveCampaigns = useCallback(
    async (targetPeriod: PeriodFilter, force = false) => {
      const normalizedId = account.metaAccountId.trim().toLowerCase();
      const apiPreset = targetPeriod === 'all' ? 'maximum' : targetPeriod;
      const cacheKey = `${normalizedId}::${targetPeriod}`;
      if (!force) {
        const hit = liveCache.get(cacheKey);
        if (hit && Date.now() - hit.fetchedAt < LIVE_CACHE_TTL_MS) {
          setCampaigns(hit.campaigns);
          setCurrency(hit.currency);
          setAccountTimezone(hit.timezoneName);
          setServerAppliedPeriod(hit.serverAppliedPeriod);
          setFetchedAt(hit.fetchedAt);
          setLoading(false);
          setError(null);
          return;
        }
      }

      // Keep cached maximum dataset visible immediately while refreshing a date preset
      const allHit = liveCache.get(`${normalizedId}::all`);
      if (allHit && targetPeriod !== 'all' && campaigns.length === 0) {
        setCampaigns(allHit.campaigns);
        setCurrency(allHit.currency);
        setAccountTimezone(allHit.timezoneName);
        setServerAppliedPeriod(false);
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetchShareAccountDataApi(account.metaAccountId, apiPreset);
        if (!res.configured) {
          setError('Meta access token is not configured on the backend server.');
          setCampaigns([]);
          return;
        }
        const sorted = sortCampaignsByPriority(res.campaigns || []);
        const nextCur = res.account?.currency || account.currency || 'USD';
        const nextTz = res.account?.timezoneName || account.timezoneName || 'Asia/Dhaka';
        const applied = targetPeriod === 'all' || res.datePreset === apiPreset;
        const now = Date.now();
        liveCache.set(cacheKey, {
          fetchedAt: now,
          campaigns: sorted,
          currency: nextCur,
          timezoneName: nextTz,
          serverAppliedPeriod: applied,
        });
        setCampaigns(sorted);
        setCurrency(nextCur);
        setAccountTimezone(nextTz);
        setServerAppliedPeriod(applied);
        setFetchedAt(now);
        if (res.account && onAccountSynced) {
          onAccountSynced(res.account);
        }
      } catch (err: any) {
        // Fallback smoothly to cached maximum campaigns + daily breakdown if preset request fails
        if (allHit && targetPeriod !== 'all') {
          setCampaigns(allHit.campaigns);
          setCurrency(allHit.currency);
          setAccountTimezone(allHit.timezoneName);
          setServerAppliedPeriod(false);
          setFetchedAt(allHit.fetchedAt);
        } else {
          setError(formatFirestoreActionError(err, 'Failed to load live campaigns from Meta API.'));
        }
      } finally {
        setLoading(false);
      }
    },
    [account.metaAccountId, account.currency, account.timezoneName, onAccountSynced, campaigns.length]
  );

  useEffect(() => {
    void loadLiveCampaigns(period, false);
  }, [period, loadLiveCampaigns]);

  const statusCounts = useMemo(
    () => ({
      All: campaigns.length,
      Active: campaigns.filter((c) => c.status === 'Active').length,
      Paused: campaigns.filter((c) => c.status === 'Paused').length,
      Completed: campaigns.filter((c) => c.status === 'Completed').length,
    }),
    [campaigns]
  );

  const filteredCampaigns = useMemo(() => {
    const q = query.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (q) {
        const match =
          c.campaignName.toLowerCase().includes(q) ||
          (c.pageName || '').toLowerCase().includes(q) ||
          c.objective.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [campaigns, statusFilter, query]);

  // Resolved row metrics per campaign for the active date filter
  const resolvedRows = useMemo(() => {
    const useDirectServerTotals = period === 'all' || serverAppliedPeriod;
    return filteredCampaigns.map((cmp) => {
      const baseMetric = resolveCampaignResultMetric(cmp);
      const subSeries =
        period === 'all'
          ? cmp.dailySeries || []
          : filterDailySeriesByPeriod(cmp.dailySeries || [], period, accountTimezone);

      const rowSpent = useDirectServerTotals
        ? Number(cmp.amountSpent || 0)
        : subSeries.reduce((s, d) => s + Number(d.spend || 0), 0);
      const rowResults = useDirectServerTotals
        ? baseMetric.resultCount
        : subSeries.reduce((s, d) => s + resolveDailyPointResults(d, baseMetric.mode), 0);
      const rowCost =
        rowResults > 0 && rowSpent > 0
          ? rowSpent / rowResults
          : useDirectServerTotals
            ? baseMetric.costValue
            : 0;
      const rowImpr = useDirectServerTotals
        ? Number(cmp.impressions || 0)
        : subSeries.reduce((s, d) => s + Number(d.impressions || 0), 0);
      const rowReach = useDirectServerTotals
        ? Number(cmp.reach || 0)
        : subSeries.reduce((s, d) => s + Number(d.reach || 0), 0);
      const rowClicks = useDirectServerTotals
        ? Number(cmp.clicks || 0)
        : subSeries.reduce((s, d) => s + Number(d.clicks || 0), 0);
      const rowCtr = rowImpr > 0 ? (useDirectServerTotals && cmp.ctr > 0 ? cmp.ctr : (rowClicks / rowImpr) * 100) : 0;

      const salesSeries = useDirectServerTotals
        ? null
        : subSeries.length > 0
          ? subSeries
          : [
              {
                date: '',
                spend: 0,
                impressions: 0,
                reach: 0,
                clicks: 0,
                results: 0,
                linkClicks: 0,
                outboundClicks: 0,
                purchaseValue: 0,
                video3sViews: 0,
                videoThruPlays: 0,
              },
            ];

      const sales = baseMetric.mode === 'order' ? computeWebsiteSalesMetrics(cmp, salesSeries) : null;

      return {
        cmp,
        baseMetric,
        subSeries,
        rowSpent,
        rowResults,
        rowCost,
        rowImpr,
        rowReach,
        rowCtr,
        sales,
        useDirectServerTotals,
      };
    });
  }, [filteredCampaigns, period, serverAppliedPeriod, accountTimezone]);

  const summary = useMemo(() => {
    let spent = 0;
    let results = 0;
    let impressions = 0;
    let reach = 0;
    const summaryInputs = resolvedRows.map((r) => {
      spent += r.rowSpent;
      results += r.rowResults;
      impressions += r.rowImpr;
      reach += r.rowReach;
      return {
        ...r.cmp,
        amountSpent: r.rowSpent,
        results: r.rowResults,
        purchases: r.baseMetric.mode === 'order' ? r.rowResults : r.cmp.purchases,
        messagingConversations: r.baseMetric.mode === 'message' ? r.rowResults : r.cmp.messagingConversations,
        leads: r.baseMetric.mode === 'lead' ? r.rowResults : r.cmp.leads,
        costPerResult: r.rowCost,
      };
    });
    const costSummary = summarizeCampaignCostMetric(summaryInputs);
    const avgCost = results > 0 && spent > 0 ? spent / results : 0;
    return {
      spent,
      results: costSummary.primaryResultCount || results,
      impressions,
      reach,
      avgCost: costSummary.primaryCostValue || avgCost,
      resultLabel: costSummary.primaryResultLabel,
      costLabel: costSummary.primaryCostLabel,
    };
  }, [resolvedRows]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-2 sm:p-5">
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <BarChart2 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3 className="text-sm sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {account.accountName} — Live Campaigns
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
              {account.metaAccountId} · {currency} · {accountTimezone}
              {fetchedAt ? ` · Live ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadLiveCampaigns(period, true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Loading…' : 'Refresh Live'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close campaigns modal"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 sm:p-3.5 min-w-0">
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">Total Spent</div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums truncate">
                {formatCurrency(summary.spent, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 sm:p-3.5 min-w-0">
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">{summary.resultLabel}</div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono text-blue-700 dark:text-blue-400 tabular-nums truncate">
                {formatNumber(summary.results)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 sm:p-3.5 min-w-0">
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">{summary.costLabel}</div>
              <div className="mt-1 text-base sm:text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums truncate">
                {formatCurrency(summary.avgCost, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 sm:p-3.5 min-w-0">
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">Reach / Impr</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono text-slate-900 dark:text-white tabular-nums truncate">
                {formatCompact(summary.reach)} / {formatCompact(summary.impressions)}
              </div>
            </div>
          </div>

          {/* Filter toolbar */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-1">
              {(['All', 'Active', 'Paused', 'Completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {st} ({statusCounts[st]})
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search campaign…"
                  className="w-full sm:w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
                aria-label="Date period"
                className="w-full sm:w-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">All Time (Maximum)</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last_7d">Last 7 Days</option>
                <option value="last_30d">Last 30 Days</option>
                <option value="this_month">This Month</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && resolvedRows.length === 0 ? (
            <div className="py-16 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-blue-100 dark:border-slate-800 border-t-blue-600" />
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Fetching live Meta campaigns &amp; Website Sales metrics…
              </p>
            </div>
          ) : resolvedRows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No campaigns found for this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {resolvedRows.map(
                ({
                  cmp,
                  baseMetric,
                  subSeries,
                  rowSpent,
                  rowResults,
                  rowCost,
                  rowImpr,
                  rowReach,
                  rowCtr,
                  sales,
                }) => {
                  const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
                  const isExpanded = expandedId === cmp.id;
                  const statusCls =
                    cmp.status === 'Active'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : cmp.status === 'Paused'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400';

                  return (
                    <article
                      key={cmp.id}
                      className={`w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 transition-colors overflow-hidden ${
                        cmp.status === 'Completed' ? 'opacity-80' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : cmp.id)}
                        className="w-full p-3.5 sm:p-4 text-left hover:bg-blue-50/30 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        {/* Top row: Thumbnail + Status & Objective + Title + Expand chevron */}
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
                                <span className={statusCls}>{cmp.status}</span>
                                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                                <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                                  {cmp.objective}
                                </span>
                              </div>
                              <div className="mt-1 text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">
                                {cmp.campaignName}
                              </div>
                              {cmp.pageName && (
                                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {cmp.pageName}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500 shrink-0 mt-1">
                            <span className="hidden sm:inline text-[11px] font-medium">
                              {isExpanded ? 'Hide chart' : 'Chart'}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                          </div>
                        </div>

                        {/* Core Metrics Row */}
                        <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              Spent
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCurrency(rowSpent, currency)}
                            </div>
                            {period === 'all' && (
                              <div className="text-[10px] font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                                Mo: {formatCurrency(monthSpend, currency)}
                              </div>
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                              {baseMetric.resultShortLabel}
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                              {formatNumber(rowResults)}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                              {baseMetric.costShortLabel}
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCurrency(rowCost, currency)}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              Reach
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCompact(rowReach)}
                            </div>
                          </div>

                          <div className="min-w-0 col-span-2 sm:col-span-1">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              Impressions
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCompact(rowImpr)}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {sales
                                ? `${formatCompact(sales.displayOutboundClicks)} outbound`
                                : `${rowCtr.toFixed(2)}% CTR`}
                            </div>
                          </div>
                        </div>

                        {/* Website Sales Video & ROAS Strip */}
                        {sales && (
                          <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3 py-2">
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
                              {sales.video3sViews > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                  {formatCompact(sales.video3sViews)} 3s
                                </div>
                              )}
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
                              {sales.videoThruPlays > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                  {formatCompact(sales.videoThruPlays)} thru
                                </div>
                              )}
                            </div>

                            <div title={`All CTR: ${sales.ctrAll.toFixed(2)}% · Link CTR: ${sales.ctrLink.toFixed(2)}%`}>
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                CTR
                              </div>
                              <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                                {sales.displayCtr.toFixed(2)}%
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                {!sales.isLinkCtr && sales.ctrLink > 0
                                  ? `All · Link ${sales.ctrLink.toFixed(1)}%`
                                  : sales.isLinkCtr
                                    ? 'Link CTR'
                                    : 'All CTR'}
                              </div>
                            </div>

                            <div>
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                ROAS
                              </div>
                              <div
                                className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                                  !sales.hasRoas
                                    ? 'text-slate-400 dark:text-slate-500'
                                    : sales.roas >= 2
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : sales.roas >= 1
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {sales.hasRoas ? `${sales.roas.toFixed(2)}x` : '—'}
                              </div>
                              {sales.purchaseValue > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                  {formatCurrency(sales.purchaseValue, currency)}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Schedule & Budget Footer */}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="tabular-nums">
                            Budget: {formatCurrency(cmp.budget, currency)}/{cmp.budgetType === 'daily' ? 'day' : 'total'}
                          </span>
                          <span className="tabular-nums">
                            Start: {formatScheduleDateTime(cmp.startDate, '—')} · End:{' '}
                            {cmp.endDate ? formatScheduleDateTime(cmp.endDate) : 'Ongoing'}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 p-3.5 sm:p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            <span>
                              CPC: {formatCurrency(cmp.cpc, currency)} · CPM: {formatCurrency(cmp.cpm, currency)}
                            </span>
                            <span>
                              {subSeries.length} daily point{subSeries.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          {subSeries.length > 0 ? (
                            <TrendAreaChart
                              data={subSeries.map((d) => ({
                                label: d.date.slice(5),
                                primary: d.spend,
                                secondary: resolveDailyPointResults(d, baseMetric.mode),
                              }))}
                              primaryLabel="Spend"
                              secondaryLabel={baseMetric.resultShortLabel}
                              height={170}
                            />
                          ) : (
                            <p className="text-xs text-slate-400 dark:text-slate-500">
                              No daily breakdown points recorded for the selected period.
                            </p>
                          )}
                        </div>
                      )}
                    </article>
                  );
                }
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
