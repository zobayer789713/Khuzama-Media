import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart2,
  Calendar,
  Facebook,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  createCampaign,
  createFacebookPage,
  deleteCampaign,
  fetchMetaAccountSummaryApi,
  fetchMetaCampaignInsightsApi,
  formatFirestoreActionError,
  isFirestoreQuotaError,
  pruneNonKhuzamaCampaignData,
  recordNotification,
  syncAccountCampaignsToFirestore,
  updateCampaignStatus,
  type MetaAccountBillingSummary,
} from '../services/firestoreService';
import { PageAvatar } from './PageAvatar';
import { CampaignThumbnail } from './CampaignThumbnail';
import { TrendAreaChart } from './Charts';
import { ShareLinkModal } from './ShareLinkModal';
import { useAuth } from '../lib/authContext';
import {
  computeWebsiteSalesMetrics,
  filterDailySeriesByPeriod,
  findNonKhuzamaCampaigns,
  findNonKhuzamaPages,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  isKhuzamaCampaignAccount,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
  resolveCampaignResultMetric,
  resolveDailyPointResults,
  sortCampaignsByPriority,
  summarizeCampaignCostMetric,
} from '../lib/accountFilters';
import {
  isCampaignStaggerAutoPullEnabled,
  markAllPagesPulledAt,
  setCampaignStaggerAutoPullEnabled,
  setPageLastAutoPullAt,
} from '../lib/autoSync';
import {
  formatCompact,
  formatCurrency,
  formatDateTime,
  formatNumber,
  formatScheduleDateTime,
} from '../lib/format';
import type {
  AdAccount,
  Campaign,
  CampaignStatus,
  Client,
  DailyPoint,
  FacebookPage,
  SharedLink,
  WorkspacePricing,
} from '../types';

interface AdCampaignsViewProps {
  accounts: AdAccount[];
  pages: FacebookPage[];
  allPages?: FacebookPage[];
  campaigns: Campaign[];
  allCampaigns?: Campaign[];
  clients: Client[];
  sharedLinks: SharedLink[];
  pricing: WorkspacePricing | null;
  searchQuery: string;
  initialPageId?: string;
}

type DateFilterPreset = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'this_month' | 'custom';

const KHUZAMA_SUMMARY_CACHE_KEY = 'khuzama_account_summary_v1';

