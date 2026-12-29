import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { PageAvatar } from './PageAvatar';
import { useAuth } from '../lib/authContext';
import {
  filterDailySeriesByPeriod,
  formatDateInTimeZone,
  formatMonthLabel,
  getAvailableMonths,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
} from '../lib/accountFilters';
import { formatCurrency } from '../lib/format';
import {
  fetchMetaRangeInsightsApi,
  formatFirestoreActionError,
  saveEmployeesPaymentExcludedPages,
  type LiveRangeInsightRow,
} from '../services/firestoreService';
import type { Campaign, FacebookPage } from '../types';

type PaymentPeriodMode =
  | 'this_month'
  | 'month'
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_30d'
  | 'single_day'
  | 'custom_range';

function normalizeDateRange(start: string, end: string): [string, string] {
  const s = (start || '').trim();
  const e = (end || '').trim();
  if (s && e && s > e) return [e, s];
  return [s || e, e || s];
}

type RowFilter = 'all' | 'included' | 'excluded';

interface EmployeesPaymentViewProps {
  pages: FacebookPage[];
  campaigns: Campaign[];
  excludedPageIds: string[];
  searchQuery: string;
}

interface PageSpendRow {
  pageId: string;
  pageName: string;
  metaPageId?: string;
  profileImageUrl?: string;
  clientName: string;
  campaignCount: number;
  activeCount: number;
  spendUsd: number;
  isExcluded: boolean;
}

function computeCampaignSpendForMode(
  campaign: Campaign,
  mode: PaymentPeriodMode,
  selectedMonth: string,
  selectedDay: string,
  rangeStart = '',
  rangeEnd = ''
): number {
  if (mode === 'all') {
    return Math.max(0, Number(campaign.amountSpent || 0));
  }
  if (mode === 'this_month') {
    return getCampaignMonthlySpend(campaign, getCurrentMonthKey());
  }
  if (mode === 'month') {
    return getCampaignMonthlySpend(campaign, selectedMonth);
  }
  const series = Array.isArray(campaign.dailySeries) ? campaign.dailySeries : [];
  if (series.length === 0) return 0;

  if (mode === 'single_day') {
    let total = 0;
    for (const pt of series) {
      if ((pt.date || '').slice(0, 10) === selectedDay) {
        total += Math.max(0, Number(pt.spend || 0));
      }
    }
    return Number(total.toFixed(2));
  }

  if (mode === 'custom_range') {
    const [ns, ne] = normalizeDateRange(rangeStart, rangeEnd);
    if (!ns || !ne) return 0;
    const filtered = filterDailySeriesByPeriod(series, 'custom', 'Asia/Dhaka', ns, ne);
    return Number(
      filtered.reduce((sum, pt) => sum + Math.max(0, Number(pt.spend || 0)), 0).toFixed(2)
    );
  }

  const filtered = filterDailySeriesByPeriod(series, mode, 'Asia/Dhaka');
  return Number(
    filtered.reduce((sum, pt) => sum + Math.max(0, Number(pt.spend || 0)), 0).toFixed(2)
  );
}

