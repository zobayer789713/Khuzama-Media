import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  Layers,
  Lock,
  Megaphone,
  MousePointerClick,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  UploadCloud,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  fetchPublicShareSnapshot,
  fetchShareRangeInsightsApi,
  syncPublicShareSnapshotApi,
  type LiveRangeInsightRow,
} from '../services/firestoreService';
import { PageAvatar } from './PageAvatar';
import { CampaignThumbnail } from './CampaignThumbnail';
import { ClientRequestPanel } from './ClientRequestPanel';
import { SpendingBarChart, TrendAreaChart } from './Charts';
import { OfflineIndicator, PWAInstallBanner, PWAInstallButton } from './PWAComponents';
import { applyDynamicShareManifest, saveInstalledShareToken } from '../lib/pwa';
import { ThemeToggleButton } from '../lib/themeContext';
import {
  computeWebsiteSalesMetrics,
  filterDailySeriesByPeriod,
  formatDateInTimeZone,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  resolveCampaignResultMetric,
  resolveDailyPointResults,
  resolveEffectiveCampaignStatus,
  sortCampaignsByPriority,
  summarizeCampaignCostMetric,
} from '../lib/accountFilters';
import {
  formatCompact,
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
  formatScheduleDateTime,
} from '../lib/format';
import type {
  AdAccountSharePayload,
  CampaignReportSharePayload,
  CampaignStatus,
  DailyPoint,
  SharedCampaignItem,
  SharedPageGroup,
  SharedSnapshot,
} from '../types';

interface ClientSharePortalProps {
  token: string;
  restoredFromInstall?: boolean;
  onSwitchToStaffLogin?: () => void;
}

type PeriodFilter =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_30d'
  | 'this_month'
  | 'single_day'
  | 'custom_range';
type AdAccountTab = 'campaigns' | 'spending' | 'topup';
type CampaignReportTab = 'report' | 'request';

const AUTO_SYNC_INTERVAL_MS = 15 * 60 * 1000;

const SHARE_TIMEZONE = 'Asia/Dhaka';

function normalizeDateRange(start: string, end: string): [string, string] {
  const s = (start || '').trim();
  const e = (end || '').trim();
  if (s && e && s > e) return [e, s];
  return [s || e, e || s];
}

function getDefaultRangeStart(timeZone: string, daysBack = 3): string {
  return formatDateInTimeZone(new Date(Date.now() - daysBack * 86400000), timeZone);
}

const ZERO_SERIES_POINT: DailyPoint = {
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
};

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function lookupLiveRangeRow(
  liveMap: Map<string, LiveRangeInsightRow> | null,
  campaign: Pick<SharedCampaignItem, 'id'> & { metaCampaignId?: string }
): LiveRangeInsightRow | undefined {
  if (!liveMap || liveMap.size === 0) return undefined;
  const rawId = campaign.metaCampaignId || campaign.id || '';
  return (
    liveMap.get(rawId) ||
    liveMap.get(rawId.replace(/^meta_/, '')) ||
    liveMap.get(campaign.id)
  );
}

function computePeriodStats(
  campaigns: SharedCampaignItem[],
  period: PeriodFilter,
  singleDayDate = '',
  rangeStart = '',
  rangeEnd = '',
  liveRangeMap: Map<string, LiveRangeInsightRow> | null = null
) {
  let spent = 0;
  let impressions = 0;
  let reach = 0;
  let clicks = 0;
  let results = 0;
  const [normStart, normEnd] = normalizeDateRange(rangeStart, rangeEnd);

  const summaryInputs = campaigns.map((c) => {
    const metric = resolveCampaignResultMetric(c);
    if (period === 'all') {
      spent += c.amountSpent;
      impressions += c.impressions;
      reach += c.reach;
      clicks += c.clicks;
      results += metric.resultCount;
      return c;
    }

    if (period === 'custom_range' && liveRangeMap) {
      const liveRow = lookupLiveRangeRow(liveRangeMap, c);
      const pSpent = liveRow ? liveRow.spend : 0;
      const pImpr = liveRow ? liveRow.impressions : 0;
      const pReach = liveRow ? liveRow.reach : 0;
      const pClicks = liveRow ? liveRow.clicks : 0;
      const pResults = liveRow
        ? metric.mode === 'order'
          ? liveRow.purchases
          : metric.mode === 'message'
            ? liveRow.messagingConversations
            : metric.mode === 'lead'
              ? liveRow.leads
              : liveRow.results
        : 0;
      spent += pSpent;
      impressions += pImpr;
      reach += pReach;
      clicks += pClicks;
      results += pResults;
      return {
        ...c,
        amountSpent: pSpent,
        results: pResults,
        purchases: metric.mode === 'order' ? pResults : c.purchases,
        messagingConversations: metric.mode === 'message' ? pResults : c.messagingConversations,
        leads: metric.mode === 'lead' ? pResults : c.leads,
        costPerResult: pResults > 0 && pSpent > 0 ? pSpent / pResults : 0,
      };
    }

    const filtered =
      period === 'single_day'
        ? singleDayDate
          ? filterDailySeriesByPeriod(c.dailySeries || [], 'custom', SHARE_TIMEZONE, singleDayDate, singleDayDate)
          : []
        : period === 'custom_range'
          ? normStart && normEnd
            ? filterDailySeriesByPeriod(c.dailySeries || [], 'custom', SHARE_TIMEZONE, normStart, normEnd)
            : []
          : filterDailySeriesByPeriod(c.dailySeries || [], period, SHARE_TIMEZONE);
    const pSpent = filtered.reduce((s, d) => s + Number(d.spend || 0), 0);
    const pImpr = filtered.reduce((s, d) => s + Number(d.impressions || 0), 0);
    const pReach = filtered.reduce((s, d) => s + Number(d.reach || 0), 0);
    const pClicks = filtered.reduce((s, d) => s + Number(d.clicks || 0), 0);
    const pResults = filtered.reduce((s, d) => s + resolveDailyPointResults(d, metric.mode), 0);

    spent += pSpent;
    impressions += pImpr;
    reach += pReach;
    clicks += pClicks;
    results += pResults;

    return {
      ...c,
      amountSpent: pSpent,
      results: pResults,
      purchases: metric.mode === 'order' ? pResults : c.purchases,
      messagingConversations: metric.mode === 'message' ? pResults : c.messagingConversations,
      leads: metric.mode === 'lead' ? pResults : c.leads,
      costPerResult: pResults > 0 && pSpent > 0 ? pSpent / pResults : 0,
    };
  });

  const activeCampaigns = campaigns.filter((c) => c.status === 'Active').length;
  const costPerResult = results > 0 && spent > 0 ? spent / results : 0;
  const costSummary = summarizeCampaignCostMetric(summaryInputs);

  return {
    spent,
    impressions,
    reach,
    clicks,
    results,
    costPerResult,
    costSummary,
    activeCampaigns,
  };
}

function normalizeSharedCampaigns(campaigns: SharedCampaignItem[]): SharedCampaignItem[] {
  return campaigns.map((c) => {
    const effectiveStatus = resolveEffectiveCampaignStatus(c);
    return effectiveStatus === c.status ? c : { ...c, status: effectiveStatus };
  });
}

