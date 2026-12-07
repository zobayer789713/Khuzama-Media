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
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  resolveCampaignResultMetric,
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
import type { AdAccount, CampaignStatus, DailyPoint, SharedCampaignItem } from '../types';

type PeriodFilter = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'this_month';

const liveCache = new Map<string, { fetchedAt: number; campaigns: SharedCampaignItem[]; currency: string }>();
const LIVE_CACHE_TTL_MS = 2 * 60 * 1000;

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function filterSeries(series: DailyPoint[], period: PeriodFilter): DailyPoint[] {
  if (!Array.isArray(series) || series.length === 0 || period === 'all') return series || [];
  const now = new Date();
  const todayStr = toLocalDateStr(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayStr = toLocalDateStr(yesterday);

  if (period === 'today') return series.filter((d) => d.date === todayStr);
  if (period === 'yesterday') return series.filter((d) => d.date === yesterdayStr);
  if (period === 'last_7d') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const startStr = toLocalDateStr(start);
    return series.filter((d) => d.date >= startStr && d.date <= todayStr);
  }
  if (period === 'last_30d') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    const startStr = toLocalDateStr(start);
    return series.filter((d) => d.date >= startStr && d.date <= todayStr);
  }
  if (period === 'this_month') {
    const ym = todayStr.slice(0, 7);
    return series.filter((d) => d.date.startsWith(ym));
  }
  return series;
}

interface AccountCampaignsModalProps {
  account: AdAccount;
  onClose: () => void;
}

