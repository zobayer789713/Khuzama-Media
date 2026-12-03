import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  Lock,
  MousePointerClick,
  ShieldAlert,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { fetchPublicShareSnapshot } from '../services/firestoreService';
import { SpendingBarChart, TrendAreaChart } from './Charts';
import { OfflineIndicator, PWAInstallButton } from './PWAComponents';
import { ThemeToggleButton } from '../lib/themeContext';
import { sortCampaignsByPriority } from '../lib/accountFilters';
import { formatCompact, formatCurrency, formatDateShort, formatDateTime, formatNumber } from '../lib/format';
import type {
  AdAccountSharePayload,
  CampaignReportSharePayload,
  DailyPoint,
  SharedSnapshot,
} from '../types';

interface ClientSharePortalProps {
  token: string;
}

type PeriodFilter = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'this_month';

function filterSeries(series: DailyPoint[], period: PeriodFilter): DailyPoint[] {
  if (!series || series.length === 0 || period === 'all') return series || [];
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  const yesterdayStr = y.toISOString().slice(0, 10);

  if (period === 'today') return series.filter((d) => d.date === todayStr);
  if (period === 'yesterday') return series.filter((d) => d.date === yesterdayStr);
  if (period === 'last_7d') {
    const cut = new Date(now);
    cut.setDate(now.getDate() - 7);
    return series.filter((d) => d.date >= cut.toISOString().slice(0, 10));
  }
  if (period === 'last_30d') {
    const cut = new Date(now);
    cut.setDate(now.getDate() - 30);
    return series.filter((d) => d.date >= cut.toISOString().slice(0, 10));
  }
  if (period === 'this_month') {
    return series.filter((d) => d.date.startsWith(todayStr.slice(0, 7)));
  }
  return series;
}

