import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CreditCard,
  DollarSign,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import {
  computeCampaignProfit,
  DEFAULT_BUYING_RATE,
  DEFAULT_CAMPAIGN_BUYING_RATE,
  DEFAULT_CAMPAIGN_SELLING_RATE,
  DEFAULT_SELLING_RATE,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
  resolveAccountRates,
  resolveCampaignRates,
  sortCampaignsByPriority,
} from '../lib/accountFilters';
import { formatBdt, formatCurrency } from '../lib/format';
import {
  applyRatesToAdAccounts,
  applyRatesToCampaigns,
  recordActivityLog,
  saveWorkspacePricing,
  updateAdAccountDetails,
  updateCampaignRates,
} from '../services/firestoreService';
import type { AdAccount, Campaign, CampaignStatus, WorkspacePricing } from '../types';

interface ProfitRatesViewProps {
  accounts: AdAccount[];
  campaigns: Campaign[];
  pricing: WorkspacePricing | null;
  searchQuery: string;
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none tabular-nums';

export const ProfitRatesView: React.FC<ProfitRatesViewProps> = ({
  accounts,
  campaigns,
  pricing,
  searchQuery,
}) => {
  const { can } = useAuth();
  const canEditRates = can('manageAdAccounts') || can('manageCampaigns');

  // Independent Ad Account Default Rates
  const [accDefaultBuy, setAccDefaultBuy] = useState<string>(
    String(pricing?.defaultBuyingRate ?? DEFAULT_BUYING_RATE)
  );
  const [accDefaultSell, setAccDefaultSell] = useState<string>(
    String(pricing?.defaultSellingRate ?? DEFAULT_SELLING_RATE)
  );
  const [savingAccGlobal, setSavingAccGlobal] = useState(false);

  // Independent Ad Campaign Default Rates
  const [cmpDefaultBuy, setCmpDefaultBuy] = useState<string>(
    String(pricing?.campaignBuyingRate ?? pricing?.defaultBuyingRate ?? DEFAULT_CAMPAIGN_BUYING_RATE)
  );
  const [cmpDefaultSell, setCmpDefaultSell] = useState<string>(
    String(pricing?.campaignSellingRate ?? pricing?.defaultSellingRate ?? DEFAULT_CAMPAIGN_SELLING_RATE)
  );
  const [savingCmpGlobal, setSavingCmpGlobal] = useState(false);

  // Per-account draft rate edits keyed by account.id
  const [accDrafts, setAccDrafts] = useState<Record<string, { buy: string; sell: string }>>({});
  const [savingAccId, setSavingAccId] = useState<string | null>(null);

  // Per-campaign draft rate edits keyed by campaign.id
  const [cmpDrafts, setCmpDrafts] = useState<Record<string, { buy: string; sell: string }>>({});
  const [savingCmpId, setSavingCmpId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (pricing) {
      setAccDefaultBuy(String(pricing.defaultBuyingRate));
      setAccDefaultSell(String(pricing.defaultSellingRate));
      setCmpDefaultBuy(String(pricing.campaignBuyingRate ?? pricing.defaultBuyingRate));
      setCmpDefaultSell(String(pricing.campaignSellingRate ?? pricing.defaultSellingRate));
    }
  }, [
    pricing?.defaultBuyingRate,
    pricing?.defaultSellingRate,
    pricing?.campaignBuyingRate,
    pricing?.campaignSellingRate,
  ]);

  const parsedAccBuy = Math.max(0, Number(accDefaultBuy || 0));
  const parsedAccSell = Math.max(0, Number(accDefaultSell || 0));
  const accSpread = parsedAccSell - parsedAccBuy;
  const accMarginPct = parsedAccSell > 0 ? (accSpread / parsedAccSell) * 100 : 0;

  const parsedCmpBuy = Math.max(0, Number(cmpDefaultBuy || 0));
  const parsedCmpSell = Math.max(0, Number(cmpDefaultSell || 0));
  const cmpSpread = parsedCmpSell - parsedCmpBuy;
  const cmpMarginPct = parsedCmpSell > 0 ? (cmpSpread / parsedCmpSell) * 100 : 0;

