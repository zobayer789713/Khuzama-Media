import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  CreditCard,
  DollarSign,
  Layers,
  Plus,
  ShieldAlert,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import {
  computeMonthlyLedger,
  DEFAULT_SELLING_RATE,
  formatMonthLabel,
  getAvailableMonths,
  getCurrentMonthKey,
  KHUZAMA_CAMPAIGN_ACCOUNT_NAME,
} from '../lib/accountFilters';
import { formatBdt, formatCurrency, formatDateShort } from '../lib/format';
import {
  createClient,
  createDollarPurchase,
  deleteDollarPurchase,
  recordActivityLog,
  updateAdAccountDetails,
  updateClientRateOrPages,
  updateFacebookPage,
} from '../services/firestoreService';
import type { AdAccount, Campaign, Client, DollarPurchase, FacebookPage } from '../types';

interface ProfitRatesViewProps {
  accounts: AdAccount[];
  campaigns: Campaign[];
  pages: FacebookPage[];
  clients: Client[];
  dollarPurchases: DollarPurchase[];
  searchQuery: string;
}

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none tabular-nums';

export const ProfitRatesView: React.FC<ProfitRatesViewProps> = ({
  accounts,
  campaigns,
  pages,
  clients,
  dollarPurchases,
  searchQuery,
}) => {
  const { isStrictAdmin } = useAuth();
  const canEditLedger = isStrictAdmin;
  const canEditClientRates = isStrictAdmin;
  const canLinkAccounts = isStrictAdmin;
  const canLinkPages = isStrictAdmin;

  const availableMonths = useMemo(
    () => getAvailableMonths(accounts, campaigns, dollarPurchases),
    [accounts, campaigns, dollarPurchases]
  );

  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthKey());
  const [showAllPurchaseMonths, setShowAllPurchaseMonths] = useState(false);

  // Log Dollar Purchase form
  const [showAddPurchase, setShowAddPurchase] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [usdAmount, setUsdAmount] = useState<string>('');
  const [buyingRateBdt, setBuyingRateBdt] = useState<string>('');
  const [purchaseNotes, setPurchaseNotes] = useState<string>('');
  const [savingPurchase, setSavingPurchase] = useState(false);

  // Per-account and per-page client selling rate drafts
  const [accountRateDrafts, setAccountRateDrafts] = useState<Record<string, string>>({});
  const [savingAccountKey, setSavingAccountKey] = useState<string | null>(null);
  const [pageRateDrafts, setPageRateDrafts] = useState<Record<string, string>>({});
  const [savingPageKey, setSavingPageKey] = useState<string | null>(null);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const ledger = useMemo(
    () =>
      computeMonthlyLedger({
        monthKey: selectedMonth,
        dollarPurchases,
        accounts,
        campaigns,
        pages,
        clients,
      }),
    [selectedMonth, dollarPurchases, accounts, campaigns, pages, clients]
  );

  // Month-by-month profit history across all known months
  const monthlyHistory = useMemo(() => {
    return availableMonths.map((mk) =>
      computeMonthlyLedger({
        monthKey: mk,
        dollarPurchases,
        accounts,
        campaigns,
        pages,
        clients,
      })
    );
  }, [availableMonths, dollarPurchases, accounts, campaigns, pages, clients]);

  const parsedUsd = Math.max(0, Number(usdAmount || 0));
  const parsedRate = Math.max(0, Number(buyingRateBdt || 0));
  const previewTotalCost = parsedUsd * parsedRate;

  const handleLogDollarPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purchaseDate || !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
      setBannerError('Please select a valid purchase date.');
      return;
    }
    if (!Number.isFinite(parsedUsd) || parsedUsd <= 0) {
      setBannerError('Enter a valid USD amount greater than 0.');
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setBannerError('Enter a valid buying rate in BDT greater than 0.');
      return;
    }

    setSavingPurchase(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await createDollarPurchase({
        purchaseDate,
        usdAmount: parsedUsd,
        buyingRateBdt: parsedRate,
        notes: purchaseNotes,
      });
      const mk = purchaseDate.slice(0, 7);
      setSelectedMonth(mk);
      setUsdAmount('');
      setBuyingRateBdt('');
      setPurchaseNotes('');
      setShowAddPurchase(false);
      setBannerSuccess(
        `Logged $${parsedUsd.toFixed(2)} purchase on ${purchaseDate} at ৳${parsedRate.toFixed(
          2
        )}/$ (${formatBdt(previewTotalCost)}).`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to log dollar purchase.');
    } finally {
      setSavingPurchase(false);
    }
  };

  const handleDeletePurchase = async (item: DollarPurchase) => {
    if (!window.confirm(`Remove $${item.usdAmount.toFixed(2)} purchase from ${item.purchaseDate}?`)) return;
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await deleteDollarPurchase(item);
      setBannerSuccess(`Removed dollar purchase entry from ${item.purchaseDate}.`);
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to delete dollar purchase.');
    }
  };

  const handleSaveAccountSellingRate = async (row: (typeof ledger.accountRows)[number]) => {
    const raw = accountRateDrafts[row.account.id] ?? String(row.sellingRateBdt);
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate < 0) {
      setBannerError('Enter a valid numeric selling rate (BDT / $1).');
      return;
    }

    setSavingAccountKey(row.account.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      if (row.client) {
        await updateClientRateOrPages(row.client.id, { sellingRateBdt: rate });
      } else {
        const newClientId = await createClient({
          name: row.account.accountName,
          clientType: 'ad_account',
          sellingRateBdt: rate,
        });
        if (canLinkAccounts) {
          await updateAdAccountDetails(row.account, {
            clientId: newClientId,
            clientName: row.account.accountName,
          });
        }
      }
      await recordActivityLog({
        action: 'Ad Account Client Rate Updated',
        targetType: 'client',
        targetId: row.client?.id || row.account.id,
        targetName: row.client?.name || row.account.accountName,
        details: `Set Ad Account client selling rate to ৳${rate.toFixed(2)} / $1`,
      });
      setAccountRateDrafts((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      setBannerSuccess(
        `Saved selling rate ৳${rate.toFixed(2)}/$ for ${row.client?.name || row.account.accountName}.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to save Ad Account client selling rate.');
    } finally {
      setSavingAccountKey(null);
    }
  };

  const handleSavePageSellingRate = async (row: (typeof ledger.pageRows)[number]) => {
    const raw = pageRateDrafts[row.page.id] ?? String(row.sellingRateBdt);
    const rate = Number(raw);
    if (!Number.isFinite(rate) || rate < 0) {
      setBannerError('Enter a valid numeric selling rate (BDT / $1).');
      return;
    }

    setSavingPageKey(row.page.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      if (row.client) {
        await updateClientRateOrPages(row.client.id, { sellingRateBdt: rate });
      } else {
        const newClientId = await createClient({
          name: row.page.pageName,
          clientType: 'campaign_page',
          sellingRateBdt: rate,
          mergedPageIds: [row.page.id],
        });
        if (canLinkPages) {
          await updateFacebookPage(row.page.id, {
            clientId: newClientId,
            clientName: row.page.pageName,
          });
        }
      }
      await recordActivityLog({
        action: 'Campaign Page Client Rate Updated',
        targetType: 'client',
        targetId: row.client?.id || row.page.id,
        targetName: row.client?.name || row.page.pageName,
        details: `Set Campaign Page client selling rate to ৳${rate.toFixed(2)} / $1`,
      });
      setPageRateDrafts((prev) => {
        const next = { ...prev };
        delete next[row.page.id];
        return next;
      });
      setBannerSuccess(
        `Saved selling rate ৳${rate.toFixed(2)}/$ for ${row.client?.name || row.page.pageName}.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to save Campaign Page client selling rate.');
    } finally {
      setSavingPageKey(null);
    }
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredAccountRows = useMemo(() => {
    if (!q) return ledger.accountRows;
    return ledger.accountRows.filter(
      (r) =>
        r.account.accountName.toLowerCase().includes(q) ||
        r.account.metaAccountId.toLowerCase().includes(q) ||
        (r.client?.name || r.account.clientName || '').toLowerCase().includes(q)
    );
  }, [ledger.accountRows, q]);

  const filteredPageRows = useMemo(() => {
    if (!q) return ledger.pageRows;
    return ledger.pageRows.filter(
      (r) =>
        r.page.pageName.toLowerCase().includes(q) ||
        (r.client?.name || r.page.clientName || '').toLowerCase().includes(q)
    );
  }, [ledger.pageRows, q]);

  const displayedPurchases = showAllPurchaseMonths ? dollarPurchases : ledger.monthPurchases;
  const marginPct = ledger.totalSalesBdt > 0 ? (ledger.totalProfitBdt / ledger.totalSalesBdt) * 100 : 0;

  if (!isStrictAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-8 text-center surface-card">
        <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" />
        <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">Admin Access Only</h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Profit &amp; dollar rate records are private and visible only to workspace administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header & Month Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Monthly Profit &amp; Dollar Purchase Ledger
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Log actual dollar purchase batches by date &amp; price, and set individual client selling rates for accurate monthly net profit.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs">
            <Calendar className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span className="text-slate-500 dark:text-slate-400">Period:</span>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              aria-label="Select profit month"
              className="bg-transparent font-semibold text-slate-900 dark:text-white focus:outline-none"
            >
              {availableMonths.map((mk) => (
                <option key={mk} value={mk} className="bg-white dark:bg-slate-900">
                  {formatMonthLabel(mk)}
                </option>
              ))}
              <option value="ALL" className="bg-white dark:bg-slate-900">
                All Months Combined
              </option>
            </select>
          </div>

          {canEditLedger && (
            <button
              type="button"
              onClick={() => setShowAddPurchase((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:brightness-110 whitespace-nowrap transition-all"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Dollar Purchase
            </button>
          )}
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

      {/* Collapsible Log Dollar Purchase Form */}
      {showAddPurchase && canEditLedger && (
        <form
          onSubmit={handleLogDollarPurchase}
          className="rounded-2xl border border-blue-200 dark:border-blue-900/70 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Record Dollar Purchase Batch (কখন কত ডলার কত টাকায় কিনেছেন)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Each purchase updates the weighted average buying rate for that month&apos;s profit calculation.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddPurchase(false)}
              className="rounded-lg p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase Date *
              </label>
              <input
                required
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                USD Amount ($) *
              </label>
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={usdAmount}
                onChange={(e) => setUsdAmount(e.target.value)}
                placeholder="e.g. 500"
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Buying Rate (৳ / $1) *
              </label>
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={buyingRateBdt}
                onChange={(e) => setBuyingRateBdt(e.target.value)}
                placeholder="e.g. 122.50"
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={purchaseNotes}
                onChange={(e) => setPurchaseNotes(e.target.value)}
                placeholder="Card / Bank / Payoneer"
                className={inputCls}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              Total Batch Cost:{' '}
              <strong className="font-mono text-slate-900 dark:text-white text-sm">
                {formatBdt(previewTotalCost)}
              </strong>
              {purchaseDate && (
                <span className="text-slate-500 dark:text-slate-400">
                  {' '}
                  · Month: <span className="font-semibold">{formatMonthLabel(purchaseDate.slice(0, 7))}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAddPurchase(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPurchase}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {savingPurchase ? 'Saving…' : 'Save Purchase'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Monthly KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-800 dark:text-emerald-300">
            <span>{formatMonthLabel(selectedMonth)} Net Profit (মোট লাভ)</span>
            <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums font-mono ${
              ledger.totalProfitBdt >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatBdt(ledger.totalProfitBdt)}
          </div>
          <div className="mt-0.5 text-xs text-emerald-800/80 dark:text-emerald-300/80 tabular-nums">
            {ledger.rateSource === 'none'
              ? 'Log a dollar purchase to compute buying cost'
              : `${marginPct.toFixed(1)}% margin · Accounts ${formatBdt(ledger.accountProfitBdt)} + Campaigns ${formatBdt(
                  ledger.campaignProfitBdt
                )}`}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Client Sales Bill</span>
            <DollarSign className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-blue-700 dark:text-blue-400 tabular-nums font-mono">
            {formatBdt(ledger.totalSalesBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Accounts {formatBdt(ledger.accountSalesBdt)} · Campaigns {formatBdt(ledger.campaignSalesBdt)}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Weighted Buying Cost</span>
            <Wallet className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
            {formatBdt(ledger.totalCostBdt)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {ledger.weightedBuyingRateBdt > 0
              ? `Avg ৳${ledger.weightedBuyingRateBdt.toFixed(2)}/$ (${
                  ledger.rateSource === 'month' ? 'this period batches' : 'prior batches fallback'
                })`
              : 'No dollar purchase logged yet'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>USD Purchased vs Spent</span>
            <CreditCard className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-mono">
            {formatCurrency(ledger.totalPurchasedUsd)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Spent: {formatCurrency(ledger.totalSpendUsd)} ({ledger.monthPurchases.length} batch
            {ledger.monthPurchases.length === 1 ? '' : 'es'})
          </div>
        </div>
      </section>

      {/* Dollar Purchase Log Table */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Dollar Purchase History ({showAllPurchaseMonths ? 'All Months' : formatMonthLabel(selectedMonth)})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Actual USD bought and BDT buying cost used to calculate monthly profit.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAllPurchaseMonths((v) => !v)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            {showAllPurchaseMonths ? `Filter: ${formatMonthLabel(selectedMonth)}` : `Show All (${dollarPurchases.length})`}
          </button>
        </div>

        {displayedPurchases.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No dollar purchases logged for {showAllPurchaseMonths ? 'any month' : formatMonthLabel(selectedMonth)}. Click{' '}
            <strong>Log Dollar Purchase</strong> above when you buy USD.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4 text-right">USD Bought</th>
                  <th className="py-3 px-4 text-right">Buying Rate (৳/$)</th>
                  <th className="py-3 px-4 text-right">Total Cost (BDT)</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4">Logged By</th>
                  {canEditLedger && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {displayedPurchases.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-900 dark:text-white">
                      {formatDateShort(item.purchaseDate)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                      {formatMonthLabel(item.monthKey)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(item.usdAmount)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      ৳{item.buyingRateBdt.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatBdt(item.totalCostBdt)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 max-w-xs truncate">
                      {item.notes || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {item.createdByEmail}
                    </td>
                    {canEditLedger && (
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeletePurchase(item)}
                          aria-label="Delete dollar purchase"
                          className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 1: Ad Account Clients Monthly Profit */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              1. Ad Account Clients — Monthly Profit ({formatMonthLabel(selectedMonth)})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Set the client selling rate (৳ / $1) per Ad Account client. Monthly net profit uses your logged weighted dollar buying rate.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
            Spend: <strong>{formatCurrency(ledger.accountSpendUsd)}</strong> · Profit:{' '}
            <strong
              className={
                ledger.accountProfitBdt >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }
            >
              {formatBdt(ledger.accountProfitBdt)}
            </strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          {filteredAccountRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No selected Ad Accounts match your search.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Ad Account / Client</th>
                    <th className="py-3 px-4 text-right">Period Spend</th>
                    <th className="py-3 px-4 text-right">Avg Buy Rate</th>
                    <th className="py-3 px-4 text-right">Client Sell Rate (৳/$)</th>
                    <th className="py-3 px-4 text-right">Buying Cost</th>
                    <th className="py-3 px-4 text-right">Client Bill</th>
                    <th className="py-3 px-4 text-right">Monthly Profit</th>
                    {canEditClientRates && <th className="py-3 px-4 text-right">Save</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredAccountRows.map((row) => {
                    const draftStr = accountRateDrafts[row.account.id] ?? String(row.sellingRateBdt);
                    const draftNum = Math.max(0, Number(draftStr || 0));
                    const liveSales = row.spentUsd * draftNum;
                    const liveProfit = row.buyingRateBdt > 0 ? liveSales - row.buyingCostBdt : 0;
                    const isDirty = accountRateDrafts[row.account.id] !== undefined;

                    return (
                      <tr key={row.account.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {row.client?.name || row.account.accountName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {row.account.accountName} · <span className="font-mono">{row.account.metaAccountId}</span>
                            {!row.hasCustomSellingRate && (
                              <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                                · Default ৳{DEFAULT_SELLING_RATE}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(row.spentUsd, row.account.currency)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                          {row.buyingRateBdt > 0 ? `৳${row.buyingRateBdt.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditClientRates}
                            value={draftStr}
                            onChange={(e) =>
                              setAccountRateDrafts((prev) => ({
                                ...prev,
                                [row.account.id]: e.target.value,
                              }))
                            }
                            aria-label={`Selling rate for ${row.account.accountName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                          {formatBdt(row.buyingCostBdt)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-blue-700 dark:text-blue-400 tabular-nums">
                          {formatBdt(liveSales)}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono font-bold tabular-nums ${
                            liveProfit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatBdt(liveProfit)}
                        </td>
                        {canEditClientRates && (
                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              disabled={savingAccountKey === row.account.id}
                              onClick={() => handleSaveAccountSellingRate(row)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                isDirty
                                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Check className="h-3 w-3" />
                              Save Rate
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Ad Campaign Clients (By Facebook Page) Monthly Profit */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layers className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
              2. Ad Campaign Clients ({KHUZAMA_CAMPAIGN_ACCOUNT_NAME} Pages) — Monthly Profit (
              {formatMonthLabel(selectedMonth)})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Page-based campaign clients with individual BDT selling rates and monthly spend pulled from campaign insights.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
            Spend: <strong>{formatCurrency(ledger.campaignSpendUsd)}</strong> · Profit:{' '}
            <strong
              className={
                ledger.campaignProfitBdt >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }
            >
              {formatBdt(ledger.campaignProfitBdt)}
            </strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          {filteredPageRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No {KHUZAMA_CAMPAIGN_ACCOUNT_NAME} Facebook Pages match your search.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <th className="py-3 px-4">Facebook Page / Client</th>
                    <th className="py-3 px-4 text-right">Period Spend</th>
                    <th className="py-3 px-4 text-right">Avg Buy Rate</th>
                    <th className="py-3 px-4 text-right">Client Sell Rate (৳/$)</th>
                    <th className="py-3 px-4 text-right">Buying Cost</th>
                    <th className="py-3 px-4 text-right">Client Bill</th>
                    <th className="py-3 px-4 text-right">Monthly Profit</th>
                    {canEditClientRates && <th className="py-3 px-4 text-right">Save</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {filteredPageRows.map((row) => {
                    const draftStr = pageRateDrafts[row.page.id] ?? String(row.sellingRateBdt);
                    const draftNum = Math.max(0, Number(draftStr || 0));
                    const liveSales = row.spentUsd * draftNum;
                    const liveProfit = row.buyingRateBdt > 0 ? liveSales - row.buyingCostBdt : 0;
                    const isDirty = pageRateDrafts[row.page.id] !== undefined;

                    return (
                      <tr key={row.page.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{row.page.pageName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Client: {row.client?.name || row.page.clientName || row.page.pageName} · {row.campaignCount}{' '}
                            campaign{row.campaignCount === 1 ? '' : 's'}
                            {!row.hasCustomSellingRate && (
                              <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                                · Default ৳{DEFAULT_SELLING_RATE}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(row.spentUsd)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                          {row.buyingRateBdt > 0 ? `৳${row.buyingRateBdt.toFixed(2)}` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            disabled={!canEditClientRates}
                            value={draftStr}
                            onChange={(e) =>
                              setPageRateDrafts((prev) => ({
                                ...prev,
                                [row.page.id]: e.target.value,
                              }))
                            }
                            aria-label={`Selling rate for ${row.page.pageName}`}
                            className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-right text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                          />
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                          {formatBdt(row.buyingCostBdt)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-blue-700 dark:text-blue-400 tabular-nums">
                          {formatBdt(liveSales)}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-right font-mono font-bold tabular-nums ${
                            liveProfit >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatBdt(liveProfit)}
                        </td>
                        {canEditClientRates && (
                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              disabled={savingPageKey === row.page.id}
                              onClick={() => handleSavePageSellingRate(row)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                                isDirty
                                  ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Check className="h-3 w-3" />
                              Save Rate
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Section 3: Month-by-Month Profit History */}
      <section className="space-y-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">Month-by-Month Profit History</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click any month to inspect its dollar purchase batches and client breakdown.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4 text-right">USD Bought</th>
                  <th className="py-3 px-4 text-right">Avg Buy Rate</th>
                  <th className="py-3 px-4 text-right">Ad Account Spend</th>
                  <th className="py-3 px-4 text-right">Campaign Spend</th>
                  <th className="py-3 px-4 text-right">Total Client Bill</th>
                  <th className="py-3 px-4 text-right">Monthly Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {monthlyHistory.map((row) => {
                  const isCurrentSelection = row.monthKey === selectedMonth;
                  return (
                    <tr
                      key={row.monthKey}
                      onClick={() => setSelectedMonth(row.monthKey)}
                      className={`cursor-pointer transition-colors ${
                        isCurrentSelection
                          ? 'bg-blue-50/60 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatMonthLabel(row.monthKey)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatCurrency(row.totalPurchasedUsd)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        {row.weightedBuyingRateBdt > 0 ? `৳${row.weightedBuyingRateBdt.toFixed(2)}` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatCurrency(row.accountSpendUsd)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        {formatCurrency(row.campaignSpendUsd)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                        {formatBdt(row.totalSalesBdt)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums ${
                          row.totalProfitBdt >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatBdt(row.totalProfitBdt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
