import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart2,
  Calendar,
  Facebook,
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
  fetchMetaCampaignInsightsApi,
  fetchMetaStatus,
  recordNotification,
  syncAccountCampaignsToFirestore,
  updateCampaignStatus,
} from '../services/firestoreService';
import { TrendAreaChart } from './Charts';
import { ShareLinkModal } from './ShareLinkModal';
import { useAuth } from '../lib/authContext';
import {
  computeCampaignProfit,
  findAccountForCampaign,
  normalizeMetaAccountId,
  resolveAccountRates,
  resolveCampaignRates,
  sortCampaignsByPriority,
} from '../lib/accountFilters';
import { formatBdt, formatCompact, formatCurrency, formatDateTime, formatNumber } from '../lib/format';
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
  campaigns: Campaign[];
  clients: Client[];
  sharedLinks: SharedLink[];
  pricing: WorkspacePricing | null;
  searchQuery: string;
  initialPageId?: string;
}

type DateFilterPreset = 'all' | 'today' | 'yesterday' | 'last_7d' | 'last_30d' | 'this_month' | 'custom';

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none';

function filterSeriesByRange(
  series: DailyPoint[],
  preset: DateFilterPreset,
  customStart: string,
  customEnd: string
): DailyPoint[] {
  if (!series || series.length === 0) return [];
  if (preset === 'all') return series;

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayStr = yesterday.toISOString().slice(0, 10);

  if (preset === 'today') return series.filter((p) => p.date === todayStr);
  if (preset === 'yesterday') return series.filter((p) => p.date === yesterdayStr);
  if (preset === 'last_7d') {
    const cut = new Date(now);
    cut.setDate(now.getDate() - 7);
    const cutStr = cut.toISOString().slice(0, 10);
    return series.filter((p) => p.date >= cutStr);
  }
  if (preset === 'last_30d') {
    const cut = new Date(now);
    cut.setDate(now.getDate() - 30);
    const cutStr = cut.toISOString().slice(0, 10);
    return series.filter((p) => p.date >= cutStr);
  }
  if (preset === 'this_month') {
    const ym = todayStr.slice(0, 7);
    return series.filter((p) => p.date.startsWith(ym));
  }
  if (preset === 'custom' && customStart && customEnd) {
    return series.filter((p) => p.date >= customStart && p.date <= customEnd);
  }
  return series;
}