  const handleSaveAdAccountRates = async (applyToAll: boolean) => {
    if (!Number.isFinite(parsedAccBuy) || !Number.isFinite(parsedAccSell)) {
      setBannerError('Please enter valid numeric Ad Account buying and sales rates in BDT.');
      return;
    }
    setSavingAccGlobal(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await saveWorkspacePricing({
        defaultBuyingRate: parsedAccBuy,
        defaultSellingRate: parsedAccSell,
      });

      if (applyToAll && accounts.length > 0) {
        await applyRatesToAdAccounts(accounts, {
          dollarBuyingRate: parsedAccBuy,
          dollarSellingRate: parsedAccSell,
        });
        setAccDrafts({});
        setBannerSuccess(
          `Saved Ad Account rate (Buy ৳${parsedAccBuy.toFixed(2)} / Sell ৳${parsedAccSell.toFixed(
            2
          )}) and updated all ${accounts.length} Ad Account(s).`
        );
      } else {
        setBannerSuccess(
          `Saved default Ad Account rate (Buy ৳${parsedAccBuy.toFixed(2)} / Sell ৳${parsedAccSell.toFixed(2)}).`
        );
      }
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to save Ad Account dollar rates.');
    } finally {
      setSavingAccGlobal(false);
    }
  };

  const handleSaveCampaignDefaultRates = async (applyToAll: boolean) => {
    if (!Number.isFinite(parsedCmpBuy) || !Number.isFinite(parsedCmpSell)) {
      setBannerError('Please enter valid numeric Ad Campaign buying and sales rates in BDT.');
      return;
    }
    setSavingCmpGlobal(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await saveWorkspacePricing({
        campaignBuyingRate: parsedCmpBuy,
        campaignSellingRate: parsedCmpSell,
      });

      if (applyToAll && campaigns.length > 0) {
        await applyRatesToCampaigns(campaigns, {
          dollarBuyingRate: parsedCmpBuy,
          dollarSellingRate: parsedCmpSell,
        });
        setCmpDrafts({});
        setBannerSuccess(
          `Saved Ad Campaign rate (Buy ৳${parsedCmpBuy.toFixed(2)} / Sell ৳${parsedCmpSell.toFixed(
            2
          )}) and updated all ${campaigns.length} campaign(s).`
        );
      } else {
        setBannerSuccess(
          `Saved default Ad Campaign rate (Buy ৳${parsedCmpBuy.toFixed(2)} / Sell ৳${parsedCmpSell.toFixed(
            2
          )}). New synced campaigns will automatically use this rate.`
        );
      }
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to save Ad Campaign dollar rates.');
    } finally {
      setSavingCmpGlobal(false);
    }
  };

  const getAccountDraft = (acc: AdAccount) => {
    if (accDrafts[acc.id]) return accDrafts[acc.id];
    const resolved = resolveAccountRates(acc, pricing);
    return {
      buy: String(resolved.buyingRate),
      sell: String(resolved.sellingRate),
    };
  };

