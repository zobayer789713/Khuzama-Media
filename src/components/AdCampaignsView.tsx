import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart2,
  Calculator,
  Calendar,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Facebook,
  Layers,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Unlink,
  Wallet,
  X,
} from 'lucide-react';
import {
  createAdAccount,
  createCampaign,
  createFacebookPage,
  deleteAdAccount,
  deleteCampaign,
  deleteShareLink,
  fetchMetaAccountSummaryApi,
  fetchMetaCampaignInsightsApi,
  fetchMetaRangeInsightsApi,
  formatFirestoreActionError,
  isFirestoreQuotaError,
  pruneNonKhuzamaCampaignData,
  recordActivityLog,
  recordNotification,
  syncAccountCampaignsToFirestore,
  updateAdAccountDetails,
  updateCampaignStatus,
  updateFacebookPageSpendingLimit,
  updateMergedLinkSpendingLimit,
  withFirestoreWriteTimeout,
  type LiveRangeInsightRow,
  type MetaAccountBillingSummary,
} from '../services/firestoreService';
import { PageAvatar } from './PageAvatar';
import { CampaignThumbnail } from './CampaignThumbnail';
import { TrendAreaChart } from './Charts';
import { ShareLinkModal } from './ShareLinkModal';
import { useAuth } from '../lib/authContext';
import {
  computeCardFeeDeduction,
  computeWebsiteSalesMetrics,
  doesCampaignMatchPage,
  filterCampaignsForAccount,
  filterDailySeriesByPeriod,
  filterPagesForAccount,
  findNonKhuzamaCampaigns,
  findNonKhuzamaPages,
  formatDateInTimeZone,
  getCampaignMonthlySpend,
  getCurrentMonthKey,
  getDesignatedCampaignAccountIds,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
  normalizeMetaAccountId,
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
  buildShareUrl,
  formatCompact,
  formatCurrency,
  formatDateShort,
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
  allAccounts?: AdAccount[];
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
type ListPeriodFilter = 'all' | 'today' | 'yesterday' | 'this_month' | 'single_day' | 'custom_range';

function normalizeDateRange(start: string, end: string): [string, string] {
  const s = (start || '').trim();
  const e = (end || '').trim();
  if (s && e && s > e) return [e, s];
  return [s || e, e || s];
}

function getDefaultRangeStart(timeZone: string, daysBack = 3): string {
  return formatDateInTimeZone(new Date(Date.now() - daysBack * 86400000), timeZone);
}

interface CampaignAccountOption {
  actId: string;
  numericId: string;
  accountName: string;
  isDefault: boolean;
  accountDoc?: AdAccount;
}

const KHUZAMA_SUMMARY_CACHE_KEY = 'khuzama_account_summary_v1';
const CAMPAIGN_SUMMARIES_MAP_CACHE_KEY = 'khuzama_campaign_account_summaries_v2';

function readCachedSummariesMap(): Record<string, MetaAccountBillingSummary> {
  const map: Record<string, MetaAccountBillingSummary> = {};
  try {
    const rawMap = window.localStorage.getItem(CAMPAIGN_SUMMARIES_MAP_CACHE_KEY);
    if (rawMap) {
      const parsed = JSON.parse(rawMap);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof (v as any).outstandingBalance === 'number') {
            map[k] = v as MetaAccountBillingSummary;
          }
        }
      }
    }
    const legacy = window.localStorage.getItem(KHUZAMA_SUMMARY_CACHE_KEY);
    if (legacy && !map[KHUZAMA_CAMPAIGN_ACCOUNT_ID]) {
      const parsed = JSON.parse(legacy);
      if (parsed && typeof parsed.outstandingBalance === 'number') {
        map[KHUZAMA_CAMPAIGN_ACCOUNT_ID] = parsed as MetaAccountBillingSummary;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return map;
}

function writeCachedSummaryForAccount(actOrId: string, summary: MetaAccountBillingSummary) {
  const norm = normalizeMetaAccountId(actOrId);
  if (!norm) return;
  try {
    const current = readCachedSummariesMap();
    current[norm] = summary;
    window.localStorage.setItem(CAMPAIGN_SUMMARIES_MAP_CACHE_KEY, JSON.stringify(current));
    if (norm === KHUZAMA_CAMPAIGN_ACCOUNT_ID) {
      window.localStorage.setItem(KHUZAMA_SUMMARY_CACHE_KEY, JSON.stringify(summary));
    }
  } catch {
    // Ignore storage write errors
  }
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none';

// Uses timezone-aware filterDailySeriesByPeriod from ../lib/accountFilters

export const AdCampaignsView: React.FC<AdCampaignsViewProps> = ({
  accounts,
  allAccounts,
  pages: allDesignatedPages,
  allPages,
  campaigns: allDesignatedCampaigns,
  allCampaigns,
  clients,
  sharedLinks,
  pricing,
  searchQuery,
  initialPageId,
}) => {
  const { can, isAdmin, isStrictAdmin } = useAuth();
  const canManageCampaigns = can('manageCampaigns');
  const canShareLinks = can('manageShareLinks');

  const canManageAdAccounts = can('manageAdAccounts');
  const rawAccountsList = allAccounts ?? accounts;

  const campaignAccounts = useMemo<CampaignAccountOption[]>(() => {
    const seen = new Set<string>();
    const list: CampaignAccountOption[] = [];

    const khuzamaDoc = rawAccountsList.find(
      (a) => normalizeMetaAccountId(a.metaAccountId) === KHUZAMA_CAMPAIGN_ACCOUNT_ID
    );
    seen.add(KHUZAMA_CAMPAIGN_ACCOUNT_ID);
    list.push({
      actId: KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
      numericId: KHUZAMA_CAMPAIGN_ACCOUNT_ID,
      accountName: khuzamaDoc?.accountName || KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
      isDefault: true,
      accountDoc: khuzamaDoc,
    });

    for (const acc of rawAccountsList) {
      if (!acc.isDesignatedCampaignAccount) continue;
      const norm = normalizeMetaAccountId(acc.metaAccountId);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      list.push({
        actId: acc.metaAccountId.startsWith('act_') ? acc.metaAccountId : `act_${norm}`,
        numericId: norm,
        accountName: acc.accountName || `Ad Account ${norm}`,
        isDefault: false,
        accountDoc: acc,
      });
    }
    return list;
  }, [rawAccountsList]);

  const designatedAccountIds = useMemo(
    () => getDesignatedCampaignAccountIds(rawAccountsList),
    [rawAccountsList]
  );

  const [selectedAccountActId, setSelectedAccountActId] = useState<string>(KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID);
  const selectedCampaignAccount = useMemo<CampaignAccountOption>(() => {
    const found = campaignAccounts.find(
      (a) => normalizeMetaAccountId(a.actId) === normalizeMetaAccountId(selectedAccountActId)
    );
    return found || campaignAccounts[0];
  }, [campaignAccounts, selectedAccountActId]);

  const [selectedPageId, setSelectedPageId] = useState<string>(initialPageId || '__ALL__');
  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('Active');
  const [listPeriod, setListPeriod] = useState<ListPeriodFilter>('all');
  const [selectedDayDate, setSelectedDayDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(), 'Asia/Dhaka')
  );
  const [rangeStartDate, setRangeStartDate] = useState<string>(() =>
    getDefaultRangeStart('Asia/Dhaka', 3)
  );
  const [rangeEndDate, setRangeEndDate] = useState<string>(() =>
    formatDateInTimeZone(new Date(), 'Asia/Dhaka')
  );
  const [showDueCalc, setShowDueCalc] = useState(false);
  const [duePaidUsd, setDuePaidUsd] = useState('');
  const [dueRateBdt, setDueRateBdt] = useState('');
  const [duePaidBdt, setDuePaidBdt] = useState('');
  const [dueCopied, setDueCopied] = useState(false);
  const [liveRangeLoading, setLiveRangeLoading] = useState(false);
  const [liveRangeError, setLiveRangeError] = useState<string | null>(null);
  const [liveRangeKey, setLiveRangeKey] = useState('');
  const [liveRangeMap, setLiveRangeMap] = useState<Map<string, LiveRangeInsightRow> | null>(null);
  const [deleteAccountTarget, setDeleteAccountTarget] = useState<CampaignAccountOption | null>(null);
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);
  const [syncingScope, setSyncingScope] = useState<'ALL' | string | null>(null);
  const isSyncingAny = syncingScope !== null;
  const [cleaning, setCleaning] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [summariesMap, setSummariesMap] = useState<Record<string, MetaAccountBillingSummary>>(() =>
    readCachedSummariesMap()
  );
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [staggerAutoPull, setStaggerAutoPull] = useState<boolean>(() =>
    isCampaignStaggerAutoPullEnabled()
  );

  // Modals
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [addAccountIdInput, setAddAccountIdInput] = useState('');
  const [addAccountPreview, setAddAccountPreview] = useState<MetaAccountBillingSummary | null>(null);
  const [addAccountLoading, setAddAccountLoading] = useState(false);
  const [addAccountError, setAddAccountError] = useState<string | null>(null);
  const [addAccountSaving, setAddAccountSaving] = useState(false);

  const [limitModalTarget, setLimitModalTarget] = useState<
    | { kind: 'page'; page: FacebookPage }
    | { kind: 'merged'; link: SharedLink; spent: number; label: string }
    | null
  >(null);
  const [limitMode, setLimitMode] = useState<'absolute' | 'delta'>('absolute');
  const [limitAction, setLimitAction] = useState<'Increase' | 'Decrease'>('Increase');
  const [limitAmountInput, setLimitAmountInput] = useState('');
  const [limitNoteInput, setLimitNoteInput] = useState('');
  const [limitApplyCardFee, setLimitApplyCardFee] = useState(true);
  const [limitBusy, setLimitBusy] = useState(false);

  const [selectedMergedLinkId, setSelectedMergedLinkId] = useState<string>('');
  const [copiedMergedToken, setCopiedMergedToken] = useState<string | null>(null);

  const [showAddPage, setShowAddPage] = useState(false);
  const [showAddCampaign, setShowAddCampaign] = useState(false);
  const [shareConfig, setShareConfig] = useState<{
    targetId: string;
    targetName: string;
    clientName: string;
    mergedPageIds?: string[];
    initialSpendingLimit?: number | null;
    initialSpendingLimitNotes?: string;
  } | null>(null);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);
  const [mergeClientLabel, setMergeClientLabel] = useState('');
  const [mergeInitialLimit, setMergeInitialLimit] = useState('');
  const [mergeInitialLimitNotes, setMergeInitialLimitNotes] = useState('');
  const [mergeApplyCardFee, setMergeApplyCardFee] = useState(true);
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

  const rawCampaignsList = allCampaigns ?? allDesignatedCampaigns;
  const rawPagesList = allPages ?? allDesignatedPages;

  // Scope campaigns & pages strictly to the currently selected Campaign Account
  const campaigns = useMemo(
    () =>
      sortCampaignsByPriority(
        filterCampaignsForAccount(rawCampaignsList, rawPagesList, selectedCampaignAccount.actId)
      ),
    [rawCampaignsList, rawPagesList, selectedCampaignAccount.actId]
  );

  const pages = useMemo(
    () => filterPagesForAccount(rawPagesList, campaigns, selectedCampaignAccount.actId),
    [rawPagesList, campaigns, selectedCampaignAccount.actId]
  );

  const activeAccountSummary = summariesMap[selectedCampaignAccount.numericId] || null;

  useEffect(() => {
    if (initialPageId) {
      setSelectedPageId(initialPageId);
      const pg = rawPagesList.find((p) => p.id === initialPageId);
      if (pg?.designatedAccountId) {
        const match = campaignAccounts.find(
          (a) => normalizeMetaAccountId(a.actId) === normalizeMetaAccountId(pg.designatedAccountId)
        );
        if (match) setSelectedAccountActId(match.actId);
      }
    }
  }, [initialPageId, rawPagesList, campaignAccounts]);

  const mergedLinks = useMemo(
    () =>
      sharedLinks.filter(
        (l) =>
          l.linkType === 'campaign_report' &&
          Array.isArray(l.mergedPageIds) &&
          l.mergedPageIds.length >= 2
      ),
    [sharedLinks]
  );

  const activeMergedLink = useMemo(() => {
    if (mergedLinks.length === 0) return null;
    return mergedLinks.find((l) => l.id === selectedMergedLinkId) || mergedLinks[0];
  }, [mergedLinks, selectedMergedLinkId]);

  useEffect(() => {
    if (
      selectedPageId !== '__ALL__' &&
      selectedPageId !== '__MERGED__' &&
      !pages.some((p) => p.id === selectedPageId)
    ) {
      setSelectedPageId('__ALL__');
    }
  }, [pages, selectedPageId]);

  const refreshAccountBalance = async (targetActId = selectedCampaignAccount.actId) => {
    if (!isAdmin) return;
    const normId = normalizeMetaAccountId(targetActId);
    if (!normId) return;
    setLoadingBalance(true);
    try {
      const res = await fetchMetaAccountSummaryApi(targetActId);
      if (res.account) {
        setSummariesMap((prev) => ({ ...prev, [normId]: res.account }));
        writeCachedSummaryForAccount(normId, res.account);
      }
    } catch {
      // Non-fatal fallback; cached summary stays visible if available
    } finally {
      setLoadingBalance(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    if (!summariesMap[selectedCampaignAccount.numericId]) {
      void refreshAccountBalance(selectedCampaignAccount.actId);
    }
  }, [isAdmin, selectedCampaignAccount.actId, selectedCampaignAccount.numericId]);

  // Auto-load Meta account details as soon as a valid numeric Ad Account ID is typed in Add Account modal
  useEffect(() => {
    if (!showAddAccount) return;
    const norm = normalizeMetaAccountId(addAccountIdInput);
    if (!/^\d{6,24}$/.test(norm)) {
      setAddAccountPreview(null);
      setAddAccountError(null);
      setAddAccountLoading(false);
      return;
    }

    let cancelled = false;
    setAddAccountLoading(true);
    setAddAccountError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchMetaAccountSummaryApi(`act_${norm}`);
        if (cancelled) return;
        if (res?.account) {
          setAddAccountPreview(res.account);
          setAddAccountError(null);
        } else {
          setAddAccountPreview(null);
          setAddAccountError('Could not load details for this Ad Account ID.');
        }
      } catch (err: any) {
        if (cancelled) return;
        setAddAccountPreview(null);
        setAddAccountError(err?.message || 'Failed to load Ad Account details from Meta API.');
      } finally {
        if (!cancelled) setAddAccountLoading(false);
      }
    }, 550);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showAddAccount, addAccountIdInput]);

  const nonKhuzamaStats = useMemo(() => {
    const extraCampaigns = findNonKhuzamaCampaigns(rawCampaignsList, rawPagesList, designatedAccountIds);
    const keptCampaigns = rawCampaignsList.filter((c) =>
      designatedAccountIds.includes(normalizeMetaAccountId(c.adAccountId))
    );
    const extraPages = findNonKhuzamaPages(rawPagesList, keptCampaigns, designatedAccountIds);
    return { extraCampaigns, extraPages };
  }, [rawCampaignsList, rawPagesList, designatedAccountIds]);

  const isMergedPagesView = selectedPageId === '__MERGED__';
  const isAllPagesView = !isMergedPagesView && (selectedPageId === '__ALL__' || pages.length === 0);
  const activePage = isAllPagesView || isMergedPagesView ? null : pages.find((p) => p.id === selectedPageId) || null;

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
    const pool = allDesignatedPages.length > 0 ? allDesignatedPages : pages;
    const initial = activePage
      ? [activePage.id, ...pool.filter((p) => p.id !== activePage.id).slice(0, 1).map((p) => p.id)]
      : pool.slice(0, 2).map((p) => p.id);
    setMergeSelectedIds(initial);
    setMergeClientLabel(activePage?.clientName || '');
    setMergeInitialLimit('');
    setMergeInitialLimitNotes('');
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
    const pool = allDesignatedPages.length > 0 ? allDesignatedPages : pages;
    const pageMap = new Map(pool.map((p) => [p.id, p]));
    const orderedPages = mergeSelectedIds.map((id) => pageMap.get(id)).filter((p): p is FacebookPage => Boolean(p));
    const joinedNames = orderedPages.map((p) => p.pageName).join(' + ');
    const resolvedClient = mergeClientLabel.trim() || orderedPages[0]?.clientName || joinedNames;
    const parsedLimit = Number(mergeInitialLimit);
    const hasMergeLimit = mergeInitialLimit.trim() !== '' && Number.isFinite(parsedLimit) && parsedLimit > 0;
    const mergeFeeCalc = hasMergeLimit && mergeApplyCardFee ? computeCardFeeDeduction(parsedLimit) : null;
    const initialSpendingLimit = hasMergeLimit
      ? mergeFeeCalc
        ? mergeFeeCalc.net
        : Number(parsedLimit.toFixed(2))
      : null;
    const feeNoteSuffix = mergeFeeCalc
      ? `Card fee (1%): -$${mergeFeeCalc.fee.toFixed(2)} on $${mergeFeeCalc.gross.toFixed(2)} added (net $${mergeFeeCalc.net.toFixed(2)})`
      : '';
    const initialSpendingLimitNotes = [mergeInitialLimitNotes.trim(), feeNoteSuffix].filter(Boolean).join(' · ');
    setShowMergeModal(false);
    setShareConfig({
      targetId: mergeSelectedIds[0],
      targetName: joinedNames,
      clientName: resolvedClient,
      mergedPageIds: mergeSelectedIds,
      initialSpendingLimit,
      initialSpendingLimitNotes,
    });
  };

  const pageAllCampaigns = useMemo(() => {
    if (isMergedPagesView) {
      if (!activeMergedLink || !Array.isArray(activeMergedLink.mergedPageIds)) return [];
      const targetPages = activeMergedLink.mergedPageIds
        .map((pid) => rawPagesList.find((p) => p.id === pid))
        .filter((p): p is FacebookPage => Boolean(p));
      const idSet = new Set(activeMergedLink.mergedPageIds);
      const dedup = new Map<string, Campaign>();
      for (const c of rawCampaignsList) {
        const matchesMerged =
          idSet.has(c.pageId) || targetPages.some((tp) => doesCampaignMatchPage(c, tp, rawPagesList));
        if (!matchesMerged) continue;
        const key = (c.metaCampaignId || '').trim() || c.id;
        if (!dedup.has(key)) dedup.set(key, c);
      }
      return sortCampaignsByPriority(Array.from(dedup.values()));
    }
    if (activePage) {
      // Combine ads for the SAME Facebook Page running across ALL ad accounts (deduplicated)
      const dedup = new Map<string, Campaign>();
      for (const c of rawCampaignsList) {
        if (!doesCampaignMatchPage(c, activePage, rawPagesList)) continue;
        const key = (c.metaCampaignId || '').trim() || c.id;
        if (!dedup.has(key)) dedup.set(key, c);
      }
      return sortCampaignsByPriority(Array.from(dedup.values()));
    }
    return campaigns;
  }, [isMergedPagesView, activeMergedLink, rawCampaignsList, rawPagesList, campaigns, activePage]);

  const activePageLifetimeSpent = useMemo(() => {
    if (isMergedPagesView || activePage) {
      return pageAllCampaigns.reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0);
    }
    return 0;
  }, [isMergedPagesView, activePage, pageAllCampaigns]);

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

  const pageById = useMemo(
    () => new Map((allDesignatedPages.length > 0 ? allDesignatedPages : pages).map((p) => [p.id, p])),
    [allDesignatedPages, pages]
  );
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

  // Never hide campaigns behind an empty default "Active" tab if only Paused/Completed campaigns exist
  useEffect(() => {
    if (statusFilter === 'Active' && pageAllCampaigns.length > 0 && statusCounts.Active === 0) {
      setStatusFilter('All');
    }
  }, [statusFilter, pageAllCampaigns.length, statusCounts.Active]);

  const getFilteredSeriesForList = (cmp: Campaign): DailyPoint[] | null => {
    if (listPeriod === 'all') return null;
    if (listPeriod === 'single_day') {
      return selectedDayDate
        ? filterDailySeriesByPeriod(cmp.dailySeries || [], 'custom', 'Asia/Dhaka', selectedDayDate, selectedDayDate)
        : [];
    }
    if (listPeriod === 'custom_range') {
      const [ns, ne] = normalizeDateRange(rangeStartDate, rangeEndDate);
      return ns && ne
        ? filterDailySeriesByPeriod(cmp.dailySeries || [], 'custom', 'Asia/Dhaka', ns, ne)
        : [];
    }
    return filterDailySeriesByPeriod(cmp.dailySeries || [], listPeriod, 'Asia/Dhaka');
  };

  const [normRangeStart, normRangeEnd] = normalizeDateRange(rangeStartDate, rangeEndDate);
  const formattedRangeLabel =
    normRangeStart && normRangeEnd
      ? normRangeStart === normRangeEnd
        ? formatDateShort(normRangeStart)
        : `${formatDateShort(normRangeStart)} – ${formatDateShort(normRangeEnd)}`
      : 'Date Range';

  const listPeriodLabel =
    listPeriod === 'today'
      ? 'Today'
      : listPeriod === 'yesterday'
        ? 'Yesterday'
        : listPeriod === 'this_month'
          ? 'This Month'
          : listPeriod === 'single_day' && selectedDayDate
            ? formatDateShort(selectedDayDate)
            : listPeriod === 'custom_range'
              ? formattedRangeLabel
              : '';

  const activeRangeTuple = useMemo(
    () => normalizeDateRange(rangeStartDate, rangeEndDate),
    [rangeStartDate, rangeEndDate]
  );
  const rangeAccountIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of pageAllCampaigns) {
      if (c.adAccountId) ids.add(c.adAccountId);
    }
    if (selectedCampaignAccount?.actId) ids.add(selectedCampaignAccount.actId);
    return Array.from(ids).slice(0, 10);
  }, [pageAllCampaigns, selectedCampaignAccount?.actId]);

  const activeRangeKey = `${rangeAccountIds.join(',')}|${activeRangeTuple[0]}|${activeRangeTuple[1]}`;
  const isRangeLiveNeeded = listPeriod === 'custom_range' || showDueCalc;
  const effectiveLiveRangeMap =
    isRangeLiveNeeded && liveRangeKey === activeRangeKey ? liveRangeMap : null;

  useEffect(() => {
    if (!isRangeLiveNeeded) return;
    const [ns, ne] = activeRangeTuple;
    if (!ns || !ne || rangeAccountIds.length === 0) return;
    if (liveRangeKey === activeRangeKey && liveRangeMap !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLiveRangeLoading(true);
      setLiveRangeError(null);
      try {
        const res = await fetchMetaRangeInsightsApi({
          adAccountIds: rangeAccountIds,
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
        setLiveRangeError(err?.message || 'Using saved daily data (live Meta server busy).');
      } finally {
        if (!cancelled) setLiveRangeLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isRangeLiveNeeded, activeRangeTuple, rangeAccountIds, activeRangeKey, liveRangeKey, liveRangeMap]);

  const metrics = useMemo(() => {
    let spent = 0;
    let impressions = 0;
    let reach = 0;
    let results = 0;

    const summaryInputs = pageCampaigns.map((c) => {
      const m = resolveCampaignResultMetric(c);
      if (listPeriod === 'all') {
        spent += c.amountSpent;
        impressions += c.impressions;
        reach += c.reach;
        results += m.resultCount;
        return c;
      }
      if (listPeriod === 'custom_range' && effectiveLiveRangeMap) {
        const cid = c.metaCampaignId || c.id.replace(/^meta_/, '');
        const liveRow = effectiveLiveRangeMap.get(cid) || effectiveLiveRangeMap.get(c.id);
        const pSpent = liveRow?.spend ?? 0;
        const pImpr = liveRow?.impressions ?? 0;
        const pReach = liveRow?.reach ?? 0;
        const pResults = liveRow
          ? m.mode === 'order'
            ? liveRow.purchases
            : m.mode === 'message'
              ? liveRow.messagingConversations
              : m.mode === 'lead'
                ? liveRow.leads
                : liveRow.results
          : 0;
        spent += pSpent;
        impressions += pImpr;
        reach += pReach;
        results += pResults;
        return {
          ...c,
          amountSpent: pSpent,
          results: pResults,
          purchases: m.mode === 'order' ? pResults : c.purchases,
          messagingConversations: m.mode === 'message' ? pResults : c.messagingConversations,
          leads: m.mode === 'lead' ? pResults : c.leads,
          costPerResult: pResults > 0 && pSpent > 0 ? pSpent / pResults : 0,
        };
      }
      const ser = getFilteredSeriesForList(c) || [];
      const pSpent = ser.reduce((s, d) => s + Number(d.spend || 0), 0);
      const pImpr = ser.reduce((s, d) => s + Number(d.impressions || 0), 0);
      const pReach = ser.reduce((s, d) => s + Number(d.reach || 0), 0);
      const pResults = ser.reduce((s, d) => s + resolveDailyPointResults(d, m.mode), 0);
      spent += pSpent;
      impressions += pImpr;
      reach += pReach;
      results += pResults;
      return {
        ...c,
        amountSpent: pSpent,
        results: pResults,
        purchases: m.mode === 'order' ? pResults : c.purchases,
        messagingConversations: m.mode === 'message' ? pResults : c.messagingConversations,
        leads: m.mode === 'lead' ? pResults : c.leads,
        costPerResult: pResults > 0 && pSpent > 0 ? pSpent / pResults : 0,
      };
    });

    const spentThisMonth = pageAllCampaigns.reduce(
      (s, c) => s + getCampaignMonthlySpend(c, currentMonthKey),
      0
    );
    const totalLifetimePageSpend = pageAllCampaigns.reduce(
      (s, c) => s + Math.max(0, Number(c.amountSpent || 0)),
      0
    );
    const costSummary = summarizeCampaignCostMetric(summaryInputs);

    return {
      spent,
      spentThisMonth,
      totalLifetimePageSpend,
      impressions,
      reach,
      results,
      costPerResult: results > 0 && spent > 0 ? spent / results : 0,
      costSummary,
      activeCampaigns: pageCampaigns.filter((c) => c.status === 'Active').length,
    };
  }, [pageCampaigns, pageAllCampaigns, currentMonthKey, listPeriod, selectedDayDate, rangeStartDate, rangeEndDate, effectiveLiveRangeMap]);

  // Exact Date Range Spend & Per-Page Breakdown for Due Calculator (ignores Active/Paused/Completed filters)
  const dueCalculatorData = useMemo(() => {
    const [ns, ne] = normalizeDateRange(rangeStartDate, rangeEndDate);
    const computeCampaignRangeSpend = (c: Campaign): number => {
      if (!ns || !ne) return 0;
      if (effectiveLiveRangeMap) {
        const cid = c.metaCampaignId || c.id.replace(/^meta_/, '');
        const liveRow = effectiveLiveRangeMap.get(cid) || effectiveLiveRangeMap.get(c.id);
        return Math.max(0, Number(liveRow?.spend || 0));
      }
      const pts = filterDailySeriesByPeriod(c.dailySeries || [], 'custom', 'Asia/Dhaka', ns, ne);
      return pts.reduce((s, d) => s + Math.max(0, Number(d.spend || 0)), 0);
    };

    const totalRangeSpend = Number(
      pageAllCampaigns.reduce((s, c) => s + computeCampaignRangeSpend(c), 0).toFixed(2)
    );

    const breakdown: Array<{ pageId: string; pageName: string; metaPageId?: string; profileImageUrl?: string; spend: number; campaignCount: number }> = [];
    if (isMergedPagesView && activeMergedLink && Array.isArray(activeMergedLink.mergedPageIds)) {
      for (const pid of activeMergedLink.mergedPageIds) {
        const pg = pageById.get(pid);
        const pgCmps = pageAllCampaigns.filter((c) =>
          pg ? doesCampaignMatchPage(c, pg, rawPagesList) : c.pageId === pid
        );
        const pgSpend = Number(
          pgCmps.reduce((s, c) => s + computeCampaignRangeSpend(c), 0).toFixed(2)
        );
        breakdown.push({
          pageId: pid,
          pageName: pg?.pageName || pgCmps[0]?.pageName || 'Unknown Page',
          metaPageId: pg?.metaPageId,
          profileImageUrl: pg?.profileImageUrl,
          spend: pgSpend,
          campaignCount: pgCmps.length,
        });
      }
    }

    return {
      normStart: ns,
      normEnd: ne,
      totalRangeSpend,
      breakdown,
    };
  }, [pageAllCampaigns, rangeStartDate, rangeEndDate, isMergedPagesView, activeMergedLink, pageById, effectiveLiveRangeMap]);

  const handleSyncFromMeta = async (
    targetPage?: FacebookPage | null,
    overrideActId?: string,
    overrideAccountName?: string
  ) => {
    if (syncingScope !== null) return;
    const targetActId = overrideActId || selectedCampaignAccount.actId;
    const targetNormId = normalizeMetaAccountId(targetActId);
    const targetAccName =
      overrideAccountName ||
      campaignAccounts.find((a) => normalizeMetaAccountId(a.actId) === targetNormId)?.accountName ||
      targetActId;

    setSyncingScope(targetPage ? targetPage.id : 'ALL');
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await syncAccountCampaignsToFirestore({
        adAccountId: targetActId,
        existingPages: rawPagesList,
        existingCampaigns: rawCampaignsList,
        pricing,
        datePreset: 'maximum',
        forceRefreshSnapshots: true,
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
        setSummariesMap((prev) => ({ ...prev, [targetNormId]: res.accountSummary! }));
        writeCachedSummaryForAccount(targetNormId, res.accountSummary);
      } else if (isAdmin && !targetPage) {
        void refreshAccountBalance(targetActId);
      }

      if (targetPage) {
        setPageLastAutoPullAt(targetPage.id, Date.now());
        setBannerSuccess(
          `Pulled ${res.campaignsCount} campaign(s) for "${targetPage.pageName}" — ${res.createdCount} new, ${res.updatedCount} updated.`
        );
      } else {
        markAllPagesPulledAt(rawPagesList, Date.now());
        setBannerSuccess(
          `Pulled ${res.campaignsCount} ${targetAccName} (${targetNormId}) campaign(s) across ${res.pagesCount} Page(s) — ${res.createdCount} new, ${res.updatedCount} updated.`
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
          : `Failed to sync ${targetAccName} campaigns from Meta Marketing API.`
      );
      setBannerError(friendly);
      if (!isFirestoreQuotaError(err)) {
        await recordNotification({
          type: 'sync_failed',
          title: 'Campaign Sync Failed',
          message: friendly,
          targetType: 'ad_account',
          targetId: targetActId,
        }).catch(() => null);
      }
    } finally {
      setSyncingScope(null);
    }
  };

  const handleConfirmAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeMetaAccountId(addAccountIdInput);
    if (!/^\d{6,24}$/.test(norm)) {
      setAddAccountError('Enter a valid numeric Meta Ad Account ID (e.g. 1234567890).');
      return;
    }

    setAddAccountSaving(true);
    setAddAccountError(null);
    try {
      let summary = addAccountPreview;
      if (!summary || normalizeMetaAccountId(summary.metaAccountId) !== norm) {
        const res = await fetchMetaAccountSummaryApi(`act_${norm}`);
        summary = res?.account || null;
      }
      if (!summary) {
        setAddAccountError('Could not load Ad Account details from Meta API.');
        setAddAccountSaving(false);
        return;
      }

      const actId = summary.metaAccountId.startsWith('act_') ? summary.metaAccountId : `act_${norm}`;
      const existing = rawAccountsList.find((a) => normalizeMetaAccountId(a.metaAccountId) === norm);

      if (existing) {
        await updateAdAccountDetails(existing, {
          accountName: summary.accountName || existing.accountName,
          status: summary.status || existing.status,
          amountSpent: summary.amountSpent ?? existing.amountSpent,
          outstandingBalance: summary.outstandingBalance ?? existing.outstandingBalance,
          ...(summary.spendingLimit > 0 ? { spendingLimit: summary.spendingLimit } : {}),
          isDesignatedCampaignAccount: true,
          sourceType: 'meta_api',
          syncTimestamp: true,
        });
        await recordActivityLog({
          action: 'Campaign Account Added',
          targetType: 'ad_account',
          targetId: existing.id,
          targetName: summary.accountName || existing.accountName,
          details: `Enabled ${summary.accountName} (${actId}) as a Campaign Service Ad Account.`,
        }).catch(() => {});
      } else {
        await createAdAccount({
          clientName: summary.accountName || `Account ${norm}`,
          accountName: summary.accountName || `Account ${norm}`,
          metaAccountId: actId,
          spendingLimit: summary.spendingLimit || 0,
          amountSpent: summary.amountSpent || 0,
          outstandingBalance: summary.outstandingBalance || 0,
          status: summary.status || 'Active',
          currency: summary.currency || 'USD',
          sourceType: 'meta_api',
          isDesignatedCampaignAccount: true,
        });
      }

      setSummariesMap((prev) => ({ ...prev, [norm]: summary! }));
      writeCachedSummaryForAccount(norm, summary);
      setSelectedAccountActId(actId);
      setSelectedPageId('__ALL__');
      setShowAddAccount(false);
      setAddAccountIdInput('');
      setAddAccountPreview(null);
      setBannerSuccess(
        `Added Campaign Account "${summary.accountName}" (${norm}). Pulling campaigns from Meta…`
      );
      void handleSyncFromMeta(null, actId, summary.accountName);
    } catch (err: any) {
      setAddAccountError(formatFirestoreActionError(err, 'Failed to add Campaign Account.'));
    } finally {
      setAddAccountSaving(false);
    }
  };

  const handleRemoveFromSwitcher = async (opt: CampaignAccountOption) => {
    if (opt.isDefault || !opt.accountDoc) return;
    setDeleteAccountBusy(true);
    try {
      await updateAdAccountDetails(opt.accountDoc, { isDesignatedCampaignAccount: false });
      await recordActivityLog({
        action: 'Campaign Account Removed',
        targetType: 'ad_account',
        targetId: opt.accountDoc.id,
        targetName: opt.accountName,
        details: `Removed ${opt.accountName} (${opt.actId}) from Campaign Service switcher.`,
      }).catch(() => {});
      setSelectedAccountActId(KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID);
      setSelectedPageId('__ALL__');
      setDeleteAccountTarget(null);
      setBannerSuccess(`Removed "${opt.accountName}" from Campaign Account switcher.`);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to remove Campaign Account.'));
    } finally {
      setDeleteAccountBusy(false);
    }
  };

  const handleDeleteAccountPermanently = async (opt: CampaignAccountOption) => {
    if (opt.isDefault || !opt.accountDoc) return;
    setDeleteAccountBusy(true);
    try {
      await withFirestoreWriteTimeout(deleteAdAccount(opt.accountDoc), 12000);
      setSelectedAccountActId(KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID);
      setSelectedPageId('__ALL__');
      setDeleteAccountTarget(null);
      setBannerSuccess(`Deleted ad account "${opt.accountName}" (${opt.numericId}).`);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to delete ad account.'));
    } finally {
      setDeleteAccountBusy(false);
    }
  };

  const openPageLimitModal = (page: FacebookPage) => {
    setLimitModalTarget({ kind: 'page', page });
    setLimitMode('absolute');
    setLimitAction('Increase');
    setLimitApplyCardFee(true);
    setLimitAmountInput(page.spendingLimit && page.spendingLimit > 0 ? String(page.spendingLimit) : '');
    setLimitNoteInput(page.spendingLimitNotes || '');
  };

  const openMergedLimitModal = (link: SharedLink, spent: number) => {
    const label = link.clientName || link.targetName;
    setLimitModalTarget({ kind: 'merged', link, spent, label });
    setLimitMode('absolute');
    setLimitAction('Increase');
    setLimitApplyCardFee(true);
    setLimitAmountInput(link.spendingLimit && link.spendingLimit > 0 ? String(link.spendingLimit) : '');
    setLimitNoteInput(link.spendingLimitNotes || '');
  };

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!limitModalTarget) return;
    const currentRaw =
      limitModalTarget.kind === 'page'
        ? limitModalTarget.page.spendingLimit
        : limitModalTarget.link.spendingLimit;
    const currentLimit = currentRaw && currentRaw > 0 ? currentRaw : 0;
    const parsed = Number(limitAmountInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setBannerError('Please enter a valid spending limit amount.');
      return;
    }
    const grossAdded =
      limitMode === 'delta' && limitAction === 'Increase'
        ? parsed
        : limitMode === 'absolute' && parsed > currentLimit
          ? parsed - currentLimit
          : 0;
    const feeCalc = grossAdded > 0 && limitApplyCardFee ? computeCardFeeDeduction(grossAdded) : null;
    const nextLimit =
      limitMode === 'absolute'
        ? feeCalc
          ? Number((currentLimit + feeCalc.net).toFixed(2))
          : parsed
        : limitAction === 'Increase'
          ? Number((currentLimit + (feeCalc ? feeCalc.net : parsed)).toFixed(2))
          : Math.max(0, Number((currentLimit - parsed).toFixed(2)));
    const feeNote = feeCalc
      ? `Card fee (1%): -$${feeCalc.fee.toFixed(2)} on $${feeCalc.gross.toFixed(2)} added (net +$${feeCalc.net.toFixed(2)})`
      : '';
    const finalNotes = [limitNoteInput.trim(), feeNote].filter(Boolean).join(' · ');

    setLimitBusy(true);
    setBannerError(null);
    try {
      if (limitModalTarget.kind === 'page') {
        await updateFacebookPageSpendingLimit({
          page: limitModalTarget.page,
          spendingLimit: nextLimit > 0 ? Number(nextLimit.toFixed(2)) : null,
          notes: finalNotes,
        });
        setBannerSuccess(
          nextLimit > 0
            ? `Spending limit for "${limitModalTarget.page.pageName}" set to ${formatCurrency(nextLimit, 'USD')}${feeCalc ? ` (after 1% card fee -$${feeCalc.fee.toFixed(2)})` : ''}.`
            : `Spending limit removed for "${limitModalTarget.page.pageName}".`
        );
      } else {
        await updateMergedLinkSpendingLimit({
          link: limitModalTarget.link,
          spendingLimit: nextLimit > 0 ? Number(nextLimit.toFixed(2)) : null,
          notes: finalNotes,
        });
        setBannerSuccess(
          nextLimit > 0
            ? `Combined spending limit for "${limitModalTarget.label}" set to ${formatCurrency(nextLimit, 'USD')}${feeCalc ? ` (after 1% card fee -$${feeCalc.fee.toFixed(2)})` : ''}.`
            : `Combined spending limit removed for "${limitModalTarget.label}".`
        );
      }
      setLimitModalTarget(null);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to update spending limit.'));
    } finally {
      setLimitBusy(false);
    }
  };

  const handleRemoveLimit = async () => {
    if (!limitModalTarget) return;
    setLimitBusy(true);
    setBannerError(null);
    try {
      if (limitModalTarget.kind === 'page') {
        await updateFacebookPageSpendingLimit({
          page: limitModalTarget.page,
          spendingLimit: null,
          notes: '',
        });
        setBannerSuccess(`Spending limit removed for "${limitModalTarget.page.pageName}".`);
      } else {
        await updateMergedLinkSpendingLimit({
          link: limitModalTarget.link,
          spendingLimit: null,
          notes: '',
        });
        setBannerSuccess(`Combined spending limit removed for "${limitModalTarget.label}".`);
      }
      setLimitModalTarget(null);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to remove spending limit.'));
    } finally {
      setLimitBusy(false);
    }
  };

  const handleCopyMergedUrl = async (token: string) => {
    await navigator.clipboard.writeText(buildShareUrl(token));
    setCopiedMergedToken(token);
    setTimeout(() => setCopiedMergedToken(null), 2000);
  };

  const handleDeleteMergedLink = async (link: SharedLink) => {
    if (!window.confirm(`Delete merged report "${link.clientName || link.targetName}" and revoke its client link?`)) {
      return;
    }
    try {
      await deleteShareLink(link);
      setBannerSuccess(`Deleted merged report "${link.clientName || link.targetName}".`);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to delete merged report.'));
    }
  };

  const handlePruneNonKhuzama = async () => {
    setCleaning(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await pruneNonKhuzamaCampaignData(rawCampaignsList, rawPagesList, designatedAccountIds);
      setBannerSuccess(
        `Removed ${res.removedCampaigns} extra campaign(s) and ${res.removedPages} Facebook Page(s) from Ad Campaign Service.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to clean extra campaign records.');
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
        designatedAccountId: selectedCampaignAccount.actId,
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

      const adAccountId = selectedCampaignAccount.actId;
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
      {/* Header & Multi-Account Campaign Sync */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Ad Campaign Service</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Campaigns isolated for {selectedCampaignAccount.accountName} ({selectedCampaignAccount.numericId}) Facebook Pages.
          </p>
        </div>

        {(canManageCampaigns || isAdmin) && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Campaign Account:</span>
              {campaignAccounts.length > 1 ? (
                <select
                  value={selectedCampaignAccount.actId}
                  onChange={(e) => {
                    setSelectedAccountActId(e.target.value);
                    setSelectedPageId('__ALL__');
                  }}
                  aria-label="Select campaign ad account"
                  className="bg-transparent font-semibold text-slate-900 dark:text-white focus:outline-none cursor-pointer pr-1 max-w-[220px] truncate"
                >
                  {campaignAccounts.map((opt) => (
                    <option key={opt.actId} value={opt.actId} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                      {opt.accountName} ({opt.numericId})
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                    {selectedCampaignAccount.accountName}
                  </span>
                  <span className="font-mono text-blue-700 dark:text-blue-400 whitespace-nowrap">
                    {selectedCampaignAccount.numericId}
                  </span>
                </>
              )}
              {!selectedCampaignAccount.isDefault && (canManageCampaigns || canManageAdAccounts || isAdmin) && (
                <button
                  type="button"
                  onClick={() => setDeleteAccountTarget(selectedCampaignAccount)}
                  title={`Remove or Delete ${selectedCampaignAccount.accountName}`}
                  aria-label={`Delete ${selectedCampaignAccount.accountName}`}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              )}
              {isAdmin && (
                <>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Outstanding:</span>
                  <span className="font-mono font-bold text-violet-700 dark:text-violet-300 tabular-nums whitespace-nowrap">
                    {activeAccountSummary
                      ? formatCurrency(activeAccountSummary.outstandingBalance, activeAccountSummary.currency)
                      : loadingBalance
                        ? 'Loading…'
                        : '—'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshAccountBalance(selectedCampaignAccount.actId)}
                    disabled={loadingBalance}
                    title={`Refresh ${selectedCampaignAccount.accountName} Outstanding Balance`}
                    className="ml-0.5 text-slate-400 hover:text-violet-600 dark:hover:text-violet-300 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingBalance ? 'animate-spin' : ''}`} />
                  </button>
                </>
              )}
            </div>

            {(canManageCampaigns || canManageAdAccounts) && (
              <button
                type="button"
                onClick={() => {
                  setAddAccountIdInput('');
                  setAddAccountPreview(null);
                  setAddAccountError(null);
                  setShowAddAccount(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap shrink-0 transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Account
              </button>
            )}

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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap shrink-0 transition-colors"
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
            {cleaning ? 'Removing…' : 'Remove Extra Account Data'}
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedPageId('__ALL__')}
              className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-all max-w-full ${
                isAllPagesView
                  ? 'border-blue-600 dark:border-blue-500 bg-white dark:bg-slate-900 shadow-sm ring-1 ring-blue-600 dark:ring-blue-500'
                  : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 dark:bg-blue-600 text-xs font-bold text-white shrink-0">
                ALL
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">All Pages</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  {pages.length} page{pages.length === 1 ? '' : 's'} · {campaigns.length} campaign{campaigns.length === 1 ? '' : 's'}
                </div>
              </div>
            </button>

            {pages.map((p) => {
              const pCampaigns = rawCampaignsList.filter((c) => c.pageId === p.id);
              const count = pCampaigns.length;
              const isSelected = activePage?.id === p.id;
              const pLimit = p.spendingLimit && p.spendingLimit > 0 ? p.spendingLimit : 0;
              const pSpent = pLimit > 0 ? pCampaigns.reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0) : 0;
              const pLeft = pLimit - pSpent;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPageId(p.id)}
                  className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-all max-w-full ${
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
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{p.pageName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {p.clientName} · {count} campaign{count === 1 ? '' : 's'}
                    </div>
                    {pLimit > 0 && (
                      <div
                        className={`text-[10px] font-medium font-mono truncate tabular-nums ${
                          pLeft <= 0
                            ? 'text-red-600 dark:text-red-400'
                            : pLeft / pLimit <= 0.2
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        Limit {formatCurrency(pLimit)} · Left {formatCurrency(pLeft)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}

            {/* Merged Pages Tab right next to Page Tabs */}
            <button
              type="button"
              onClick={() => setSelectedPageId('__MERGED__')}
              className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-all max-w-full ${
                isMergedPagesView
                  ? 'border-indigo-600 dark:border-indigo-500 bg-white dark:bg-slate-900 shadow-sm ring-1 ring-indigo-600 dark:ring-indigo-500'
                  : 'border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/30 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
              }`}
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-white shrink-0">
                <Layers className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 dark:text-white truncate">Merged Pages</div>
                <div className="text-[11px] text-indigo-700 dark:text-indigo-300 truncate tabular-nums">
                  {mergedLinks.length} group{mergedLinks.length === 1 ? '' : 's'}
                </div>
              </div>
            </button>
          </div>

          {/* Merged Pages Group Selector & Empty State */}
          {isMergedPagesView && mergedLinks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
              <Layers className="mx-auto h-8 w-8 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">No Merged Pages Yet</h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Merge 2 or more Facebook Pages into one combined client report and set a shared spending limit for all of them together.
              </p>
              {canShareLinks && (allDesignatedPages.length >= 2 || pages.length >= 2) && (
                <button
                  type="button"
                  onClick={openMergeModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Merge Pages &amp; Set Limit
                </button>
              )}
            </div>
          ) : (
          /* Active Page / Merged Pages / All Pages Campaign Dashboard */
          <div className="space-y-6">
            {isMergedPagesView && mergedLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {mergedLinks.map((ml) => {
                  const mlIds = ml.mergedPageIds || [];
                  const mlSet = new Set(mlIds);
                  const dedupSpentMap = new Map<string, number>();
                  for (const c of rawCampaignsList) {
                    if (mlSet.has(c.pageId) && !dedupSpentMap.has(c.id)) {
                      dedupSpentMap.set(c.id, Math.max(0, Number(c.amountSpent || 0)));
                    }
                  }
                  const mlSpent = Array.from(dedupSpentMap.values()).reduce((s, v) => s + v, 0);
                  const mlLimit = ml.spendingLimit && ml.spendingLimit > 0 ? ml.spendingLimit : 0;
                  const mlLeft = mlLimit - mlSpent;
                  const isActiveGroup = activeMergedLink?.id === ml.id;

                  return (
                    <button
                      key={ml.id}
                      type="button"
                      onClick={() => setSelectedMergedLinkId(ml.id)}
                      className={`rounded-xl border px-3.5 py-2 text-left transition-all max-w-full ${
                        isActiveGroup
                          ? 'border-indigo-600 dark:border-indigo-500 bg-white dark:bg-slate-900 shadow-xs ring-1 ring-indigo-600 dark:ring-indigo-500'
                          : 'border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[260px]">
                        {ml.clientName || ml.targetName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {mlIds.length} pages · Spent {formatCurrency(mlSpent)}
                        {mlLimit > 0 && (
                          <span
                            className={`ml-1 font-mono font-semibold ${
                              mlLeft <= 0
                                ? 'text-red-600 dark:text-red-400'
                                : mlLeft / mlLimit <= 0.2
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            · Limit {formatCurrency(mlLimit)} · Left {formatCurrency(mlLeft)}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {canShareLinks && (allDesignatedPages.length >= 2 || pages.length >= 2) && (
                  <button
                    type="button"
                    onClick={openMergeModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 px-3.5 py-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Merged Group
                  </button>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              {isMergedPagesView && activeMergedLink ? (
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shrink-0">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                      {activeMergedLink.clientName || activeMergedLink.targetName}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      {(activeMergedLink.mergedPageIds || []).map((pid, idx) => {
                        const pg = pageById.get(pid);
                        const pgSpent = rawCampaignsList
                          .filter((c) => c.pageId === pid)
                          .reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0);
                        return (
                          <span key={pid} className="inline-flex items-center gap-1 tabular-nums">
                            {idx > 0 && <span className="text-slate-300 dark:text-slate-700">·</span>}
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {pg?.pageName || pid}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              ({formatCurrency(pgSpent)})
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : activePage ? (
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
                {isMergedPagesView && activeMergedLink ? (
                  <>
                    {(canManageCampaigns || canShareLinks) && (
                      <button
                        type="button"
                        onClick={() => openMergedLimitModal(activeMergedLink, activePageLifetimeSpent)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 dark:border-violet-800/70 bg-violet-50 dark:bg-violet-950/60 px-3.5 py-2 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/70 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        {activeMergedLink.spendingLimit && activeMergedLink.spendingLimit > 0
                          ? 'Edit Merged Limit'
                          : 'Set Merged Limit'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyMergedUrl(activeMergedLink.token)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {copiedMergedToken === activeMergedLink.token ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedMergedToken === activeMergedLink.token ? 'Copied' : 'Copy Link'}
                    </button>
                    <a
                      href={buildShareUrl(activeMergedLink.token)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Client View
                    </a>
                    {canShareLinks && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setShareConfig({
                              targetId: activeMergedLink.targetId,
                              targetName: activeMergedLink.targetName,
                              clientName: activeMergedLink.clientName || '',
                              mergedPageIds: activeMergedLink.mergedPageIds,
                              initialSpendingLimit: activeMergedLink.spendingLimit ?? null,
                              initialSpendingLimitNotes: activeMergedLink.spendingLimitNotes || '',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Manage Link
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMergedLink(activeMergedLink)}
                          aria-label="Delete merged group"
                          className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-400 hover:border-red-300 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {canShareLinks && (allDesignatedPages.length >= 2 || pages.length >= 2) && (
                      <button
                        type="button"
                        onClick={openMergeModal}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/60 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Layers className="h-3.5 w-3.5" />
                        Merge Pages &amp; Share Link
                      </button>
                    )}
                    {activePage && canManageCampaigns && (
                      <button
                        type="button"
                        onClick={() => openPageLimitModal(activePage)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 dark:border-violet-800/70 bg-violet-50 dark:bg-violet-950/60 px-3.5 py-2 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/70 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        {activePage.spendingLimit && activePage.spendingLimit > 0 ? 'Edit Limit' : 'Set Limit'}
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
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap shrink-0 transition-colors"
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
                          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${syncingScope === activePage.id ? 'animate-spin' : ''}`} />
                          {syncingScope === activePage.id ? 'Pulling Page…' : 'Pull Page Campaigns'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSyncFromMeta(null)}
                          disabled={isSyncingAny}
                          title={`Pull all campaigns across all pages in ${selectedCampaignAccount.accountName}`}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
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
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 whitespace-nowrap shrink-0 transition-all"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Campaign
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Spending Limit Card — works for both Single Page AND Merged Pages (matches Ad Account Spending Limit view) */}
            {((activePage && activePage.spendingLimit && activePage.spendingLimit > 0) ||
              (isMergedPagesView && activeMergedLink)) && (() => {
              const limit = isMergedPagesView
                ? activeMergedLink?.spendingLimit && activeMergedLink.spendingLimit > 0
                  ? activeMergedLink.spendingLimit
                  : 0
                : activePage?.spendingLimit || 0;
              const notes = isMergedPagesView
                ? activeMergedLink?.spendingLimitNotes || ''
                : activePage?.spendingLimitNotes || '';
              const title = isMergedPagesView
                ? `Merged Spending Limit · ${activeMergedLink?.clientName || activeMergedLink?.targetName}`
                : `Page Spending Limit · ${activePage?.pageName}`;
              const spent = activePageLifetimeSpent;

              if (limit <= 0 && isMergedPagesView && activeMergedLink) {
                return (
                  <div className="rounded-2xl border border-dashed border-violet-300 dark:border-violet-800/70 bg-violet-50/40 dark:bg-violet-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-sm">
                      <Wallet className="h-4 w-4 text-violet-600 dark:text-violet-400 shrink-0" />
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          No Combined Spending Limit Set
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          Combined spend so far: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{formatCurrency(spent)}</span>. Set a limit (e.g. $100) to track remaining balance for both admin &amp; client.
                        </div>
                      </div>
                    </div>
                    {(canManageCampaigns || canShareLinks) && (
                      <button
                        type="button"
                        onClick={() => openMergedLimitModal(activeMergedLink, spent)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Set Merged Limit
                      </button>
                    )}
                  </div>
                );
              }

              const remaining = limit - spent;
              const pct = limit > 0 ? Math.min(100, Math.max(0, (spent / limit) * 100)) : 0;
              const remainingColor =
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
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Wallet className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">{title}</div>
                        {notes && (
                          <div className="text-xs text-slate-500 dark:text-slate-400">{notes}</div>
                        )}
                      </div>
                    </div>
                    {(canManageCampaigns || (isMergedPagesView && canShareLinks)) && (
                      <button
                        type="button"
                        onClick={() =>
                          isMergedPagesView && activeMergedLink
                            ? openMergedLimitModal(activeMergedLink, spent)
                            : activePage && openPageLimitModal(activePage)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Edit Limit
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-sm">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Spending Limit</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(limit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Amount Spent</div>
                      <div className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(spent)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Remaining Limit</div>
                      <div className={`mt-0.5 font-mono font-bold tabular-nums ${remainingColor}`}>
                        {formatCurrency(remaining)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{pct.toFixed(1)}% used</span>
                      <span>
                        {remaining <= 0
                          ? 'Limit reached'
                          : `${formatCurrency(remaining)} remaining`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Date Range Spend & Due Calculator — works for Single Page, Merged Pages & All Pages */}
            {(() => {
              const scopeTitle =
                isMergedPagesView && activeMergedLink
                  ? `${activeMergedLink.clientName || activeMergedLink.targetName} (${activeMergedLink.mergedPageIds?.length || 0} merged pages)`
                  : activePage
                    ? activePage.pageName
                    : `All Pages · ${selectedCampaignAccount.accountName}`;
              const parsedPaidUsd = parseFloat(duePaidUsd);
              const paidUsdVal = Number.isFinite(parsedPaidUsd) && parsedPaidUsd > 0 ? parsedPaidUsd : 0;
              const dueRemainingUsd = Number((dueCalculatorData.totalRangeSpend - paidUsdVal).toFixed(2));

              const parsedRate = parseFloat(dueRateBdt);
              const rateBdtVal = isStrictAdmin && Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : 0;
              const parsedPaidBdt = parseFloat(duePaidBdt);
              const paidBdtVal = isStrictAdmin && Number.isFinite(parsedPaidBdt) && parsedPaidBdt > 0 ? parsedPaidBdt : 0;
              const totalBillBdt = Number((dueCalculatorData.totalRangeSpend * rateBdtVal).toFixed(2));
              const dueRemainingBdt = Number((totalBillBdt - paidBdtVal).toFixed(2));

              const handleCopyDueSummary = async () => {
                const lines: string[] = [
                  `Due Calculation: ${scopeTitle}`,
                  `Date Range: ${formattedRangeLabel}`,
                  `Range Spend (USD): ${formatCurrency(dueCalculatorData.totalRangeSpend)}`,
                ];
                if (dueCalculatorData.breakdown.length > 1) {
                  lines.push('--- Per-Page Breakdown ---');
                  for (const row of dueCalculatorData.breakdown) {
                    lines.push(`${row.pageName}: ${formatCurrency(row.spend)}`);
                  }
                }
                if (paidUsdVal > 0) {
                  lines.push(`Paid (USD): ${formatCurrency(paidUsdVal)}`);
                }
                lines.push(
                  `${dueRemainingUsd < 0 ? 'Advance / Overpaid' : 'Due Remaining'} (USD): ${formatCurrency(Math.abs(dueRemainingUsd))}`
                );
                if (isStrictAdmin && rateBdtVal > 0) {
                  lines.push(`Rate: ৳${rateBdtVal}/$`);
                  lines.push(`Total Bill (BDT): ৳${totalBillBdt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                  if (paidBdtVal > 0) {
                    lines.push(`Paid (BDT): ৳${paidBdtVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
                  }
                  lines.push(
                    `${dueRemainingBdt < 0 ? 'Advance / Overpaid' : 'Due Remaining'} (BDT): ৳${Math.abs(dueRemainingBdt).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  );
                }
                try {
                  await navigator.clipboard.writeText(lines.join('\n'));
                  setDueCopied(true);
                  window.setTimeout(() => setDueCopied(false), 2000);
                } catch {
                  // Ignore clipboard failure
                }
              };

              return (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 shrink-0">
                        <Calculator className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                          Date Range &amp; Due Calculator
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {scopeTitle} · {formattedRangeLabel}:{' '}
                          <span className="font-mono font-bold text-blue-700 dark:text-blue-400">
                            {formatCurrency(dueCalculatorData.totalRangeSpend)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDueCalc((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        showDueCalc
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-600 text-white'
                          : 'border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70'
                      }`}
                    >
                      <Calculator className="h-3.5 w-3.5" />
                      {showDueCalc ? 'Hide Calculator' : 'Open Due Calculator'}
                    </button>
                  </div>

                  {showDueCalc && (
                    <div className="border-t border-slate-100 dark:border-slate-800 p-4 sm:p-5 space-y-4 bg-slate-50/50 dark:bg-slate-900/60">
                      {/* Date Range Selector */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                          <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                            <Calendar className="h-3.5 w-3.5 shrink-0" />
                            From
                          </span>
                          <input
                            type="date"
                            value={rangeStartDate}
                            onChange={(e) => setRangeStartDate(e.target.value)}
                            aria-label="Due calculator start date"
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                          <span className="text-slate-400">to</span>
                          <input
                            type="date"
                            value={rangeEndDate}
                            onChange={(e) => setRangeEndDate(e.target.value)}
                            aria-label="Due calculator end date"
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setListPeriod('custom_range')}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap transition-colors"
                          >
                            Apply to Campaigns
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleCopyDueSummary()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap transition-colors"
                        >
                          {dueCopied ? (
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
                      </div>

                      {/* Merged Pages Breakdown */}
                      {dueCalculatorData.breakdown.length > 1 && (
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                          <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                            <span>Per-Page Spend ({formattedRangeLabel})</span>
                            <span>{dueCalculatorData.breakdown.length} pages</span>
                          </div>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800">
                            {dueCalculatorData.breakdown.map((row) => (
                              <div
                                key={row.pageId}
                                className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <PageAvatar
                                    pageName={row.pageName}
                                    metaPageId={row.metaPageId}
                                    imageUrl={row.profileImageUrl}
                                    size="sm"
                                  />
                                  <span className="font-semibold text-slate-900 dark:text-white truncate">
                                    {row.pageName}
                                  </span>
                                </div>
                                <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums shrink-0">
                                  {formatCurrency(row.spend)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* USD Due Inputs & Summary */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Range Spend (USD)
                          </div>
                          <div className="mt-1 font-mono text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                            {formatCurrency(dueCalculatorData.totalRangeSpend)}
                          </div>
                        </div>

                        <label className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 block">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                            Paid Amount (USD)
                          </span>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={duePaidUsd}
                            onChange={(e) => setDuePaidUsd(e.target.value)}
                            placeholder="0.00"
                            className="mt-1 w-full bg-transparent font-mono text-lg font-bold text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none tabular-nums"
                          />
                        </label>

                        <div
                          className={`rounded-xl border p-3 ${
                            dueRemainingUsd > 0
                              ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30'
                              : 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                          }`}
                        >
                          <div
                            className={`text-[11px] font-medium ${
                              dueRemainingUsd > 0
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {dueRemainingUsd < 0 ? 'Advance / Overpaid (USD)' : 'Due Remaining (USD)'}
                          </div>
                          <div
                            className={`mt-1 font-mono text-lg font-extrabold tabular-nums ${
                              dueRemainingUsd > 0
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300'
                            }`}
                          >
                            {formatCurrency(Math.abs(dueRemainingUsd))}
                          </div>
                        </div>
                      </div>

                      {/* Strict Admin-Only BDT Rate & Due Calculator (Hidden from non-admins to protect rate/profit privacy) */}
                      {isStrictAdmin && (
                        <div className="rounded-xl border border-violet-200/80 dark:border-violet-900/60 bg-violet-50/40 dark:bg-violet-950/20 p-3.5 space-y-3">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-violet-700 dark:text-violet-300">
                            <span>Optional BDT Billing Calculation</span>
                            <span>Admin only</span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <label className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 block">
                              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 block">
                                Rate (৳/$)
                              </span>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                inputMode="decimal"
                                value={dueRateBdt}
                                onChange={(e) => setDueRateBdt(e.target.value)}
                                placeholder="e.g. 135"
                                className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none tabular-nums"
                              />
                            </label>

                            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2">
                              <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                                Total Bill (৳)
                              </div>
                              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                                ৳{totalBillBdt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                            </div>

                            <label className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 block">
                              <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 block">
                                Paid (৳)
                              </span>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                inputMode="decimal"
                                value={duePaidBdt}
                                onChange={(e) => setDuePaidBdt(e.target.value)}
                                placeholder="0.00"
                                className="mt-0.5 w-full bg-transparent font-mono text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none tabular-nums"
                              />
                            </label>

                            <div className="rounded-lg border border-violet-200 dark:border-violet-800/70 bg-white dark:bg-slate-900 px-3 py-2">
                              <div className="text-[10px] font-medium text-violet-700 dark:text-violet-300">
                                {dueRemainingBdt < 0 ? 'Advance (৳)' : 'Due Remaining (৳)'}
                              </div>
                              <div className="mt-0.5 font-mono text-sm font-extrabold text-violet-700 dark:text-violet-300 tabular-nums">
                                ৳{Math.abs(dueRemainingBdt).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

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
                  {
                    label: listPeriod === 'all' ? 'Amount Spent' : `${listPeriodLabel} Spent`,
                    value: formatCurrency(metrics.spent),
                    subtext:
                      listPeriod !== 'all' ? `Filtered · ${listPeriodLabel}` : undefined,
                  },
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
                    value: activeAccountSummary
                      ? formatCurrency(activeAccountSummary.outstandingBalance, activeAccountSummary.currency)
                      : loadingBalance
                        ? 'Loading…'
                        : '—',
                    subtext: `${selectedCampaignAccount.accountName} · Admin only`,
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
                      <div
                        className={`mt-0.5 text-[11px] truncate ${
                          kpi.tone === 'violet'
                            ? 'text-violet-600/80 dark:text-violet-400/80'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {kpi.subtext}
                      </div>
                    )}
                  </div>
                ));
              })()}
            </div>

            {/* Campaign Filter & Serial Cards (Full-Width PC & Mobile, Zero Sideways Scroll) */}
            <div className="space-y-3.5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-5 py-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    {(['Active', 'All', 'Paused', 'Completed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          statusFilter === st
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {st} ({statusCounts[st]})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {pageCampaigns.length} campaign{pageCampaigns.length === 1 ? '' : 's'} · Active first
                    </span>
                    {canManageCampaigns && (
                      <button
                        type="button"
                        onClick={() => void handleSyncFromMeta(activePage)}
                        disabled={isSyncingAny}
                        title={
                          activePage
                            ? `Pull campaigns for "${activePage.pageName}" only`
                            : `Pull all campaigns across ${selectedCampaignAccount.accountName}`
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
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

                {/* Date Spend Filter: All / Today / Yesterday / This Month / Any Single Day */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                      Spend Date:
                    </span>
                    {(
                      [
                        { id: 'all', label: 'All Time' },
                        { id: 'today', label: 'Today' },
                        { id: 'yesterday', label: 'Yesterday' },
                        { id: 'this_month', label: 'This Month' },
                        { id: 'custom_range', label: 'Date Range' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setListPeriod(opt.id)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                          listPeriod === opt.id
                            ? 'border-blue-600 dark:border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 transition-colors ${
                        listPeriod === 'single_day'
                          ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                      }`}
                    >
                      <Calendar className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <input
                        type="date"
                        value={selectedDayDate}
                        onChange={(e) => {
                          setSelectedDayDate(e.target.value);
                          setListPeriod(e.target.value ? 'single_day' : 'all');
                        }}
                        aria-label="Pick a specific day to view campaign spend"
                        className="bg-transparent text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none py-0.5"
                      />
                    </div>
                  </div>
                  {listPeriod !== 'all' && (
                    <span className="text-xs font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                      {listPeriodLabel}: {formatCurrency(metrics.spent)} total
                    </span>
                  )}
                </div>
                {listPeriod === 'custom_range' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300">
                        <Calendar className="h-3.5 w-3.5 shrink-0" />
                        From
                      </span>
                      <input
                        type="date"
                        value={rangeStartDate}
                        onChange={(e) => setRangeStartDate(e.target.value)}
                        aria-label="Campaign list start date"
                        className="rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                      />
                      <span className="text-slate-500 dark:text-slate-400">to</span>
                      <input
                        type="date"
                        value={rangeEndDate}
                        onChange={(e) => setRangeEndDate(e.target.value)}
                        aria-label="Campaign list end date"
                        className="rounded-lg border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 tabular-nums inline-flex items-center gap-1.5">
                      {liveRangeLoading ? (
                        <>
                          <RefreshCw className="h-3 w-3 animate-spin" />
                          Syncing live Meta…
                        </>
                      ) : effectiveLiveRangeMap ? (
                        `Live Meta total: ${formatCurrency(dueCalculatorData.totalRangeSpend)}`
                      ) : liveRangeError ? (
                        `Saved total: ${formatCurrency(dueCalculatorData.totalRangeSpend)}`
                      ) : (
                        `All campaigns total: ${formatCurrency(dueCalculatorData.totalRangeSpend)}`
                      )}
                    </span>
                  </div>
                )}
              </div>

              {pageCampaigns.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400 shadow-xs">
                  No campaigns match the current filter{activePage ? ` for ${activePage.pageName}` : ''}.
                </div>
              ) : (
                <div className="space-y-3">
                  {pageCampaigns.map((cmp) => {
                    const monthSpend = getCampaignMonthlySpend(cmp, currentMonthKey);
                    const resultMetric = resolveCampaignResultMetric(cmp);
                    const filteredSeries = getFilteredSeriesForList(cmp);
                    const liveRangeRow =
                      listPeriod === 'custom_range' && effectiveLiveRangeMap
                        ? effectiveLiveRangeMap.get(cmp.metaCampaignId || cmp.id.replace(/^meta_/, '')) ||
                          effectiveLiveRangeMap.get(cmp.id)
                        : undefined;
                    const useLiveRange = listPeriod === 'custom_range' && Boolean(effectiveLiveRangeMap);
                    const isFiltered = listPeriod !== 'all' && filteredSeries !== null;
                    const rowSpent = useLiveRange
                      ? liveRangeRow?.spend ?? 0
                      : isFiltered
                        ? filteredSeries.reduce((s, d) => s + Number(d.spend || 0), 0)
                        : cmp.amountSpent;
                    const rowResults = useLiveRange
                      ? liveRangeRow
                        ? resultMetric.mode === 'order'
                          ? liveRangeRow.purchases
                          : resultMetric.mode === 'message'
                            ? liveRangeRow.messagingConversations
                            : resultMetric.mode === 'lead'
                              ? liveRangeRow.leads
                              : liveRangeRow.results
                        : 0
                      : isFiltered
                        ? filteredSeries.reduce((s, d) => s + resolveDailyPointResults(d, resultMetric.mode), 0)
                        : resultMetric.resultCount;
                    const rowCost =
                      rowResults > 0 && rowSpent > 0
                        ? rowSpent / rowResults
                        : isFiltered || useLiveRange
                          ? 0
                          : resultMetric.costValue;
                    const rowReach = useLiveRange
                      ? liveRangeRow?.reach ?? 0
                      : isFiltered
                        ? filteredSeries.reduce((s, d) => s + Number(d.reach || 0), 0)
                        : cmp.reach;
                    const rowImpr = useLiveRange
                      ? liveRangeRow?.impressions ?? 0
                      : isFiltered
                        ? filteredSeries.reduce((s, d) => s + Number(d.impressions || 0), 0)
                        : cmp.impressions;
                    const rowClicks = useLiveRange
                      ? liveRangeRow?.clicks ?? 0
                      : isFiltered
                        ? filteredSeries.reduce((s, d) => s + Number(d.clicks || 0), 0)
                        : cmp.clicks;
                    const rowCtr = isFiltered
                      ? rowImpr > 0
                        ? (rowClicks / rowImpr) * 100
                        : 0
                      : cmp.ctr;
                    const zeroPt: DailyPoint = {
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
                    const salesMetrics =
                      resultMetric.mode === 'order'
                        ? computeWebsiteSalesMetrics(
                            cmp,
                            isFiltered
                              ? filteredSeries.length > 0
                                ? filteredSeries
                                : [zeroPt]
                              : null
                          )
                        : null;
                    const statusColorCls =
                      cmp.status === 'Active'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : cmp.status === 'Paused'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400';

                    return (
                      <article
                        key={cmp.id}
                        onClick={() => {
                          setLiveInsightsSeries(null);
                          setDatePreset('all');
                          setSelectedCampaign(cmp);
                        }}
                        className={`w-full rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs hover:border-blue-300 dark:hover:border-blue-700 transition-colors cursor-pointer ${
                          cmp.status === 'Completed' ? 'opacity-80' : ''
                        }`}
                      >
                        {/* Top Row: Thumbnail + Status/Objective + Title + Actions */}
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <CampaignThumbnail
                              src={cmp.thumbnailUrl}
                              alt={cmp.campaignName}
                              size="md"
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold">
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

                          <div
                            className="flex flex-wrap items-center justify-end gap-2 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canManageCampaigns && (
                              <select
                                value={cmp.status}
                                aria-label={`Status for ${cmp.campaignName}`}
                                onChange={(e) => void updateCampaignStatus(cmp, e.target.value as CampaignStatus)}
                                className={`rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold ${statusColorCls}`}
                              >
                                <option value="Active">Active</option>
                                <option value="Paused">Paused</option>
                                <option value="Completed">Completed</option>
                              </select>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setLiveInsightsSeries(null);
                                setDatePreset('all');
                                setSelectedCampaign(cmp);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                            >
                              <BarChart2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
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
                                className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                                aria-label="Delete campaign"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <ChevronRight className="hidden sm:inline h-4 w-4 text-slate-400 dark:text-slate-500" />
                          </div>
                        </div>

                        {/* Core Metrics Grid (Serial Full-Width Fit) */}
                        <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                              {isFiltered ? listPeriodLabel : 'Spent'}
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCurrency(rowSpent)}
                            </div>
                            <div className="text-[11px] font-medium font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                              {isFiltered
                                ? `Life: ${formatCurrency(cmp.amountSpent)}`
                                : `Mo: ${formatCurrency(monthSpend)}`}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                              {resultMetric.resultLabel}
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                              {formatNumber(rowResults)}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500 truncate">
                              {resultMetric.costLabel}
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCurrency(rowCost)}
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

                          <div className="min-w-0">
                            <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                              Impressions
                            </div>
                            <div className="mt-0.5 text-xs sm:text-sm font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                              {formatCompact(rowImpr)}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                              {salesMetrics
                                ? `${formatCompact(salesMetrics.displayOutboundClicks)} outbound`
                                : `${rowCtr.toFixed(2)}% CTR`}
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
                        {salesMetrics && (
                          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3 py-2.5">
                            <div title="Hook Rate = 3-Second Video Plays ÷ Impressions × 100">
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                Hook Rate
                              </div>
                              <div
                                className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                                  salesMetrics.hasVideoData && salesMetrics.hookRate >= 30
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : salesMetrics.hasVideoData && salesMetrics.hookRate >= 20
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {salesMetrics.hasVideoData ? `${salesMetrics.hookRate.toFixed(2)}%` : '—'}
                              </div>
                              {salesMetrics.video3sViews > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                                  {formatCompact(salesMetrics.video3sViews)} 3s plays
                                </div>
                              )}
                            </div>

                            <div title="Hold Rate = ThruPlays ÷ 3-Second Video Plays × 100">
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                Hold Rate
                              </div>
                              <div
                                className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
                                  salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 25
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : salesMetrics.hasThruPlayData && salesMetrics.holdRate >= 15
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {salesMetrics.hasThruPlayData ? `${salesMetrics.holdRate.toFixed(2)}%` : '—'}
                              </div>
                              {salesMetrics.videoThruPlays > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                                  {formatCompact(salesMetrics.videoThruPlays)} thruplays
                                </div>
                              )}
                            </div>

                            <div title={`All CTR: ${salesMetrics.ctrAll.toFixed(2)}% · Link CTR: ${salesMetrics.ctrLink.toFixed(2)}%`}>
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                CTR
                              </div>
                              <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                                {salesMetrics.displayCtr.toFixed(2)}%
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                                {!salesMetrics.isLinkCtr && salesMetrics.ctrLink > 0
                                  ? `All · Link ${salesMetrics.ctrLink.toFixed(1)}%`
                                  : salesMetrics.isLinkCtr
                                    ? 'Link CTR'
                                    : 'All CTR'}
                              </div>
                            </div>

                            <div title="Website Purchase ROAS (Return on Ad Spend)">
                              <div className="text-[10px] uppercase tracking-wide text-slate-400 dark:text-slate-500">
                                ROAS
                              </div>
                              <div
                                className={`mt-0.5 text-xs font-bold font-mono tabular-nums ${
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
                              {salesMetrics.purchaseValue > 0 && (
                                <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                                  {formatCurrency(salesMetrics.purchaseValue)}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Schedule & Cue Footer */}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="tabular-nums">
                            Start: {formatScheduleDateTime(cmp.startDate, '—')} · End:{' '}
                            {cmp.endDate ? formatScheduleDateTime(cmp.endDate) : 'Ongoing'}
                          </span>
                          <span className="text-slate-400 dark:text-slate-500">
                            Tap card for daily breakdown
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          )}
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
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 w-full sm:w-auto">
                    <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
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
                {(allDesignatedPages.length > 0 ? allDesignatedPages : pages).map((pg) => {
                  const checked = mergeSelectedIds.includes(pg.id);
                  const pgAcctId = normalizeMetaAccountId(pg.designatedAccountId || '');
                  const pgAcctLabel =
                    campaignAccounts.length > 1 && pgAcctId
                      ? campaignAccounts.find((a) => a.numericId === pgAcctId)?.accountName
                      : undefined;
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
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-900 dark:text-white truncate">{pg.pageName}</span>
                          {pgAcctLabel && (
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {pgAcctLabel}
                            </span>
                          )}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMergePage(pg.id)}
                        className="h-4 w-4 accent-blue-600 shrink-0"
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

            {mergeSelectedIds.length >= 2 && (() => {
              const idSet = new Set(mergeSelectedIds);
              const dedup = new Map<string, number>();
              for (const c of rawCampaignsList) {
                if (idSet.has(c.pageId) && !dedup.has(c.id)) {
                  dedup.set(c.id, Math.max(0, Number(c.amountSpent || 0)));
                }
              }
              const combinedSpent = Array.from(dedup.values()).reduce((s, v) => s + v, 0);
              const parsed = Number(mergeInitialLimit);
              const validLimit = mergeInitialLimit.trim() !== '' && Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
              const mergeFeeCalc = validLimit > 0 && mergeApplyCardFee ? computeCardFeeDeduction(validLimit) : null;
              const effectiveMergeLimit = mergeFeeCalc ? mergeFeeCalc.net : validLimit;
              return (
                <div className="rounded-xl border border-violet-200/80 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-violet-800 dark:text-violet-300">
                      Combined Spending Limit (Optional)
                    </span>
                    <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      Spent so far: {formatCurrency(combinedSpent)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={mergeInitialLimit}
                      onChange={(e) => setMergeInitialLimit(e.target.value)}
                      placeholder="e.g. 100 (USD)"
                      className={`${inputCls} font-mono text-xs`}
                    />
                    <input
                      type="text"
                      maxLength={500}
                      value={mergeInitialLimitNotes}
                      onChange={(e) => setMergeInitialLimitNotes(e.target.value)}
                      placeholder="Notes (optional)"
                      className={`${inputCls} text-xs`}
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={mergeApplyCardFee}
                      onChange={(e) => setMergeApplyCardFee(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
                    />
                    <span>Deduct 1% card fee ($1 per $100 added)</span>
                  </label>
                  {validLimit > 0 && (
                    <div className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300 space-y-0.5">
                      {mergeFeeCalc && (
                        <div className="text-amber-700 dark:text-amber-400">
                          Added {formatCurrency(mergeFeeCalc.gross)} − Card fee (1%): {formatCurrency(mergeFeeCalc.fee)} = Net {formatCurrency(mergeFeeCalc.net)}
                        </div>
                      )}
                      <div>
                        Limit {formatCurrency(effectiveMergeLimit)} − Spent {formatCurrency(combinedSpent)} ={' '}
                        <span
                          className={`font-bold ${
                            effectiveMergeLimit - combinedSpent <= 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          Remaining {formatCurrency(effectiveMergeLimit - combinedSpent)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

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
        pages={allDesignatedPages.length > 0 ? allDesignatedPages : pages}
        targetName={shareConfig?.targetName || ''}
        clientName={shareConfig?.clientName || ''}
        initialSpendingLimit={shareConfig?.initialSpendingLimit}
        initialSpendingLimitNotes={shareConfig?.initialSpendingLimitNotes}
        existingLinks={sharedLinks}
      />

      {/* Add Campaign Account Modal (Auto-loads from Meta API by Ad Account ID) */}
      {showAddAccount && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => !addAccountSaving && setShowAddAccount(false)}
        >
          <form
            onSubmit={handleConfirmAddAccount}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add Campaign Ad Account</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Enter a Meta Ad Account ID to load its balance &amp; campaigns automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddAccount(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close add account modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Meta Ad Account ID
              </label>
              <input
                type="text"
                value={addAccountIdInput}
                onChange={(e) => setAddAccountIdInput(e.target.value)}
                placeholder="e.g. 1033298969800645 or act_1033298969800645"
                className={`${inputCls} font-mono`}
                autoFocus
              />
            </div>

            {addAccountLoading && (
              <div className="flex items-center gap-2 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 px-3.5 py-2.5 text-xs text-blue-700 dark:text-blue-300">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>Loading Ad Account details from Meta API…</span>
              </div>
            )}

            {addAccountError && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{addAccountError}</span>
              </div>
            )}

            {addAccountPreview && !addAccountLoading && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {addAccountPreview.accountName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      {normalizeMetaAccountId(addAccountPreview.metaAccountId)} · {addAccountPreview.status} · {addAccountPreview.currency}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 border-t border-emerald-200/70 dark:border-emerald-900/50 pt-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Outstanding</div>
                    <div className="font-mono font-bold text-violet-700 dark:text-violet-300 tabular-nums">
                      {formatCurrency(addAccountPreview.outstandingBalance, addAccountPreview.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Spent</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(addAccountPreview.amountSpent, addAccountPreview.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Spend Cap</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {addAccountPreview.spendingLimit > 0
                        ? formatCurrency(addAccountPreview.spendingLimit, addAccountPreview.currency)
                        : 'No Cap'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {(() => {
              const pickable = rawAccountsList.filter((a) => {
                const norm = normalizeMetaAccountId(a.metaAccountId);
                return norm && !a.isDesignatedCampaignAccount && norm !== KHUZAMA_CAMPAIGN_ACCOUNT_ID;
              });
              if (pickable.length === 0) return null;
              return (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Or pick from existing Ad Accounts
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                    {pickable.map((acc) => {
                      const norm = normalizeMetaAccountId(acc.metaAccountId);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => setAddAccountIdInput(norm)}
                          className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {acc.accountName}
                          </span>
                          <span className="font-mono text-[11px] text-blue-700 dark:text-blue-400 shrink-0">
                            {norm}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddAccount(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addAccountSaving || addAccountLoading || !/^\d{6,24}$/.test(normalizeMetaAccountId(addAccountIdInput))}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {addAccountSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {addAccountSaving ? 'Adding…' : 'Add & Load Campaigns'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Set / Edit Page OR Merged Pages Spending Limit Modal */}
      {limitModalTarget && (() => {
        const isMerged = limitModalTarget.kind === 'merged';
        const currentRaw = isMerged
          ? limitModalTarget.link.spendingLimit
          : limitModalTarget.page.spendingLimit;
        const currentLimit = currentRaw && currentRaw > 0 ? currentRaw : 0;
        const targetLabel = isMerged ? limitModalTarget.label : limitModalTarget.page.pageName;
        const lifetimeSpent = isMerged
          ? limitModalTarget.spent
          : rawCampaignsList
              .filter((c) => doesCampaignMatchPage(c, limitModalTarget.page, rawPagesList))
              .reduce((s, c) => s + Math.max(0, Number(c.amountSpent || 0)), 0);
        const parsedAmt = Number(limitAmountInput || 0);
        const grossAddedPreview = Number.isFinite(parsedAmt) && parsedAmt > 0
          ? limitMode === 'delta' && limitAction === 'Increase'
            ? parsedAmt
            : limitMode === 'absolute' && parsedAmt > currentLimit
              ? parsedAmt - currentLimit
              : 0
          : 0;
        const limitFeeCalc =
          grossAddedPreview > 0 && limitApplyCardFee
            ? computeCardFeeDeduction(grossAddedPreview)
            : null;
        const previewLimit = Number.isFinite(parsedAmt) && parsedAmt >= 0
          ? limitMode === 'absolute'
            ? limitFeeCalc
              ? Number((currentLimit + limitFeeCalc.net).toFixed(2))
              : parsedAmt
            : limitAction === 'Increase'
              ? Number((currentLimit + (limitFeeCalc ? limitFeeCalc.net : parsedAmt)).toFixed(2))
              : Math.max(0, Number((currentLimit - parsedAmt).toFixed(2)))
          : currentLimit;
        const previewRemaining = previewLimit - lifetimeSpent;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
            onClick={() => !limitBusy && setLimitModalTarget(null)}
          >
            <form
              onSubmit={handleSaveLimit}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    {isMerged ? 'Merged Pages Spending Limit' : 'Page Spending Limit'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {targetLabel} · Spent so far: {formatCurrency(lifetimeSpent)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLimitModalTarget(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Close spending limit modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setLimitMode('absolute');
                    setLimitAmountInput(currentLimit > 0 ? String(currentLimit) : '');
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    limitMode === 'absolute'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Set Total Limit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLimitMode('delta');
                    setLimitAmountInput('');
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                    limitMode === 'delta'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Adjust (+/-)
                </button>
              </div>

              {limitMode === 'delta' && (
                <div className="grid grid-cols-2 gap-2">
                  {(['Increase', 'Decrease'] as const).map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => setLimitAction(act)}
                      className={`rounded-xl border py-2 text-xs font-semibold transition-colors ${
                        limitAction === act
                          ? act === 'Increase'
                            ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'border-red-600 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {act === 'Increase' ? '+ Increase' : '− Decrease'}
                    </button>
                  ))}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {limitMode === 'absolute' ? 'Total Spending Limit (USD)' : `${limitAction} Amount (USD)`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={limitAmountInput}
                  onChange={(e) => setLimitAmountInput(e.target.value)}
                  placeholder="e.g. 100"
                  className={`${inputCls} font-mono`}
                  autoFocus
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[50, 100, 250, 500, 1000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setLimitAmountInput(String(preset))}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      ${preset}
                    </button>
                  ))}
                </div>
              </div>

              {(limitMode === 'absolute' || limitAction === 'Increase') && (
                <label className="flex items-center gap-2 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={limitApplyCardFee}
                    onChange={(e) => setLimitApplyCardFee(e.target.checked)}
                    className="h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  />
                  <span>
                    Deduct 1% card fee (<strong>$1 per $100 added</strong>)
                  </span>
                </label>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 text-xs space-y-2">
                {limitFeeCalc && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-700/80 pb-2 text-[11px] font-mono tabular-nums text-amber-800 dark:text-amber-300">
                    <span>Added: {formatCurrency(limitFeeCalc.gross)}</span>
                    <span>Card Fee (1%): −{formatCurrency(limitFeeCalc.fee)}</span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      Net: +{formatCurrency(limitFeeCalc.net)}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">New Limit</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(previewLimit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Already Spent</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(lifetimeSpent)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Remaining</div>
                    <div
                      className={`font-mono font-bold tabular-nums ${
                        previewRemaining <= 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatCurrency(previewRemaining)}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={limitNoteInput}
                  onChange={(e) => setLimitNoteInput(e.target.value)}
                  placeholder="e.g. Paid $100 advance via bKash"
                  className={inputCls}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {currentLimit > 0 ? (
                  <button
                    type="button"
                    disabled={limitBusy}
                    onClick={() => void handleRemoveLimit()}
                    className="rounded-xl border border-red-200 dark:border-red-900/60 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
                  >
                    Remove Limit
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setLimitModalTarget(null)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={limitBusy}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {limitBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {limitBusy ? 'Saving…' : 'Save Limit'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Delete / Remove Campaign Ad Account Confirmation Modal */}
      {deleteAccountTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => !deleteAccountBusy && setDeleteAccountTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Remove or Delete Ad Account
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {deleteAccountTarget.accountName}
                  </span>{' '}
                  <span className="font-mono">({deleteAccountTarget.numericId})</span>
                </p>
              </div>
              <button
                type="button"
                disabled={deleteAccountBusy}
                onClick={() => setDeleteAccountTarget(null)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Choose whether to simply remove this ad account from the Campaigns switcher (keeping saved pages and history), or permanently delete the ad account record.
            </p>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={deleteAccountBusy}
                onClick={() => void handleRemoveFromSwitcher(deleteAccountTarget)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50 transition-colors"
              >
                <Unlink className="h-3.5 w-3.5" />
                Remove from Switcher (Keep History)
              </button>
              <button
                type="button"
                disabled={deleteAccountBusy}
                onClick={() => void handleDeleteAccountPermanently(deleteAccountTarget)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
              >
                {deleteAccountBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deleteAccountBusy ? 'Processing…' : 'Delete Ad Account Permanently'}
              </button>
              <button
                type="button"
                disabled={deleteAccountBusy}
                onClick={() => setDeleteAccountTarget(null)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