export const AdCampaignsView: React.FC<AdCampaignsViewProps> = ({
  accounts,
  pages,
  campaigns,
  clients,
  sharedLinks,
  pricing,
  searchQuery,
  initialPageId,
}) => {
  const { can } = useAuth();
  const canManageCampaigns = can('manageCampaigns');
  const canShareLinks = can('manageShareLinks');

  const [selectedPageId, setSelectedPageId] = useState<string>(initialPageId || '__ALL__');
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [designatedMetaId, setDesignatedMetaId] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Modals
  const [showAddPage, setShowAddPage] = useState(false);
  const [showAddCampaign, setShowAddCampaign] = useState(false);
  const [sharePage, setSharePage] = useState<FacebookPage | null>(null);
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);

  // Campaign detail date filter
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('last_30d');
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
  const [cmpObjective, setCmpObjective] = useState('Messaging Conversations');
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
  const [cmpBuyRate, setCmpBuyRate] = useState('');
  const [cmpSellRate, setCmpSellRate] = useState('');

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

  useEffect(() => {
    if (!designatedMetaId && accounts.length > 0) {
      const starred = accounts.find((a) => a.isDesignatedCampaignAccount);
      setDesignatedMetaId((starred || accounts[0]).metaAccountId);
    } else if (!designatedMetaId && canManageCampaigns) {
      void fetchMetaStatus()
        .then((res) => {
          if (res.defaultAccountId) setDesignatedMetaId(res.defaultAccountId);
        })
        .catch(() => {});
    }
  }, [accounts, designatedMetaId, canManageCampaigns]);

  const isAllPagesView = selectedPageId === '__ALL__' || pages.length === 0;
  const activePage = isAllPagesView ? null : pages.find((p) => p.id === selectedPageId) || null;

  const openAddCampaignModal = () => {
    const targetPage = activePage || pages[0] || null;
    if (!targetPage) {
      setBannerError('Please add or sync at least one Facebook Page before adding a campaign.');
      return;
    }
    setCmpPageId(targetPage.id);
    const parentAcc = accounts.find(
      (a) =>
        a.metaAccountId === (targetPage.designatedAccountId || designatedMetaId) ||
        normalizeMetaAccountId(a.metaAccountId) ===
          normalizeMetaAccountId(targetPage.designatedAccountId || designatedMetaId)
    );
    const resolved = resolveAccountRates(parentAcc, pricing);
    setCmpBuyRate(String(resolved.buyingRate));
    setCmpSellRate(String(resolved.sellingRate));
    setShowAddCampaign(true);
  };

  const pageAllCampaigns = useMemo(() => {
    return campaigns.filter((c) => {
      if (activePage && c.pageId !== activePage.id) return false;
      if (accountFilter !== 'ALL') {
        const normFilter = normalizeMetaAccountId(accountFilter);
        const normCmpAcc = normalizeMetaAccountId(c.adAccountId);
        if (c.adAccountId !== accountFilter && normCmpAcc !== normFilter) return false;
      }
      return true;
    });
  }, [campaigns, activePage, accountFilter]);

  // Filter + Sort Active campaigns at top, Completed campaigns at bottom
  const pageCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = pageAllCampaigns.filter((c) => {
      const matchesStatus = statusFilter === 'All' || c.status === statusFilter;
      const matchedAcc = findAccountForCampaign(c, accounts);
      const matchesQ =
        !q ||
        c.campaignName.toLowerCase().includes(q) ||
        c.pageName.toLowerCase().includes(q) ||
        c.objective.toLowerCase().includes(q) ||
        (matchedAcc?.accountName || '').toLowerCase().includes(q) ||
        (c.metaCampaignId || '').toLowerCase().includes(q);
      return matchesStatus && matchesQ;
    });
    return sortCampaignsByPriority(filtered);
  }, [pageAllCampaigns, statusFilter, searchQuery, accounts]);

  const metrics = useMemo(() => {
    const spent = pageAllCampaigns.reduce((s, c) => s + c.amountSpent, 0);
    const impressions = pageAllCampaigns.reduce((s, c) => s + c.impressions, 0);
    const reach = pageAllCampaigns.reduce((s, c) => s + c.reach, 0);
    const clicks = pageAllCampaigns.reduce((s, c) => s + c.clicks, 0);
    const linkClicks = pageAllCampaigns.reduce((s, c) => s + c.linkClicks, 0);
    const msgs = pageAllCampaigns.reduce((s, c) => s + c.messagingConversations, 0);
    const leads = pageAllCampaigns.reduce((s, c) => s + c.leads, 0);
    const purchases = pageAllCampaigns.reduce((s, c) => s + c.purchases, 0);
    const purchaseVal = pageAllCampaigns.reduce((s, c) => s + c.purchaseValue, 0);
    const results = pageAllCampaigns.reduce((s, c) => s + c.results, 0);

    let buyingCostBdt = 0;
    let salesRevenueBdt = 0;
    for (const cmp of pageAllCampaigns) {
      const rates = resolveCampaignRates(cmp, accounts, pricing);
      const calc = computeCampaignProfit(cmp.amountSpent, rates.buyingRate, rates.sellingRate);
      buyingCostBdt += calc.buyingCostBdt;
      salesRevenueBdt += calc.salesRevenueBdt;
    }
    const profitBdt = salesRevenueBdt - buyingCostBdt;

    return {
      spent,
      impressions,
      reach,
      clicks,
      linkClicks,
      msgs,
      leads,
      purchases,
      purchaseVal,
      results,
      costPerResult: results > 0 ? spent / results : 0,
      cpm: impressions > 0 ? (spent / impressions) * 1000 : 0,
      cpc: clicks > 0 ? spent / clicks : 0,
      ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
      roas: spent > 0 && purchaseVal > 0 ? purchaseVal / spent : 0,
      buyingCostBdt,
      salesRevenueBdt,
      profitBdt,
    };
  }, [pageAllCampaigns, accounts, pricing]);

  const handleSyncFromMeta = async () => {
    if (!designatedMetaId.trim()) {
      setBannerError('Select or enter a Meta Ad Account ID to sync campaigns.');
      return;
    }
    setSyncing(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await syncAccountCampaignsToFirestore({
        adAccountId: designatedMetaId,
        existingPages: pages,
        existingCampaigns: campaigns,
        accounts,
        pricing,
        datePreset: 'last_30d',
      });

      setBannerSuccess(`Synchronized ${res.campaignsCount} campaigns across ${res.pagesCount} Facebook Pages.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to sync campaigns from Meta Marketing API.');
      await recordNotification({
        type: 'sync_failed',
        title: 'Campaign Sync Failed',
        message: err?.message || 'Failed to sync campaigns from Meta Marketing API.',
        targetType: 'ad_account',
        targetId: designatedMetaId,
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncAllSelectedAccounts = async () => {
    if (accounts.length === 0) {
      await handleSyncFromMeta();
      return;
    }
    setSyncing(true);
    setBannerError(null);
    setBannerSuccess(null);

    let totalCampaigns = 0;
    let totalPages = 0;
    const errors: string[] = [];

    try {
      for (const acc of accounts) {
        try {
          const res = await syncAccountCampaignsToFirestore({
            adAccountId: acc.metaAccountId,
            existingPages: pages,
            existingCampaigns: campaigns,
            accounts,
            pricing,
            datePreset: 'last_30d',
          });
          totalCampaigns += res.campaignsCount;
          totalPages += res.pagesCount;
        } catch (err: any) {
          errors.push(`${acc.accountName}: ${err?.message || 'failed'}`);
        }
      }

      if (errors.length > 0 && totalCampaigns === 0) {
        setBannerError(errors[0]);
      } else {
        setBannerSuccess(
          `Synchronized ${totalCampaigns} campaign(s) across ${accounts.length} selected Ad Account(s)${
            errors.length > 0 ? ` (${errors.length} warning)` : '.'
          }`
        );
      }
    } finally {
      setSyncing(false);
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
        designatedAccountId: designatedMetaId,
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

      const adAccountId = designatedMetaId || targetPage.designatedAccountId || accounts[0]?.metaAccountId || '';
      const matchedAcc = accounts.find(
        (a) =>
          a.metaAccountId === adAccountId ||
          normalizeMetaAccountId(a.metaAccountId) === normalizeMetaAccountId(adAccountId)
      );
      const defaultRates = resolveAccountRates(matchedAcc, pricing);
      const parsedBuy = cmpBuyRate.trim() !== '' ? Math.max(0, Number(cmpBuyRate)) : defaultRates.buyingRate;
      const parsedSell = cmpSellRate.trim() !== '' ? Math.max(0, Number(cmpSellRate)) : defaultRates.sellingRate;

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
        dollarBuyingRate: Number.isFinite(parsedBuy) ? parsedBuy : defaultRates.buyingRate,
        dollarSellingRate: Number.isFinite(parsedSell) ? parsedSell : defaultRates.sellingRate,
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
    return filterSeriesByRange(base, datePreset, customStart, customEnd);
  }, [selectedCampaign, liveInsightsSeries, datePreset, customStart, customEnd]);

  return (
    <div className="space-y-6">
      {/* Header & Designated Ad Account Sync */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Ad Campaign Service</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Campaigns isolated by Facebook Page with Meta Insights reporting and private client report links.
          </p>
        </div>

        {canManageCampaigns && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Main Ad Account:
              </span>
              {accounts.length > 0 ? (
                <select
                  value={designatedMetaId}
                  onChange={(e) => setDesignatedMetaId(e.target.value)}
                  className="text-xs font-semibold text-slate-900 dark:text-white bg-transparent dark:bg-slate-900 focus:outline-none"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.metaAccountId}>
                      {a.accountName} ({a.metaAccountId})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={designatedMetaId}
                  onChange={(e) => setDesignatedMetaId(e.target.value)}
                  placeholder="act_123456789"
                  className="w-36 text-xs font-mono text-slate-900 dark:text-white bg-transparent focus:outline-none"
                />
              )}
            </div>

            <button
              type="button"
              onClick={handleSyncFromMeta}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync Selected'}
            </button>

            {accounts.length > 1 && (
              <button
                type="button"
                onClick={handleSyncAllSelectedAccounts}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Sync All ({accounts.length})
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddPage(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Facebook Page
            </button>
          </div>
        )}
      </div>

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
                onClick={handleSyncFromMeta}
                className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-4 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70"
              >
                Sync from Meta API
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
                  {p.profileImageUrl ? (
                    <img
                      src={p.profileImageUrl}
                      alt={p.pageName}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#1877F2] to-indigo-600 text-xs font-bold text-white">
                      {p.pageName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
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
                  {activePage.profileImageUrl ? (
                    <img
                      src={activePage.profileImageUrl}
                      alt={activePage.pageName}
                      referrerPolicy="no-referrer"
                      className="h-12 w-12 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#1877F2] to-indigo-600 text-base font-bold text-white shadow-sm">
                      {activePage.pageName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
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
                {activePage && canShareLinks && (
                  <button
                    type="button"
                    onClick={() => setSharePage(activePage)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap transition-colors"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Generate Report Link
                  </button>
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

            {/* Performance Overview */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5">
              {[
                { label: 'Amount Spent', value: formatCurrency(metrics.spent) },
                { label: 'Net Profit (লাভ)', value: formatBdt(metrics.profitBdt), tone: metrics.profitBdt >= 0 ? 'emerald' : 'red' },
                { label: 'Impressions', value: formatNumber(metrics.impressions) },
                { label: 'Reach', value: formatNumber(metrics.reach) },
                { label: 'Total Clicks', value: formatNumber(metrics.clicks) },
                { label: 'Link Clicks', value: formatNumber(metrics.linkClicks) },
                { label: 'Messaging Conv.', value: formatNumber(metrics.msgs) },
                { label: 'Leads', value: formatNumber(metrics.leads) },
                { label: 'Purchases', value: formatNumber(metrics.purchases) },
                { label: 'Cost Per Result', value: formatCurrency(metrics.costPerResult) },
                { label: 'CPM', value: formatCurrency(metrics.cpm) },
                { label: 'CTR', value: `${metrics.ctr.toFixed(2)}%` },
                ...(metrics.purchaseVal > 0 ? [{ label: 'ROAS', value: `${metrics.roas.toFixed(2)}x` }] : []),
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs hover:border-blue-200 dark:hover:border-slate-700 transition-colors"
                >
                  <div className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</div>
                  <div
                    className={`mt-1 text-lg font-bold tabular-nums ${
                      'tone' in kpi && kpi.tone === 'emerald'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'tone' in kpi && kpi.tone === 'red'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {kpi.value}
                  </div>
                </div>
              ))}
            </div>

            {/* Campaign Filter & Table */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    {(['All', 'Active', 'Paused', 'Completed'] as const).map((st) => (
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
                        {st}
                      </button>
                    ))}
                  </div>

                  {accounts.length > 0 && (
                    <select
                      value={accountFilter}
                      onChange={(e) => setAccountFilter(e.target.value)}
                      aria-label="Filter by Ad Account"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="ALL">All Selected Ad Accounts ({accounts.length})</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.metaAccountId}>
                          {a.accountName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {pageCampaigns.length} campaign{pageCampaigns.length === 1 ? '' : 's'} · Sorted: Active first, Completed last
                </span>
              </div>

              {pageCampaigns.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No campaigns match the current filter{activePage ? ` for ${activePage.pageName}` : ''}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        <th className="py-3 px-4">Campaign</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Objective</th>
                        <th className="py-3 px-4 text-right">Budget</th>
                        <th className="py-3 px-4 text-right">Spent</th>
                        <th className="py-3 px-4 text-right">Buy / Sell &amp; Profit</th>
                        <th className="py-3 px-4 text-right">Impressions</th>
                        <th className="py-3 px-4 text-right">Results</th>
                        <th className="py-3 px-4 text-right">CPR</th>
                        <th className="py-3 px-4">Schedule</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {pageCampaigns.map((cmp) => {
                        const matchedAcc = findAccountForCampaign(cmp, accounts);
                        const rates = resolveCampaignRates(cmp, accounts, pricing);
                        const profit = computeCampaignProfit(cmp.amountSpent, rates.buyingRate, rates.sellingRate);
                        return (
                          <tr
                            key={cmp.id}
                            className={`hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition-colors cursor-pointer ${
                              cmp.status === 'Completed' ? 'opacity-75' : ''
                            }`}
                            onClick={() => {
                              setLiveInsightsSeries(null);
                              setDatePreset('last_30d');
                              setSelectedCampaign(cmp);
                            }}
                          >
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">{cmp.campaignName}</div>
                              <div className="text-xs font-mono text-slate-400 dark:text-slate-500">
                                {cmp.pageName}
                                {matchedAcc ? ` · ${matchedAcc.accountName}` : ''} · {cmp.metaCampaignId || cmp.id}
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
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div
                                className={`text-xs font-mono font-bold tabular-nums ${
                                  profit.profitBdt >= 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {formatBdt(profit.profitBdt)}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                ৳{rates.buyingRate} → ৳{rates.sellingRate}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono text-slate-700 dark:text-slate-300">
                              {formatCompact(cmp.impressions)}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono font-semibold text-blue-700 dark:text-blue-400">
                              {formatNumber(cmp.results)}
                            </td>
                            <td className="py-3.5 px-4 text-right tabular-nums font-mono text-slate-700 dark:text-slate-300">
                              {formatCurrency(cmp.costPerResult)}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {cmp.startDate || '—'} {cmp.endDate ? `to ${cmp.endDate}` : ''}
                            </td>
                            <td className="py-3.5 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLiveInsightsSeries(null);
                                    setDatePreset('last_30d');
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
              )}
            </div>
          </div>
        </>
      )}

      {/* Detailed Campaign Report Modal */}
      {selectedCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">{selectedCampaign.campaignName}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {selectedCampaign.pageName} · {selectedCampaign.objective} · {selectedCampaign.startDate || 'N/A'}
                  {selectedCampaign.endDate ? ` -> ${selectedCampaign.endDate}` : ' (Ongoing)'}
                </p>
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
                    { id: 'all', label: 'All Time' },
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
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Spent</div>
                  <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrency(
                      detailSeries.length > 0
                        ? detailSeries.reduce((s, d) => s + d.spend, 0)
                        : selectedCampaign.amountSpent
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Results</div>
                  <div className="mt-1 text-base font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                    {formatNumber(
                      detailSeries.length > 0
                        ? detailSeries.reduce((s, d) => s + d.results, 0)
                        : selectedCampaign.results
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Cost Per Result</div>
                  <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrency(selectedCampaign.costPerResult)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Impressions</div>
                  <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatNumber(
                      detailSeries.length > 0
                        ? detailSeries.reduce((s, d) => s + d.impressions, 0)
                        : selectedCampaign.impressions
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Reach</div>
                  <div className="mt-1 text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatNumber(
                      detailSeries.length > 0
                        ? detailSeries.reduce((s, d) => s + d.reach, 0)
                        : selectedCampaign.reach
                    )}
                  </div>
                </div>
              </div>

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
                        secondary: d.results,
                      }))}
                      primaryLabel="Spend"
                      secondaryLabel="Results"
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
                placeholder="e.g. Zarvi Studio"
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
                placeholder="e.g. Zarvi Studio"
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
                  Campaign metrics are isolated strictly to the selected Facebook Page with dynamic dollar rate profit tracking.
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
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCmpPageId(nextId);
                      const nextPage = pages.find((p) => p.id === nextId);
                      const nextAcc = accounts.find(
                        (a) =>
                          a.metaAccountId === (nextPage?.designatedAccountId || designatedMetaId) ||
                          normalizeMetaAccountId(a.metaAccountId) ===
                            normalizeMetaAccountId(nextPage?.designatedAccountId || designatedMetaId)
                      );
                      const resolved = resolveAccountRates(nextAcc, pricing);
                      setCmpBuyRate(String(resolved.buyingRate));
                      setCmpSellRate(String(resolved.sellingRate));
                    }}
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
                    placeholder="Msgs"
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={cmpStartDate}
                    onChange={(e) => setCmpStartDate(e.target.value)}
                    className={`${inputCls} px-2 text-xs`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">End Date</label>
                  <input
                    type="date"
                    value={cmpEndDate}
                    onChange={(e) => setCmpEndDate(e.target.value)}
                    className={`${inputCls} px-2 text-xs`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Dollar Buying Rate (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cmpBuyRate}
                  onChange={(e) => setCmpBuyRate(e.target.value)}
                  className={`${inputCls} tabular-nums font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Dollar Sales Rate (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cmpSellRate}
                  onChange={(e) => setCmpSellRate(e.target.value)}
                  className={`${inputCls} tabular-nums font-mono`}
                />
              </div>

              {(() => {
                const preview = computeCampaignProfit(
                  Number(cmpSpent || 0),
                  Number(cmpBuyRate || 0),
                  Number(cmpSellRate || 0)
                );
                return (
                  <div className="sm:col-span-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">
                      Est. Cost: <strong className="font-mono text-slate-800 dark:text-slate-200">{formatBdt(preview.buyingCostBdt)}</strong>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Client Bill: <strong className="font-mono text-blue-700 dark:text-blue-400">{formatBdt(preview.salesRevenueBdt)}</strong>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Est. Profit (লাভ):{' '}
                      <strong
                        className={`font-mono ${
                          preview.profitBdt >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatBdt(preview.profitBdt)}
                      </strong>
                    </span>
                  </div>
                );
              })()}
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

      {/* Share Report Link Modal */}
      <ShareLinkModal
        open={!!sharePage}
        onClose={() => setSharePage(null)}
        linkType="campaign_report"
        targetId={sharePage?.id || ''}
        targetName={sharePage?.pageName || ''}
        clientName={sharePage?.clientName || ''}
        existingLinks={sharedLinks}
      />
    </div>
  );
};
