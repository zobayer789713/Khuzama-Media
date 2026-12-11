import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart2,
  Building2,
  CheckCircle2,
  Clock,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  TrendingUp,
  UserCheck,
  Wallet,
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
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>({ type: 'none' });

  const [editClientName, setEditClientName] = useState('');
  const [editNotes, setEditNotes] = useState('');

  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenuId]);

  const totals = useMemo(() => {
    const activeCount = accounts.filter((a) => a.status === 'Active').length;
    const totalLimit = accounts.reduce((s, a) => s + a.spendingLimit, 0);
    const totalSpent = accounts.reduce((s, a) => s + a.amountSpent, 0);
    const totalMonth = accounts.reduce((s, a) => s + a.spentThisMonth, 0);
    const totalToday = accounts.reduce((s, a) => s + a.spentToday, 0);
    const totalRemaining = accounts.reduce((s, a) => s + Math.max(0, a.remainingLimit), 0);
    const totalActiveCampaigns = accounts.reduce((s, a) => s + Number(a.activeCampaignCount || 0), 0);
    const remainingPct = totalLimit > 0 ? Math.max(0, Math.round((totalRemaining / totalLimit) * 100)) : 0;
    return {
      activeCount,
      totalLimit,
      totalSpent,
      totalMonth,
      totalToday,
      totalRemaining,
      totalActiveCampaigns,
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
      const m = res?.account;
      if (!m) {
        throw new Error((res as any)?.message || (res as any)?.error || 'Meta access token is not configured on the backend server.');
      }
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight">
            Personal client
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Track personal client Meta Ad Accounts by ID for instant live reports. Excluded from
            Profit &amp; Rates.
          </p>
        </div>

        {canManageAccounts && accounts.length > 0 && (
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={syncingId !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors self-start sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingId === 'ALL' ? 'animate-spin' : ''}`} />
            {syncingId === 'ALL' ? 'Pulling all…' : 'Pull All Limits'}
          </button>
        )}
      </div>

      {/* Instant Add Bar */}
      {canManageAccounts && (
        <form
          onSubmit={handleAddAndLoad}
          className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card space-y-3.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Add personal client ad account
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Excluded from profit · Opens live campaigns immediately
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
                placeholder="123456789012345 or act_123456..."
                disabled={adding}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/80 px-3.5 py-2 text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-[#1668C4] focus:outline-none disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Client name (optional)
              </label>
              <input
                type="text"
                value={clientNameInput}
                onChange={(e) => setClientNameInput(e.target.value)}
                placeholder="Defaults to Meta name"
                disabled={adding}
                maxLength={140}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/80 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-[#1668C4] focus:outline-none disabled:opacity-60"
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
                placeholder="e.g. Own card / retainer"
                disabled={adding}
                maxLength={300}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/80 px-3.5 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-[#1668C4] focus:outline-none disabled:opacity-60"
              />
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={adding || !adAccountIdInput.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] px-4 py-2 text-sm font-semibold text-white shadow-xs disabled:opacity-50 whitespace-nowrap transition-colors h-[38px]"
              >
                {adding ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Loading…
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    Add &amp; load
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
            className="text-red-500 hover:text-red-700 shrink-0"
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
            className="text-emerald-600 hover:text-emerald-800 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Clean Airy KPI Summary */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Personal accounts
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <UserCheck className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
            {formatNumber(accounts.length)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.activeCount} active · Excluded from profit
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Lifetime spent
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
            {formatCurrency(totals.totalSpent)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Month {formatCurrency(totals.totalMonth)} · Today {formatCurrency(totals.totalToday)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Budget left
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-500/15 text-[#1668C4] dark:text-blue-400">
              <Wallet className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-display">
            {formatCurrency(totals.totalRemaining)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {totals.remainingPct}% left of {formatCurrency(totals.totalLimit)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active campaigns
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
              <Activity className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
            {formatNumber(totals.totalActiveCampaigns)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Running across personal accounts
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-[#111a2e] p-1">
          {(['All', 'Active', 'In Review', 'Disabled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-[#E5F0FB] dark:bg-blue-500/20 text-[#0C5CA8] dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          Showing {filtered.length} of {accounts.length} account{accounts.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Structured 3-Zone Horizontal Account Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111a2e] p-12 text-center surface-card">
          <UserCheck className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            {accounts.length === 0 ? 'No Personal Client Ad Accounts Yet' : 'No Matching Accounts'}
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {accounts.length === 0
              ? 'Paste a personal client Meta Ad Account ID above and click "Add & load" to pull live account metrics and campaigns right away. You can also move an existing account from Ad accounts.'
              : 'Try changing the status filter or clearing your search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filtered.map((acc) => {
            const pct =
              acc.spendingLimit > 0
                ? Math.min(100, Math.round((acc.amountSpent / acc.spendingLimit) * 100))
                : 0;
            const accountShareCount = sharedLinks.filter(
              (l) => l.linkType === 'ad_account' && l.targetId === acc.id && l.isActive
            ).length;
            const menuOpen = openMenuId === acc.id;

            return (
              <article
                key={acc.id}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] surface-card hover:border-blue-200 dark:hover:border-blue-800/80 transition-colors overflow-visible"
              >
                <div className="grid grid-cols-1 md:grid-cols-[200px_1fr_144px] xl:grid-cols-[224px_1fr_152px]">
                  {/* Zone 1: Left Budget Panel */}
                  <div className="flex flex-col justify-between bg-slate-50/85 dark:bg-slate-800/35 rounded-t-2xl md:rounded-l-2xl md:rounded-tr-none border-b md:border-b-0 md:border-r border-slate-200/75 dark:border-slate-800">
                    <div className="p-5 space-y-2">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Left to spend
                      </p>
                      <p className="text-2xl font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-display tracking-tight">
                        {formatCurrency(Math.max(0, acc.remainingLimit), acc.currency)}
                      </p>
                      {acc.spendingLimit > 0 ? (
                        <div className="space-y-1 pt-1">
                          <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                pct >= 90
                                  ? 'bg-amber-500'
                                  : 'bg-[#1668C4] dark:bg-blue-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {pct}% used · Cap {formatCurrency(acc.spendingLimit, acc.currency)}
                          </p>
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">No cap set</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 border-t border-slate-200/70 dark:border-slate-800 px-5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                      <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="truncate font-medium">{acc.clientName}</span>
                    </div>
                  </div>

                  {/* Zone 2: Center Identity & Clean Unboxed Metrics */}
                  <div className="p-5 flex flex-col justify-between gap-4 min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                          {acc.accountName}
                        </h3>
                        <p className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                          {acc.metaAccountId} · {acc.currency || 'USD'} · No profit calc
                        </p>
                      </div>

                      <span
                        className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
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

                    {/* Clean Unboxed Stat Columns */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Lifetime spent
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                          {formatCurrency(acc.amountSpent, acc.currency)}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          Today {formatCurrency(acc.spentToday, acc.currency)}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          This month
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                          {formatCurrency(acc.spentThisMonth, acc.currency)}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Campaigns
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {Number(acc.activeCampaignCount || 0) > 0
                            ? `${formatNumber(Number(acc.activeCampaignCount || 0))} running`
                            : '0 running'}
                        </p>
                      </div>

                      {canManageAccounts && (
                        <div>
                          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Billing due
                          </p>
                          <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                            {formatCurrency(Number(acc.outstandingBalance || 0), acc.currency)}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Bottom Quiet Metadata + Overflow Menu */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        {acc.lastSyncedAt ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Synced {formatDateTime(acc.lastSyncedAt)}
                          </span>
                        ) : (
                          <span>Updated {formatDateShort(acc.updatedAt)}</span>
                        )}
                        {acc.notes && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-[260px] text-slate-600 dark:text-slate-300">
                              {acc.notes}
                            </span>
                          </>
                        )}
                      </div>

                      {canManageAccounts && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(menuOpen ? null : acc.id);
                            }}
                            aria-label="More account actions"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                            <span>More</span>
                          </button>

                          {menuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 bottom-full mb-1.5 z-40 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setEditClientName(acc.clientName);
                                  setEditNotes(acc.notes || '');
                                  setModal({ type: 'edit', account: acc });
                                }}
                                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Pencil className="h-3.5 w-3.5 text-slate-400" />
                                Edit name &amp; notes
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setModal({ type: 'move', account: acc });
                                }}
                                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5 text-slate-400" />
                                Move to Ad accounts
                              </button>
                              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setModal({ type: 'delete', account: acc });
                                }}
                                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove account
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Zone 3: Right Stacked Action Column */}
                  <div className="grid grid-cols-3 md:grid-cols-1 border-t md:border-t-0 md:border-l border-slate-200/75 dark:border-slate-800 divide-x md:divide-x-0 md:divide-y divide-slate-200/75 dark:divide-slate-800 rounded-b-2xl md:rounded-r-2xl md:rounded-bl-none overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setModal({ type: 'campaigns', account: acc })}
                      className="flex items-center justify-center gap-1 bg-[#1668C4] hover:bg-[#1256a3] px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-semibold text-white transition-colors min-w-0"
                    >
                      <BarChart2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Campaigns</span>
                    </button>

                    {canShareLinks ? (
                      <button
                        type="button"
                        onClick={() => setModal({ type: 'share', account: acc })}
                        className="flex items-center justify-center gap-1 bg-slate-50/70 dark:bg-slate-800/35 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors min-w-0"
                      >
                        <Link2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="truncate">Share{accountShareCount > 0 ? ` (${accountShareCount})` : ''}</span>
                      </button>
                    ) : (
                      <div className="hidden md:block bg-slate-50/40 dark:bg-slate-800/20" />
                    )}

                    {canManageAccounts ? (
                      <button
                        type="button"
                        onClick={() => handleRefreshSingle(acc)}
                        disabled={syncingId !== null}
                        className="flex items-center justify-center gap-1 bg-slate-50/70 dark:bg-slate-800/35 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors min-w-0"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0 ${
                            syncingId === acc.id ? 'animate-spin' : ''
                          }`}
                        />
                        <span className="truncate">{syncingId === acc.id ? 'Pulling…' : 'Pull Limit'}</span>
                      </button>
                    ) : (
                      <div className="hidden md:block bg-slate-50/40 dark:bg-slate-800/20" />
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Live Campaigns Modal (syncs account card totals only when values changed) */}
      {modal.type === 'campaigns' && (
        <AccountCampaignsModal
          account={modal.account}
          onClose={() => setModal({ type: 'none' })}
          onAccountSynced={(liveAcc) => {
            const target = modal.account;
            if (!canManageAccounts || !target.id || target.id.startsWith('preview_')) return;
            const changed =
              Math.abs((target.amountSpent || 0) - (liveAcc.amountSpent || 0)) > 0.009 ||
              Math.abs((target.spentToday || 0) - (liveAcc.spentToday || 0)) > 0.009 ||
              Math.abs((target.spentThisMonth || 0) - (liveAcc.spentThisMonth || 0)) > 0.009 ||
              Math.abs((target.spendingLimit || 0) - (liveAcc.spendingLimit || 0)) > 0.009 ||
              Number(target.activeCampaignCount || 0) !== Number(liveAcc.activeCampaignCount || 0) ||
              Math.abs((target.outstandingBalance || 0) - (liveAcc.outstandingBalance || 0)) > 0.009 ||
              target.status !== liveAcc.status;
            if (!changed) return;
            void updateAdAccountDetails(target, {
              accountName: liveAcc.accountName,
              status: liveAcc.status,
              spendingLimit: liveAcc.spendingLimit,
              amountSpent: liveAcc.amountSpent,
              outstandingBalance: liveAcc.outstandingBalance,
              activeCampaignCount: liveAcc.activeCampaignCount,
              spentToday: liveAcc.spentToday,
              spentThisMonth: liveAcc.spentThisMonth,
              metaActualSpendCap: liveAcc.metaActualSpendCap,
              sourceType: 'meta_api',
              isPersonalClient: true,
              syncTimestamp: true,
            }).catch(() => {});
          }}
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
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:border-[#1668C4] focus:outline-none"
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
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:border-[#1668C4] focus:outline-none"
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
                className="rounded-xl bg-[#1668C4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1256a3] disabled:opacity-50"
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
              ({modal.account.metaAccountId}) will move to <strong>Ad accounts</strong> and its
              spend will be included in agency totals and <strong>Profit &amp; rates</strong>.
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
                className="rounded-xl bg-[#1668C4] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1256a3] disabled:opacity-50"
              >
                {busyAction ? 'Moving…' : 'Move to Ad accounts'}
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