function readCachedKhuzamaSummary(): MetaAccountBillingSummary | null {
  try {
    const raw = window.localStorage.getItem(KHUZAMA_SUMMARY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.outstandingBalance === 'number') {
      return parsed as MetaAccountBillingSummary;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeCachedKhuzamaSummary(summary: MetaAccountBillingSummary) {
  try {
    window.localStorage.setItem(KHUZAMA_SUMMARY_CACHE_KEY, JSON.stringify(summary));
  } catch {
    // Ignore storage write errors
  }
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none';

// Uses timezone-aware filterDailySeriesByPeriod from ../lib/accountFilters

export const AdCampaignsView: React.FC<AdCampaignsViewProps> = ({
  accounts: _accounts,
  pages,
  allPages,
  campaigns,
  allCampaigns,
  clients,
  sharedLinks,
  pricing,
  searchQuery,
  initialPageId,
}) => {
  const { can, isAdmin } = useAuth();
  const canManageCampaigns = can('manageCampaigns');
  const canShareLinks = can('manageShareLinks');

  const [selectedPageId, setSelectedPageId] = useState<string>(initialPageId || '__ALL__');
  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('Active');
  const [syncingScope, setSyncingScope] = useState<'ALL' | string | null>(null);
  const isSyncingAny = syncingScope !== null;
  const [cleaning, setCleaning] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [khuzamaSummary, setKhuzamaSummary] = useState<MetaAccountBillingSummary | null>(() =>
    readCachedKhuzamaSummary()
  );
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [staggerAutoPull, setStaggerAutoPull] = useState<boolean>(() =>
    isCampaignStaggerAutoPullEnabled()
  );

  // Modals
  const [showAddPage, setShowAddPage] = useState(false);
  const [showAddCampaign, setShowAddCampaign] = useState(false);
  const [shareConfig, setShareConfig] = useState<{
    targetId: string;
    targetName: string;
    clientName: string;
    mergedPageIds?: string[];
  } | null>(null);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeClientLabel, setMergeClientLabel] = useState('');
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);

  // Campaign detail date filter
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [liveInsightsSeries, setLiveInsightsSeries] = useState<DailyPoint[] | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);

  // Add Page form
  const [pageName, setPageName] = useState('');
  const [pageMetaId, setPageMetaId] = useState('');
  const [pageClientName, setPageClientName] = useState('');
  const [pageClientId, setPageClientId] = useState('');
  const [pageImageUrl, setPageImageUrl] = useState('');
  const [formBusy, setFormBusy] = useState(false);

  // Add Campaign form
  const [cmpPageId, setCmpPageId] = useState('');
  const [cmpName, setCmpName] = useState('');
  const [cmpMetaId, setCmpMetaId] = useState('');
  const [cmpStatus, setCmpStatus] = useState<CampaignStatus>('Active');
  const [cmpObjective, setCmpObjective] = useState('OUTCOME_ENGAGEMENT');
  const [cmpDestinationType, setCmpDestinationType] = useState<'MESSENGER' | 'WEBSITE' | 'LEAD_GENERATION'>('MESSENGER');
  const [cmpBudget, setCmpBudget] = useState('50');
  const [cmpBudgetType, setCmpBudgetType] = useState<'daily' | 'lifetime'>('daily');
  const [cmpSpent, setCmpSpent] = useState('0');
  const [cmpImpr, setCmpImpr] = useState('0');
  const [cmpReach, setCmpReach] = useState('0');
  const [cmpClicks, setCmpClicks] = useState('0');
  const [cmpLinkClicks, setCmpLinkClicks] = useState('0');
  const [cmpMsgs, setCmpMsgs] = useState('0');
  const [cmpLeads, setCmpLeads] = useState('0');
  const [cmpPurchases, setCmpPurchases] = useState('0');
  const [cmpPurchaseVal, setCmpPurchaseVal] = useState('0');
  const [cmpStartDate, setCmpStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [cmpEndDate, setCmpEndDate] = useState('');

  useEffect(() => {
    if (initialPageId) {
      setSelectedPageId(initialPageId);
    }
  }, [initialPageId]);

  useEffect(() => {
    if (selectedPageId !== '__ALL__' && !pages.some((p) => p.id === selectedPageId)) {
      setSelectedPageId('__ALL__');
    }
  }, [pages, selectedPageId]);

  const rawCampaignsList = allCampaigns ?? campaigns;
  const rawPagesList = allPages ?? pages;

  const refreshKhuzamaBalance = async () => {
    if (!isAdmin) return;
    setLoadingBalance(true);
    try {
      const res = await fetchMetaAccountSummaryApi(KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID);
      if (res.account) {
        setKhuzamaSummary(res.account);
        writeCachedKhuzamaSummary(res.account);
      }
    } catch {
      // Non-fatal fallback; cached summary stays visible if available
    } finally {
      setLoadingBalance(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    if (!readCachedKhuzamaSummary()) {
      void refreshKhuzamaBalance();
    }
  }, [isAdmin]);

  const nonKhuzamaStats = useMemo(() => {
    const extraCampaigns = findNonKhuzamaCampaigns(rawCampaignsList, rawPagesList);
    const khuzamaCampaigns = rawCampaignsList.filter((c) => isKhuzamaCampaignAccount(c.adAccountId));
    const extraPages = findNonKhuzamaPages(rawPagesList, khuzamaCampaigns);
    return { extraCampaigns, extraPages };
  }, [rawCampaignsList, rawPagesList]);

  const isAllPagesView = selectedPageId === '__ALL__' || pages.length === 0;
  const activePage = isAllPagesView ? null : pages.find((p) => p.id === selectedPageId) || null;

  const openAddCampaignModal = () => {
    const targetPage = activePage || pages[0] || null;
    if (!targetPage) {
      setBannerError('Please add or sync at least one Facebook Page before adding a campaign.');
      return;
    }
    setCmpPageId(targetPage.id);
    setShowAddCampaign(true);
  };

  const openMergeModal = () => {
    const initial = activePage
      ? [activePage.id, ...pages.filter((p) => p.id !== activePage.id).slice(0, 1).map((p) => p.id)]
      : pages.slice(0, 2).map((p) => p.id);
    setMergeSelectedIds(initial);
    setMergeClientLabel(activePage?.clientName || '');
    setShowMergeModal(true);
  };

  const toggleMergePage = (pageId: string) => {
    setMergeSelectedIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
  };

  const moveMergePage = (index: number, dir: -1 | 1) => {
    setMergeSelectedIds((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      return next;
    });
  };

  const handleConfirmMergeShare = () => {
    if (mergeSelectedIds.length < 2) return;
    const pageMap = new Map(pages.map((p) => [p.id, p]));
    const orderedPages = mergeSelectedIds.map((id) => pageMap.get(id)).filter((p): p is FacebookPage => Boolean(p));
    const joinedNames = orderedPages.map((p) => p.pageName).join(' + ');
    const resolvedClient = mergeClientLabel.trim() || orderedPages[0]?.clientName || joinedNames;
    setShowMergeModal(false);
    setShareConfig({
      targetId: mergeSelectedIds[0],
      targetName: joinedNames,
      clientName: resolvedClient,
      mergedPageIds: mergeSelectedIds,
    });
  };

  const pageAllCampaigns = useMemo(() => {
    return campaigns.filter((c) => {
      if (activePage && c.pageId !== activePage.id) return false;
      return true;
    });
  }, [campaigns, activePage]);

  // Filter + Sort Active campaigns at top, Completed campaigns at bottom
  const pageCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = pageAllCampaigns.filter((c) => {
      const matchesStatus = statusFilter === 'All' || c.status === statusFilter;
      const matchesQ =
        !q ||
        c.campaignName.toLowerCase().includes(q) ||
        c.pageName.toLowerCase().includes(q) ||
        c.objective.toLowerCase().includes(q) ||
        (c.metaCampaignId || '').toLowerCase().includes(q);
      return matchesStatus && matchesQ;
    });
    return sortCampaignsByPriority(filtered);
  }, [pageAllCampaigns, statusFilter, searchQuery]);

  const pageById = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const currentMonthKey = getCurrentMonthKey();

  const statusCounts = useMemo(
    () => ({
      Active: pageAllCampaigns.filter((c) => c.status === 'Active').length,
      All: pageAllCampaigns.length,
      Paused: pageAllCampaigns.filter((c) => c.status === 'Paused').length,
      Completed: pageAllCampaigns.filter((c) => c.status === 'Completed').length,
    }),
    [pageAllCampaigns]
  );

  const metrics = useMemo(() => {
    const spent = pageCampaigns.reduce((s, c) => s + c.amountSpent, 0);
    const spentThisMonth = pageAllCampaigns.reduce(
      (s, c) => s + getCampaignMonthlySpend(c, currentMonthKey),
      0
    );
    const impressions = pageCampaigns.reduce((s, c) => s + c.impressions, 0);
    const reach = pageCampaigns.reduce((s, c) => s + c.reach, 0);
    const results = pageCampaigns.reduce((s, c) => s + resolveCampaignResultMetric(c).resultCount, 0);
    const costSummary = summarizeCampaignCostMetric(pageCampaigns);

    return {
      spent,
      spentThisMonth,
      impressions,
      reach,
      results,
      costPerResult: results > 0 ? spent / results : 0,
      costSummary,
      activeCampaigns: pageCampaigns.filter((c) => c.status === 'Active').length,
    };
  }, [pageCampaigns, pageAllCampaigns, currentMonthKey]);

  const handleSyncFromMeta = async (targetPage?: FacebookPage | null) => {
    if (syncingScope !== null) return;
    setSyncingScope(targetPage ? targetPage.id : 'ALL');
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await syncAccountCampaignsToFirestore({
        adAccountId: KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
        existingPages: rawPagesList,
        existingCampaigns: rawCampaignsList,
        pricing,
        datePreset: 'maximum',
        ...(targetPage
          ? {
              targetPage: {
                id: targetPage.id,
                metaPageId: targetPage.metaPageId,
                pageName: targetPage.pageName,
              },
            }
          : {}),
      });

      if (res.accountSummary) {
        setKhuzamaSummary(res.accountSummary);
        writeCachedKhuzamaSummary(res.accountSummary);
      } else if (isAdmin && !targetPage) {
        void refreshKhuzamaBalance();
      }

      if (targetPage) {
        setPageLastAutoPullAt(targetPage.id, Date.now());
        setBannerSuccess(
          `Pulled ${res.campaignsCount} campaign(s) for "${targetPage.pageName}" — ${res.createdCount} new, ${res.updatedCount} updated.`
        );
      } else {
        markAllPagesPulledAt(rawPagesList, Date.now());
        setBannerSuccess(
          `Pulled ${res.campaignsCount} ${KHUZAMA_CAMPAIGN_ACCOUNT_NAME} (${KHUZAMA_CAMPAIGN_ACCOUNT_ID}) campaign(s) across ${res.pagesCount} Page(s) — ${res.createdCount} new, ${res.updatedCount} updated.`
        );
      }
      if (res.failedCount > 0) {
        setBannerError(
          `${res.failedCount} campaign(s) could not be saved${res.firstError ? `: ${res.firstError}` : '.'}`
        );
      }
    } catch (err: any) {
      const friendly = formatFirestoreActionError(
        err,
        targetPage
          ? `Failed to pull campaigns for ${targetPage.pageName} from Meta API.`
          : 'Failed to sync Khuzama Media campaigns from Meta Marketing API.'
      );
      setBannerError(friendly);
      if (!isFirestoreQuotaError(err)) {
        await recordNotification({
          type: 'sync_failed',
          title: 'Campaign Sync Failed',
          message: friendly,
          targetType: 'ad_account',
          targetId: KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
        }).catch(() => null);
      }
    } finally {
      setSyncingScope(null);
    }
  };

  const handlePruneNonKhuzama = async () => {
    setCleaning(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await pruneNonKhuzamaCampaignData(rawCampaignsList, rawPagesList);
      setBannerSuccess(
        `Removed ${res.removedCampaigns} non-Khuzama campaign(s) and ${res.removedPages} Facebook Page(s) from Ad Campaign Service.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to clean non-Khuzama campaign records.');
    } finally {
      setCleaning(false);
    }
  };

  const handleCreatePage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pageName.trim() || !pageClientName.trim()) return;
    setFormBusy(true);
    try {
      const id = await createFacebookPage({
        pageName,
        metaPageId: pageMetaId,
        clientId: pageClientId || undefined,
        clientName: pageClientName,
        profileImageUrl: pageImageUrl,
        designatedAccountId: KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
      });
      setSelectedPageId(id);
      setPageName('');
      setPageMetaId('');
      setPageClientName('');
      setPageClientId('');
      setPageImageUrl('');
      setShowAddPage(false);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to create Facebook Page.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetPage = pages.find((p) => p.id === (cmpPageId || activePage?.id)) || activePage || pages[0];
    if (!targetPage || !cmpName.trim()) return;
    setFormBusy(true);
    try {
      const spent = Number(cmpSpent || 0);
      const impr = Number(cmpImpr || 0);
      const reach = Number(cmpReach || 0);
      const clicks = Number(cmpClicks || 0);
      const linkClicks = Number(cmpLinkClicks || 0);
      const msgs = Number(cmpMsgs || 0);
      const leads = Number(cmpLeads || 0);
      const purchases = Number(cmpPurchases || 0);

      const adAccountId = KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID;
      const today = cmpStartDate || new Date().toISOString().slice(0, 10);
      const results = msgs + leads + purchases || linkClicks || clicks;
      const initialSeries: DailyPoint[] = [
        { date: today, spend: spent, impressions: impr, reach, clicks, results },
      ];

      await createCampaign({
        pageId: targetPage.id,
        pageName: targetPage.pageName,
        adAccountId,
        metaCampaignId: cmpMetaId,
        campaignName: cmpName,
        status: cmpStatus,
        objective: cmpObjective,
        destinationType: cmpDestinationType,
        budget: Number(cmpBudget || 0),
        budgetType: cmpBudgetType,
        amountSpent: spent,
        impressions: impr,
        reach,
        clicks,
        linkClicks,
        messagingConversations: msgs,
        leads,
        purchases,
        purchaseValue: Number(cmpPurchaseVal || 0),
        startDate: cmpStartDate,
        endDate: cmpEndDate,
        dailySeries: initialSeries,
        sourceType: 'manual',
      });
      setCmpName('');
      setCmpMetaId('');
      setShowAddCampaign(false);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to add campaign.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleFetchCampaignInsightsRange = async (cmp: Campaign, preset: DateFilterPreset) => {
    setDatePreset(preset);
    if (!canManageCampaigns || cmp.sourceType !== 'meta_api' || !cmp.metaCampaignId || preset === 'all') {
      setLiveInsightsSeries(null);
      return;
    }
    if (preset === 'custom' && (!customStart || !customEnd)) return;

    setInsightsLoading(true);
    try {
      const res = await fetchMetaCampaignInsightsApi({
        campaignId: cmp.metaCampaignId,
        datePreset: preset === 'custom' ? undefined : preset,
        since: preset === 'custom' ? customStart : undefined,
        until: preset === 'custom' ? customEnd : undefined,
      });
      setLiveInsightsSeries(res.dailySeries);
    } catch {
      setLiveInsightsSeries(null);
    } finally {
      setInsightsLoading(false);
    }
  };

  const detailSeries = useMemo(() => {
    if (!selectedCampaign) return [];
    const base = liveInsightsSeries ?? selectedCampaign.dailySeries ?? [];
    return filterDailySeriesByPeriod(base, datePreset, 'Asia/Dhaka', customStart, customEnd);
  }, [selectedCampaign, liveInsightsSeries, datePreset, customStart, customEnd]);

  return (
    <div className="space-y-6">
      {/* Header & Khuzama Media Campaign Sync */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Ad Campaign Service</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Campaigns isolated exclusively for {KHUZAMA_CAMPAIGN_ACCOUNT_NAME} ({KHUZAMA_CAMPAIGN_ACCOUNT_ID}) Facebook Pages.
          </p>
        </div>

        {(canManageCampaigns || isAdmin) && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Campaign Account:</span>
              <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                {KHUZAMA_CAMPAIGN_ACCOUNT_NAME}
              </span>
              <span className="font-mono text-blue-700 dark:text-blue-400 whitespace-nowrap">
                {KHUZAMA_CAMPAIGN_ACCOUNT_ID}
              </span>
              {isAdmin && (
                <>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Outstanding:</span>
                  <span className="font-mono font-bold text-violet-700 dark:text-violet-300 tabular-nums whitespace-nowrap">
                    {khuzamaSummary
                      ? formatCurrency(khuzamaSummary.outstandingBalance, khuzamaSummary.currency)
                      : loadingBalance
                        ? 'Loading…'
                        : '—'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshKhuzamaBalance()}
                    disabled={loadingBalance}
                    title="Refresh Khuzama Media Outstanding Balance"
                    className="ml-0.5 text-slate-400 hover:text-violet-600 dark:hover:text-violet-300 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingBalance ? 'animate-spin' : ''}`} />
                  </button>
                </>
              )}
            </div>

            {canManageCampaigns && (
              <>
                <select
                  value={staggerAutoPull ? 'staggered' : 'off'}
                  onChange={(e) => {
                    const enabled = e.target.value === 'staggered';
                    setStaggerAutoPull(enabled);
                    setCampaignStaggerAutoPullEnabled(enabled);
                  }}
                  aria-label="Campaign auto pull schedule"
                  title="Automatically pulls 1 Facebook Page every 1 minute (all pages within 10 mins each hour) instead of all at once"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 focus:border-blue-500 focus:outline-none"
                >
                  <option value="staggered">Auto pull: 1 page / 1m (1h)</option>
                  <option value="off">Auto pull: Off</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowAddPage(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Facebook Page
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {(nonKhuzamaStats.extraCampaigns.length > 0 || nonKhuzamaStats.extraPages.length > 0) && canManageCampaigns && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/50 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <span>
            Hidden <strong>{nonKhuzamaStats.extraCampaigns.length}</strong> campaign(s) and{' '}
            <strong>{nonKhuzamaStats.extraPages.length}</strong> page(s) belonging to other Ad Accounts (those load directly on client share links).
          </span>
          <button
            type="button"
            disabled={cleaning}
            onClick={handlePruneNonKhuzama}
            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60 whitespace-nowrap"
          >
            {cleaning ? 'Removing…' : 'Remove Non-Khuzama Data'}
          </button>
        </div>
      )}

      {bannerError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button type="button" onClick={() => setBannerError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span>{bannerSuccess}</span>
          <button type="button" onClick={() => setBannerSuccess(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Facebook Page-Based Navigation Tabs */}
      {pages.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <Facebook className="mx-auto h-8 w-8 text-blue-600 dark:text-blue-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Facebook Pages Linked Yet</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Sync campaigns from your designated Meta Ad Account or add a Facebook Page to organize client campaigns separately.
          </p>
          {canManageCampaigns && (
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                disabled={isSyncingAny}
                onClick={() => void handleSyncFromMeta(null)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-4 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${syncingScope === 'ALL' ? 'animate-spin' : ''}`} />
                {syncingScope === 'ALL' ? 'Pulling All…' : 'Pull All Campaigns'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddPage(true)}
                className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Add Facebook Page
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedPageId('__ALL__')}
              className={`flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-left transition-all shrink-0 ${
                isAllPagesView
                  ? 'border-blue-600 dark:border-blue-500 bg-white dark:bg-slate-900 shadow-sm ring-1 ring-blue-600 dark:ring-blue-500'
                  : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 dark:bg-blue-600 text-xs font-bold text-white">
                ALL
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">All Pages</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {pages.length} page{pages.length === 1 ? '' : 's'} · {campaigns.length} campaign{campaigns.length === 1 ? '' : 's'}
                </div>
              </div>
            </button>

            {pages.map((p) => {
              const count = campaigns.filter((c) => c.pageId === p.id).length;
              const isSelected = activePage?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPageId(p.id)}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-left transition-all shrink-0 ${
                    isSelected
                      ? 'border-blue-600 dark:border-blue-500 bg-white dark:bg-slate-900 shadow-sm ring-1 ring-blue-600 dark:ring-blue-500'
                      : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900'
                  }`}
                >
                  <PageAvatar
                    pageName={p.pageName}
                    metaPageId={p.metaPageId}
                    imageUrl={p.profileImageUrl}
                    size="sm"
                  />
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">{p.pageName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {p.clientName} · {count} campaign{count === 1 ? '' : 's'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Page / All Pages Campaign Dashboard */}
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              {activePage ? (
                <div className="flex items-center gap-3.5">
                  <PageAvatar
                    pageName={activePage.pageName}
                    metaPageId={activePage.metaPageId}
                    imageUrl={activePage.profileImageUrl}
                    size="lg"
                  />
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{activePage.pageName}</h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Client: {activePage.clientName}
                      {activePage.metaPageId ? ` · Page ID: ${activePage.metaPageId}` : ''}
                      {activePage.lastSyncedAt ? ` · Synced ${formatDateTime(activePage.lastSyncedAt)}` : ''}
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    All Selected Campaigns ({pageAllCampaigns.length})
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Active campaigns prioritized at top · Completed campaigns placed at the bottom
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                {canShareLinks && pages.length >= 2 && (
                  <button
                    type="button"
                    onClick={openMergeModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/60 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 whitespace-nowrap transition-colors"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Merge Pages &amp; Share Link
                  </button>
                )}
                {activePage && canShareLinks && (
                  <button
                    type="button"
                    onClick={() =>
                      setShareConfig({
                        targetId: activePage.id,
                        targetName: activePage.pageName,
                        clientName: activePage.clientName,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap transition-colors"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Generate Report Link
                  </button>
                )}
                {canManageCampaigns && (
                  activePage ? (
                    <button
                      type="button"
                      onClick={() => void handleSyncFromMeta(activePage)}
                      disabled={isSyncingAny}
                      title={`Pull latest campaigns for "${activePage.pageName}" only (low Meta API usage)`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingScope === activePage.id ? 'animate-spin' : ''}`} />
                      {syncingScope === activePage.id ? 'Pulling Page…' : 'Pull Page Campaigns'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSyncFromMeta(null)}
                      disabled={isSyncingAny}
                      title={`Pull all campaigns across all pages in ${KHUZAMA_CAMPAIGN_ACCOUNT_NAME}`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingScope === 'ALL' ? 'animate-spin' : ''}`} />
                      {syncingScope === 'ALL' ? 'Pulling All…' : 'Pull All Campaigns'}
                    </button>
                  )
                )}
                {canManageCampaigns && (
                  <button
                    type="button"
                    onClick={openAddCampaignModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 whitespace-nowrap transition-all"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Campaign
                  </button>
                )}
              </div>
            </div>

            {/* Performance Overview (Mirrors Client Report metrics without profit/rates) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {(() => {
                const cs = metrics.costSummary;
                const kpiCards: Array<{
                  label: string;
                  value: string;
                  subtext?: string;
                  tone?: 'blue' | 'violet';
                }> = [
                  { label: 'Amount Spent', value: formatCurrency(metrics.spent) },
                  { label: 'Spent This Month', value: formatCurrency(metrics.spentThisMonth), tone: 'blue' },
                  { label: 'Reach', value: formatCompact(metrics.reach) },
                  { label: 'Impressions', value: formatCompact(metrics.impressions) },
                ];

                if (cs.mode === 'mixed' && cs.hasMsgCampaigns && cs.hasOrderCampaigns) {
                  kpiCards.push(
                    { label: 'Messages', value: formatNumber(cs.msgCount) },
                    { label: 'Cost / Message', value: formatCurrency(cs.costPerMessage) },
                    { label: 'Orders', value: formatNumber(cs.orderCount) },
                    { label: 'Cost / Order', value: formatCurrency(cs.costPerOrder) }
                  );
                } else {
                  kpiCards.push(
                    { label: cs.primaryResultLabel, value: formatNumber(cs.primaryResultCount) },
                    { label: cs.primaryCostLabel, value: formatCurrency(cs.primaryCostValue) }
                  );
                }

                kpiCards.push({ label: 'Active Campaigns', value: formatNumber(metrics.activeCampaigns) });

                if (isAdmin) {
                  kpiCards.push({
                    label: 'Outstanding Balance',
                    value: khuzamaSummary
                      ? formatCurrency(khuzamaSummary.outstandingBalance, khuzamaSummary.currency)
                      : loadingBalance
                        ? 'Loading…'
                        : '—',
                    subtext: `${KHUZAMA_CAMPAIGN_ACCOUNT_NAME} · Admin only`,
                    tone: 'violet',
                  });
                }

                return kpiCards.map((kpi) => (
                  <div
                    key={kpi.label}
                    className={`rounded-2xl border p-4 shadow-xs transition-colors ${
                      kpi.tone === 'violet'
                        ? 'border-violet-200/80 dark:border-violet-900/60 bg-violet-50/70 dark:bg-violet-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-200 dark:hover:border-slate-700'
                    }`}
                  >
                    <div
                      className={`text-xs ${
                        kpi.tone === 'violet'
                          ? 'font-medium text-violet-700 dark:text-violet-300'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {kpi.label}
                    </div>
                    <div
                      className={`mt-1 text-lg font-bold tabular-nums ${
                        kpi.tone === 'blue'
                          ? 'text-blue-700 dark:text-blue-400'
                          : kpi.tone === 'violet'
                            ? 'font-mono text-violet-700 dark:text-violet-300'
                            : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {kpi.value}
                    </div>
                    {kpi.subtext && (
                      <div className="mt-0.5 text-[11px] text-violet-600/80 dark:text-violet-400/80 truncate">
                        {kpi.subtext}
                      </div>
                    )}
                  </div>
                ));
              })()}
            </div>

            {/* Campaign Filter & Table */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    {(['Active', 'All', 'Paused', 'Completed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          statusFilter === st
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {st} ({statusCounts[st]})
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {pageCampaigns.length} campaign{pageCampaigns.length === 1 ? '' : 's'} · Sorted: Active first, Completed last
                  </span>
                  {canManageCampaigns && (
                    <button
                      type="button"
                      onClick={() => void handleSyncFromMeta(activePage)}
                      disabled={isSyncingAny}
                      title={
                        activePage
                          ? `Pull campaigns for "${activePage.pageName}" only`
                          : `Pull all campaigns across ${KHUZAMA_CAMPAIGN_ACCOUNT_NAME}`
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          (activePage ? syncingScope === activePage.id : syncingScope === 'ALL') ? 'animate-spin' : ''
                        }`}
                      />
                      {activePage
                        ? syncingScope === activePage.id
                          ? 'Pulling Page…'
                          : `Pull "${activePage.pageName}"`
                        : syncingScope === 'ALL'
                          ? 'Pulling All…'
                          : 'Pull All Campaigns'}
                    </button>
                  )}
                </div>
              </div>

              {pageCampaigns.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No campaigns match the current filter{activePage ? ` for ${activePage.pageName}` : ''}.
                </div>
              ) : (() => {
                const hasSalesCampaigns = pageCampaigns.some(
                  (c) => resolveCampaignResultMetric(c).mode === 'order'
                );
                return (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <th className="py-3 px-4">Campaign</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Objective</th>
                        <th className="py-3 px-4 text-right">Budget</th>
                        <th className="py-3 px-4 text-right">Spent</th>
                        <th className="py-3 px-4 text-right">This Month</th>
                        <th className="py-3 px-4 text-right">Reach &amp; Impressions</th>
                        <th className="py-3 px-4 text-right">Results</th>
                        <th className="py-3 px-4 text-right">Cost / Result</th>
                        {hasSalesCampaigns && (
                          <>
                            <th
                              className="py-3 px-3 text-right whitespace-nowrap"
                              title="Hook Rate = 3-Second Video Plays ÷ Impressions × 100"
                            >
                              Hook Rate
                            </th>
                            <th
                              className="py-3 px-3 text-right whitespace-nowrap"
                              title="Hold Rate = ThruPlays ÷ 3-Second Video Plays × 100"
                            >
                              Hold Rate
                            </th>
                            <th
                              className="py-3 px-3 text-right whitespace-nowrap"
                              title="Link CTR (primary) and All CTR from Meta Insights"
                            >
                              CTR
                            </th>
                            <th
                              className="py-3 px-3 text-right whitespace-nowrap"
                              title="Website Purchase ROAS (Return on Ad Spend)"
                            >
                              ROAS
                            </th>
                          </>
                        )}
                        <th className="py-3 px-4">Start &amp; End Schedule</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {pageCampaigns.map((cmp) => {
                        const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
                        const resultMetric = resolveCampaignResultMetric(cmp);
                        const salesMetrics =
                          resultMetric.mode === 'order' ? computeWebsiteSalesMetrics(cmp) : null;
                        return (
                          <tr
                            key={cmp.id}
                            className={`hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition-colors cursor-pointer ${
                              cmp.status === 'Completed' ? 'opacity-75' : ''
                            }`}
                            onClick={() => {
                              setLiveInsightsSeries(null);
                              setDatePreset('all');
                              setSelectedCampaign(cmp);
                            }}
                          >
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-3 min-w-0">
                                <CampaignThumbnail src={cmp.thumbnailUrl} alt={cmp.campaignName} size="sm" />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-white leading-snug">
                                    {cmp.campaignName}
                                  </div>
                                  <div className="text-xs font-mono text-slate-400 dark:text-slate-500 truncate">
                                    {cmp.pageName} · {cmp.metaCampaignId || cmp.id}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-4" onClick={(e) => e.stopPropagation()}>
                              {canManageCampaigns ? (
                                <select
                                  value={cmp.status}
                                  onChange={(e) => updateCampaignStatus(cmp, e.target.value as CampaignStatus)}
                                  className={`rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs font-semibold ${
                                    cmp.status === 'Active'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : cmp.status === 'Paused'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <option value="Active">Active</option>
                                  <option value="Paused">Paused</option>
                                  <option value="Completed">Completed</option>
                                </select>
                              ) : (
                                <span
                                  className={`text-xs font-semibold ${
                                    cmp.status === 'Active'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : cmp.status === 'Paused'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {cmp.status}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">{cmp.objective}</td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono text-xs text-slate-700 dark:text-slate-300">
                              {formatCurrency(cmp.budget)}
                              <span className="text-slate-400 dark:text-slate-500">/{cmp.budgetType === 'daily' ? 'd' : 'tot'}</span>
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono font-semibold text-slate-900 dark:text-white">
                              {formatCurrency(cmp.amountSpent)}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                              {formatCurrency(monthSpend)}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900 dark:text-white">
                                {formatCompact(cmp.reach)} reach
                              </div>
                              <div
                                className="text-[11px] font-mono text-slate-500 dark:text-slate-400"
                                title={
                                  salesMetrics
                                    ? `Outbound Link Clicks: ${formatNumber(salesMetrics.displayOutboundClicks)} · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`
                                    : undefined
                                }
                              >
                                {salesMetrics
                                  ? `${formatCompact(cmp.impressions)} impr · ${formatCompact(salesMetrics.displayOutboundClicks)} outbound`
                                  : `${formatCompact(cmp.impressions)} impr · ${cmp.ctr.toFixed(2)}% CTR`}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums">
                              <div className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                                {formatNumber(resultMetric.resultCount)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {resultMetric.resultLabel}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums">
                              <div className="font-mono font-semibold text-slate-900 dark:text-white">
                                {formatCurrency(resultMetric.costValue)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {resultMetric.costLabel}
                              </div>
                            </td>
                            {hasSalesCampaigns && (
                              salesMetrics ? (
                                <>
                                  <td
                                    className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap"
                                    title={
                                      salesMetrics.hasVideoData
                                        ? `3s Video Plays: ${formatNumber(salesMetrics.video3sViews)} / Impressions: ${formatNumber(salesMetrics.impressions)}`
                                        : 'No 3-second video plays (image ad or sync needed)'
                                    }
                                  >
                                    {salesMetrics.hasVideoData ? (
                                      <>
                                        <div
                                          className={`font-mono font-semibold ${
                                            salesMetrics.hookRate >= 30
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : salesMetrics.hookRate >= 20
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : 'text-slate-900 dark:text-white'
                                          }`}
                                        >
                                          {salesMetrics.hookRate.toFixed(2)}%
                                        </div>
                                        {salesMetrics.video3sViews > 0 && (
                                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                            {formatCompact(salesMetrics.video3sViews)} 3s
                                          </div>
                                        )}
                                      </>
                                    ) : (
                                      <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                                    )}
                                  </td>
                                  <td
                                    className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap"
                                    title={
                                      salesMetrics.hasThruPlayData
                                        ? `ThruPlays: ${formatNumber(salesMetrics.videoThruPlays)} / 3s Video Plays: ${formatNumber(salesMetrics.video3sViews)}`
                                        : 'No ThruPlay video data (image ad or sync needed)'
                                    }
                                  >
                                    {salesMetrics.hasThruPlayData ? (
                                      <>
                                        <div
                                          className={`font-mono font-semibold ${
                                            salesMetrics.holdRate >= 25
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : salesMetrics.holdRate >= 15
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : 'text-slate-900 dark:text-white'
                                          }`}
                                        >
                                          {salesMetrics.holdRate.toFixed(2)}%
                                        </div>
                                        {salesMetrics.videoThruPlays > 0 && (
                                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                            {formatCompact(salesMetrics.videoThruPlays)} thru
                                          </div>
                                        )}
                                      </>
                                    ) : (
                                      <span className="text-xs text-slate-400 dark:text-slate-600">—</span>
                                    )}
                                  </td>
                                  <td
                                    className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap"
                                    title={`All CTR: ${salesMetrics.ctrAll.toFixed(2)}% · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`}
                                  >
                                    <div className="font-mono font-semibold text-slate-900 dark:text-white">
                                      {salesMetrics.displayCtr.toFixed(2)}%
                                    </div>
                                    <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                      {!salesMetrics.isLinkCtr && salesMetrics.ctrLink > 0
                                        ? `All · Link ${salesMetrics.ctrLink.toFixed(1)}%`
                                        : salesMetrics.isLinkCtr
                                          ? 'Link CTR'
                                          : 'All CTR'}
                                    </div>
                                  </td>
                                  <td
                                    className="py-3.5 px-3 text-right tabular-nums whitespace-nowrap"
                                    title={
                                      salesMetrics.hasRoas
                                        ? `Purchase Value: ${formatCurrency(salesMetrics.purchaseValue)} / Spend: ${formatCurrency(salesMetrics.spend)}`
                                        : 'No purchase revenue recorded'
                                    }
                                  >
                                    {salesMetrics.hasRoas ? (
                                      <>
                                        <div
                                          className={`font-mono font-bold ${
                                            salesMetrics.roas >= 2
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : salesMetrics.roas >= 1
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : 'text-red-600 dark:text-red-400'
                                          }`}
                                        >
                                          {salesMetrics.roas.toFixed(2)}x
                                        </div>
                                        {salesMetrics.purchaseValue > 0 && (
                                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                                            {formatCurrency(salesMetrics.purchaseValue)}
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
                                  <td className="py-3.5 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                  <td className="py-3.5 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                  <td className="py-3.5 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                  <td className="py-3.5 px-3 text-right text-xs text-slate-300 dark:text-slate-700">—</td>
                                </>
                              )
                            )}
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              <div>Start: {formatScheduleDateTime(cmp.startDate, '—')}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                End: {cmp.endDate ? formatScheduleDateTime(cmp.endDate) : 'Ongoing'}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLiveInsightsSeries(null);
                                    setDatePreset('all');
                                    setSelectedCampaign(cmp);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                                >
                                  <BarChart2 className="h-3.5 w-3.5" />
                                  Report
                                </button>
                                {canManageCampaigns && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (window.confirm(`Delete campaign "${cmp.campaignName}"?`)) {
                                        void deleteCampaign(cmp);
                                      }
                                    }}
                                    className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                                    aria-label="Delete campaign"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                );
              })()}
            </div>
          </div>
        </>
      )}

      {/* Detailed Campaign Report Modal */}
      {selectedCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <CampaignThumbnail
                  src={selectedCampaign.thumbnailUrl}
                  alt={selectedCampaign.campaignName}
                  size="lg"
                />
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                    {selectedCampaign.campaignName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedCampaign.pageName} · {selectedCampaign.objective} · Start:{' '}
                    {formatScheduleDateTime(selectedCampaign.startDate, 'N/A')} · End:{' '}
                    {selectedCampaign.endDate ? formatScheduleDateTime(selectedCampaign.endDate) : 'Ongoing'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCampaign(null)}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {/* Date Range Filters */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                  {[
                    { id: 'today', label: 'Today' },
                    { id: 'yesterday', label: 'Yesterday' },
                    { id: 'last_7d', label: 'Last 7 Days' },
                    { id: 'last_30d', label: 'Last 30 Days' },
                    { id: 'this_month', label: 'This Month' },
                    { id: 'all', label: 'All Time (Maximum)' },
                    { id: 'custom', label: 'Custom' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleFetchCampaignInsightsRange(selectedCampaign, opt.id as DateFilterPreset)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        datePreset === opt.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {datePreset === 'custom' && (
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <Calendar className="h-4 w-4 text-slate-400" />
                    <input
                      type="date"
                      value={customStart}
                      onChange={(e) => setCustomStart(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-slate-900 dark:text-white"
                    />
                    <span>to</span>
                    <input
                      type="date"
                      value={customEnd}
                      onChange={(e) => setCustomEnd(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleFetchCampaignInsightsRange(selectedCampaign, 'custom')}
                      className="rounded-lg bg-blue-600 px-3 py-1 font-semibold text-white hover:bg-blue-700"
                    >
                      Apply
                    </button>
                  </div>
                )}
              </div>

              {/* Campaign KPI Strip */}
              {(() => {
                const selMetric = resolveCampaignResultMetric(selectedCampaign);
                const useFilteredSeries = datePreset !== 'all' || Boolean(liveInsightsSeries);
                const seriesSpent =
                  useFilteredSeries && detailSeries.length > 0
                    ? detailSeries.reduce((s, d) => s + d.spend, 0)
                    : useFilteredSeries
                      ? 0
                      : selectedCampaign.amountSpent;
                const seriesResults =
                  useFilteredSeries && detailSeries.length > 0
                    ? detailSeries.reduce((s, d) => s + resolveDailyPointResults(d, selMetric.mode), 0)
                    : useFilteredSeries
                      ? 0
                      : selMetric.resultCount;
                const seriesCost =
                  seriesResults > 0 && seriesSpent > 0
                    ? seriesSpent / seriesResults
                    : useFilteredSeries
                      ? 0
                      : selMetric.costValue;
                const seriesImpressions =
                  useFilteredSeries && detailSeries.length > 0
                    ? detailSeries.reduce((s, d) => s + d.impressions, 0)
                    : useFilteredSeries
                      ? 0
                      : selectedCampaign.impressions;
                const seriesReach =
                  useFilteredSeries && detailSeries.length > 0
                    ? detailSeries.reduce((s, d) => s + d.reach, 0)
                    : useFilteredSeries
                      ? 0
                      : selectedCampaign.reach;
                const salesMetrics =
                  selMetric.mode === 'order'
                    ? computeWebsiteSalesMetrics(
                        selectedCampaign,
                        useFilteredSeries ? detailSeries : null
                      )
                    : null;
                return (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Spent</div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(seriesSpent)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                        <div className="text-xs text-slate-500 dark:text-slate-400">{selMetric.resultLabel}</div>
                        <div className="mt-1 text-base font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                          {formatNumber(seriesResults)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                        <div className="text-xs text-slate-500 dark:text-slate-400">{selMetric.costLabel}</div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(seriesCost)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Impressions</div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatNumber(seriesImpressions)}
                        </div>
                        {salesMetrics && (
                          <div className="mt-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 tabular-nums">
                            {formatNumber(salesMetrics.displayOutboundClicks)} outbound clicks
                          </div>
                        )}
                      </div>
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Reach</div>
                        <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                          {formatNumber(seriesReach)}
                        </div>
                      </div>
                    </div>

                    {salesMetrics && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div
                          className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/30 p-3.5"
                          title="3-Second Video Plays ÷ Impressions × 100"
                        >
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Hook Rate</div>
                          <div
                            className={`mt-1 text-base font-bold tabular-nums font-mono ${
                              salesMetrics.hasVideoData && salesMetrics.hookRate >= 30
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : salesMetrics.hasVideoData && salesMetrics.hookRate >= 20
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {salesMetrics.hasVideoData ? `${salesMetrics.hookRate.toFixed(2)}%` : '—'}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {salesMetrics.video3sViews > 0
                              ? `${formatCompact(salesMetrics.video3sViews)} 3s / ${formatCompact(salesMetrics.impressions)} impr`
                              : '3s video plays ÷ impr'}
                          </div>
                        </div>

                        <div
                          className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/50 dark:bg-indigo-950/30 p-3.5"
                          title="ThruPlays ÷ 3-Second Video Plays × 100"
                        >
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Hold Rate</div>
                          <div
                            className={`mt-1 text-base font-bold tabular-nums font-mono ${
                              salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 25
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 15
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {salesMetrics.hasThruPlayData ? `${salesMetrics.holdRate.toFixed(2)}%` : '—'}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {salesMetrics.videoThruPlays > 0
                              ? `${formatCompact(salesMetrics.videoThruPlays)} thru / ${formatCompact(salesMetrics.video3sViews)} 3s`
                              : 'ThruPlays ÷ 3s plays'}
                          </div>
                        </div>

                        <div
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5"
                          title="Meta Ads All Click-Through Rate & Link Click-Through Rate"
                        >
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                            CTR {salesMetrics.isLinkCtr ? '(Link)' : '(All)'}
                          </div>
                          <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                            {salesMetrics.displayCtr.toFixed(2)}%
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {!salesMetrics.isLinkCtr && salesMetrics.ctrLink > 0
                              ? `Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`
                              : `${formatCompact(selectedCampaign.clicks)} clicks`}
                          </div>
                        </div>

                        <div
                          className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/30 p-3.5"
                          title="Purchase Return on Ad Spend"
                        >
                          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">ROAS</div>
                          <div
                            className={`mt-1 text-base font-bold tabular-nums font-mono ${
                              !salesMetrics.hasRoas
                                ? 'text-slate-500 dark:text-slate-400'
                                : salesMetrics.roas >= 2
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : salesMetrics.roas >= 1
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {salesMetrics.hasRoas ? `${salesMetrics.roas.toFixed(2)}x` : '—'}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {salesMetrics.purchaseValue > 0
                              ? `Value: ${formatCurrency(salesMetrics.purchaseValue)}`
                              : 'Purchase value ÷ spend'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {insightsLoading ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Loading Meta Insights breakdown…
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Daily Spending &amp; Results</h4>
                    <TrendAreaChart
                      data={detailSeries.map((d) => ({
                        label: d.date.slice(5),
                        primary: d.spend,
                        secondary: resolveDailyPointResults(d, resolveCampaignResultMetric(selectedCampaign).mode),
                      }))}
                      primaryLabel="Spend"
                      secondaryLabel={resolveCampaignResultMetric(selectedCampaign).resultShortLabel}
                    />
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Impressions &amp; Reach</h4>
                    <TrendAreaChart
                      data={detailSeries.map((d) => ({
                        label: d.date.slice(5),
                        primary: d.impressions,
                        secondary: d.reach,
                      }))}
                      primaryLabel="Impressions"
                      secondaryLabel="Reach"
                      isCurrency={false}
                      accentColor="#6366F1"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Facebook Page */}
      {showAddPage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleCreatePage}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add Facebook Page</h3>
              <button
                type="button"
                onClick={() => setShowAddPage(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {clients.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Link Client (Optional)
                </label>
                <select
                  value={pageClientId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPageClientId(id);
                    const found = clients.find((c) => c.id === id);
                    if (found) setPageClientName(found.name);
                  }}
                  className={inputCls}
                >
                  <option value="">Custom Client Name</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Facebook Page Name *
              </label>
              <input
                required
                type="text"
                value={pageName}
                onChange={(e) => setPageName(e.target.value)}
                placeholder="e.g. Style Bazar"
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Name *</label>
              <input
                required
                type="text"
                value={pageClientName}
                onChange={(e) => setPageClientName(e.target.value)}
                placeholder="e.g. Style Bazar"
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Meta Page ID (Optional)
              </label>
              <input
                type="text"
                value={pageMetaId}
                onChange={(e) => setPageMetaId(e.target.value)}
                placeholder="e.g. 105928374651"
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Profile Image URL (Optional)
              </label>
              <input
                type="url"
                value={pageImageUrl}
                onChange={(e) => setPageImageUrl(e.target.value)}
                placeholder="https://..."
                className={inputCls}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddPage(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formBusy}
                className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {formBusy ? 'Saving…' : 'Create Page'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Campaign */}
      {showAddCampaign && pages.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleCreateCampaign}
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Add Campaign {(activePage || pages.find((p) => p.id === cmpPageId)) ? `for ${(activePage || pages.find((p) => p.id === cmpPageId))?.pageName}` : ''}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Campaign metrics are isolated strictly to the selected Facebook Page and tracked in the Monthly Profit Ledger.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddCampaign(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {pages.length > 1 && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Facebook Page *
                  </label>
                  <select
                    value={cmpPageId}
                    onChange={(e) => setCmpPageId(e.target.value)}
                    className={inputCls}
                  >
                    {pages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.pageName} ({p.clientName})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Campaign Name *</label>
                <input
                  required
                  type="text"
                  value={cmpName}
                  onChange={(e) => setCmpName(e.target.value)}
                  placeholder="Winter Collection Messages"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Meta Campaign ID</label>
                <input
                  type="text"
                  value={cmpMetaId}
                  onChange={(e) => setCmpMetaId(e.target.value)}
                  placeholder="Optional ID"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Objective *</label>
                <input
                  required
                  type="text"
                  value={cmpObjective}
                  onChange={(e) => setCmpObjective(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
                <select
                  value={cmpStatus}
                  onChange={(e) => setCmpStatus(e.target.value as CampaignStatus)}
                  className={inputCls}
                >
                  <option value="Active">Active</option>
                  <option value="Paused">Paused</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Budget (USD)</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cmpBudget}
                    onChange={(e) => setCmpBudget(e.target.value)}
                    className={`${inputCls} flex-1 tabular-nums`}
                  />
                  <select
                    value={cmpBudgetType}
                    onChange={(e) => setCmpBudgetType(e.target.value as 'daily' | 'lifetime')}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-2 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="daily">Daily</option>
                    <option value="lifetime">Lifetime</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Amount Spent (USD)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cmpSpent}
                  onChange={(e) => setCmpSpent(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Impressions</label>
                <input
                  type="number"
                  min="0"
                  value={cmpImpr}
                  onChange={(e) => setCmpImpr(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Reach</label>
                <input
                  type="number"
                  min="0"
                  value={cmpReach}
                  onChange={(e) => setCmpReach(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Clicks / Link Clicks
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="0"
                    value={cmpClicks}
                    onChange={(e) => setCmpClicks(e.target.value)}
                    placeholder="Clicks"
                    className={`${inputCls} tabular-nums`}
                  />
                  <input
                    type="number"
                    min="0"
                    value={cmpLinkClicks}
                    onChange={(e) => setCmpLinkClicks(e.target.value)}
                    placeholder="Link Clicks"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Conversations / Leads / Purchases
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min="0"
                    value={cmpMsgs}
                    onChange={(e) => setCmpMsgs(e.target.value)}
                    placeholder="Messages"
                    className={`${inputCls} px-2 tabular-nums`}
                  />
                  <input
                    type="number"
                    min="0"
                    value={cmpLeads}
                    onChange={(e) => setCmpLeads(e.target.value)}
                    placeholder="Leads"
                    className={`${inputCls} px-2 tabular-nums`}
                  />
                  <input
                    type="number"
                    min="0"
                    value={cmpPurchases}
                    onChange={(e) => setCmpPurchases(e.target.value)}
                    placeholder="Sales"
                    className={`${inputCls} px-2 tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Purchase Value (USD, for ROAS)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cmpPurchaseVal}
                  onChange={(e) => setCmpPurchaseVal(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    value={cmpStartDate}
                    onChange={(e) => setCmpStartDate(e.target.value)}
                    className={`${inputCls} px-2 text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">End Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    value={cmpEndDate}
                    onChange={(e) => setCmpEndDate(e.target.value)}
                    className={`${inputCls} px-2 text-xs`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Campaign Type (Messages vs Website Orders)
                </label>
                <select
                  value={cmpDestinationType}
                  onChange={(e) =>
                    setCmpDestinationType(e.target.value as 'MESSENGER' | 'WEBSITE' | 'LEAD_GENERATION')
                  }
                  className={inputCls}
                >
                  <option value="MESSENGER">Messenger / WhatsApp (Messages)</option>
                  <option value="WEBSITE">Website / Pixel (Orders)</option>
                  <option value="LEAD_GENERATION">Lead Form (Leads)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddCampaign(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formBusy}
                className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {formBusy ? 'Saving…' : 'Save Campaign'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Merge 2 or Multiple Facebook Pages into Share Link */}
      {showMergeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Merge Facebook Pages &amp; Share Link
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Select 2 or more pages and set their display order (#1 appears on top, #2 below).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client / Group Name (Optional)
              </label>
              <input
                type="text"
                value={mergeClientLabel}
                onChange={(e) => setMergeClientLabel(e.target.value)}
                placeholder="e.g. Khuzama Client Bundle"
                className={inputCls}
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Select Pages to Include ({mergeSelectedIds.length} selected)
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {pages.map((pg) => {
                  const checked = mergeSelectedIds.includes(pg.id);
                  return (
                    <label
                      key={pg.id}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 dark:border-blue-700'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <PageAvatar pageName={pg.pageName} metaPageId={pg.metaPageId} imageUrl={pg.profileImageUrl} size="sm" />
                        <span className="font-semibold text-slate-900 dark:text-white truncate">{pg.pageName}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMergePage(pg.id)}
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {mergeSelectedIds.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Display Order (Top to Bottom)
                </div>
                <div className="space-y-1.5">
                  {mergeSelectedIds.map((pid, idx) => {
                    const pg = pageById.get(pid);
                    if (!pg) return null;
                    return (
                      <div
                        key={pid}
                        className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-bold text-blue-700 dark:text-blue-400">#{idx + 1}</span>
                          <span className="font-semibold text-slate-900 dark:text-white truncate">{pg.pageName}</span>
                          <span className="text-[11px] text-slate-400">
                            {idx === 0 ? '(Top Section)' : '(Below)'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveMergePage(idx, -1)}
                            className="rounded border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 disabled:opacity-30 hover:bg-white dark:hover:bg-slate-700"
                            aria-label="Move page up"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeSelectedIds.length - 1}
                            onClick={() => moveMergePage(idx, 1)}
                            className="rounded border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 disabled:opacity-30 hover:bg-white dark:hover:bg-slate-700"
                            aria-label="Move page down"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowMergeModal(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mergeSelectedIds.length < 2}
                onClick={handleConfirmMergeShare}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                Generate Merged Link ({mergeSelectedIds.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Report Link Modal */}
      <ShareLinkModal
        open={!!shareConfig}
        onClose={() => setShareConfig(null)}
        linkType="campaign_report"
        targetId={shareConfig?.targetId || ''}
        mergedPageIds={shareConfig?.mergedPageIds}
        pages={pages}
        targetName={shareConfig?.targetName || ''}
        clientName={shareConfig?.clientName || ''}
        existingLinks={sharedLinks}
      />
    </div>
  );
};