export const ClientSharePortal: React.FC<ClientSharePortalProps> = ({
  token,
  restoredFromInstall = false,
  onSwitchToStaffLogin,
}) => {
  const [snapshot, setSnapshot] = useState<SharedSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingLive, setSyncingLive] = useState(false);
  const [hasLiveSyncedOnce, setHasLiveSyncedOnce] = useState(false);
  const [liveSyncError, setLiveSyncError] = useState<string | null>(null);
  const [liveAccountPatch, setLiveAccountPatch] = useState<Partial<AdAccountSharePayload> | null>(null);
  const [liveCampaigns, setLiveCampaigns] = useState<SharedCampaignItem[] | null>(null);
  const [livePageGroups, setLivePageGroups] = useState<SharedPageGroup[] | null>(null);
  const [liveSpendingLimit, setLiveSpendingLimit] = useState<number | null>(null);
  const [liveSpendingLimitNotes, setLiveSpendingLimitNotes] = useState<string | null>(null);
  const [lastLiveSyncAt, setLastLiveSyncAt] = useState<string | null>(null);
  const [nextSyncAt, setNextSyncAt] = useState<number>(() => Date.now() + AUTO_SYNC_INTERVAL_MS);
  const [countdownText, setCountdownText] = useState<string>('15:00');

  const [accountTab, setAccountTab] = useState<AdAccountTab>('campaigns');
  const [campaignTab, setCampaignTab] = useState<CampaignReportTab>('report');
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [singleDayDate, setSingleDayDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(), SHARE_TIMEZONE)
  );
  const [rangeStartDate, setRangeStartDate] = useState<string>(() =>
    getDefaultRangeStart(SHARE_TIMEZONE, 3)
  );
  const [rangeEndDate, setRangeEndDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(), SHARE_TIMEZONE)
  );
  const [liveRangeLoading, setLiveRangeLoading] = useState(false);
  const [liveRangeError, setLiveRangeError] = useState<string | null>(null);
  const [liveRangeKey, setLiveRangeKey] = useState<string>('');
  const [liveRangeMap, setLiveRangeMap] = useState<Map<string, LiveRangeInsightRow> | null>(null);
  const [liveRangeDaily, setLiveRangeDaily] = useState<Record<string, DailyPoint[]>>({});
  const [liveRangeRetryNonce, setLiveRangeRetryNonce] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('Active');
  const [campaignQuery, setCampaignQuery] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [detailsReportTarget, setDetailsReportTarget] = useState<{
    title: string;
    subtitle?: string;
    pageId?: string;
    pageName?: string;
    metaPageId?: string;
    profileImageUrl?: string;
    isPageScoped?: boolean;
    spendingLimit?: number | null;
    spendingLimitNotes?: string;
    limitLabel?: string;
    currencyCode: string;
    campaigns: SharedCampaignItem[];
  } | null>(null);

  const mountedRef = useRef(true);
  const userPickedStatusRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!detailsReportTarget && !selectedCampaignId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedCampaignId) setSelectedCampaignId(null);
        else if (detailsReportTarget) setDetailsReportTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailsReportTarget, selectedCampaignId]);

  const performLiveSync = useCallback(
    async (force = false, allowRetryOnFail = false) => {
      if (!token) return;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setSyncingLive(true);
      setLiveSyncError(null);
      try {
        const res = await syncPublicShareSnapshotApi(token, force);
        if (!mountedRef.current) return;
        if (res?.ok) {
          if (res.account) setLiveAccountPatch(res.account);
          if (Array.isArray(res.pageGroups)) setLivePageGroups(res.pageGroups);
          if (Array.isArray(res.campaigns)) setLiveCampaigns(res.campaigns);
          if (
            res.linkType === 'campaign_report' &&
            typeof res.spendingLimit === 'number' &&
            Number.isFinite(res.spendingLimit) &&
            res.spendingLimit > 0
          ) {
            setLiveSpendingLimit(res.spendingLimit);
          }
          if (res.linkType === 'campaign_report' && typeof res.spendingLimitNotes === 'string') {
            setLiveSpendingLimitNotes(res.spendingLimitNotes);
          }
          if (res.campaignsSynced === false || (res.linkType === 'ad_account' && !Array.isArray(res.campaigns))) {
            setLiveSyncError(
              res.campaignsError || 'Showing saved campaign list — live Meta campaign refresh is temporarily busy.'
            );
          } else {
            if (res.syncedAt) setLastLiveSyncAt(res.syncedAt);
            setLiveSyncError(null);
          }
          setHasLiveSyncedOnce(true);
        } else {
          const errText =
            res?.message ||
            res?.error ||
            'Could not reach live Meta sync server right now. Showing saved snapshot.';
          if (allowRetryOnFail) {
            retryTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current) {
                void performLiveSync(false, false);
              }
            }, 4_500);
          } else {
            setLiveSyncError(errText);
            setHasLiveSyncedOnce(true);
          }
        }
      } finally {
        if (mountedRef.current) {
          setSyncingLive(false);
          setNextSyncAt(Date.now() + AUTO_SYNC_INTERVAL_MS);
        }
      }
    },
    [token]
  );

  // Initial load + initial live sync + automatic 15-minute background sync
  useEffect(() => {
    let active = true;
    userPickedStatusRef.current = false;
    setStatusFilter('Active');
    setLoading(true);
    setHasLiveSyncedOnce(false);
    setLiveSyncError(null);
    setLiveAccountPatch(null);
    setLiveCampaigns(null);
    setLivePageGroups(null);
    setLiveSpendingLimit(null);
    setLiveSpendingLimitNotes(null);
    setLastLiveSyncAt(null);
    setDetailsReportTarget(null);
    setLiveRangeLoading(false);
    setLiveRangeError(null);
    setLiveRangeKey('');
    setLiveRangeMap(null);
    setLiveRangeDaily({});

    fetchPublicShareSnapshot(token)
      .then((res) => {
        if (!active) return;
        setSnapshot(res);
        setLoading(false);
        const isExpired = res?.expiresAt ? res.expiresAt.getTime() < Date.now() : false;
        if (res && res.isActive && !isExpired) {
          void performLiveSync(false, true);
        } else {
          setHasLiveSyncedOnce(true);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
          setHasLiveSyncedOnce(true);
        }
      });

    const intervalId = window.setInterval(() => {
      void performLiveSync(true, false);
    }, AUTO_SYNC_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [token, performLiveSync]);

  // Live countdown clock until next 15-minute sync
  useEffect(() => {
    const tick = () => {
      setCountdownText(formatCountdown(nextSyncAt - Date.now()));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [nextSyncAt]);

  const effectiveAccount = useMemo<AdAccountSharePayload | null>(() => {
    if (snapshot?.linkType !== 'ad_account') return null;
    const base = snapshot.payload as AdAccountSharePayload;
    const normalizedCampaigns = normalizeSharedCampaigns(liveCampaigns ?? base.campaigns ?? []);
    const activeCount = normalizedCampaigns.filter((c) => c.status === 'Active').length;
    const merged: AdAccountSharePayload = {
      ...base,
      ...(liveAccountPatch || {}),
      campaigns: normalizedCampaigns,
      activeCampaignCount:
        normalizedCampaigns.length > 0
          ? activeCount
          : (liveAccountPatch?.activeCampaignCount ?? base.activeCampaignCount),
      lastSyncedAt: lastLiveSyncAt || liveAccountPatch?.lastSyncedAt || base.lastSyncedAt,
    };
    if (merged.spendingLimit > 0 || merged.amountSpent > 0) {
      merged.remainingLimit = Number((merged.spendingLimit - merged.amountSpent).toFixed(2));
    }
    return merged;
  }, [snapshot, liveAccountPatch, liveCampaigns, lastLiveSyncAt]);

  const effectiveCampaignPayload = useMemo<CampaignReportSharePayload | null>(() => {
    if (snapshot?.linkType !== 'campaign_report') return null;
    const base = snapshot.payload as CampaignReportSharePayload;
    const hasLiveGroups = Array.isArray(livePageGroups) && livePageGroups.length > 0;
    const hasBaseGroups = Array.isArray(base.pageGroups) && base.pageGroups.length > 0;
    const rawPageGroups = hasLiveGroups ? livePageGroups : hasBaseGroups ? base.pageGroups : undefined;
    const pageGroups = rawPageGroups
      ? rawPageGroups.map((g) => {
          const baseMatch = base.pageGroups?.find(
            (bg) =>
              (g.pageId && bg.pageId === g.pageId) ||
              (g.metaPageId && bg.metaPageId === g.metaPageId) ||
              (g.pageName && bg.pageName === g.pageName)
          );
          return {
            ...g,
            spendingLimit: g.spendingLimit ?? baseMatch?.spendingLimit,
            campaigns: normalizeSharedCampaigns(g.campaigns || []),
          };
        })
      : undefined;
    const campaigns =
      pageGroups && pageGroups.length > 0
        ? Array.from(
            new Map(pageGroups.flatMap((g) => g.campaigns).map((c) => [c.id, c])).values()
          )
        : liveCampaigns
          ? normalizeSharedCampaigns(liveCampaigns)
          : normalizeSharedCampaigns(base.campaigns ?? []);
    return {
      ...base,
      spendingLimit: liveSpendingLimit ?? base.spendingLimit,
      spendingLimitNotes:
        liveSpendingLimitNotes !== null
          ? liveSpendingLimitNotes || undefined
          : base.spendingLimitNotes,
      pageGroups,
      campaigns,
      lastSyncedAt: lastLiveSyncAt || base.lastSyncedAt,
    };
  }, [snapshot, liveCampaigns, livePageGroups, liveSpendingLimit, liveSpendingLimitNotes, lastLiveSyncAt]);

  const reportInstallLabel = useMemo(() => {
    if (effectiveAccount) return effectiveAccount.accountName || 'Ad Account';
    if (effectiveCampaignPayload) {
      const isMerged = Boolean(
        effectiveCampaignPayload.pageGroups && effectiveCampaignPayload.pageGroups.length > 1
      );
      return isMerged && effectiveCampaignPayload.clientName
        ? effectiveCampaignPayload.clientName
        : effectiveCampaignPayload.pageName || 'Campaign Report';
    }
    return 'Client Report';
  }, [effectiveAccount, effectiveCampaignPayload]);

  const isAdAccountReport = snapshot?.linkType === 'ad_account';

  // Scope the web app manifest to this client's private share URL so installing
  // pins their isolated report rather than the admin login screen.
  useEffect(() => {
    if (!snapshot || !snapshot.isActive) return;
    const description = isAdAccountReport
      ? `${reportInstallLabel} — Ad Account Overview & Campaign Insights`
      : `${reportInstallLabel} — Ad Campaign Performance Report`;
    const cleanupManifest = applyDynamicShareManifest({
      token,
      targetName: reportInstallLabel,
      description,
    });

    const handleInstalled = () => {
      saveInstalledShareToken(token, reportInstallLabel);
    };
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      window.removeEventListener('appinstalled', handleInstalled);
      cleanupManifest();
    };
  }, [snapshot, token, reportInstallLabel, isAdAccountReport]);

  const persistShareForInstall = useCallback(() => {
    saveInstalledShareToken(token, reportInstallLabel);
  }, [token, reportInstallLabel]);

  const activeCampaignList = useMemo<SharedCampaignItem[]>(() => {
    if (effectiveAccount) return effectiveAccount.campaigns || [];
    if (effectiveCampaignPayload) return effectiveCampaignPayload.campaigns || [];
    return [];
  }, [effectiveAccount, effectiveCampaignPayload]);

  // Auto-switch between "Active" and "All" cleanly without letting a stale pre-sync
  // snapshot lock out newly synced Active campaigns when live Meta data arrives
  useEffect(() => {
    if (userPickedStatusRef.current) return;
    if (activeCampaignList.length === 0) return;
    const hasActive = activeCampaignList.some((c) => c.status === 'Active');
    if (hasActive && statusFilter !== 'Active') {
      setStatusFilter('Active');
    } else if (!hasActive && !syncingLive && hasLiveSyncedOnce && statusFilter === 'Active') {
      setStatusFilter('All');
    }
  }, [statusFilter, activeCampaignList, syncingLive, hasLiveSyncedOnce]);

  const filterAndSortCampaigns = useCallback(
    (source: SharedCampaignItem[]) => {
      const q = campaignQuery.trim().toLowerCase();
      const filtered = source.filter((c) => {
        if (statusFilter !== 'All' && c.status !== statusFilter) return false;
        if (q) {
          const hit =
            c.campaignName.toLowerCase().includes(q) ||
            (c.pageName || '').toLowerCase().includes(q) ||
            c.objective.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });
      return sortCampaignsByPriority(filtered);
    },
    [statusFilter, campaignQuery]
  );

  const inspectedCampaign = useMemo(
    () => activeCampaignList.find((c) => c.id === selectedCampaignId) || null,
    [activeCampaignList, selectedCampaignId]
  );

  const activeRangeTuple = useMemo(
    () => normalizeDateRange(rangeStartDate, rangeEndDate),
    [rangeStartDate, rangeEndDate]
  );
  const activeRangeKey = `${activeRangeTuple[0]}|${activeRangeTuple[1]}`;
  const effectiveLiveRangeMap =
    period === 'custom_range' && liveRangeKey === activeRangeKey ? liveRangeMap : null;

  const isExpired = snapshot?.expiresAt ? snapshot.expiresAt.getTime() < Date.now() : false;

  // Query Meta live backend whenever the client selects a From – To date range
  useEffect(() => {
    if (!snapshot || !snapshot.isActive || isExpired) return;
    if (period !== 'custom_range' || !token) return;
    const [ns, ne] = activeRangeTuple;
    if (!ns || !ne) return;
    if (liveRangeKey === activeRangeKey && liveRangeMap !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLiveRangeLoading(true);
      setLiveRangeError(null);
      try {
        const res = await fetchShareRangeInsightsApi({ token, since: ns, until: ne });
        if (cancelled) return;
        const map = new Map<string, LiveRangeInsightRow>();
        for (const row of res.rows || []) {
          map.set(row.metaCampaignId, row);
          map.set(`meta_${row.metaCampaignId}`, row);
        }
        setLiveRangeMap(map);
        setLiveRangeDaily(res.dailyByCampaign || {});
        setLiveRangeKey(activeRangeKey);
      } catch (err: any) {
        if (cancelled) return;
        setLiveRangeError(err?.message || 'Using saved daily data (live Meta server busy).');
      } finally {
        if (!cancelled) setLiveRangeLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [snapshot, isExpired, period, token, activeRangeTuple, activeRangeKey, liveRangeKey, liveRangeMap, liveRangeRetryNonce]);

  const customRangeSummary = useMemo(() => {
    if (period !== 'custom_range') return null;
    const [ns, ne] = activeRangeTuple;
    if (!ns || !ne) return null;
    const stats = computePeriodStats(
      activeCampaignList,
      'custom_range',
      singleDayDate,
      ns,
      ne,
      effectiveLiveRangeMap
    );
    const pageBreakdown =
      effectiveCampaignPayload?.pageGroups && effectiveCampaignPayload.pageGroups.length > 1
        ? effectiveCampaignPayload.pageGroups.map((g, idx) => {
            const gSpend = effectiveLiveRangeMap
              ? g.campaigns.reduce(
                  (s, c) => s + (lookupLiveRangeRow(effectiveLiveRangeMap, c)?.spend ?? 0),
                  0
                )
              : g.campaigns.reduce(
                  (s, c) =>
                    s +
                    filterDailySeriesByPeriod(c.dailySeries || [], 'custom', SHARE_TIMEZONE, ns, ne).reduce(
                      (ds, d) => ds + Number(d.spend || 0),
                      0
                    ),
                  0
                );
            return {
              key: g.pageId || g.metaPageId || `${g.pageName}-${idx}`,
              pageName: g.pageName,
              spend: gSpend,
            };
          })
        : [];
    return { stats, pageBreakdown, ns, ne };
  }, [
    period,
    activeRangeTuple,
    activeCampaignList,
    singleDayDate,
    effectiveLiveRangeMap,
    effectiveCampaignPayload,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-xs">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-blue-100 dark:border-slate-800 border-t-blue-600" />
          <p className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-300">
            Loading private client report…
          </p>
        </div>
      </div>
    );
  }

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
          {restoredFromInstall && onSwitchToStaffLogin && (
            <button
              type="button"
              onClick={onSwitchToStaffLogin}
              className="mt-5 inline-flex items-center justify-center rounded-xl bg-[#1668C4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1256a3] transition-colors"
            >
              Switch to Khuzama Login
            </button>
          )}
        </div>
      </div>
    );
  }

  const syncControlStrip = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs shadow-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-600 dark:text-slate-300 min-w-0">
        {syncingLive ? (
          <span className="font-medium text-blue-700 dark:text-blue-400">
            Syncing live campaigns from Meta…
          </span>
        ) : liveSyncError ? (
          <span className="font-medium text-amber-700 dark:text-amber-400">
            {liveSyncError}
          </span>
        ) : (
          <span className="font-medium text-emerald-700 dark:text-emerald-400">
            {(effectiveAccount?.lastSyncedAt || effectiveCampaignPayload?.lastSyncedAt)
              ? `Synced ${formatDateTime(
                  (effectiveAccount?.lastSyncedAt || effectiveCampaignPayload?.lastSyncedAt)!
                )}`
              : 'Live Meta Snapshot'}
          </span>
        )}
        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          Auto-sync in {countdownText}
        </span>
      </div>
      <button
        type="button"
        disabled={syncingLive}
        onClick={() => void performLiveSync(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-1 font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 transition-colors"
      >
        <RefreshCw className={`h-3 w-3 ${syncingLive ? 'animate-spin' : ''}`} />
        {syncingLive ? 'Syncing…' : liveSyncError ? 'Retry Sync' : 'Sync Now'}
      </button>
    </div>
  );

  const getPeriodLabel = () => {
    if (period === 'today') return 'Today';
    if (period === 'yesterday') return 'Yesterday';
    if (period === 'this_month') return 'This Month';
    if (period === 'last_7d') return 'Last 7d';
    if (period === 'last_30d') return 'Last 30d';
    if (period === 'single_day' && singleDayDate) return formatDateShort(singleDayDate);
    if (period === 'custom_range') {
      const [ns, ne] = normalizeDateRange(rangeStartDate, rangeEndDate);
      if (ns && ne) {
        return ns === ne ? formatDateShort(ns) : `${formatDateShort(ns)} – ${formatDateShort(ne)}`;
      }
      return 'Date Range';
    }
    return '';
  };

  const filterSeriesForActivePeriod = (series?: DailyPoint[]) => {
    if (period === 'all') return series || [];
    if (period === 'single_day') {
      return singleDayDate
        ? filterDailySeriesByPeriod(series || [], 'custom', SHARE_TIMEZONE, singleDayDate, singleDayDate)
        : [];
    }
    if (period === 'custom_range') {
      const [ns, ne] = normalizeDateRange(rangeStartDate, rangeEndDate);
      return ns && ne
        ? filterDailySeriesByPeriod(series || [], 'custom', SHARE_TIMEZONE, ns, ne)
        : [];
    }
    return filterDailySeriesByPeriod(series || [], period, SHARE_TIMEZONE);
  };

  const renderCampaignFilterToolbar = () => {
    const activeCount = activeCampaignList.filter((c) => c.status === 'Active').length;
    const pausedCount = activeCampaignList.filter((c) => c.status === 'Paused').length;
    const completedCount = activeCampaignList.filter((c) => c.status === 'Completed').length;

    return (
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
            <input
              type="search"
              value={campaignQuery}
              onChange={(e) => setCampaignQuery(e.target.value)}
              placeholder="Search campaigns by name or objective…"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
            aria-label="Reporting period"
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Time (Maximum)</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="last_7d">Last 7 Days</option>
            <option value="last_30d">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="single_day">Pick Any Day</option>
            <option value="custom_range">Date Range (From – To)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'Active' as const, label: `Active (${activeCount})` },
              { id: 'All' as const, label: `All (${activeCampaignList.length})` },
              { id: 'Paused' as const, label: `Paused (${pausedCount})` },
              { id: 'Completed' as const, label: `Completed (${completedCount})` },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  userPickedStatusRef.current = true;
                  setStatusFilter(st.id);
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  statusFilter === st.id
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'today', label: 'Today' },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'custom_range', label: 'Date Range' },
            ] as const).map((dOpt) => (
              <button
                key={dOpt.id}
                type="button"
                onClick={() => setPeriod(dOpt.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  period === dOpt.id
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {dOpt.label}
              </button>
            ))}
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 transition-colors ${
                period === 'single_day'
                  ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              <Calendar className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <input
                type="date"
                value={singleDayDate}
                onChange={(e) => {
                  setSingleDayDate(e.target.value);
                  setPeriod(e.target.value ? 'single_day' : 'all');
                }}
                aria-label="Pick a specific date for campaign spend"
                className="bg-transparent text-[11px] font-semibold text-slate-800 dark:text-slate-100 focus:outline-none py-0.5"
              />
            </div>
          </div>
        </div>

        {period === 'custom_range' && (
          <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-300">
                  <Calendar className="h-3.5 w-3.5 shrink-0" />
                  From
                </span>
                <input
                  type="date"
                  value={rangeStartDate}
                  onChange={(e) => setRangeStartDate(e.target.value)}
                  aria-label="Start date"
                  className="rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
                <span className="text-slate-500 dark:text-slate-400">to</span>
                <input
                  type="date"
                  value={rangeEndDate}
                  onChange={(e) => setRangeEndDate(e.target.value)}
                  aria-label="End date"
                  className="rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 tabular-nums inline-flex items-center gap-1.5">
                  {liveRangeLoading ? (
                    <>
                      <RefreshCw className="h-3 w-3 animate-spin" />
                      Syncing live Meta…
                    </>
                  ) : effectiveLiveRangeMap ? (
                    `Live Meta · ${getPeriodLabel()}`
                  ) : liveRangeError ? (
                    `Saved data · ${getPeriodLabel()}`
                  ) : (
                    `Active: ${getPeriodLabel()}`
                  )}
                </span>
                {liveRangeError && !liveRangeLoading && (
                  <button
                    type="button"
                    onClick={() => {
                      setLiveRangeKey('');
                      setLiveRangeMap(null);
                      setLiveRangeRetryNonce((n) => n + 1);
                    }}
                    className="rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>

            {customRangeSummary && (
              <div className="rounded-lg border border-blue-200/80 dark:border-blue-800/60 bg-white/90 dark:bg-slate-900/80 px-3 py-2.5 space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Total Spent ({getPeriodLabel()})
                    </div>
                    <div className="mt-0.5 text-sm sm:text-base font-mono font-extrabold text-blue-700 dark:text-blue-300 tabular-nums">
                      {liveRangeLoading
                        ? 'Calculating…'
                        : formatCurrency(
                            customRangeSummary.stats.spent,
                            effectiveAccount?.currency || 'USD'
                          )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {customRangeSummary.stats.costSummary.primaryResultLabel}
                    </div>
                    <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {liveRangeLoading ? '—' : formatNumber(customRangeSummary.stats.results)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Impressions
                    </div>
                    <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {liveRangeLoading ? '—' : formatCompact(customRangeSummary.stats.impressions)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Reach
                    </div>
                    <div className="mt-0.5 text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {liveRangeLoading ? '—' : formatCompact(customRangeSummary.stats.reach)}
                    </div>
                  </div>
                </div>
                {customRangeSummary.pageBreakdown.length > 1 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 dark:border-slate-800 pt-2 text-[11px] tabular-nums">
                    {customRangeSummary.pageBreakdown.map((pb) => (
                      <span key={pb.key} className="text-slate-600 dark:text-slate-300">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">{pb.pageName}:</span>{' '}
                        <span className="font-mono font-bold text-blue-700 dark:text-blue-400">
                          {formatCurrency(pb.spend, effectiveAccount?.currency || 'USD')}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                {liveRangeError && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    {liveRangeError}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderCampaignSectionBody = (
    sourceCampaigns: SharedCampaignItem[],
    currencyCode = 'USD',
    emptyMessage = 'No campaigns found for this account yet.',
    showSyncStrip = true,
    detailsTrigger?: { label?: string; onOpen: () => void }
  ) => {
    const filteredList = filterAndSortCampaigns(sourceCampaigns);
    const currentMonthKey = getCurrentMonthKey();
    const sectionHeading =
      statusFilter === 'Active'
        ? `Active Campaigns (${filteredList.length})`
        : statusFilter === 'All'
          ? `All Campaigns (${filteredList.length})`
          : `${statusFilter} Campaigns (${filteredList.length})`;

    return (
      <div className="space-y-4">
        {showSyncStrip && syncControlStrip}

        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {sectionHeading}
              </h2>
              {detailsTrigger && (
                <button
                  type="button"
                  onClick={detailsTrigger.onOpen}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-1 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 transition-colors cursor-pointer"
                >
                  <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                  <span>{detailsTrigger.label || 'Details Report'}</span>
                </button>
              )}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Tap card for full breakdown</span>
          </div>

          {filteredList.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center text-sm text-slate-500 dark:text-slate-400 space-y-3">
              <p>{emptyMessage}</p>
              {statusFilter === 'Active' && sourceCampaigns.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    userPickedStatusRef.current = true;
                    setStatusFilter('All');
                  }}
                  className="inline-flex items-center justify-center rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors cursor-pointer"
                >
                  Show All Campaigns ({sourceCampaigns.length})
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {filteredList.map((cmp) => {
                const metric = resolveCampaignResultMetric(cmp);
                const liveRangeRow =
                  period === 'custom_range'
                    ? lookupLiveRangeRow(effectiveLiveRangeMap, cmp)
                    : undefined;
                const rawCmpKey = cmp.id.replace(/^meta_/, '');
                const liveCmpDaily =
                  period === 'custom_range' && effectiveLiveRangeMap
                    ? liveRangeDaily[cmp.id] || liveRangeDaily[rawCmpKey]
                    : undefined;
                const periodSeries =
                  period !== 'all'
                    ? liveCmpDaily || filterSeriesForActivePeriod(cmp.dailySeries)
                    : null;
                const rowSpent =
                  period === 'all'
                    ? cmp.amountSpent
                    : effectiveLiveRangeMap
                      ? liveRangeRow?.spend ?? 0
                      : (periodSeries || []).reduce((s, d) => s + Number(d.spend || 0), 0);
                const rowResults =
                  period === 'all'
                    ? metric.resultCount
                    : effectiveLiveRangeMap
                      ? liveRangeRow
                        ? metric.mode === 'order'
                          ? liveRangeRow.purchases
                          : metric.mode === 'message'
                            ? liveRangeRow.messagingConversations
                            : metric.mode === 'lead'
                              ? liveRangeRow.leads
                              : liveRangeRow.results
                        : 0
                      : (periodSeries || []).reduce((s, d) => s + resolveDailyPointResults(d, metric.mode), 0);
                const rowCost =
                  rowResults > 0 && rowSpent > 0
                    ? rowSpent / rowResults
                    : period === 'all'
                      ? metric.costValue
                      : 0;
                const rowReach =
                  period === 'all'
                    ? cmp.reach
                    : effectiveLiveRangeMap
                      ? liveRangeRow?.reach ?? 0
                      : (periodSeries || []).reduce((s, d) => s + Number(d.reach || 0), 0);
                const rowImpr =
                  period === 'all'
                    ? cmp.impressions
                    : effectiveLiveRangeMap
                      ? liveRangeRow?.impressions ?? 0
                      : (periodSeries || []).reduce((s, d) => s + Number(d.impressions || 0), 0);
                const rowClicks =
                  period === 'all'
                    ? cmp.clicks
                    : effectiveLiveRangeMap
                      ? liveRangeRow?.clicks ?? 0
                      : (periodSeries || []).reduce((s, d) => s + Number(d.clicks || 0), 0);
                const rowCtr =
                  period === 'all'
                    ? cmp.ctr
                    : rowImpr > 0
                      ? (rowClicks / rowImpr) * 100
                      : 0;
                const salesMetrics =
                  metric.mode === 'order'
                    ? computeWebsiteSalesMetrics(
                        cmp,
                        period === 'all'
                          ? null
                          : periodSeries && periodSeries.length > 0
                            ? periodSeries
                            : [ZERO_SERIES_POINT]
                      )
                    : null;
                const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
                const statusTextCls =
                  cmp.status === 'Active'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : cmp.status === 'Paused'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400';

                return (
                  <button
                    key={cmp.id}
                    type="button"
                    onClick={() => setSelectedCampaignId(cmp.id)}
                    className={`w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-left shadow-xs hover:border-blue-300 dark:hover:border-blue-700 active:scale-[0.995] transition-all ${
                      cmp.status === 'Completed' ? 'opacity-80' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <CampaignThumbnail
                        src={cmp.thumbnailUrl}
                        alt={cmp.campaignName}
                        size="md"
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold">
                          <span className={statusTextCls}>{cmp.status}</span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400 truncate">{cmp.objective}</span>
                        </div>
                        <div className="mt-1 text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                          {cmp.campaignName}
                        </div>
                        {cmp.pageName && (
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {cmp.pageName}
                          </div>
                        )}
                      </div>
                      <ChevronRight className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0 mt-1" />
                    </div>

                    <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                          {period !== 'all' ? getPeriodLabel() || 'Spent' : 'Spent'}
                        </div>
                        <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(rowSpent, currencyCode)}
                        </div>
                        <div className="text-[10px] font-medium text-blue-700 dark:text-blue-400 tabular-nums">
                          This mo: {formatCurrency(monthSpend, currencyCode)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          {metric.resultShortLabel}
                        </div>
                        <div className="mt-0.5 text-xs sm:text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                          {formatNumber(rowResults)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          {metric.costShortLabel}
                        </div>
                        <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(rowCost, currencyCode)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                          Reach
                        </div>
                        <div className="mt-0.5 text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCompact(rowReach)}
                        </div>
                      </div>
                    </div>

                    {salesMetrics && (
                      <div className="mt-2.5 grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-2.5 py-2">
                        <div title="3-Second Video Plays ÷ Impressions × 100">
                          <div className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Hook Rate
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] sm:text-xs font-bold font-mono tabular-nums ${
                              salesMetrics.hasVideoData && salesMetrics.hookRate >= 30
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : salesMetrics.hasVideoData && salesMetrics.hookRate >= 20
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {salesMetrics.hasVideoData ? `${salesMetrics.hookRate.toFixed(1)}%` : '—'}
                          </div>
                        </div>
                        <div title="ThruPlays ÷ 3-Second Video Plays × 100">
                          <div className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            Hold Rate
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] sm:text-xs font-bold font-mono tabular-nums ${
                              salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 25
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 15
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {salesMetrics.hasThruPlayData ? `${salesMetrics.holdRate.toFixed(1)}%` : '—'}
                          </div>
                        </div>
                        <div title={`All CTR: ${salesMetrics.ctrAll.toFixed(2)}% · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`}>
                          <div className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            CTR
                          </div>
                          <div className="mt-0.5 text-[11px] sm:text-xs font-bold font-mono text-slate-800 dark:text-slate-100 tabular-nums">
                            {salesMetrics.displayCtr.toFixed(2)}%
                          </div>
                        </div>
                        <div title="Website Purchase ROAS">
                          <div className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                            ROAS
                          </div>
                          <div
                            className={`mt-0.5 text-[11px] sm:text-xs font-bold font-mono tabular-nums ${
                              !salesMetrics.hasRoas
                                ? 'text-slate-400 dark:text-slate-500'
                                : salesMetrics.roas >= 2
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : salesMetrics.roas >= 1
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {salesMetrics.hasRoas ? `${salesMetrics.roas.toFixed(2)}x` : '—'}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="tabular-nums">
                        Start: {formatScheduleDateTime(cmp.startDate, '—')}
                      </span>
                      <span className="tabular-nums">
                        End: {cmp.endDate ? formatScheduleDateTime(cmp.endDate) : 'Ongoing'}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="tabular-nums">
                        Budget: {formatCurrency(cmp.budget, currencyCode)}/{cmp.budgetType === 'daily' ? 'day' : 'total'}
                      </span>
                      {salesMetrics ? (
                        <span
                          className="tabular-nums"
                          title={
                            salesMetrics.hasExactOutboundClicks
                              ? `Outbound Link Clicks: ${formatNumber(salesMetrics.outboundClicks)} · Link Clicks: ${formatNumber(salesMetrics.linkClicks)} · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`
                              : `Outbound / Link Clicks: ${formatNumber(salesMetrics.linkClicks)} · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`
                          }
                        >
                          {formatCompact(rowImpr)} impr · {formatCompact(salesMetrics.displayOutboundClicks)} outbound
                        </span>
                      ) : (
                        <span className="tabular-nums">
                          {formatCompact(rowImpr)} impr · {rowCtr.toFixed(2)}% CTR
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  };

  // Reusable Meta Ads Manager Mobile App Campaign Feed (single account or single page)
  const renderMetaAdsManagerCampaigns = (
    currencyCode = 'USD',
    emptyMessage = 'No campaigns found for this account yet.',
    detailsTrigger?: { label?: string; onOpen: () => void }
  ) => {
    return (
      <div className="space-y-4">
        {renderCampaignFilterToolbar()}
        {renderCampaignSectionBody(activeCampaignList, currencyCode, emptyMessage, true, detailsTrigger)}
      </div>
    );
  };

  // --- Details Report Modal (Monthly Spend, Impressions, Reach, Results & Trend Chart) ---
  const renderDetailsReportModal = () => {
    if (!detailsReportTarget) return null;

    const liveGroupCampaigns = detailsReportTarget.isPageScoped
      ? effectiveCampaignPayload?.pageGroups?.find(
          (g) =>
            (detailsReportTarget.pageId && g.pageId === detailsReportTarget.pageId) ||
            (detailsReportTarget.metaPageId && g.metaPageId === detailsReportTarget.metaPageId) ||
            (detailsReportTarget.pageName && g.pageName === detailsReportTarget.pageName)
        )?.campaigns
      : undefined;
    const targetCampaigns =
      liveGroupCampaigns ??
      (detailsReportTarget.isPageScoped
        ? detailsReportTarget.campaigns
        : activeCampaignList.length > 0
          ? activeCampaignList
          : detailsReportTarget.campaigns);
    const currencyCode = detailsReportTarget.currencyCode || 'USD';
    const stats = computePeriodStats(
      targetCampaigns,
      period,
      singleDayDate,
      rangeStartDate,
      rangeEndDate,
      effectiveLiveRangeMap
    );
    const cs = stats.costSummary;
    const currentMonthKey = getCurrentMonthKey();
    const spentThisMonth = targetCampaigns.reduce(
      (sum, c) => sum + getCampaignMonthlySpend(c, currentMonthKey),
      0
    );
    const lifetimeSpentTotal = targetCampaigns.reduce(
      (sum, c) => sum + Math.max(0, Number(c.amountSpent || 0)),
      0
    );
    const limitValue =
      detailsReportTarget.spendingLimit && detailsReportTarget.spendingLimit > 0
        ? detailsReportTarget.spendingLimit
        : 0;

    const kpiCards = [
      { label: 'Spent This Month', value: formatCurrency(spentThisMonth, currencyCode), icon: Wallet },
      { label: 'Amount Spent', value: formatCurrency(stats.spent, currencyCode), icon: TrendingUp },
      { label: 'Impressions', value: formatCompact(stats.impressions), icon: Eye },
      { label: 'Reach', value: formatCompact(stats.reach), icon: Users },
    ];

    if (cs.mode === 'mixed' && cs.hasMsgCampaigns && cs.hasOrderCampaigns) {
      kpiCards.push(
        { label: 'Messages', value: formatNumber(cs.msgCount), icon: CheckCircle2 },
        { label: 'Cost / Message', value: formatCurrency(cs.costPerMessage, currencyCode), icon: MousePointerClick },
        { label: 'Orders', value: formatNumber(cs.orderCount), icon: CheckCircle2 },
        { label: 'Cost / Order', value: formatCurrency(cs.costPerOrder, currencyCode), icon: MousePointerClick },
        { label: 'Active Campaigns', value: formatNumber(stats.activeCampaigns), icon: Activity }
      );
    } else {
      kpiCards.push(
        {
          label: cs.primaryResultLabel,
          value: formatNumber(period === 'all' ? cs.primaryResultCount : stats.results),
          icon: CheckCircle2,
        },
        {
          label: cs.primaryCostLabel,
          value: formatCurrency(
            period === 'all' ? cs.primaryCostValue || stats.costPerResult : stats.costPerResult,
            currencyCode
          ),
          icon: MousePointerClick,
        },
        { label: 'Active Campaigns', value: formatNumber(stats.activeCampaigns), icon: Activity }
      );
    }

    const dailyAgg = new Map<string, { spend: number; results: number }>();
    for (const cmp of targetCampaigns) {
      const metric = resolveCampaignResultMetric(cmp);
      const rawKey = cmp.id.replace(/^meta_/, '');
      const liveSeries =
        period === 'custom_range' && effectiveLiveRangeMap
          ? liveRangeDaily[cmp.id] || liveRangeDaily[rawKey]
          : undefined;
      const series =
        period === 'all'
          ? cmp.dailySeries || []
          : liveSeries
            ? liveSeries
            : filterSeriesForActivePeriod(cmp.dailySeries);
      for (const pt of series) {
        if (!pt.date) continue;
        const prev = dailyAgg.get(pt.date) || { spend: 0, results: 0 };
        prev.spend += Number(pt.spend || 0);
        prev.results += resolveDailyPointResults(pt, metric.mode);
        dailyAgg.set(pt.date, prev);
      }
    }
    const aggregatedSeries = Array.from(dailyAgg.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, vals]) => ({
        label: date.slice(5),
        primary: Number(vals.spend.toFixed(2)),
        secondary: vals.results,
      }));

    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4"
        onClick={() => setDetailsReportTarget(null)}
      >
        <div
          className="w-full max-w-2xl rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {detailsReportTarget.pageName && (
                <PageAvatar
                  pageName={detailsReportTarget.pageName}
                  metaPageId={detailsReportTarget.metaPageId}
                  imageUrl={detailsReportTarget.profileImageUrl}
                  size="md"
                />
              )}
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                  Details Report
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                  {detailsReportTarget.title}
                </h3>
                {detailsReportTarget.subtitle && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {detailsReportTarget.subtitle}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDetailsReportTarget(null)}
              aria-label="Close details report"
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Showing metrics across {targetCampaigns.length} campaigns
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
                aria-label="Details report period"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="all">All Time (Maximum)</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last_7d">Last 7 Days</option>
                <option value="last_30d">Last 30 Days</option>
                <option value="this_month">This Month</option>
                <option value="single_day">Pick Any Day</option>
                <option value="custom_range">Date Range (From – To)</option>
              </select>
              {period === 'single_day' && (
                <input
                  type="date"
                  value={singleDayDate}
                  onChange={(e) => setSingleDayDate(e.target.value)}
                  aria-label="Details report date"
                  className="rounded-lg border border-blue-500 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none"
                />
              )}
              {period === 'custom_range' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    value={rangeStartDate}
                    onChange={(e) => setRangeStartDate(e.target.value)}
                    aria-label="Details report start date"
                    className="rounded-lg border border-blue-500 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">to</span>
                  <input
                    type="date"
                    value={rangeEndDate}
                    onChange={(e) => setRangeEndDate(e.target.value)}
                    aria-label="Details report end date"
                    className="rounded-lg border border-blue-500 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>

          {limitValue > 0 && (() => {
            const rem = limitValue - lifetimeSpentTotal;
            const pct = Math.min(100, Math.max(0, (lifetimeSpentTotal / limitValue) * 100));
            return (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white">
                  <span className="inline-flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    {detailsReportTarget.limitLabel || 'Page Spending Limit'}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 font-medium tabular-nums">
                    {pct.toFixed(1)}% used
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Limit</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(limitValue, currencyCode)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Spent</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(lifetimeSpentTotal, currencyCode)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Remaining</div>
                    <div
                      className={`font-mono font-bold tabular-nums ${
                        rem <= 0
                          ? 'text-red-600 dark:text-red-400'
                          : rem / limitValue <= 0.2
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatCurrency(rem, currencyCode)}
                    </div>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div
                    className={`h-full rounded-full transition-all ${
                      rem <= 0 ? 'bg-red-500' : rem / limitValue <= 0.2 ? 'bg-amber-500' : 'bg-blue-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {detailsReportTarget.spendingLimitNotes && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                    {detailsReportTarget.spendingLimitNotes}
                  </p>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {kpiCards.map((card) => (
              <div
                key={card.label}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5"
              >
                <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                  <span>{card.label}</span>
                  <card.icon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                </div>
                <div className="mt-1.5 text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                  {card.value}
                </div>
              </div>
            ))}
          </div>

          {!detailsReportTarget.isPageScoped &&
            effectiveCampaignPayload?.pageGroups &&
            effectiveCampaignPayload.pageGroups.length > 1 &&
            (() => {
              const breakdownRows = effectiveCampaignPayload.pageGroups.map((g, idx) => {
                const gSpend =
                  period === 'all'
                    ? g.campaigns.reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0)
                    : effectiveLiveRangeMap
                      ? g.campaigns.reduce(
                          (s, c) => s + (lookupLiveRangeRow(effectiveLiveRangeMap, c)?.spend ?? 0),
                          0
                        )
                      : g.campaigns.reduce(
                          (s, c) =>
                            s +
                            filterSeriesForActivePeriod(c.dailySeries).reduce(
                              (ds, d) => ds + Number(d.spend || 0),
                              0
                            ),
                          0
                        );
                return {
                  key: g.pageId || g.metaPageId || `${g.pageName}-${idx}`,
                  pageName: g.pageName,
                  metaPageId: g.metaPageId,
                  profileImageUrl: g.profileImageUrl,
                  campaignCount: g.campaigns.length,
                  spend: gSpend,
                };
              });
              const breakdownTotal = breakdownRows.reduce((s, r) => s + r.spend, 0);
              return (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Per-Page Spend Breakdown
                    </span>
                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                      {getPeriodLabel() || 'All Time'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {breakdownRows.map((row) => (
                      <div
                        key={row.key}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PageAvatar
                            pageName={row.pageName}
                            metaPageId={row.metaPageId}
                            imageUrl={row.profileImageUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                              {row.pageName}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {row.campaignCount} campaign{row.campaignCount === 1 ? '' : 's'}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                          {formatCurrency(row.spend, currencyCode)}
                        </span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/40 text-xs font-bold">
                      <span className="text-slate-700 dark:text-slate-200">
                        Combined Total ({breakdownRows.length} pages)
                      </span>
                      <span className="font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                        {formatCurrency(breakdownTotal, currencyCode)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

          {aggregatedSeries.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Daily Spend &amp; Results Trend
                </h4>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {aggregatedSeries.length} days
                </span>
              </div>
              <TrendAreaChart
                data={aggregatedSeries}
                primaryLabel="Spend"
                secondaryLabel={cs.primaryResultLabel}
                height={190}
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  // --- Campaign Detail Bottom-Sheet Modal (Shared by Ad Account & Campaign Report portals) ---
  const renderInspectedCampaignModal = (currencyCode = 'USD') => {
    if (!inspectedCampaign) return null;
    const metric = resolveCampaignResultMetric(inspectedCampaign);
    const inspectedRawKey = inspectedCampaign.id.replace(/^meta_/, '');
    const inspectedLiveRow =
      period === 'custom_range'
        ? lookupLiveRangeRow(effectiveLiveRangeMap, inspectedCampaign)
        : undefined;
    const inspectedLiveDaily =
      period === 'custom_range' && effectiveLiveRangeMap
        ? liveRangeDaily[inspectedCampaign.id] || liveRangeDaily[inspectedRawKey]
        : undefined;
    const inspectedPeriodSeries =
      period !== 'all'
        ? inspectedLiveDaily || filterSeriesForActivePeriod(inspectedCampaign.dailySeries)
        : inspectedCampaign.dailySeries || [];
    const dispSpent =
      period === 'all'
        ? inspectedCampaign.amountSpent
        : effectiveLiveRangeMap
          ? inspectedLiveRow?.spend ?? 0
          : inspectedPeriodSeries.reduce((s, d) => s + Number(d.spend || 0), 0);
    const dispResults =
      period === 'all'
        ? metric.resultCount
        : effectiveLiveRangeMap
          ? inspectedLiveRow
            ? metric.mode === 'order'
              ? inspectedLiveRow.purchases
              : metric.mode === 'message'
                ? inspectedLiveRow.messagingConversations
                : metric.mode === 'lead'
                  ? inspectedLiveRow.leads
                  : inspectedLiveRow.results
            : 0
          : inspectedPeriodSeries.reduce((s, d) => s + resolveDailyPointResults(d, metric.mode), 0);
    const dispCost =
      dispResults > 0 && dispSpent > 0
        ? dispSpent / dispResults
        : period === 'all'
          ? metric.costValue
          : 0;
    const dispReach =
      period === 'all'
        ? inspectedCampaign.reach
        : effectiveLiveRangeMap
          ? inspectedLiveRow?.reach ?? 0
          : inspectedPeriodSeries.reduce((s, d) => s + Number(d.reach || 0), 0);
    const dispImpr =
      period === 'all'
        ? inspectedCampaign.impressions
        : effectiveLiveRangeMap
          ? inspectedLiveRow?.impressions ?? 0
          : inspectedPeriodSeries.reduce((s, d) => s + Number(d.impressions || 0), 0);
    const dispClicks =
      period === 'all'
        ? inspectedCampaign.clicks
        : effectiveLiveRangeMap
          ? inspectedLiveRow?.clicks ?? 0
          : inspectedPeriodSeries.reduce((s, d) => s + Number(d.clicks || 0), 0);
    const dispCpc = dispClicks > 0 && dispSpent > 0 ? dispSpent / dispClicks : period === 'all' ? inspectedCampaign.cpc : 0;
    const dispCtr = period === 'all' ? inspectedCampaign.ctr : dispImpr > 0 ? (dispClicks / dispImpr) * 100 : 0;
    const dispCpm = dispImpr > 0 && dispSpent > 0 ? (dispSpent / dispImpr) * 1000 : period === 'all' ? inspectedCampaign.cpm : 0;
    const inspectedSalesMetrics =
      metric.mode === 'order'
        ? computeWebsiteSalesMetrics(
            inspectedCampaign,
            period === 'all'
              ? null
              : inspectedPeriodSeries.length > 0
                ? inspectedPeriodSeries
                : [ZERO_SERIES_POINT]
          )
        : null;
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4">
        <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <CampaignThumbnail
                src={inspectedCampaign.thumbnailUrl}
                alt={inspectedCampaign.campaignName}
                size="lg"
              />
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-snug">
                  {inspectedCampaign.campaignName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectedCampaign.pageName ? `${inspectedCampaign.pageName} · ` : ''}
                  {inspectedCampaign.objective} · {inspectedCampaign.status}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCampaignId(null)}
              aria-label="Close campaign details"
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Amount Spent</div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(dispSpent, currencyCode)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">{metric.resultLabel}</div>
              <div className="font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                {formatNumber(dispResults)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">{metric.costLabel}</div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                {formatCurrency(dispCost, currencyCode)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Reach / Impressions</div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                {formatCompact(dispReach)} / {formatCompact(dispImpr)}
              </div>
              {inspectedSalesMetrics && (
                <div className="mt-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 tabular-nums">
                  {formatNumber(inspectedSalesMetrics.displayOutboundClicks)} Outbound Link Clicks
                </div>
              )}
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">CPC / CTR / CPM</div>
              <div className="font-bold text-slate-900 dark:text-white tabular-nums text-xs mt-0.5">
                {formatCurrency(dispCpc, currencyCode)} · {dispCtr.toFixed(2)}% ·{' '}
                {formatCurrency(dispCpm, currencyCode)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Schedule &amp; Budget</div>
              <div className="font-semibold text-slate-800 dark:text-slate-200 text-xs mt-0.5 space-y-0.5">
                <div>Start: {formatScheduleDateTime(inspectedCampaign.startDate, '—')}</div>
                <div>End: {inspectedCampaign.endDate ? formatScheduleDateTime(inspectedCampaign.endDate) : 'Ongoing'}</div>
                <div className="text-slate-500 dark:text-slate-400 font-normal">
                  Budget: {formatCurrency(inspectedCampaign.budget, currencyCode)}/{inspectedCampaign.budgetType}
                </div>
              </div>
            </div>
          </div>

          {inspectedSalesMetrics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-sm">
              <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/30 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Hook Rate</div>
                <div
                  className={`mt-0.5 font-bold font-mono tabular-nums ${
                    inspectedSalesMetrics.hasVideoData && inspectedSalesMetrics.hookRate >= 30
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : inspectedSalesMetrics.hasVideoData && inspectedSalesMetrics.hookRate >= 20
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {inspectedSalesMetrics.hasVideoData ? `${inspectedSalesMetrics.hookRate.toFixed(2)}%` : '—'}
                </div>
                {inspectedSalesMetrics.video3sViews > 0 && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatCompact(inspectedSalesMetrics.video3sViews)} 3s plays
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/50 dark:bg-indigo-950/30 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Hold Rate</div>
                <div
                  className={`mt-0.5 font-bold font-mono tabular-nums ${
                    inspectedSalesMetrics.hasThruPlayData && inspectedSalesMetrics.holdRate >= 25
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : inspectedSalesMetrics.hasThruPlayData && inspectedSalesMetrics.holdRate >= 15
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {inspectedSalesMetrics.hasThruPlayData ? `${inspectedSalesMetrics.holdRate.toFixed(2)}%` : '—'}
                </div>
                {inspectedSalesMetrics.videoThruPlays > 0 && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatCompact(inspectedSalesMetrics.videoThruPlays)} ThruPlays
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  CTR {inspectedSalesMetrics.isLinkCtr ? '(Link)' : '(All)'}
                </div>
                <div className="mt-0.5 font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                  {inspectedSalesMetrics.displayCtr.toFixed(2)}%
                </div>
                {!inspectedSalesMetrics.isLinkCtr && inspectedSalesMetrics.ctrLink > 0 && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Link: {inspectedSalesMetrics.ctrLink.toFixed(2)}%
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/30 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">ROAS</div>
                <div
                  className={`mt-0.5 font-bold font-mono tabular-nums ${
                    !inspectedSalesMetrics.hasRoas
                      ? 'text-slate-400 dark:text-slate-500'
                      : inspectedSalesMetrics.roas >= 2
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : inspectedSalesMetrics.roas >= 1
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {inspectedSalesMetrics.hasRoas ? `${inspectedSalesMetrics.roas.toFixed(2)}x` : '—'}
                </div>
                {inspectedSalesMetrics.purchaseValue > 0 && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatCurrency(inspectedSalesMetrics.purchaseValue, currencyCode)}
                  </div>
                )}
              </div>
            </div>
          )}

          {inspectedPeriodSeries.length > 0 && (
            <div className="pt-2">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Daily Breakdown</h4>
              <TrendAreaChart
                data={inspectedPeriodSeries.map((d) => ({
                  label: d.date.slice(5),
                  primary: d.spend,
                  secondary: resolveDailyPointResults(d, metric.mode),
                }))}
                primaryLabel="Spend"
                secondaryLabel={metric.resultShortLabel}
                height={180}
              />
            </div>
          )}
        </div>
      </div>
    );
  };

  // --- Client Ad Account Dashboard (Meta Ads Manager Mobile App Experience) ---
  if (snapshot.linkType === 'ad_account' && effectiveAccount) {
    const acc = effectiveAccount;
    const pct = acc.spendingLimit > 0 ? Math.min(100, Math.round((acc.amountSpent / acc.spendingLimit) * 100)) : 0;

    return (
      <div className="min-h-screen overflow-x-hidden bg-[#F4F7FB] dark:bg-slate-950 pb-12 transition-colors">
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
          <div className="flex w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <Lock className="h-3 w-3 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Meta Ads Manager · Client View</span>
              </div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">{acc.accountName}</h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <ThemeToggleButton />
              <PWAInstallButton
                appName={acc.accountName}
                scopeNote={`ইনস্টল করলে এই অ্যাপ সরাসরি শুধু "${acc.accountName}"-এর Ad Account Overview ও রিপোর্টই দেখাবে।`}
                onBeforeInstall={persistShareForInstall}
              />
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

        <main className="w-full px-4 sm:px-6 lg:px-8 pt-5 space-y-5">
          <PWAInstallBanner
            scopeKey={`share-acc-${token}`}
            appName={acc.accountName}
            title={`${acc.accountName} অ্যাপ আপনার ফোন বা পিসিতে ইনস্টল করুন!`}
            subtitle="সরাসরি শুধু এই Ad Account Overview ও ক্যাম্পেইন রিপোর্ট দেখতে পারবেন।"
            scopeNote={`ইনস্টল করলে এই অ্যাপ সরাসরি শুধু "${acc.accountName}"-এর Ad Account Overview ও ক্যাম্পেইন রিপোর্টই দেখাবে।`}
            onBeforeInstall={persistShareForInstall}
          />

          {/* Account Hero Summary */}
          <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#153A75] to-[#1877F2] p-5 sm:p-6 text-white shadow-lg">
            <div className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-2 text-xs text-blue-100">
              <span>{acc.clientName}</span>
              <span className="font-mono">{acc.metaAccountId}</span>
            </div>

            <div className="relative mt-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-blue-100">Remaining Spending Limit</div>
                <div className="mt-1 text-3xl sm:text-4xl font-extrabold tracking-tight tabular-nums">
                  {formatCurrency(acc.remainingLimit, acc.currency)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAccountTab('topup')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/18 hover:bg-white/28 border border-white/25 px-3.5 py-2 text-xs font-bold text-white backdrop-blur-xs transition-colors cursor-pointer"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                Top-Up Request
              </button>
            </div>

            <div className="relative mt-4">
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

          {/* Client Menu Tabs: Campaigns / Spending & Limits / Top-Up Request */}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-xs">
            <button
              type="button"
              onClick={() => setAccountTab('campaigns')}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2 py-2.5 text-[11px] sm:text-sm font-bold transition-colors cursor-pointer ${
                accountTab === 'campaigns'
                  ? 'bg-[#1668C4] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Layers className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span className="truncate">Campaigns ({activeCampaignList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setAccountTab('spending')}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2 py-2.5 text-[11px] sm:text-sm font-bold transition-colors cursor-pointer ${
                accountTab === 'spending'
                  ? 'bg-[#1668C4] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span className="truncate">Spending</span>
            </button>
            <button
              type="button"
              onClick={() => setAccountTab('topup')}
              className={`flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2 py-2.5 text-[11px] sm:text-sm font-bold transition-colors cursor-pointer ${
                accountTab === 'topup'
                  ? 'bg-[#1668C4] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <UploadCloud className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span className="truncate">Top-Up</span>
            </button>
          </div>

          {accountTab === 'topup' ? (
            <ClientRequestPanel
              mode="topup_request"
              shareToken={token}
              targetId={snapshot.targetId}
              targetName={acc.accountName}
              clientName={acc.clientName}
              metaAccountId={acc.metaAccountId}
              onBackToReport={() => setAccountTab('campaigns')}
            />
          ) : accountTab === 'campaigns' ? (
            renderMetaAdsManagerCampaigns(
              acc.currency,
              syncingLive
                ? 'Syncing live campaigns from Meta Ads Manager…'
                : 'No campaigns found for this Ad Account in the selected filter.',
              {
                label: 'Details Report',
                onOpen: () =>
                  setDetailsReportTarget({
                    title: acc.accountName,
                    subtitle: `${acc.clientName} · Monthly Spend & Impressions`,
                    currencyCode: acc.currency,
                    campaigns: activeCampaignList,
                  }),
              }
            )
          ) : (
            <div className="space-y-4">
              {syncControlStrip}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
              </div>
            </div>
          )}
          {restoredFromInstall && onSwitchToStaffLogin && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={onSwitchToStaffLogin}
                className="text-[11px] font-medium text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 underline underline-offset-2 transition-colors"
              >
                Switch account / Staff login
              </button>
            </div>
          )}
        </main>

        {renderDetailsReportModal()}
        {renderInspectedCampaignModal(acc.currency)}
        <OfflineIndicator />
      </div>
    );
  }

  // --- Client Campaign Report Dashboard (Single or Merged Facebook Pages) ---
  if (!effectiveCampaignPayload) return null;

  const pageGroups = effectiveCampaignPayload.pageGroups;
  const isMergedReport = Boolean(pageGroups && pageGroups.length > 1);

  const renderCampaignSpendingLimitCard = (
    limit: number,
    spent: number,
    title: string,
    notes?: string
  ) => {
    if (!Number.isFinite(limit) || limit <= 0) return null;
    const safeSpent = Math.max(0, spent);
    const remaining = limit - safeSpent;
    const pct = Math.min(100, Math.max(0, (safeSpent / limit) * 100));
    const remColor =
      remaining <= 0
        ? 'text-red-600 dark:text-red-400'
        : remaining / limit <= 0.2
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-emerald-700 dark:text-emerald-400';
    const barColor =
      remaining <= 0
        ? 'bg-red-500'
        : remaining / limit <= 0.2
          ? 'bg-amber-500'
          : 'bg-blue-600';

    return (
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Wallet className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{title}</h3>
          </div>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {pct.toFixed(1)}% used
          </span>
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-4">
          <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Spending Limit</div>
            <div className="mt-0.5 text-sm sm:text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(limit, 'USD')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Amount Spent</div>
            <div className="mt-0.5 text-sm sm:text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(safeSpent, 'USD')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Remaining Limit</div>
            <div className={`mt-0.5 text-sm sm:text-base font-mono font-bold tabular-nums ${remColor}`}>
              {formatCurrency(remaining, 'USD')}
            </div>
          </div>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className={`h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${pct}%` }}
          />
        </div>

        {notes && (
          <p className="text-xs text-slate-500 dark:text-slate-400">{notes}</p>
        )}
      </section>
    );
  };

  const rootCampaignLimit =
    effectiveCampaignPayload.spendingLimit && effectiveCampaignPayload.spendingLimit > 0
      ? effectiveCampaignPayload.spendingLimit
      : 0;
  const rootCampaignSpent =
    rootCampaignLimit > 0
      ? activeCampaignList.reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0)
      : 0;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F4F7FB] dark:bg-slate-950 pb-12 transition-colors">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        <div className="flex w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <PageAvatar
              pageName={effectiveCampaignPayload.pageName}
              metaPageId={effectiveCampaignPayload.metaPageId}
              imageUrl={effectiveCampaignPayload.profileImageUrl}
              size="md"
            />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {effectiveCampaignPayload.clientName && isMergedReport
                  ? effectiveCampaignPayload.clientName
                  : effectiveCampaignPayload.pageName}
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <Lock className="h-3 w-3 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>
                  {isMergedReport
                    ? `Combined Campaign Report · ${pageGroups!.length} Pages`
                    : 'Campaign Performance Report'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggleButton />
            <PWAInstallButton
              appName={reportInstallLabel}
              scopeNote={`ইনস্টল করলে এই অ্যাপ সরাসরি শুধু "${reportInstallLabel}"-এর Ad Campaign Report-ই দেখাবে।`}
              onBeforeInstall={persistShareForInstall}
            />
          </div>
        </div>
      </header>

      <main className="w-full px-4 sm:px-6 lg:px-8 pt-5 space-y-5">
        <PWAInstallBanner
          scopeKey={`share-cmp-${token}`}
          appName={reportInstallLabel}
          title={`${reportInstallLabel} রিপোর্ট আপনার ফোন বা পিসিতে ইনস্টল করুন!`}
          subtitle="সরাসরি শুধু এই Ad Campaign Report অ্যাপ হিসেবে দেখতে পারবেন।"
          scopeNote={`ইনস্টল করলে এই অ্যাপ সরাসরি শুধু "${reportInstallLabel}"-এর Ad Campaign Report-ই দেখাবে।`}
          onBeforeInstall={persistShareForInstall}
        />

        {/* Client Menu Tabs: Campaign Report / Campaign Request */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setCampaignTab('report')}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
              campaignTab === 'report'
                ? 'bg-[#1668C4] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <BarChart3 className="h-4 w-4 shrink-0" />
            <span>Campaign Report</span>
          </button>
          <button
            type="button"
            onClick={() => setCampaignTab('request')}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
              campaignTab === 'request'
                ? 'bg-[#1668C4] text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Megaphone className="h-4 w-4 shrink-0" />
            <span>Campaign Request</span>
          </button>
        </div>

        {campaignTab === 'request' ? (
          <ClientRequestPanel
            mode="campaign_request"
            shareToken={token}
            targetId={snapshot.targetId}
            targetName={reportInstallLabel}
            clientName={effectiveCampaignPayload.clientName}
            pageOptions={pageGroups ? pageGroups.map((g) => g.pageName) : undefined}
            onBackToReport={() => setCampaignTab('report')}
          />
        ) : isMergedReport ? (
          <div className="space-y-5">
            <div className="space-y-3">
              {renderCampaignFilterToolbar()}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    setDetailsReportTarget({
                      title: effectiveCampaignPayload.clientName || effectiveCampaignPayload.pageName,
                      subtitle: `Combined Details Report · ${pageGroups!.length} Pages`,
                      spendingLimit: effectiveCampaignPayload.spendingLimit,
                      spendingLimitNotes: effectiveCampaignPayload.spendingLimitNotes,
                      limitLabel: 'Combined Spending Limit',
                      currencyCode: 'USD',
                      campaigns: activeCampaignList,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 transition-colors cursor-pointer"
                >
                  <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                  <span>All Pages Details Report</span>
                </button>
              </div>
            </div>
            {syncControlStrip}

            {rootCampaignLimit > 0 &&
              renderCampaignSpendingLimitCard(
                rootCampaignLimit,
                rootCampaignSpent,
                `Combined Spending Limit (${pageGroups!.length} Pages)`,
                effectiveCampaignPayload.spendingLimitNotes
              )}

            {pageGroups!.map((group, idx) => {
              const activeInGroup = group.campaigns.filter((c) => c.status === 'Active').length;
              const groupLimit = group.spendingLimit && group.spendingLimit > 0 ? group.spendingLimit : 0;
              const groupSpent =
                groupLimit > 0
                  ? group.campaigns.reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0)
                  : 0;
              const groupLeft = groupLimit - groupSpent;
              const groupPeriodSpend =
                period !== 'all'
                  ? effectiveLiveRangeMap
                    ? group.campaigns.reduce(
                        (s, c) => s + (lookupLiveRangeRow(effectiveLiveRangeMap, c)?.spend ?? 0),
                        0
                      )
                    : group.campaigns.reduce(
                        (s, c) =>
                          s +
                          filterSeriesForActivePeriod(c.dailySeries).reduce(
                            (ds, d) => ds + Number(d.spend || 0),
                            0
                          ),
                        0
                      )
                  : 0;
              return (
                <section key={group.pageId || group.metaPageId || `${group.pageName}-${idx}`} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <PageAvatar
                        pageName={group.pageName}
                        metaPageId={group.metaPageId}
                        imageUrl={group.profileImageUrl}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">
                          Page {idx + 1} of {pageGroups!.length}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                            {group.pageName}
                          </h2>
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {activeInGroup} Active · {group.campaigns.length} Total
                          </span>
                          {period !== 'all' && (
                            <span className="text-xs font-mono font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                              · {getPeriodLabel()}: {formatCurrency(groupPeriodSpend, 'USD')}
                            </span>
                          )}
                          {groupLimit > 0 && (
                            <span
                              className={`text-xs font-mono font-semibold tabular-nums ${
                                groupLeft <= 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : groupLeft / groupLimit <= 0.2
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              · Limit {formatCurrency(groupLimit, 'USD')} · Left {formatCurrency(groupLeft, 'USD')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setDetailsReportTarget({
                          title: group.pageName,
                          subtitle: `Page ${idx + 1} of ${pageGroups!.length} · Monthly Spend & Impressions`,
                          pageId: group.pageId,
                          pageName: group.pageName,
                          metaPageId: group.metaPageId,
                          profileImageUrl: group.profileImageUrl,
                          isPageScoped: true,
                          spendingLimit: group.spendingLimit,
                          currencyCode: 'USD',
                          campaigns: group.campaigns,
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/60 px-3 py-2 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 transition-colors cursor-pointer shrink-0"
                    >
                      <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                      <span>Details Report</span>
                    </button>
                  </div>

                  {renderCampaignSectionBody(
                    group.campaigns,
                    'USD',
                    `No ${statusFilter === 'All' ? '' : statusFilter.toLowerCase() + ' '}campaigns found for ${group.pageName}.`,
                    false
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <PageAvatar
                  pageName={effectiveCampaignPayload.pageName}
                  metaPageId={effectiveCampaignPayload.metaPageId}
                  imageUrl={effectiveCampaignPayload.profileImageUrl}
                  size="md"
                />
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                    {effectiveCampaignPayload.pageName}
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {activeCampaignList.filter((c) => c.status === 'Active').length} Active
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeCampaignList.length} Total Campaigns</span>
                    {(() => {
                      const singleLimit =
                        effectiveCampaignPayload.spendingLimit && effectiveCampaignPayload.spendingLimit > 0
                          ? effectiveCampaignPayload.spendingLimit
                          : 0;
                      if (singleLimit <= 0) return null;
                      const singleSpent = activeCampaignList.reduce(
                        (s, c) => s + Math.max(0, Number(c.amountSpent || 0)),
                        0
                      );
                      const singleLeft = singleLimit - singleSpent;
                      return (
                        <span
                          className={`font-mono font-semibold ${
                            singleLeft <= 0
                              ? 'text-red-600 dark:text-red-400'
                              : singleLeft / singleLimit <= 0.2
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          · Limit {formatCurrency(singleLimit, 'USD')} · Left {formatCurrency(singleLeft, 'USD')}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  setDetailsReportTarget({
                    title: effectiveCampaignPayload.pageName,
                    subtitle: 'Monthly Spend, Impressions & Performance Summary',
                    pageName: effectiveCampaignPayload.pageName,
                    metaPageId: effectiveCampaignPayload.metaPageId,
                    profileImageUrl: effectiveCampaignPayload.profileImageUrl,
                    spendingLimit: effectiveCampaignPayload.spendingLimit,
                    spendingLimitNotes: effectiveCampaignPayload.spendingLimitNotes,
                    limitLabel: 'Page Spending Limit',
                    currencyCode: 'USD',
                    campaigns: activeCampaignList,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs sm:text-sm font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 transition-colors cursor-pointer shrink-0"
              >
                <BarChart3 className="h-4 w-4 shrink-0" />
                <span>Details Report</span>
              </button>
            </div>

            {rootCampaignLimit > 0 &&
              renderCampaignSpendingLimitCard(
                rootCampaignLimit,
                rootCampaignSpent,
                'Page Spending Limit',
                effectiveCampaignPayload.spendingLimitNotes
              )}

            {renderMetaAdsManagerCampaigns('USD', 'No campaigns found for this Facebook Page.')}
          </div>
        )}
        {restoredFromInstall && onSwitchToStaffLogin && (
          <div className="pt-4 text-center">
            <button
              type="button"
              onClick={onSwitchToStaffLogin}
              className="text-[11px] font-medium text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 underline underline-offset-2 transition-colors"
            >
              Switch account / Staff login
            </button>
          </div>
        )}
      </main>

      {renderDetailsReportModal()}
      {renderInspectedCampaignModal('USD')}
      <OfflineIndicator />
    </div>
  );
};