export const AccountCampaignsModal: React.FC<AccountCampaignsModalProps> = ({ account, onClose }) => {
  const [campaigns, setCampaigns] = useState<SharedCampaignItem[]>([]);
  const [currency, setCurrency] = useState<string>(account.currency || 'USD');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);

  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const currentMonthKey = getCurrentMonthKey();

  const loadLiveCampaigns = useCallback(
    async (force = false) => {
      const cacheKey = account.metaAccountId.trim().toLowerCase();
      if (!force) {
        const hit = liveCache.get(cacheKey);
        if (hit && Date.now() - hit.fetchedAt < LIVE_CACHE_TTL_MS) {
          setCampaigns(hit.campaigns);
          setCurrency(hit.currency);
          setFetchedAt(hit.fetchedAt);
          setLoading(false);
          setError(null);
          return;
        }
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetchShareAccountDataApi(account.metaAccountId);
        if (!res.configured) {
          setError('Meta access token is not configured on the backend server.');
          setCampaigns([]);
          return;
        }
        const sorted = sortCampaignsByPriority(res.campaigns || []);
        const nextCur = res.account?.currency || account.currency || 'USD';
        const now = Date.now();
        liveCache.set(cacheKey, { fetchedAt: now, campaigns: sorted, currency: nextCur });
        setCampaigns(sorted);
        setCurrency(nextCur);
        setFetchedAt(now);
      } catch (err: any) {
        setError(formatFirestoreActionError(err, 'Failed to load live campaigns from Meta API.'));
      } finally {
        setLoading(false);
      }
    },
    [account.metaAccountId, account.currency]
  );

  useEffect(() => {
    void loadLiveCampaigns(false);
  }, [loadLiveCampaigns]);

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

  const hasSalesCampaigns = useMemo(
    () => filteredCampaigns.some((c) => resolveCampaignResultMetric(c).mode === 'order'),
    [filteredCampaigns]
  );

  const summary = useMemo(() => {
    let spent = 0;
    let results = 0;
    let impressions = 0;
    let reach = 0;
    for (const c of filteredCampaigns) {
      if (period === 'all') {
        spent += Number(c.amountSpent || 0);
        results += resolveCampaignResultMetric(c).resultCount;
        impressions += Number(c.impressions || 0);
        reach += Number(c.reach || 0);
      } else {
        const sub = filterSeries(c.dailySeries || [], period);
        spent += sub.reduce((s, d) => s + Number(d.spend || 0), 0);
        results += sub.reduce((s, d) => s + Number(d.results || 0), 0);
        impressions += sub.reduce((s, d) => s + Number(d.impressions || 0), 0);
        reach += sub.reduce((s, d) => s + Number(d.reach || 0), 0);
      }
    }
    const costSummary = summarizeCampaignCostMetric(filteredCampaigns);
    const avgCost = results > 0 && spent > 0 ? spent / results : 0;
    return {
      spent,
      results,
      impressions,
      reach,
      avgCost,
      resultLabel: costSummary.primaryResultLabel,
      costLabel: costSummary.primaryCostLabel,
    };
  }, [filteredCampaigns, period]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BarChart2 className="h-4.5 w-4.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {account.accountName} — Live Campaigns
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono">
              {account.metaAccountId} · {currency}
              {fetchedAt ? ` · Live fetched ${new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
              {' · 0 Firestore writes'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadLiveCampaigns(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50"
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
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Total Spent</div>
              <div className="mt-1 text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(summary.spent, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">{summary.resultLabel}</div>
              <div className="mt-1 text-lg font-bold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                {formatNumber(summary.results)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">{summary.costLabel}</div>
              <div className="mt-1 text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(summary.avgCost, currency)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Reach / Impressions</div>
              <div className="mt-1 text-sm sm:text-base font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatCompact(summary.reach)} / {formatCompact(summary.impressions)}
              </div>
            </div>
          </div>

          {/* Filter toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-1">
              {(['All', 'Active', 'Paused', 'Completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {st} ({statusCounts[st]})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search campaign…"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
                aria-label="Date period"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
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

          {loading ? (
            <div className="py-16 text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-blue-100 dark:border-slate-800 border-t-blue-600" />
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Fetching live Meta campaigns &amp; Website Sales metrics…
              </p>
            </div>
          ) : filteredCampaigns.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No campaigns found for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Campaign</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Spent</th>
                    <th className="py-3 px-3 text-right">Reach &amp; Impr</th>
                    <th className="py-3 px-3 text-right">Results</th>
                    <th className="py-3 px-3 text-right">Cost / Result</th>
                    {hasSalesCampaigns && (
                      <>
                        <th className="py-3 px-3 text-right whitespace-nowrap" title="3s Video Plays ÷ Impressions × 100">
                          Hook Rate
                        </th>
                        <th className="py-3 px-3 text-right whitespace-nowrap" title="ThruPlays ÷ 3s Video Plays × 100">
                          Hold Rate
                        </th>
                        <th className="py-3 px-3 text-right whitespace-nowrap" title="Link CTR & All CTR">
                          CTR
                        </th>
                        <th className="py-3 px-3 text-right whitespace-nowrap" title="Purchase ROAS">
                          ROAS
                        </th>
                      </>
                    )}
                    <th className="py-3 px-3 text-right">Chart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredCampaigns.map((cmp) => {
                    const baseMetric = resolveCampaignResultMetric(cmp);
                    const subSeries =
                      period !== 'all' ? filterSeries(cmp.dailySeries || [], period) : cmp.dailySeries || [];
                    const rowSpent =
                      period === 'all'
                        ? cmp.amountSpent
                        : subSeries.reduce((s, d) => s + Number(d.spend || 0), 0);
                    const rowResults =
                      period === 'all'
                        ? baseMetric.resultCount
                        : subSeries.reduce((s, d) => s + Number(d.results || 0), 0);
                    const rowCost =
                      rowResults > 0 && rowSpent > 0
                        ? rowSpent / rowResults
                        : period === 'all'
                          ? baseMetric.costValue
                          : 0;
                    const rowImpr =
                      period === 'all'
                        ? cmp.impressions
                        : subSeries.reduce((s, d) => s + Number(d.impressions || 0), 0);
                    const rowReach =
                      period === 'all'
                        ? cmp.reach
                        : subSeries.reduce((s, d) => s + Number(d.reach || 0), 0);
                    const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
                    const sales =
                      baseMetric.mode === 'order'
                        ? computeWebsiteSalesMetrics(cmp, period !== 'all' ? subSeries : null)
                        : null;
                    const isExpanded = expandedId === cmp.id;
                    const colSpan = hasSalesCampaigns ? 11 : 7;

                    return (
                      <React.Fragment key={cmp.id}>
                        <tr
                          onClick={() => setExpandedId(isExpanded ? null : cmp.id)}
                          className={`hover:bg-blue-50/40 dark:hover:bg-slate-800/60 cursor-pointer transition-colors ${
                            cmp.status === 'Completed' ? 'opacity-75' : ''
                          }`}
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3 min-w-[200px] max-w-[300px]">
                              <CampaignThumbnail src={cmp.thumbnailUrl} alt={cmp.campaignName} size="sm" />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-white leading-snug line-clamp-2 text-xs sm:text-sm">
                                  {cmp.campaignName}
                                </div>
                                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                  {cmp.pageName ? `${cmp.pageName} · ` : ''}
                                  {cmp.objective}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                cmp.status === 'Active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : cmp.status === 'Paused'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {cmp.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(rowSpent, currency)}
                            </div>
                            {period === 'all' && (
                              <div className="text-[10px] text-blue-600 dark:text-blue-400">
                                Mo: {formatCurrency(monthSpend, currency)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-slate-900 dark:text-white text-xs">
                              {formatCompact(rowReach)} reach
                            </div>
                            <div
                              className="text-[10px] text-slate-500 dark:text-slate-400"
                              title={
                                sales
                                  ? `Outbound Link Clicks: ${formatNumber(sales.displayOutboundClicks)} · Link CTR: ${sales.ctrLink.toFixed(2)}%`
                                  : undefined
                              }
                            >
                              {sales
                                ? `${formatCompact(rowImpr)} impr · ${formatCompact(sales.displayOutboundClicks)} outbound`
                                : `${formatCompact(rowImpr)} impr · ${cmp.ctr.toFixed(2)}% CTR`}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                              {formatNumber(rowResults)}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {baseMetric.resultShortLabel}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(rowCost, currency)}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {baseMetric.costShortLabel}
                            </div>
                          </td>
                          {hasSalesCampaigns &&
                            (sales ? (
                              <>
                                <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                  {sales.hasVideoData ? (
                                    <>
                                      <div
                                        className={`font-semibold ${
                                          sales.hookRate >= 30
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : sales.hookRate >= 20
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-slate-900 dark:text-white'
                                        }`}
                                      >
                                        {sales.hookRate.toFixed(2)}%
                                      </div>
                                      {sales.video3sViews > 0 && (
                                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                          {formatCompact(sales.video3sViews)} 3s
                                        </div>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                  {sales.hasThruPlayData ? (
                                    <>
                                      <div
                                        className={`font-semibold ${
                                          sales.holdRate >= 25
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : sales.holdRate >= 15
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-slate-900 dark:text-white'
                                        }`}
                                      >
                                        {sales.holdRate.toFixed(2)}%
                                      </div>
                                      {sales.videoThruPlays > 0 && (
                                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                          {formatCompact(sales.videoThruPlays)} thru
                                        </div>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                                  )}
                                </td>
                                <td
                                  className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap"
                                  title={`All CTR: ${sales.ctrAll.toFixed(2)}% · Link CTR: ${sales.ctrLink.toFixed(2)}%`}
                                >
                                  <div className="font-semibold text-slate-900 dark:text-white">
                                    {sales.displayCtr.toFixed(2)}%
                                  </div>
                                  <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                    {!sales.isLinkCtr && sales.ctrLink > 0
                                      ? `All · Link ${sales.ctrLink.toFixed(1)}%`
                                      : sales.isLinkCtr
                                        ? 'Link CTR'
                                        : 'All CTR'}
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                  {sales.hasRoas ? (
                                    <>
                                      <div
                                        className={`font-bold ${
                                          sales.roas >= 2
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : sales.roas >= 1
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-red-600 dark:text-red-400'
                                        }`}
                                      >
                                        {sales.roas.toFixed(2)}x
                                      </div>
                                      {sales.purchaseValue > 0 && (
                                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                          {formatCurrency(sales.purchaseValue, currency)}
                                        </div>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                                  )}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="py-3 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                <td className="py-3 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                <td className="py-3 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                <td className="py-3 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                              </>
                            ))}
                          <td className="py-3 px-3 text-right text-slate-400">
                            {isExpanded ? <ChevronUp className="h-4 w-4 inline" /> : <ChevronDown className="h-4 w-4 inline" />}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/70 dark:bg-slate-800/30">
                            <td colSpan={colSpan} className="p-4 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                                <span>
                                  Budget: {formatCurrency(cmp.budget, currency)}/{cmp.budgetType === 'daily' ? 'day' : 'total'} · CPC: {formatCurrency(cmp.cpc, currency)} · CPM: {formatCurrency(cmp.cpm, currency)}
                                </span>
                                <span>
                                  Start: {formatScheduleDateTime(cmp.startDate, '—')} · End: {cmp.endDate ? formatScheduleDateTime(cmp.endDate) : 'Ongoing'}
                                </span>
                              </div>
                              {subSeries.length > 0 ? (
                                <TrendAreaChart
                                  data={subSeries.map((d) => ({
                                    label: d.date.slice(5),
                                    primary: d.spend,
                                    secondary: d.results,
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
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
