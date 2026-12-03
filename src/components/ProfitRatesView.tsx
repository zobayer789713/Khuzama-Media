import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  DollarSign,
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
  DEFAULT_SELLING_RATE,
  findAccountForCampaign,
  normalizeMetaAccountId,
  resolveAccountRates,
  resolveCampaignRates,
  sortCampaignsByPriority,
} from '../lib/accountFilters';
import { formatBdt, formatCurrency } from '../lib/format';
import {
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

  const [globalBuy, setGlobalBuy] = useState<string>(
    String(pricing?.defaultBuyingRate ?? DEFAULT_BUYING_RATE)
  );
  const [globalSell, setGlobalSell] = useState<string>(
    String(pricing?.defaultSellingRate ?? DEFAULT_SELLING_RATE)
  );
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Per-account draft rate edits keyed by account.id
  const [accDrafts, setAccDrafts] = useState<Record<string, { buy: string; sell: string }>>({});
  const [savingAccId, setSavingAccId] = useState<string | null>(null);

  // Per-campaign draft rate edits keyed by campaign.id
  const [cmpDrafts, setCmpDrafts] = useState<Record<string, { buy: string; sell: string }>>({});
  const [savingCmpId, setSavingCmpId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'All' | CampaignStatus>('All');
  const [accountFilter, setAccountFilter] = useState<string>('ALL');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (pricing) {
      setGlobalBuy(String(pricing.defaultBuyingRate));
      setGlobalSell(String(pricing.defaultSellingRate));
    }
  }, [pricing?.defaultBuyingRate, pricing?.defaultSellingRate]);

  const parsedGlobalBuy = Math.max(0, Number(globalBuy || 0));
  const parsedGlobalSell = Math.max(0, Number(globalSell || 0));
  const globalSpread = parsedGlobalSell - parsedGlobalBuy;
  const globalMarginPct = parsedGlobalSell > 0 ? (globalSpread / parsedGlobalSell) * 100 : 0;

  const handleSaveGlobalRates = async (applyToAll: boolean) => {
    if (!Number.isFinite(parsedGlobalBuy) || !Number.isFinite(parsedGlobalSell)) {
      setBannerError('Please enter valid numeric buying and sales rates in BDT.');
      return;
    }
    setSavingGlobal(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await saveWorkspacePricing({
        defaultBuyingRate: parsedGlobalBuy,
        defaultSellingRate: parsedGlobalSell,
      });

      if (applyToAll && campaigns.length > 0) {
        await applyRatesToCampaigns(campaigns, {
          dollarBuyingRate: parsedGlobalBuy,
          dollarSellingRate: parsedGlobalSell,
        });
        setCmpDrafts({});
        setBannerSuccess(
          `Saved default rates (Buy ৳${parsedGlobalBuy.toFixed(2)} / Sell ৳${parsedGlobalSell.toFixed(
            2
          )}) and updated all ${campaigns.length} campaign(s).`
        );
      } else {
        setBannerSuccess(
          `Saved default rates (Buy ৳${parsedGlobalBuy.toFixed(2)} / Sell ৳${parsedGlobalSell.toFixed(
            2
          )}). New campaigns will automatically use these rates.`
        );
      }
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to save dollar rates.');
    } finally {
      setSavingGlobal(false);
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

  const handleSaveAccountRates = async (acc: AdAccount, applyToAccountCampaigns: boolean) => {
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

      let appliedCount = 0;
      if (applyToAccountCampaigns) {
        const normId = normalizeMetaAccountId(acc.metaAccountId);
        const targetCampaigns = campaigns.filter(
          (c) =>
            c.adAccountId === acc.id ||
            (c.adAccountId && normalizeMetaAccountId(c.adAccountId) === normId)
        );
        if (targetCampaigns.length > 0) {
          await applyRatesToCampaigns(targetCampaigns, {
            dollarBuyingRate: buy,
            dollarSellingRate: sell,
          });
          appliedCount = targetCampaigns.length;
          setCmpDrafts({});
        }
      }

      await recordActivityLog({
        action: 'Account Dollar Rate Updated',
        targetType: 'ad_account',
        targetId: acc.id,
        targetName: acc.accountName,
        details: `Buying: ৳${buy.toFixed(2)}, Selling: ৳${sell.toFixed(2)}${
          applyToAccountCampaigns ? ` (applied to ${appliedCount} campaigns)` : ''
        }`,
      });

      setAccDrafts((prev) => {
        const next = { ...prev };
        delete next[acc.id];
        return next;
      });
      setBannerSuccess(
        `Updated ${acc.accountName} rate (Buy ৳${buy.toFixed(2)} / Sell ৳${sell.toFixed(2)})${
          applyToAccountCampaigns ? ` and synced ${appliedCount} campaign(s).` : '.'
        }`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update account rates.');
    } finally {
      setSavingAccId(null);
    }
  };

  const getCampaignDraft = (cmp: Campaign) => {
    if (cmpDrafts[cmp.id]) return cmpDrafts[cmp.id];
    const resolved = resolveCampaignRates(cmp, accounts, pricing);
    return {
      buy: String(resolved.buyingRate),
      sell: String(resolved.sellingRate),
      source: resolved.source,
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
      setBannerSuccess(`Reset "${cmp.campaignName}" to inherit its Ad Account / Default rate.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to reset campaign rates.');
    } finally {
      setSavingCmpId(null);
    }
  };

  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = campaigns.filter((c) => {
      if (statusFilter !== 'All' && c.status !== statusFilter) return false;
      if (accountFilter !== 'ALL') {
        const normTarget = normalizeMetaAccountId(accountFilter);
        const normCmpAcc = normalizeMetaAccountId(c.adAccountId);
        if (c.adAccountId !== accountFilter && normCmpAcc !== normTarget) return false;
      }
      if (q) {
        const matchedAcc = findAccountForCampaign(c, accounts);
        const hit =
          c.campaignName.toLowerCase().includes(q) ||
          c.pageName.toLowerCase().includes(q) ||
          (matchedAcc?.accountName || '').toLowerCase().includes(q) ||
          (matchedAcc?.clientName || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return sortCampaignsByPriority(list);
  }, [campaigns, statusFilter, accountFilter, searchQuery, accounts]);

  const totals = useMemo(() => {
    let spentUsd = 0;
    let buyingCostBdt = 0;
    let salesRevenueBdt = 0;

    for (const cmp of filteredCampaigns) {
      const draft = cmpDrafts[cmp.id];
      const resolved = resolveCampaignRates(cmp, accounts, pricing);
      const buy = draft ? Math.max(0, Number(draft.buy || 0)) : resolved.buyingRate;
      const sell = draft ? Math.max(0, Number(draft.sell || 0)) : resolved.sellingRate;
      const calc = computeCampaignProfit(cmp.amountSpent, buy, sell);
      spentUsd += calc.spent;
      buyingCostBdt += calc.buyingCostBdt;
      salesRevenueBdt += calc.salesRevenueBdt;
    }

    const profitBdt = salesRevenueBdt - buyingCostBdt;
    const avgProfitPerUsd = spentUsd > 0 ? profitBdt / spentUsd : globalSpread;
    const marginPct = salesRevenueBdt > 0 ? (profitBdt / salesRevenueBdt) * 100 : 0;
    return { spentUsd, buyingCostBdt, salesRevenueBdt, profitBdt, avgProfitPerUsd, marginPct };
  }, [filteredCampaigns, cmpDrafts, accounts, pricing, globalSpread]);

  const accountSummaries = useMemo(() => {
    return accounts.map((acc) => {
      const normAccId = normalizeMetaAccountId(acc.metaAccountId);
      const accCampaigns = campaigns.filter(
        (c) =>
          c.adAccountId === acc.id ||
          (c.adAccountId && normalizeMetaAccountId(c.adAccountId) === normAccId)
      );
      const draft = getAccountDraft(acc);
      const buyRate = Math.max(0, Number(draft.buy || 0));
      const sellRate = Math.max(0, Number(draft.sell || 0));

      let campaignSpent = 0;
      let buyingCost = 0;
      let salesRevenue = 0;

      if (accCampaigns.length > 0) {
        for (const cmp of accCampaigns) {
          const resolved = resolveCampaignRates(cmp, accounts, pricing);
          const effectiveBuy = accDrafts[acc.id] ? buyRate : resolved.buyingRate;
          const effectiveSell = accDrafts[acc.id] ? sellRate : resolved.sellingRate;
          const calc = computeCampaignProfit(cmp.amountSpent, effectiveBuy, effectiveSell);
          campaignSpent += calc.spent;
          buyingCost += calc.buyingCostBdt;
          salesRevenue += calc.salesRevenueBdt;
        }
      } else {
        const calc = computeCampaignProfit(acc.amountSpent, buyRate, sellRate);
        campaignSpent = calc.spent;
        buyingCost = calc.buyingCostBdt;
        salesRevenue = calc.salesRevenueBdt;
      }

      const profit = salesRevenue - buyingCost;
      const isDirty = Boolean(accDrafts[acc.id]);

      return {
        acc,
        campaignCount: accCampaigns.length,
        usesLifetimeFallback: accCampaigns.length === 0,
        spentUsd: campaignSpent,
        buyRate,
        sellRate,
        buyingCost,
        salesRevenue,
        profit,
        isDirty,
      };
    });
  }, [accounts, campaigns, accDrafts, pricing]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Dollar Rates &amp; Profit Ledger
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Configure dynamic USD buying &amp; client selling prices in BDT and track profit per Ad Account and Campaign.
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

      {/* Dynamic Default Dollar Rate Control */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-1 max-w-md">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Default Dollar Rate Settings (New Campaigns)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Every newly created or Meta-synced campaign automatically inherits its Ad Account rate or these default rates.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 max-w-2xl">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Dollar Buying Price (৳ / $1)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!canEditRates}
                value={globalBuy}
                onChange={(e) => setGlobalBuy(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Default Sales Price (৳ / $1)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                disabled={!canEditRates}
                value={globalSell}
                onChange={(e) => setGlobalSell(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 px-3.5 py-2 flex flex-col justify-center">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Profit / $1 USD</div>
              <div
                className={`text-base font-bold tabular-nums font-mono ${
                  globalSpread >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {globalSpread >= 0 ? '+' : ''}
                {formatBdt(globalSpread)}{' '}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                  ({globalMarginPct.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>

          {canEditRates && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={savingGlobal}
                onClick={() => handleSaveGlobalRates(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <Save className="h-3.5 w-3.5" />
                Save Default Rate
              </button>
              <button
                type="button"
                disabled={savingGlobal || campaigns.length === 0}
                onClick={() => handleSaveGlobalRates(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${savingGlobal ? 'animate-spin' : ''}`} />
                Apply to All Campaigns
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Summary KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Filtered Campaign Spend</span>
            <DollarSign className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totals.spentUsd)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredCampaigns.length} campaign{filteredCampaigns.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="text-xs text-slate-500 dark:text-slate-400">Dollar Buying Cost (BDT)</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {formatBdt(totals.buyingCostBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Actual USD purchase cost
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="text-xs text-slate-500 dark:text-slate-400">Client Sales Bill (BDT)</div>
          <div className="mt-2 text-2xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
            {formatBdt(totals.salesRevenueBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Total receivable from clients
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Net Profit (Lav / লাভ)</span>
            <TrendingUp
              className={`h-4 w-4 ${
                totals.profitBdt >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              totals.profitBdt >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBdt(totals.profitBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Avg {formatBdt(totals.avgProfitPerUsd)}/USD · {totals.marginPct.toFixed(1)}% margin
          </div>
        </div>
      </section>

      {/* Per-Ad-Account / Client Rate Ledger */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
        <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Ad Account &amp; Client Dollar Rates ({accountSummaries.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set custom Buying &amp; Sales rates per Ad Account so new campaigns automatically pick up that client&apos;s rate.
            </p>
          </div>
        </div>

        {accountSummaries.length === 0 ? (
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
                  <th className="py-3 px-4 text-right">Net Profit</th>
                  {canEditRates && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {accountSummaries.map((row) => {
                  const draft = getAccountDraft(row.acc);
                  const spread = row.sellRate - row.buyRate;
                  return (
                    <tr key={row.acc.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{row.acc.accountName}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {row.acc.clientName} · <span className="font-mono">{row.acc.metaAccountId}</span> ·{' '}
                          {row.usesLifetimeFallback
                            ? 'Account lifetime spend'
                            : `${row.campaignCount} campaign${row.campaignCount === 1 ? '' : 's'}`}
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
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingAccId === row.acc.id}
                              onClick={() => handleSaveAccountRates(row.acc, false)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                row.isDirty
                                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Check className="h-3 w-3" />
                              Save
                            </button>
                            {row.campaignCount > 0 && (
                              <button
                                type="button"
                                disabled={savingAccId === row.acc.id}
                                onClick={() => handleSaveAccountRates(row.acc, true)}
                                title="Save and apply this rate to all campaigns in this account"
                                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70"
                              >
                                Sync ({row.campaignCount})
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Per-Campaign Rate & Profit Ledger (Active First -> Completed Last) */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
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
            Showing {filteredCampaigns.length} campaigns · Active first, Completed last
          </span>
        </div>

        {filteredCampaigns.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No campaigns match your current filter. Sync or create campaigns to track per-campaign dollar rates and profit.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Campaign &amp; Page</th>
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
                  const matchedAcc = findAccountForCampaign(cmp, accounts);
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
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {cmp.pageName}
                          {matchedAcc ? ` · ${matchedAcc.accountName}` : ''}
                        </div>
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
                                title="Reset to Ad Account / Default rate"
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
                    {formatCurrency(totals.spentUsd)}
                  </td>
                  <td className="py-3.5 px-4" colSpan={2} />
                  <td className="py-3.5 px-4 text-right tabular-nums font-mono">
                    {formatBdt(totals.buyingCostBdt)}
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-nums font-mono text-blue-700 dark:text-blue-400">
                    {formatBdt(totals.salesRevenueBdt)}
                  </td>
                  <td
                    className={`py-3.5 px-4 text-right tabular-nums font-mono ${
                      totals.profitBdt >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatBdt(totals.profitBdt)}
                  </td>
                  {canEditRates && <td className="py-3.5 px-4" />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