export const ClientSharePortal: React.FC<ClientSharePortalProps> = ({ token }) => {
  const [snapshot, setSnapshot] = useState<SharedSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchPublicShareSnapshot(token)
      .then((res) => {
        if (active) setSnapshot(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const campaignPayload =
    snapshot?.linkType === 'campaign_report'
      ? (snapshot.payload as CampaignReportSharePayload)
      : null;

  const campaignStats = useMemo(() => {
    if (!campaignPayload) return null;
    const list = campaignPayload.campaigns || [];
    let spent = 0;
    let impressions = 0;
    let reach = 0;
    let results = 0;

    const aggregatedDailyMap = new Map<string, { spend: number; results: number }>();

    for (const c of list) {
      const hasSeries = c.dailySeries && c.dailySeries.length > 0;
      const filtered = hasSeries ? filterSeries(c.dailySeries, period) : [];
      if (period === 'all' || !hasSeries) {
        spent += c.amountSpent;
        impressions += c.impressions;
        reach += c.reach;
        results += c.results;
      } else {
        spent += filtered.reduce((s, d) => s + d.spend, 0);
        impressions += filtered.reduce((s, d) => s + d.impressions, 0);
        reach += filtered.reduce((s, d) => s + d.reach, 0);
        results += filtered.reduce((s, d) => s + d.results, 0);
      }

      for (const pt of filtered) {
        const cur = aggregatedDailyMap.get(pt.date) || { spend: 0, results: 0 };
        cur.spend += pt.spend;
        cur.results += pt.results;
        aggregatedDailyMap.set(pt.date, cur);
      }
    }

    const activeCampaigns = list.filter((c) => c.status === 'Active').length;
    const costPerResult = results > 0 ? spent / results : 0;
    const trend = Array.from(aggregatedDailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, vals]) => ({
        label: date.slice(5),
        primary: Number(vals.spend.toFixed(2)),
        secondary: vals.results,
      }));

    return {
      spent,
      impressions,
      reach,
      results,
      costPerResult,
      activeCampaigns,
      trend,
    };
  }, [campaignPayload, period]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-xs">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-blue-100 dark:border-slate-800 border-t-blue-600" />
          <p className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-300">Loading private client report…</p>
        </div>
      </div>
    );
  }

  const isExpired = snapshot?.expiresAt ? snapshot.expiresAt.getTime() < Date.now() : false;

  if (!snapshot || !snapshot.isActive || isExpired) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">Report Link Unavailable</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            This private report link is invalid, has expired, or was disabled by your account manager.
          </p>
        </div>
      </div>
    );
  }

  // --- Client Ad Account Dashboard (Mobile-First Meta Ads Manager Inspired) ---
  if (snapshot.linkType === 'ad_account') {
    const acc = snapshot.payload as AdAccountSharePayload;
    const pct = acc.spendingLimit > 0 ? Math.min(100, Math.round((acc.amountSpent / acc.spendingLimit) * 100)) : 0;

    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 pb-12 transition-colors">
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Lock className="h-3 w-3 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Read-Only Client Account View</span>
              </div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">{acc.accountName}</h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggleButton />
              <PWAInstallButton />
              <span
                className={`text-xs font-semibold ${
                  acc.status === 'Active'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : acc.status === 'In Review'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                }`}
              >
                {acc.status}
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-4xl px-4 pt-5 space-y-5">
          {/* Account Hero Summary */}
          <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#153A75] to-[#1877F2] p-6 text-white shadow-lg">
            <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-2 text-xs text-blue-100">
              <span>{acc.clientName}</span>
              <span className="font-mono">{acc.metaAccountId}</span>
            </div>

            <div className="relative mt-4">
              <div className="text-xs font-medium text-blue-100">Remaining Spending Limit</div>
              <div className="mt-1 text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums">
                {formatCurrency(acc.remainingLimit, acc.currency)}
              </div>
            </div>

            <div className="relative mt-5">
              <div className="flex items-center justify-between text-xs text-blue-100 mb-1.5">
                <span>Spend Utilization</span>
                <span className="tabular-nums font-mono">{pct}% used</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/20 overflow-hidden">
                <div className="h-full rounded-full bg-white transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="relative mt-5 grid grid-cols-3 gap-3 border-t border-white/15 pt-4 text-xs">
              <div>
                <div className="text-blue-100">Spending Limit</div>
                <div className="mt-0.5 text-sm sm:text-base font-bold tabular-nums">
                  {formatCurrency(acc.spendingLimit, acc.currency)}
                </div>
              </div>
              <div>
                <div className="text-blue-100">Total Spent</div>
                <div className="mt-0.5 text-sm sm:text-base font-bold tabular-nums">
                  {formatCurrency(acc.amountSpent, acc.currency)}
                </div>
              </div>
              <div>
                <div className="text-blue-100">Active Campaigns</div>
                <div className="mt-0.5 text-sm sm:text-base font-bold tabular-nums">{acc.activeCampaignCount}</div>
              </div>
            </div>
          </section>

          {/* Secondary Metric Strip */}
          <section className="grid grid-cols-2 gap-3.5">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">Spent Today</div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(acc.spentToday || 0, acc.currency)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
              <div className="text-xs text-slate-500 dark:text-slate-400">Spent This Month</div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(acc.spentThisMonth || 0, acc.currency)}
              </div>
            </div>
          </section>

          {/* Spending Overview Graph */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Spending Overview</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Allocated limit vs. cumulative spend</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Clock className="h-3 w-3" />
                {acc.lastSyncedAt ? `Synced ${formatDateTime(acc.lastSyncedAt)}` : 'Live Allocation'}
              </span>
            </div>
            <SpendingBarChart
              data={acc.spendingChart.map((pt) => ({
                label: pt.label,
                primary: pt.spent,
                secondary: pt.limit,
              }))}
              primaryLabel="Spent"
              secondaryLabel="Limit"
            />
          </section>

          {/* Recent Spending Activity */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <h2 className="text-base font-bold text-slate-900 dark:text-white mb-3">Recent Spending Activity</h2>
            {acc.recentActivity.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No recent limit updates recorded.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {acc.recentActivity.map((item, idx) => (
                  <div key={idx} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">{item.updateType}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {formatDateShort(item.date)} · {formatCurrency(item.previousLimit, acc.currency)} →{' '}
                        {formatCurrency(item.newLimit, acc.currency)}
                      </div>
                    </div>
                    <div
                      className={`text-sm font-bold font-mono tabular-nums ${
                        item.deltaAmount >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {item.deltaAmount >= 0 ? '+' : '-'}
                      {formatCurrency(Math.abs(item.deltaAmount), acc.currency)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>
        <OfflineIndicator />
      </div>
    );
  }

  // --- Client Campaign Report Dashboard (Facebook Page Isolated) ---
  if (!campaignPayload || !campaignStats) return null;
  const inspectedCampaign = campaignPayload.campaigns.find((c) => c.id === selectedCampaignId) || null;

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 pb-12 transition-colors">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            {campaignPayload.profileImageUrl ? (
              <img
                src={campaignPayload.profileImageUrl}
                alt={campaignPayload.pageName}
                referrerPolicy="no-referrer"
                className="h-10 w-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[#1877F2] to-indigo-600 text-sm font-bold text-white shrink-0">
                {campaignPayload.pageName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {campaignPayload.pageName}
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <Lock className="h-3 w-3 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Campaign Performance Report</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggleButton />
            <PWAInstallButton />
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
              aria-label="Reporting period"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="last_7d">Last 7 Days</option>
              <option value="last_30d">Last 30 Days</option>
              <option value="this_month">This Month</option>
            </select>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pt-5 space-y-5">
        {/* Performance Cards */}
        <section className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
          {[
            { label: 'Amount Spent', value: formatCurrency(campaignStats.spent), icon: TrendingUp },
            { label: 'Reach', value: formatCompact(campaignStats.reach), icon: Users },
            { label: 'Impressions', value: formatCompact(campaignStats.impressions), icon: Eye },
            { label: 'Results', value: formatNumber(campaignStats.results), icon: CheckCircle2 },
            { label: 'Cost Per Result', value: formatCurrency(campaignStats.costPerResult), icon: MousePointerClick },
            { label: 'Active Campaigns', value: formatNumber(campaignStats.activeCampaigns), icon: Activity },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs"
            >
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{card.label}</span>
                <card.icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                {card.value}
              </div>
            </div>
          ))}
        </section>

        {/* Performance Graph */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Performance Trend</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Daily spending and conversion results</p>
            </div>
            <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <TrendAreaChart
            data={campaignStats.trend}
            primaryLabel="Daily Spend"
            secondaryLabel="Results"
          />
        </section>

        {/* Campaign List */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Campaigns ({campaignPayload.campaigns.length})
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">Tap any campaign for details</span>
          </div>

          {campaignPayload.campaigns.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No campaigns found for this Facebook Page.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortCampaignsByPriority(campaignPayload.campaigns).map((cmp) => (
                <button
                  key={cmp.id}
                  type="button"
                  onClick={() => setSelectedCampaignId(cmp.id)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors min-h-[64px]"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{cmp.campaignName}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span
                        className={`font-semibold ${
                          cmp.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : cmp.status === 'Paused'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {cmp.status}
                      </span>
                      <span>·</span>
                      <span>{cmp.objective}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <div className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(cmp.amountSpent)}
                      </div>
                      <div className="text-xs text-blue-700 dark:text-blue-400 font-medium tabular-nums">
                        {formatNumber(cmp.results)} results · {formatCurrency(cmp.costPerResult)}/res
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Individual Campaign Results Sheet */}
      {inspectedCampaign && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">{inspectedCampaign.campaignName}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectedCampaign.objective} · {inspectedCampaign.status}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCampaignId(null)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Amount Spent</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(inspectedCampaign.amountSpent)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Results</div>
                <div className="font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                  {formatNumber(inspectedCampaign.results)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Cost Per Result</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(inspectedCampaign.costPerResult)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Reach / Impressions</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCompact(inspectedCampaign.reach)} / {formatCompact(inspectedCampaign.impressions)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">CPC / CTR</div>
                <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(inspectedCampaign.cpc)} · {inspectedCampaign.ctr.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-xs text-slate-500 dark:text-slate-400">Schedule</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200 text-xs">
                  {inspectedCampaign.startDate || 'Active'}
                  {inspectedCampaign.endDate ? ` -> ${inspectedCampaign.endDate}` : ''}
                </div>
              </div>
            </div>

            {inspectedCampaign.dailySeries.length > 0 && (
              <div className="pt-2">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Daily Breakdown</h4>
                <TrendAreaChart
                  data={inspectedCampaign.dailySeries.map((d) => ({
                    label: d.date.slice(5),
                    primary: d.spend,
                    secondary: d.results,
                  }))}
                  primaryLabel="Spend"
                  secondaryLabel="Results"
                  height={180}
                />
              </div>
            )}
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
};