export const EmployeesPaymentView: React.FC<EmployeesPaymentViewProps> = ({
  pages,
  campaigns,
  excludedPageIds,
  searchQuery,
}) => {
  const { isStrictAdmin, can } = useAuth();
  const canEdit = isStrictAdmin || can('manageCampaigns');

  const currentMonthKey = useMemo(() => getCurrentMonthKey(), []);
  const availableMonths = useMemo(
    () => getAvailableMonths([], campaigns, []),
    [campaigns]
  );

  const [periodMode, setPeriodMode] = useState<PaymentPeriodMode>('this_month');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [selectedDay, setSelectedDay] = useState<string>(() =>
    formatDateInTimeZone(new Date(), 'Asia/Dhaka')
  );
  const [rangeStartDate, setRangeStartDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(Date.now() - 3 * 86400000), 'Asia/Dhaka')
  );
  const [rangeEndDate, setRangeEndDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(), 'Asia/Dhaka')
  );
  const [liveRangeLoading, setLiveRangeLoading] = useState(false);
  const [liveRangeError, setLiveRangeError] = useState<string | null>(null);
  const [liveRangeKey, setLiveRangeKey] = useState('');
  const [liveRangeMap, setLiveRangeMap] = useState<Map<string, LiveRangeInsightRow> | null>(null);
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [optimisticExcluded, setOptimisticExcluded] = useState<string[] | null>(null);

  const effectiveExcludedList = optimisticExcluded ?? excludedPageIds;
  const excludedSet = useMemo(() => new Set(effectiveExcludedList), [effectiveExcludedList]);

  const activeRangeTuple = useMemo(
    () => normalizeDateRange(rangeStartDate, rangeEndDate),
    [rangeStartDate, rangeEndDate]
  );
  const activeRangeKey = `${activeRangeTuple[0]}|${activeRangeTuple[1]}`;
  const adAccountIdsForRange = useMemo(() => {
    const ids = new Set<string>();
    for (const c of campaigns) {
      if (c.adAccountId) ids.add(c.adAccountId);
    }
    return Array.from(ids).slice(0, 6);
  }, [campaigns]);
  const effectiveLiveRangeMap =
    periodMode === 'custom_range' && liveRangeKey === activeRangeKey ? liveRangeMap : null;

  React.useEffect(() => {
    if (periodMode !== 'custom_range') return;
    const [ns, ne] = activeRangeTuple;
    if (!ns || !ne || adAccountIdsForRange.length === 0) return;
    if (liveRangeKey === activeRangeKey && liveRangeMap !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLiveRangeLoading(true);
      setLiveRangeError(null);
      try {
        const res = await fetchMetaRangeInsightsApi({
          adAccountIds: adAccountIdsForRange,
          since: ns,
          until: ne,
          includeDaily: false,
        });
        if (cancelled) return;
        const map = new Map<string, LiveRangeInsightRow>();
        for (const r of res.rows || []) {
          map.set(r.metaCampaignId, r);
          map.set(`meta_${r.metaCampaignId}`, r);
        }
        setLiveRangeMap(map);
        setLiveRangeKey(activeRangeKey);
      } catch (err: any) {
        if (cancelled) return;
        setLiveRangeError(err?.message || 'Could not reach live Meta API; showing saved daily data.');
      } finally {
        if (!cancelled) setLiveRangeLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [periodMode, activeRangeTuple, activeRangeKey, adAccountIdsForRange, liveRangeKey, liveRangeMap]);

  const periodLabel = useMemo(() => {
    if (periodMode === 'all') return 'All Time';
    if (periodMode === 'this_month') return formatMonthLabel(currentMonthKey);
    if (periodMode === 'month') return formatMonthLabel(selectedMonth);
    if (periodMode === 'today') return 'Today';
    if (periodMode === 'yesterday') return 'Yesterday';
    if (periodMode === 'last_7d') return 'Last 7 Days';
    if (periodMode === 'last_30d') return 'Last 30 Days';
    if (periodMode === 'custom_range') {
      const [ns, ne] = normalizeDateRange(rangeStartDate, rangeEndDate);
      if (ns && ne) return ns === ne ? ns : `${ns} to ${ne}`;
      return 'Date Range';
    }
    return selectedDay;
  }, [periodMode, currentMonthKey, selectedMonth, selectedDay, rangeStartDate, rangeEndDate]);

  // Build unique page-by-page USD spend rows (deduplicated by campaign ID)
  const allRows = useMemo<PageSpendRow[]>(() => {
    const pageMetaById = new Map<string, FacebookPage>();
    for (const pg of pages) {
      pageMetaById.set(pg.id, pg);
    }

    const grouped = new Map<
      string,
      {
        pageId: string;
        pageName: string;
        metaPageId?: string;
        profileImageUrl?: string;
        clientName: string;
        campaigns: Map<string, Campaign>;
      }
    >();

    // Seed all known Facebook Pages so zero-spend pages are still visible
    for (const pg of pages) {
      grouped.set(pg.id, {
        pageId: pg.id,
        pageName: pg.pageName,
        metaPageId: pg.metaPageId,
        profileImageUrl: pg.profileImageUrl,
        clientName: pg.clientName || '',
        campaigns: new Map(),
      });
    }

    // Group campaigns strictly by their pageId (and deduplicate by campaign.id)
    for (const cmp of campaigns) {
      const pid = cmp.pageId || `name_${cmp.pageName}`;
      let entry = grouped.get(pid);
      if (!entry) {
        const meta = pageMetaById.get(pid);
        entry = {
          pageId: pid,
          pageName: meta?.pageName || cmp.pageName || 'Unknown Page',
          metaPageId: meta?.metaPageId,
          profileImageUrl: meta?.profileImageUrl,
          clientName: meta?.clientName || '',
          campaigns: new Map(),
        };
        grouped.set(pid, entry);
      }
      if (!entry.campaigns.has(cmp.id)) {
        entry.campaigns.set(cmp.id, cmp);
      }
    }

    const rows: PageSpendRow[] = [];
    for (const entry of grouped.values()) {
      const cmpList = Array.from(entry.campaigns.values());
      const spendUsd = cmpList.reduce((sum, cmp) => {
        if (effectiveLiveRangeMap) {
          const cid = cmp.metaCampaignId || cmp.id.replace(/^meta_/, '');
          const liveRow = effectiveLiveRangeMap.get(cid) || effectiveLiveRangeMap.get(cmp.id);
          return sum + (liveRow ? liveRow.spend : 0);
        }
        return (
          sum +
          computeCampaignSpendForMode(
            cmp,
            periodMode,
            selectedMonth,
            selectedDay,
            rangeStartDate,
            rangeEndDate
          )
        );
      }, 0);
      const activeCount = cmpList.filter((c) => c.status === 'Active').length;
      rows.push({
        pageId: entry.pageId,
        pageName: entry.pageName,
        metaPageId: entry.metaPageId,
        profileImageUrl: entry.profileImageUrl,
        clientName: entry.clientName,
        campaignCount: cmpList.length,
        activeCount,
        spendUsd: Number(spendUsd.toFixed(2)),
        isExcluded: excludedSet.has(entry.pageId),
      });
    }

    return rows.sort((a, b) => {
      if (b.spendUsd !== a.spendUsd) return b.spendUsd - a.spendUsd;
      return a.pageName.localeCompare(b.pageName);
    });
  }, [pages, campaigns, periodMode, selectedMonth, selectedDay, rangeStartDate, rangeEndDate, excludedSet, effectiveLiveRangeMap]);

  // Totals across all pages (always calculated cleanly from allRows, ignoring search/filter tab)
  const totals = useMemo(() => {
    let grossUsd = 0;
    let includedUsd = 0;
    let excludedUsd = 0;
    let includedCount = 0;
    let excludedCount = 0;

    for (const row of allRows) {
      grossUsd += row.spendUsd;
      if (row.isExcluded) {
        excludedUsd += row.spendUsd;
        excludedCount += 1;
      } else {
        includedUsd += row.spendUsd;
        includedCount += 1;
      }
    }

    return {
      grossUsd: Number(grossUsd.toFixed(2)),
      includedUsd: Number(includedUsd.toFixed(2)),
      excludedUsd: Number(excludedUsd.toFixed(2)),
      includedCount,
      excludedCount,
      totalPages: allRows.length,
    };
  }, [allRows]);

  const queryText = (localSearch || searchQuery).trim().toLowerCase();

  const displayedRows = useMemo(() => {
    return allRows.filter((row) => {
      if (rowFilter === 'included' && row.isExcluded) return false;
      if (rowFilter === 'excluded' && !row.isExcluded) return false;
      if (queryText) {
        const hit =
          row.pageName.toLowerCase().includes(queryText) ||
          row.clientName.toLowerCase().includes(queryText);
        if (!hit) return false;
      }
      return true;
    });
  }, [allRows, rowFilter, queryText]);

  const persistExcluded = async (nextIds: string[]) => {
    if (!canEdit) return;
    setErrorMsg(null);
    setOptimisticExcluded(nextIds);
    setSaving(true);
    try {
      await saveEmployeesPaymentExcludedPages(nextIds);
    } catch (err: any) {
      setOptimisticExcluded(null);
      setErrorMsg(formatFirestoreActionError(err, 'Could not save excluded pages.'));
    } finally {
      setSaving(false);
      setOptimisticExcluded(null);
    }
  };

  const handleTogglePage = async (pageId: string) => {
    if (!canEdit) return;
    const next = excludedSet.has(pageId)
      ? effectiveExcludedList.filter((id) => id !== pageId)
      : [...effectiveExcludedList, pageId];
    await persistExcluded(next);
  };

  const handleRestoreAll = async () => {
    if (!canEdit || effectiveExcludedList.length === 0) return;
    await persistExcluded([]);
  };

  const handleExcludeAll = async () => {
    if (!canEdit || allRows.length === 0) return;
    await persistExcluded(allRows.map((r) => r.pageId));
  };

  const handleCopySummary = async () => {
    const includedRows = allRows.filter((r) => !r.isExcluded);
    const excludedRows = allRows.filter((r) => r.isExcluded);

    const lines: string[] = [
      `Employees Payment Summary (${periodLabel})`,
      '----------------------------------------',
      ...includedRows.map(
        (r, i) => `${i + 1}. ${r.pageName}: ${formatCurrency(r.spendUsd, 'USD')}`
      ),
      '----------------------------------------',
      `Total Included (${includedRows.length} pages): ${formatCurrency(totals.includedUsd, 'USD')}`,
    ];

    if (excludedRows.length > 0) {
      lines.push(
        `Minus / Excluded (${excludedRows.length} pages): -${formatCurrency(totals.excludedUsd, 'USD')}`
      );
      lines.push(`Excluded: ${excludedRows.map((r) => r.pageName).join(', ')}`);
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Could not copy summary to clipboard.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
            Employees Payment
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Page-by-page USD spend count. Use Minus to subtract any page from the payable total.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleCopySummary}
            disabled={allRows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Summary
              </>
            )}
          </button>

          {canEdit && totals.excludedCount > 0 && (
            <button
              type="button"
              onClick={() => void handleRestoreAll()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-[#0C5CA8] dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore All ({totals.excludedCount})
            </button>
          )}
        </div>
      </div>

      {/* Error Alert */}
      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Totals Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-[#C9E0F7] dark:border-blue-500/30 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0C5CA8] dark:text-blue-300">
              Total Spend ({periodLabel})
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E5F0FB] dark:bg-blue-500/15 text-[#1668C4] dark:text-blue-400">
              <Wallet className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totals.includedUsd, 'USD')}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.includedCount} of {totals.totalPages} page{totals.totalPages === 1 ? '' : 's'} included
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Minused / Excluded
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Minus className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-extrabold font-mono text-amber-600 dark:text-amber-400 tabular-nums">
            {totals.excludedUsd > 0 ? `-${formatCurrency(totals.excludedUsd, 'USD')}` : '$0.00'}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.excludedCount} page{totals.excludedCount === 1 ? '' : 's'} subtracted
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              All Pages Gross Total
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Calendar className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-2xl sm:text-3xl font-extrabold font-mono text-slate-700 dark:text-slate-200 tabular-nums">
            {formatCurrency(totals.grossUsd, 'USD')}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Before subtracting any page
          </p>
        </div>
      </section>

      {/* Period Filter & Table Card */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] surface-card overflow-hidden">
        {/* Controls Toolbar */}
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
          {/* Period buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'this_month', label: 'This Month' },
                { id: 'all', label: 'All Time' },
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last_7d', label: 'Last 7d' },
                { id: 'last_30d', label: 'Last 30d' },
                { id: 'month', label: 'Month' },
                { id: 'single_day', label: 'Pick Day' },
                { id: 'custom_range', label: 'Date Range' },
              ] as Array<{ id: PaymentPeriodMode; label: string }>
            ).map((opt) => {
              const active = periodMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPeriodMode(opt.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#1668C4] text-white shadow-xs'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}

            {periodMode === 'month' && (
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Select month"
                className="rounded-lg border border-blue-500 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
              >
                {availableMonths.map((mk) => (
                  <option key={mk} value={mk}>
                    {formatMonthLabel(mk)}
                  </option>
                ))}
              </select>
            )}

            {periodMode === 'single_day' && (
              <input
                type="date"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                aria-label="Pick a specific date"
                className="rounded-lg border border-blue-500 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
              />
            )}

            {periodMode === 'custom_range' && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/40 px-2.5 py-1">
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">From</span>
                <input
                  type="date"
                  value={rangeStartDate}
                  onChange={(e) => setRangeStartDate(e.target.value)}
                  aria-label="Start date"
                  className="rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">to</span>
                <input
                  type="date"
                  value={rangeEndDate}
                  onChange={(e) => setRangeEndDate(e.target.value)}
                  aria-label="End date"
                  className="rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none"
                />
                {liveRangeLoading ? (
                  <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 px-1">
                    Syncing Meta…
                  </span>
                ) : effectiveLiveRangeMap ? (
                  <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 px-1">
                    Live Meta
                  </span>
                ) : liveRangeError ? (
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 px-1" title={liveRangeError}>
                    Saved data
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Row Filter Tabs + Search + Bulk Minus */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${totals.totalPages})` },
                  { id: 'included', label: `Included (${totals.includedCount})` },
                  { id: 'excluded', label: `Excluded (${totals.excludedCount})` },
                ] as Array<{ id: RowFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRowFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors tabular-nums whitespace-nowrap ${
                    rowFilter === tab.id
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-none sm:w-56">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder="Filter page name…"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#1668C4] focus:outline-none"
                />
              </div>

              {canEdit && totals.includedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleExcludeAll()}
                  disabled={saving}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Minus All
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Page-by-Page List */}
        {displayedRows.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            {allRows.length === 0
              ? 'No Facebook Pages found yet. Sync campaigns first to see page spend here.'
              : 'No pages match the selected filter.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {/* Table Column Header (desktop) */}
            <div className="hidden sm:grid grid-cols-12 items-center gap-3 px-5 py-2.5 bg-slate-50/80 dark:bg-slate-800/40 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <div className="col-span-6">Page Name</div>
              <div className="col-span-2 text-right">Campaigns</div>
              <div className="col-span-2 text-right">Spent (USD)</div>
              <div className="col-span-2 text-right">Include / Minus</div>
            </div>

            {displayedRows.map((row) => (
              <div
                key={row.pageId}
                className={`grid grid-cols-1 sm:grid-cols-12 items-center gap-3 px-4 sm:px-5 py-3.5 transition-colors ${
                  row.isExcluded
                    ? 'bg-slate-50/60 dark:bg-slate-900/40 opacity-70'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                }`}
              >
                <div className="sm:col-span-6 flex items-center gap-3 min-w-0">
                  <PageAvatar
                    pageName={row.pageName}
                    metaPageId={row.metaPageId}
                    imageUrl={row.profileImageUrl}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div
                      className={`text-sm font-semibold truncate ${
                        row.isExcluded
                          ? 'text-slate-500 dark:text-slate-400 line-through'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {row.pageName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {row.isExcluded ? 'Excluded from total' : `${row.activeCount} active`}
                      {row.clientName && row.clientName !== row.pageName ? ` · ${row.clientName}` : ''}
                      <span className="sm:hidden"> · {row.campaignCount} campaigns</span>
                    </div>
                  </div>
                </div>

                <div className="hidden sm:block sm:col-span-2 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {row.campaignCount} total
                </div>

                <div className="flex sm:block items-center justify-between sm:col-span-2 sm:text-right">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 sm:hidden">
                    Spent ({periodLabel})
                  </span>
                  <span
                    className={`font-mono text-sm sm:text-base font-bold tabular-nums ${
                      row.isExcluded
                        ? 'text-slate-400 dark:text-slate-500 line-through'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatCurrency(row.spendUsd, 'USD')}
                  </span>
                </div>

                <div className="flex items-center justify-end sm:col-span-2">
                  {canEdit ? (
                    row.isExcluded ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleTogglePage(row.pageId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Back
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleTogglePage(row.pageId)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/50 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <Minus className="h-3.5 w-3.5" />
                        Minus
                      </button>
                    )
                  ) : (
                    <span
                      className={`text-xs font-semibold ${
                        row.isExcluded
                          ? 'text-slate-400 dark:text-slate-500'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {row.isExcluded ? 'Excluded' : 'Included'}
                    </span>
                  )}
                </div>
              </div>
            ))}

            {/* Net Payable Total Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-4 bg-slate-50/90 dark:bg-slate-800/50">
              <div className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                Payable Total ({totals.includedCount} included page{totals.includedCount === 1 ? '' : 's'})
                {totals.excludedCount > 0 && (
                  <span className="ml-2 text-xs font-medium text-amber-600 dark:text-amber-400">
                    ({totals.excludedCount} excluded: -{formatCurrency(totals.excludedUsd, 'USD')})
                  </span>
                )}
              </div>
              <div className="font-mono text-lg sm:text-xl font-extrabold text-[#1668C4] dark:text-blue-400 tabular-nums">
                {formatCurrency(totals.includedUsd, 'USD')}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