  const handleSaveSingleAccountRate = async (acc: AdAccount) => {
    const draft = getAccountDraft(acc);
    const buy = Math.max(0, Number(draft.buy || 0));
    const sell = Math.max(0, Number(draft.sell || 0));
    if (!Number.isFinite(buy) || !Number.isFinite(sell)) {
      setBannerError('Enter valid numeric rates.');
      return;
    }

    setSavingAccId(acc.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await updateAdAccountDetails(acc, {
        dollarBuyingRate: buy,
        dollarSellingRate: sell,
      });
      await recordActivityLog({
        action: 'Ad Account Dollar Rate Updated',
        targetType: 'ad_account',
        targetId: acc.id,
        targetName: acc.accountName,
        details: `Buying: ৳${buy.toFixed(2)}, Selling: ৳${sell.toFixed(2)}`,
      });
      setAccDrafts((prev) => {
        const next = { ...prev };
        delete next[acc.id];
        return next;
      });
      setBannerSuccess(`Updated ${acc.accountName} rate (Buy ৳${buy.toFixed(2)} / Sell ৳${sell.toFixed(2)}).`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update account rates.');
    } finally {
      setSavingAccId(null);
    }
  };

  const handleResetSingleAccountRate = async (acc: AdAccount) => {
    setSavingAccId(acc.id);
    setBannerError(null);
    try {
      await updateAdAccountDetails(acc, {
        dollarBuyingRate: null,
        dollarSellingRate: null,
      });
      setAccDrafts((prev) => {
        const next = { ...prev };
        delete next[acc.id];
        return next;
      });
      setBannerSuccess(`Reset "${acc.accountName}" to inherit the default Ad Account rate.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to reset account rates.');
    } finally {
      setSavingAccId(null);
    }
  };

  const getCampaignDraft = (cmp: Campaign) => {
    if (cmpDrafts[cmp.id]) return cmpDrafts[cmp.id];
    const resolved = resolveCampaignRates(cmp, pricing);
    return {
      buy: String(resolved.buyingRate),
      sell: String(resolved.sellingRate),
    };
  };

  const handleSaveCampaignRates = async (cmp: Campaign) => {
    const draft = getCampaignDraft(cmp);
    const buy = Math.max(0, Number(draft.buy || 0));
    const sell = Math.max(0, Number(draft.sell || 0));
    if (!Number.isFinite(buy) || !Number.isFinite(sell)) {
      setBannerError('Enter valid numeric buying and selling rates.');
      return;
    }
    setSavingCmpId(cmp.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await updateCampaignRates(cmp, {
        dollarBuyingRate: buy,
        dollarSellingRate: sell,
      });
      setCmpDrafts((prev) => {
        const next = { ...prev };
        delete next[cmp.id];
        return next;
      });
      setBannerSuccess(
        `Updated rates for "${cmp.campaignName}" (Buy ৳${buy.toFixed(2)} / Sell ৳${sell.toFixed(2)}).`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update campaign rates.');
    } finally {
      setSavingCmpId(null);
    }
  };

  const handleResetCampaignRates = async (cmp: Campaign) => {
    setSavingCmpId(cmp.id);
    setBannerError(null);
    try {
      await updateCampaignRates(cmp, {
        dollarBuyingRate: null,
        dollarSellingRate: null,
      });
      setCmpDrafts((prev) => {
        const next = { ...prev };
        delete next[cmp.id];
        return next;
      });
      setBannerSuccess(`Reset "${cmp.campaignName}" to inherit the default Ad Campaign rate.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to reset campaign rates.');
    } finally {
      setSavingCmpId(null);
    }
  };

  // Ad Account Ledger Summaries (Strictly from acc.amountSpent — never mixed with Campaigns)
  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.accountName.toLowerCase().includes(q) ||
        a.clientName.toLowerCase().includes(q) ||
        a.metaAccountId.toLowerCase().includes(q)
    );
  }, [accounts, searchQuery]);

  const accountRows = useMemo(() => {
    return filteredAccounts.map((acc) => {
      const draft = getAccountDraft(acc);
      const buyRate = Math.max(0, Number(draft.buy || 0));
      const sellRate = Math.max(0, Number(draft.sell || 0));
      const calc = computeCampaignProfit(acc.amountSpent, buyRate, sellRate);
      const hasCustomRate =
        acc.dollarBuyingRate !== undefined &&
        acc.dollarBuyingRate !== null &&
        acc.dollarSellingRate !== undefined &&
        acc.dollarSellingRate !== null;

      return {
        acc,
        buyRate,
        sellRate,
        spentUsd: calc.spent,
        buyingCost: calc.buyingCostBdt,
        salesRevenue: calc.salesRevenueBdt,
        profit: calc.profitBdt,
        isDirty: Boolean(accDrafts[acc.id]),
        hasCustomRate,
      };
    });
  }, [filteredAccounts, accDrafts, pricing]);

  const accountTotals = useMemo(() => {
    let spentUsd = 0;
    let buyingCostBdt = 0;
    let salesRevenueBdt = 0;
    for (const row of accountRows) {
      spentUsd += row.spentUsd;
      buyingCostBdt += row.buyingCost;
      salesRevenueBdt += row.salesRevenue;
    }
    const profitBdt = salesRevenueBdt - buyingCostBdt;
    const avgProfitPerUsd = spentUsd > 0 ? profitBdt / spentUsd : accSpread;
    const marginPct = salesRevenueBdt > 0 ? (profitBdt / salesRevenueBdt) * 100 : 0;
    return { spentUsd, buyingCostBdt, salesRevenueBdt, profitBdt, avgProfitPerUsd, marginPct };
  }, [accountRows, accSpread]);

  // Ad Campaign Ledger Summaries (Strictly Khuzama Media campaigns — independent from Ad Accounts)
  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = campaigns.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (q) {
        const hit =
          c.campaignName.toLowerCase().includes(q) ||
          c.pageName.toLowerCase().includes(q) ||
          (c.metaCampaignId || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return sortCampaignsByPriority(list);
  }, [campaigns, statusFilter, searchQuery]);

  const campaignTotals = useMemo(() => {
    let spentUsd = 0;
    let buyingCostBdt = 0;
    let salesRevenueBdt = 0;

    for (const cmp of filteredCampaigns) {
      const draft = cmpDrafts[cmp.id];
      const resolved = resolveCampaignRates(cmp, pricing);
      const buy = draft ? Math.max(0, Number(draft.buy || 0)) : resolved.buyingRate;
      const sell = draft ? Math.max(0, Number(draft.sell || 0)) : resolved.sellingRate;
      const calc = computeCampaignProfit(cmp.amountSpent, buy, sell);
      spentUsd += calc.spent;
      buyingCostBdt += calc.buyingCostBdt;
      salesRevenueBdt += calc.salesRevenueBdt;
    }

    const profitBdt = salesRevenueBdt - buyingCostBdt;
    const avgProfitPerUsd = spentUsd > 0 ? profitBdt / spentUsd : cmpSpread;
    const marginPct = salesRevenueBdt > 0 ? (profitBdt / salesRevenueBdt) * 100 : 0;
    return { spentUsd, buyingCostBdt, salesRevenueBdt, profitBdt, avgProfitPerUsd, marginPct };
  }, [filteredCampaigns, cmpDrafts, pricing, cmpSpread]);

  const combinedProfitBdt = accountTotals.profitBdt + campaignTotals.profitBdt;

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Dollar Rates &amp; Separate Profit Ledger
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure dynamic BDT/USD buying &amp; selling prices independently for Ad Accounts and Ad Campaigns.
          </p>
        </div>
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

      {/* Combined Agency Net Profit Strip */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Ad Account Net Profit</span>
            <CreditCard className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums font-mono ${
              accountTotals.profitBdt >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBdt(accountTotals.profitBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {accountRows.length} Ad Account{accountRows.length === 1 ? '' : 's'} ·{' '}
            {formatCurrency(accountTotals.spentUsd)} spent
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Ad Campaign Net Profit ({KHUZAMA_CAMPAIGN_ACCOUNT_NAME})</span>
            <Layers className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums font-mono ${
              campaignTotals.profitBdt >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBdt(campaignTotals.profitBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredCampaigns.length} Campaign{filteredCampaigns.length === 1 ? '' : 's'} ·{' '}
            {formatCurrency(campaignTotals.spentUsd)} spent
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-300 font-medium">
            <span>Combined Agency Net Profit (মোট লাভ)</span>
            <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums font-mono ${
              combinedProfitBdt >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBdt(combinedProfitBdt)}
          </div>
          <div className="mt-0.5 text-xs text-emerald-700/80 dark:text-emerald-300/80">
            Ad Account Profit + Ad Campaign Profit
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 1: AD ACCOUNT PROFIT & DYNAMIC RATES */}
      {/* ===================================================================== */}
      <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              1. Ad Account Profit &amp; Dynamic Dollar Rates
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Dedicated buying &amp; selling prices for client Ad Accounts (calculated from Ad Account USD lifetime spend).
            </p>
          </div>
        </div>

        {/* Dynamic Default Ad Account Rate Control */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 max-w-2xl">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Ad Account Buying Price (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!canEditRates}
                  value={accDefaultBuy}
                  onChange={(e) => setAccDefaultBuy(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Ad Account Sales Price (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!canEditRates}
                  value={accDefaultSell}
                  onChange={(e) => setAccDefaultSell(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 flex flex-col justify-center">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Account Profit / $1</div>
                <div
                  className={`text-base font-bold tabular-nums font-mono ${
                    accSpread >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {accSpread >= 0 ? '+' : ''}
                  {formatBdt(accSpread)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    ({accMarginPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
            </div>

            {canEditRates && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingAccGlobal}
                  onClick={() => handleSaveAdAccountRates(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Account Rate
                </button>
                <button
                  type="button"
                  disabled={savingAccGlobal || accounts.length === 0}
                  onClick={() => handleSaveAdAccountRates(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${savingAccGlobal ? 'animate-spin' : ''}`} />
                  Apply to All Accounts
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Ad Account KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Ad Account USD Spend</span>
              <DollarSign className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
              {formatCurrency(accountTotals.spentUsd)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Buying Cost (BDT)</div>
            <div className="mt-2 text-xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
              {formatBdt(accountTotals.buyingCostBdt)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Sales Bill (BDT)</div>
            <div className="mt-2 text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums font-mono">
              {formatBdt(accountTotals.salesRevenueBdt)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Account Profit ({accountTotals.marginPct.toFixed(1)}%)
            </div>
            <div
              className={`mt-2 text-xl font-bold tabular-nums font-mono ${
                accountTotals.profitBdt >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {formatBdt(accountTotals.profitBdt)}
            </div>
          </div>
        </section>

        {/* Ad Account Table */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          {accountRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No selected Ad Accounts found yet. Pull Meta Data from Dashboard or Ad Accounts to begin.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Ad Account / Client</th>
                    <th className="py-3 px-4 text-right">USD Spent</th>
                    <th className="py-3 px-4 text-right">Buy Rate (৳)</th>
                    <th className="py-3 px-4 text-right">Sales Rate (৳)</th>
                    <th className="py-3 px-4 text-right">Spread/$</th>
                    <th className="py-3 px-4 text-right">Buying Cost</th>
                    <th className="py-3 px-4 text-right">Sales Value</th>
                    <th className="py-3 px-4 text-right">Account Profit</th>
                    {canEditRates && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {accountRows.map((row) => {
                    const draft = getAccountDraft(row.acc);
                    const spread = row.sellRate - row.buyRate;
                    return (
                      <tr key={row.acc.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{row.acc.accountName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {row.acc.clientName} · <span className="font-mono">{row.acc.metaAccountId}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(row.spentUsd, row.acc.currency)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditRates}
                            value={draft.buy}
                            onChange={(e) =>
                              setAccDrafts((prev) => ({
                                ...prev,
                                [row.acc.id]: { ...draft, buy: e.target.value },
                              }))
                            }
                            aria-label={`Buying rate for ${row.acc.accountName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditRates}
                            value={draft.sell}
                            onChange={(e) =>
                              setAccDrafts((prev) => ({
                                ...prev,
                                [row.acc.id]: { ...draft, sell: e.target.value },
                              }))
                            }
                            aria-label={`Sales rate for ${row.acc.accountName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right tabular-nums font-mono text-xs font-semibold ${
                            spread >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {spread >= 0 ? '+' : ''}
                          {formatBdt(spread)}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono text-xs text-slate-700 dark:text-slate-300">
                          {formatBdt(row.buyingCost)}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono text-xs text-blue-700 dark:text-blue-400">
                          {formatBdt(row.salesRevenue)}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right tabular-nums font-mono font-bold ${
                            row.profit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatBdt(row.profit)}
                        </td>
                        {canEditRates && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={savingAccId === row.acc.id}
                                onClick={() => handleSaveSingleAccountRate(row.acc)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                  row.isDirty
                                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                                    : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Check className="h-3 w-3" />
                                Save
                              </button>
                              {row.hasCustomRate && (
                                <button
                                  type="button"
                                  disabled={savingAccId === row.acc.id}
                                  onClick={() => handleResetSingleAccountRate(row.acc)}
                                  title="Reset to default Ad Account rate"
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 text-xs font-bold text-slate-900 dark:text-white">
                    <td className="py-3.5 px-4">Total ({accountRows.length} Ad Accounts)</td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono">
                      {formatCurrency(accountTotals.spentUsd)}
                    </td>
                    <td className="py-3.5 px-4" colSpan={3} />
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono">
                      {formatBdt(accountTotals.buyingCostBdt)}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono text-blue-700 dark:text-blue-400">
                      {formatBdt(accountTotals.salesRevenueBdt)}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right tabular-nums font-mono ${
                        accountTotals.profitBdt >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatBdt(accountTotals.profitBdt)}
                    </td>
                    {canEditRates && <td className="py-3.5 px-4" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 2: AD CAMPAIGN PROFIT & DYNAMIC RATES (KHUZAMA MEDIA) */}
      {/* ===================================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            2. Ad Campaign Profit &amp; Dynamic Dollar Rates ({KHUZAMA_CAMPAIGN_ACCOUNT_NAME})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Independent buying &amp; selling prices for {KHUZAMA_CAMPAIGN_ACCOUNT_NAME} campaigns. Changes here never affect Ad Account rates.
          </p>
        </div>

        {/* Dynamic Default Ad Campaign Rate Control */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 max-w-2xl">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Campaign Buying Price (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!canEditRates}
                  value={cmpDefaultBuy}
                  onChange={(e) => setCmpDefaultBuy(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Campaign Sales Price (৳ / $1)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!canEditRates}
                  value={cmpDefaultSell}
                  onChange={(e) => setCmpDefaultSell(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 flex flex-col justify-center">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Campaign Profit / $1</div>
                <div
                  className={`text-base font-bold tabular-nums font-mono ${
                    cmpSpread >= 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {cmpSpread >= 0 ? '+' : ''}
                  {formatBdt(cmpSpread)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                    ({cmpMarginPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
            </div>

            {canEditRates && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingCmpGlobal}
                  onClick={() => handleSaveCampaignDefaultRates(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Campaign Rate
                </button>
                <button
                  type="button"
                  disabled={savingCmpGlobal || campaigns.length === 0}
                  onClick={() => handleSaveCampaignDefaultRates(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${savingCmpGlobal ? 'animate-spin' : ''}`} />
                  Apply to All Campaigns
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Ad Campaign KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Filtered Campaign Spend</div>
            <div className="mt-2 text-xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
              {formatCurrency(campaignTotals.spentUsd)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Campaign Buying Cost (BDT)</div>
            <div className="mt-2 text-xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
              {formatBdt(campaignTotals.buyingCostBdt)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Campaign Sales Bill (BDT)</div>
            <div className="mt-2 text-xl font-bold text-blue-700 dark:text-blue-400 tabular-nums font-mono">
              {formatBdt(campaignTotals.salesRevenueBdt)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Campaign Profit ({campaignTotals.marginPct.toFixed(1)}%)
            </div>
            <div
              className={`mt-2 text-xl font-bold tabular-nums font-mono ${
                campaignTotals.profitBdt >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {formatBdt(campaignTotals.profitBdt)}
            </div>
          </div>
        </section>

        {/* Per-Campaign Rate & Profit Ledger */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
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

            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Showing {filteredCampaigns.length} {KHUZAMA_CAMPAIGN_ACCOUNT_NAME} campaign
              {filteredCampaigns.length === 1 ? '' : 's'} · Active first, Completed last
            </span>
          </div>

          {filteredCampaigns.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No {KHUZAMA_CAMPAIGN_ACCOUNT_NAME} campaigns match your current filter. Sync campaigns in Ad Campaign Service to begin.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Campaign &amp; Facebook Page</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Spent (USD)</th>
                    <th className="py-3 px-4 text-right">Buy Rate (৳)</th>
                    <th className="py-3 px-4 text-right">Sales Rate (৳)</th>
                    <th className="py-3 px-4 text-right">Buying Cost</th>
                    <th className="py-3 px-4 text-right">Sales Price</th>
                    <th className="py-3 px-4 text-right">Profit (লাভ)</th>
                    {canEditRates && <th className="py-3 px-4 text-right">Rate Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredCampaigns.map((cmp) => {
                    const draft = getCampaignDraft(cmp);
                    const buyNum = Math.max(0, Number(draft.buy || 0));
                    const sellNum = Math.max(0, Number(draft.sell || 0));
                    const calc = computeCampaignProfit(cmp.amountSpent, buyNum, sellNum);
                    const isDirty = Boolean(cmpDrafts[cmp.id]);
                    const hasCustomRate =
                      cmp.dollarBuyingRate !== undefined &&
                      cmp.dollarBuyingRate !== null &&
                      cmp.dollarSellingRate !== undefined &&
                      cmp.dollarSellingRate !== null;

                    return (
                      <tr
                        key={cmp.id}
                        className={`hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors ${
                          cmp.status === 'Completed' ? 'opacity-80' : ''
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{cmp.campaignName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{cmp.pageName}</div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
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
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(cmp.amountSpent)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditRates}
                            value={draft.buy}
                            onChange={(e) =>
                              setCmpDrafts((prev) => ({
                                ...prev,
                                [cmp.id]: { buy: e.target.value, sell: draft.sell },
                              }))
                            }
                            aria-label={`Buying rate for ${cmp.campaignName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditRates}
                            value={draft.sell}
                            onChange={(e) =>
                              setCmpDrafts((prev) => ({
                                ...prev,
                                [cmp.id]: { buy: draft.buy, sell: e.target.value },
                              }))
                            }
                            aria-label={`Sales rate for ${cmp.campaignName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono text-xs text-slate-700 dark:text-slate-300">
                          {formatBdt(calc.buyingCostBdt)}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-mono text-xs text-blue-700 dark:text-blue-400">
                          {formatBdt(calc.salesRevenueBdt)}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right tabular-nums font-mono font-bold ${
                            calc.profitBdt >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatBdt(calc.profitBdt)}
                        </td>
                        {canEditRates && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={savingCmpId === cmp.id}
                                onClick={() => handleSaveCampaignRates(cmp)}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                  isDirty
                                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                                    : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Check className="h-3 w-3" />
                                Save
                              </button>
                              {hasCustomRate && (
                                <button
                                  type="button"
                                  disabled={savingCmpId === cmp.id}
                                  onClick={() => handleResetCampaignRates(cmp)}
                                  title="Reset to default Ad Campaign rate"
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 text-xs font-bold text-slate-900 dark:text-white">
                    <td className="py-3.5 px-4" colSpan={2}>
                      Total ({filteredCampaigns.length} campaigns)
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono">
                      {formatCurrency(campaignTotals.spentUsd)}
                    </td>
                    <td className="py-3.5 px-4" colSpan={2} />
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono">
                      {formatBdt(campaignTotals.buyingCostBdt)}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-mono text-blue-700 dark:text-blue-400">
                      {formatBdt(campaignTotals.salesRevenueBdt)}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right tabular-nums font-mono ${
                        campaignTotals.profitBdt >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatBdt(campaignTotals.profitBdt)}
                    </td>
                    {canEditRates && <td className="py-3.5 px-4" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
