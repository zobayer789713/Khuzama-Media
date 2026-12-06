import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart2,
  CheckCircle2,
  Clock,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  createAdAccount,
  deleteAdAccount,
  formatFirestoreActionError,
  importMetaAccountApi,
  recordActivityLog,
  updateAdAccountDetails,
  withFirestoreWriteTimeout,
} from '../services/firestoreService';
import { AccountCampaignsModal } from './AccountCampaignsModal';
import { ShareLinkModal } from './ShareLinkModal';
import { useAuth } from '../lib/authContext';
import { normalizeMetaAccountId } from '../lib/accountFilters';
import { formatCurrency, formatDateShort, formatDateTime, formatNumber } from '../lib/format';
import type { AccountStatus, AdAccount, SharedLink } from '../types';

interface PersonalClientsViewProps {
  accounts: AdAccount[];
  allAccounts: AdAccount[];
  sharedLinks: SharedLink[];
  searchQuery: string;
}

type ModalState =
  | { type: 'none' }
  | { type: 'campaigns'; account: AdAccount }
  | { type: 'share'; account: AdAccount }
  | { type: 'edit'; account: AdAccount }
  | { type: 'move'; account: AdAccount }
  | { type: 'delete'; account: AdAccount };

export const PersonalClientsView: React.FC<PersonalClientsViewProps> = ({
  accounts,
  allAccounts,
  sharedLinks,
  searchQuery,
}) => {
  const { can } = useAuth();
  const canManageAccounts = can('manageAdAccounts');
  const canShareLinks = can('manageShareLinks');

  const [adAccountIdInput, setAdAccountIdInput] = useState('');
  const [clientNameInput, setClientNameInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [adding, setAdding] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'All' | AccountStatus>('All');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>({ type: 'none' });

  const [editClientName, setEditClientName] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const totals = useMemo(() => {
    const activeCount = accounts.filter((a) => a.status === 'Active').length;
    const totalLimit = accounts.reduce((s, a) => s + a.spendingLimit, 0);
    const totalSpent = accounts.reduce((s, a) => s + a.amountSpent, 0);
    const totalMonth = accounts.reduce((s, a) => s + a.spentThisMonth, 0);
    const totalToday = accounts.reduce((s, a) => s + a.spentToday, 0);
    const totalRemaining = accounts.reduce((s, a) => s + a.remainingLimit, 0);
    const totalActiveCampaigns = accounts.reduce((s, a) => s + Number(a.activeCampaignCount || 0), 0);
    const totalBalance = accounts.reduce((s, a) => s + Number(a.outstandingBalance || 0), 0);
    const remainingPct = totalLimit > 0 ? Math.max(0, Math.round((totalRemaining / totalLimit) * 100)) : 0;
    return {
      activeCount,
      totalLimit,
      totalSpent,
      totalMonth,
      totalToday,
      totalRemaining,
      totalActiveCampaigns,
      totalBalance,
      remainingPct,
    };
  }, [accounts]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((a) => {
      const matchStatus = statusFilter === 'All' || a.status === statusFilter;
      const matchQ =
        !q ||
        a.clientName.toLowerCase().includes(q) ||
        a.accountName.toLowerCase().includes(q) ||
        a.metaAccountId.toLowerCase().includes(q) ||
        (a.notes || '').toLowerCase().includes(q);
      return matchStatus && matchQ;
    });
  }, [accounts, statusFilter, searchQuery]);

  const handleAddAndLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageAccounts || adding) return;

    const rawId = adAccountIdInput.trim();
    if (!rawId) {
      setBannerError('Please enter a Meta Ad Account ID (e.g. 1234567890 or act_1234567890).');
      return;
    }

    setAdding(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await importMetaAccountApi(rawId);
      const m = res.account;
      const normalized = normalizeMetaAccountId(m.metaAccountId);
      const existing = allAccounts.find(
        (a) => normalizeMetaAccountId(a.metaAccountId) === normalized
      );

      const resolvedClientName =
        clientNameInput.trim() ||
        (existing?.clientName?.trim() ? existing.clientName.trim() : '') ||
        m.accountName;
      const resolvedNotes = notesInput.trim();
      const now = new Date();
      const computedRemaining = Number((m.spendingLimit - m.amountSpent).toFixed(2));

      let previewAccount: AdAccount = {
        id: existing?.id || `preview_${normalized}`,
        clientId: existing?.clientId || '',
        clientName: resolvedClientName,
        accountName: m.accountName,
        metaAccountId: m.metaAccountId,
        status: m.status,
        currency: m.currency || 'USD',
        spendingLimit: m.spendingLimit,
        amountSpent: m.amountSpent,
        remainingLimit: computedRemaining,
        spentToday: m.spentToday,
        spentThisMonth: m.spentThisMonth,
        monthlySpend: m.monthlySpend || {},
        budgetEditsCount: existing?.budgetEditsCount || 0,
        sourceType: 'meta_api',
        metaActualSpendCap: m.metaActualSpendCap,
        outstandingBalance: m.outstandingBalance,
        activeCampaignCount: m.activeCampaignCount,
        isDesignatedCampaignAccount: existing?.isDesignatedCampaignAccount || false,
        isPersonalClient: true,
        notes: resolvedNotes || existing?.notes || '',
        timezoneName: m.timezoneName || 'UTC',
        lastSyncedAt: now,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      try {
        if (existing) {
          await withFirestoreWriteTimeout(
            updateAdAccountDetails(existing, {
              clientName: resolvedClientName,
              accountName: m.accountName,
              status: m.status,
              spendingLimit: m.spendingLimit,
              amountSpent: m.amountSpent,
              outstandingBalance: m.outstandingBalance,
              activeCampaignCount: m.activeCampaignCount,
              spentToday: m.spentToday,
              spentThisMonth: m.spentThisMonth,
              monthlySpend: m.monthlySpend || {},
              metaActualSpendCap: m.metaActualSpendCap,
              sourceType: 'meta_api',
              isPersonalClient: true,
              ...(resolvedNotes ? { notes: resolvedNotes } : {}),
              syncTimestamp: true,
            }),
            15000
          );
          recordActivityLog({
            action: existing.isPersonalClient
              ? 'Refreshed Personal Client Ad Account'
              : 'Moved Ad Account to Personal Client',
            targetType: 'ad_account',
            targetId: existing.id,
            targetName: m.accountName,
            details: `${m.accountName} (${m.metaAccountId}) — excluded from Profit & Rates`,
          }).catch(() => {});
          setBannerSuccess(
            existing.isPersonalClient
              ? `Updated "${m.accountName}" with live Meta data and opened campaigns.`
              : `Moved "${m.accountName}" to Personal Client (excluded from Profit & Rates) and opened live campaigns.`
          );
        } else {
          const newId = await withFirestoreWriteTimeout(
            createAdAccount({
              clientName: resolvedClientName,
              accountName: m.accountName,
              metaAccountId: m.metaAccountId,
              spendingLimit: m.spendingLimit,
              amountSpent: m.amountSpent,
              outstandingBalance: m.outstandingBalance,
              activeCampaignCount: m.activeCampaignCount,
              spentToday: m.spentToday,
              spentThisMonth: m.spentThisMonth,
              monthlySpend: m.monthlySpend || {},
              status: m.status,
              currency: m.currency || 'USD',
              sourceType: 'meta_api',
              metaActualSpendCap: m.metaActualSpendCap,
              timezoneName: m.timezoneName || 'UTC',
              notes: resolvedNotes,
              isPersonalClient: true,
            }),
            15000
          );
          previewAccount = { ...previewAccount, id: newId };
          setBannerSuccess(
            `Added "${m.accountName}" (${m.metaAccountId}) to Personal Client — excluded from Profit & Rates.`
          );
        }

        setAdAccountIdInput('');
        setClientNameInput('');
        setNotesInput('');
      } catch (saveErr: any) {
        setBannerError(
          `Meta data loaded, but saving failed: ${formatFirestoreActionError(
            saveErr,
            'Could not save account to database.'
          )} Showing live campaigns anyway.`
        );
      }

      // Immediately open live campaigns modal (0 Firestore writes)
      setModal({ type: 'campaigns', account: previewAccount });
    } catch (err: any) {
      setBannerError(
        err?.message ||
          'Failed to fetch Ad Account from Meta API. Confirm the ID is correct and your Meta token has access.'
      );
    } finally {
      setAdding(false);
    }
  };

  const handleRefreshSingle = async (acc: AdAccount) => {
    if (!canManageAccounts || syncingId) return;
    setSyncingId(acc.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await importMetaAccountApi(acc.metaAccountId);
      const m = res.account;
      await withFirestoreWriteTimeout(
        updateAdAccountDetails(acc, {
          accountName: m.accountName,
          status: m.status,
          spendingLimit: m.spendingLimit,
          amountSpent: m.amountSpent,
          outstandingBalance: m.outstandingBalance,
          activeCampaignCount: m.activeCampaignCount,
          spentToday: m.spentToday,
          spentThisMonth: m.spentThisMonth,
          monthlySpend: m.monthlySpend || {},
          metaActualSpendCap: m.metaActualSpendCap,
          sourceType: 'meta_api',
          isPersonalClient: true,
          syncTimestamp: true,
        }),
        15000
      );
      setBannerSuccess(`Synced live Meta data for "${m.accountName}".`);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, `Failed to refresh ${acc.accountName}.`));
    } finally {
      setSyncingId(null);
    }
  };

  const handleRefreshAll = async () => {
    if (!canManageAccounts || syncingId || accounts.length === 0) return;
    setSyncingId('ALL');
    setBannerError(null);
    setBannerSuccess(null);
    let updated = 0;
    const failures: string[] = [];

    for (const acc of accounts) {
      try {
        const res = await importMetaAccountApi(acc.metaAccountId);
        const m = res.account;
        await withFirestoreWriteTimeout(
          updateAdAccountDetails(acc, {
            accountName: m.accountName,
            status: m.status,
            spendingLimit: m.spendingLimit,
            amountSpent: m.amountSpent,
            outstandingBalance: m.outstandingBalance,
            activeCampaignCount: m.activeCampaignCount,
            spentToday: m.spentToday,
            spentThisMonth: m.spentThisMonth,
            monthlySpend: m.monthlySpend || {},
            metaActualSpendCap: m.metaActualSpendCap,
            sourceType: 'meta_api',
            isPersonalClient: true,
            syncTimestamp: true,
          }),
          15000
        );
        updated += 1;
      } catch (err: any) {
        failures.push(`${acc.accountName}: ${formatFirestoreActionError(err, 'sync failed')}`);
      }
    }

    if (updated > 0) {
      setBannerSuccess(`Refreshed ${updated} of ${accounts.length} personal client account(s).`);
    }
    if (failures.length > 0) {
      setBannerError(failures.slice(0, 2).join(' · '));
    }
    setSyncingId(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modal.type !== 'edit' || busyAction) return;
    const trimmedName = editClientName.trim();
    if (!trimmedName) return;

    setBusyAction(true);
    setBannerError(null);
    try {
      await withFirestoreWriteTimeout(
        updateAdAccountDetails(modal.account, {
          clientName: trimmedName,
          notes: editNotes.trim(),
        }),
        12000
      );
      setBannerSuccess(`Updated details for "${modal.account.accountName}".`);
      setModal({ type: 'none' });
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to update client details.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmMoveToAgency = async () => {
    if (modal.type !== 'move' || busyAction) return;
    setBusyAction(true);
    setBannerError(null);
    try {
      const target = modal.account;
      await withFirestoreWriteTimeout(
        updateAdAccountDetails(target, { isPersonalClient: false }),
        12000
      );
      recordActivityLog({
        action: 'Moved Account to Ad Accounts',
        targetType: 'ad_account',
        targetId: target.id,
        targetName: target.accountName,
        details: `${target.accountName} (${target.metaAccountId}) moved from Personal Client to agency Ad Accounts`,
      }).catch(() => {});
      setBannerSuccess(
        `Moved "${target.accountName}" back to Ad Accounts. It will now be included in agency totals & Profit & Rates.`
      );
      setModal({ type: 'none' });
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to move account.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (modal.type !== 'delete' || busyAction) return;
    setBusyAction(true);
    setBannerError(null);
    try {
      const target = modal.account;
      await withFirestoreWriteTimeout(deleteAdAccount(target), 12000);
      setBannerSuccess(`Removed "${target.accountName}" from Personal Client.`);
      setModal({ type: 'none' });
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to remove account.'));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Personal Client
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Add personal client Meta Ad Accounts by ID for instant live data &amp; campaign reports.
            Excluded from agency totals and Profit &amp; Rates.
          </p>
        </div>

        {canManageAccounts && accounts.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={syncingId !== null}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingId === 'ALL' ? 'animate-spin' : ''}`} />
              {syncingId === 'ALL' ? 'Refreshing All…' : 'Refresh All Meta'}
            </button>
          </div>
        )}
      </div>

      {/* Instant Add Bar */}
      {canManageAccounts && (
        <form
          onSubmit={handleAddAndLoad}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <UserCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <span>Add Personal Client Ad Account</span>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Not counted in Profit &amp; Rates · Loads live campaigns right away
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Meta Ad Account ID *
              </label>
              <input
                type="text"
                required
                value={adAccountIdInput}
                onChange={(e) => setAdAccountIdInput(e.target.value)}
                placeholder="e.g. 123456789012345 or act_123456..."
                disabled={adding}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2 text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Client Name (optional)
              </label>
              <input
                type="text"
                value={clientNameInput}
                onChange={(e) => setClientNameInput(e.target.value)}
                placeholder="Defaults to Meta name"
                disabled={adding}
                maxLength={140}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Note (optional)
              </label>
              <input
                type="text"
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="e.g. Client own card / retainer"
                disabled={adding}
                maxLength={300}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={adding || !adAccountIdInput.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-50 whitespace-nowrap transition-all h-[38px]"
              >
                {adding ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Loading…
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    Add &amp; Load
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Alerts */}
      {bannerError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span className="break-words">{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-200 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="break-words">{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Personal Accounts</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {formatNumber(accounts.length)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.activeCount} active · Excluded from profit
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Spending Limit</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totals.totalLimit)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Across personal client accounts
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Lifetime Spent</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totals.totalSpent)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Month: {formatCurrency(totals.totalMonth)} · Today: {formatCurrency(totals.totalToday)}
          </p>
        </div>

        <div className="rounded-2xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/30 p-4 sm:p-5">
          <p className="text-xs font-medium text-blue-700 dark:text-blue-300">Remaining Spending</p>
          <p className="mt-1.5 text-2xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
            {formatCurrency(totals.totalRemaining)}
          </p>
          <p className="mt-1 text-[11px] text-blue-600/80 dark:text-blue-400/80 tabular-nums">
            {totals.remainingPct}% of spending cap left
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/30 p-4 sm:p-5">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Active Campaigns</p>
          <p className="mt-1.5 text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {formatNumber(totals.totalActiveCampaigns)}
          </p>
          <p className="mt-1 text-[11px] text-emerald-600/80 dark:text-emerald-400/80">
            Currently running on Meta
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/60 p-1">
          {(['All', 'Active', 'In Review', 'Disabled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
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
          Showing {filtered.length} of {accounts.length} Personal Client account{accounts.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Account List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <UserCheck className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            {accounts.length === 0 ? 'No Personal Client Ad Accounts Yet' : 'No Matching Accounts'}
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {accounts.length === 0
              ? 'Paste a personal client Meta Ad Account ID in the box above and click "Add & Load" to pull live account metrics and campaigns immediately. You can also move an existing account from Ad Accounts.'
              : 'Try changing the status filter or clearing your search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((acc) => {
            const pct =
              acc.spendingLimit > 0
                ? Math.min(100, Math.round((acc.amountSpent / acc.spendingLimit) * 100))
                : 0;
            const accountShareCount = sharedLinks.filter(
              (l) => l.linkType === 'ad_account' && l.targetId === acc.id && l.isActive
            ).length;

            return (
              <article
                key={acc.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs hover:border-blue-200 dark:hover:border-blue-800/80 hover:shadow-md transition-all space-y-5"
              >
                {/* Top Row */}
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {acc.clientName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold ${
                          acc.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : acc.status === 'In Review'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {acc.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        {acc.metaAccountId}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Personal Client (No Profit Calc)</span>
                    </div>

                    <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white truncate">
                      {acc.accountName}
                    </h3>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Currency: {acc.currency || 'USD'}</span>
                      <span aria-hidden="true">·</span>
                      <span>Updated {formatDateShort(acc.updatedAt)}</span>
                      {acc.lastSyncedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Synced {formatDateTime(acc.lastSyncedAt)}
                          </span>
                        </>
                      )}
                    </div>

                    {acc.notes && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 pt-0.5">
                        Note: {acc.notes}
                      </p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 lg:justify-end shrink-0">
                    <button
                      type="button"
                      onClick={() => setModal({ type: 'campaigns', account: acc })}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap transition-colors"
                      title="View live Meta campaigns, Hook Rate, Hold Rate, CTR & ROAS (0 Firestore writes)"
                    >
                      <BarChart2 className="h-3.5 w-3.5" />
                      Live Campaigns
                    </button>

                    {canShareLinks && (
                      <button
                        type="button"
                        onClick={() => setModal({ type: 'share', account: acc })}
                        className="inline-flex items-center gap-1 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/60 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70 whitespace-nowrap transition-colors"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Share Link {accountShareCount > 0 ? `(${accountShareCount})` : ''}
                      </button>
                    )}

                    {canManageAccounts && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRefreshSingle(acc)}
                          disabled={syncingId !== null}
                          title="Refresh live account metrics from Meta API"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${syncingId === acc.id ? 'animate-spin' : ''}`}
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditClientName(acc.clientName);
                            setEditNotes(acc.notes || '');
                            setModal({ type: 'edit', account: acc });
                          }}
                          title="Edit client name or notes"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setModal({ type: 'move', account: acc })}
                          title="Move back to agency Ad Accounts (includes in Profit & Rates)"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <ArrowLeftRight className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Move to Ad Accounts</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setModal({ type: 'delete', account: acc })}
                          title="Remove personal client account"
                          className="inline-flex items-center gap-1 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Metric Tiles */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Spending Limit
                    </p>
                    <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(acc.spendingLimit, acc.currency)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      Meta Spend Cap
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Total Spent
                    </p>
                    <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(acc.amountSpent, acc.currency)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Month: {formatCurrency(acc.spentThisMonth, acc.currency)} · Today:{' '}
                      {formatCurrency(acc.spentToday, acc.currency)}
                    </p>
                  </div>

                  <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/30 p-3.5">
                    <p className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                      Remaining Limit
                    </p>
                    <p className="mt-1 text-lg font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                      {formatCurrency(acc.remainingLimit, acc.currency)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-blue-600/80 dark:text-blue-400/80 tabular-nums">
                      {acc.spendingLimit > 0 ? `${Math.max(0, 100 - pct)}% remaining` : 'No cap set'}
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/30 p-3.5">
                    <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      Active Campaigns
                    </p>
                    <p className="mt-1 text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {formatNumber(Number(acc.activeCampaignCount || 0))}
                    </p>
                    <p className="mt-0.5 text-[10px] text-emerald-600/80 dark:text-emerald-400/80">
                      Running now
                    </p>
                  </div>

                  {canManageAccounts && (
                    <div className="rounded-xl border border-purple-200/70 dark:border-purple-900/50 bg-purple-50/40 dark:bg-purple-950/30 p-3.5">
                      <p className="text-[11px] font-medium text-purple-700 dark:text-purple-300">
                        Outstanding Balance
                      </p>
                      <p className="mt-1 text-lg font-bold text-purple-700 dark:text-purple-300 tabular-nums">
                        {formatCurrency(Number(acc.outstandingBalance || 0), acc.currency)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-purple-600/80 dark:text-purple-400/80">
                        Meta billing balance
                      </p>
                    </div>
                  )}
                </div>

                {/* Budget Utilization Bar */}
                {acc.spendingLimit > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>Budget utilization</span>
                      <span>
                        {pct}% used · {formatCurrency(acc.remainingLimit, acc.currency)} left
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 90
                            ? 'bg-red-500'
                            : pct >= 70
                              ? 'bg-amber-500'
                              : 'bg-gradient-to-r from-[#1877F2] to-indigo-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Live Campaigns Modal (0 Firestore writes) */}
      {modal.type === 'campaigns' && (
        <AccountCampaignsModal
          account={modal.account}
          onClose={() => setModal({ type: 'none' })}
        />
      )}

      {/* Share Link Modal */}
      {modal.type === 'share' && (
        <ShareLinkModal
          open
          onClose={() => setModal({ type: 'none' })}
          linkType="ad_account"
          targetId={modal.account.id}
          targetName={modal.account.accountName}
          clientName={modal.account.clientName}
          existingLinks={sharedLinks}
        />
      )}

      {/* Edit Client Name / Notes Modal */}
      {modal.type === 'edit' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Personal Client
              </h3>
              <button
                type="button"
                onClick={() => setModal({ type: 'none' })}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Client Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={editClientName}
                  onChange={(e) => setEditClientName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional note about this personal client account"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModal({ type: 'none' })}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction || !editClientName.trim()}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busyAction ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Back to Ad Accounts Confirmation */}
      {modal.type === 'move' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Move to Agency Ad Accounts?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong className="text-slate-900 dark:text-white">
                {modal.account.accountName}
              </strong>{' '}
              ({modal.account.metaAccountId}) will move to <strong>Ad Accounts</strong> and its
              spend will be included in agency totals and <strong>Profit &amp; Rates</strong>.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModal({ type: 'none' })}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmMoveToAgency}
                disabled={busyAction}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busyAction ? 'Moving…' : 'Move to Ad Accounts'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {modal.type === 'delete' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Remove Personal Client Account?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Remove{' '}
              <strong className="text-slate-900 dark:text-white">
                {modal.account.accountName}
              </strong>{' '}
              ({modal.account.metaAccountId}) from your portal? This does not affect anything inside
              Meta Ads Manager.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModal({ type: 'none' })}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={busyAction}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busyAction ? 'Removing…' : 'Remove Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
