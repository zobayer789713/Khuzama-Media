import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  BarChart2,
  Building2,
  Clock,
  CreditCard,
  Download,
  History,
  Link2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Star,
  Trash2,
  TrendingUp,
  UploadCloud,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  adjustAdAccountLimit,
  createAdAccount,
  deleteAdAccount,
  formatFirestoreActionError,
  importMetaAccountApi,
  isFirestoreQuotaError,
  pruneNonTargetAdAccounts,
  recordActivityLog,
  recordNotification,
  syncAllMetaAccountsFromToken,
  syncSequentialMetaAdAccounts,
  updateAdAccountDetails,
  updateAdAccountStatus,
  updateMetaSpendCapApi,
  withFirestoreWriteTimeout,
} from '../services/firestoreService';
import { ShareLinkModal } from './ShareLinkModal';
import { AccountCampaignsModal } from './AccountCampaignsModal';
import { useAuth } from '../lib/authContext';
import { computeCardFeeDeduction, findExtraNonTargetAccounts, normalizeMetaAccountId } from '../lib/accountFilters';
import {
  getAdAccountAutoSyncMinutes,
  setAdAccountAutoSyncMinutes as persistAdAccountAutoSyncMinutes,
  setLastAdAccountAutoPullAt,
} from '../lib/autoSync';
import { formatCurrency, formatDateShort, formatDateTime, formatNumber, formatTimeExact } from '../lib/format';
import type {
  AccountStatus,
  AdAccount,
  Client,
  SharedLink,
  SpendingHistory,
  WorkspacePricing,
} from '../types';

interface AdAccountsViewProps {
  accounts: AdAccount[];
  allAccounts: AdAccount[];
  clients: Client[];
  history: SpendingHistory[];
  sharedLinks: SharedLink[];
  pricing: WorkspacePricing | null;
  searchQuery: string;
  initialAccountId?: string;
}

type ModalMode =
  | { type: 'add' }
  | { type: 'import' }
  | { type: 'adjust'; account: AdAccount; action: 'Increase' | 'Decrease' | 'Pull Back' }
  | { type: 'share'; account: AdAccount }
  | { type: 'campaigns'; account: AdAccount }
  | null;

const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none';

export const AdAccountsView: React.FC<AdAccountsViewProps> = ({
  accounts,
  allAccounts,
  clients,
  history,
  sharedLinks,
  pricing: _pricing,
  searchQuery,
  initialAccountId,
}) => {
  const { can, isAdmin } = useAuth();
  const canManageAccounts = can('manageAdAccounts');
  const canShareLinks = can('manageShareLinks');
  const extraAccounts = findExtraNonTargetAccounts(allAccounts);

  const [statusFilter, setStatusFilter] = useState<'All' | AccountStatus>('All');
  const [historyAccountId, setHistoryAccountId] = useState<string | null>(initialAccountId || null);
  const [modal, setModal] = useState<ModalMode>(null);
  const [autoSyncMinutes, setAutoSyncMinutes] = useState<number>(() => getAdAccountAutoSyncMinutes());
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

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

  // Add account form
  const [formClientName, setFormClientName] = useState('');
  const [formClientId, setFormClientId] = useState('');
  const [formAccountName, setFormAccountName] = useState('');
  const [formMetaId, setFormMetaId] = useState('');
  const [formLimit, setFormLimit] = useState('500');
  const [formSpent, setFormSpent] = useState('0');
  const [formNotes, setFormNotes] = useState('');
  const [formApplyCardFee, setFormApplyCardFee] = useState(true);
  const [formBusy, setFormBusy] = useState(false);

  // Import Meta ID form
  const [importMetaId, setImportMetaId] = useState('');
  const [importClientName, setImportClientName] = useState('');
  const [importClientId, setImportClientId] = useState('');

  // Adjust limit form
  const [adjustMode, setAdjustMode] = useState<'delta' | 'absolute'>('delta');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [adjustApplyCardFee, setAdjustApplyCardFee] = useState(true);

  const handleChangeAutoSyncMinutes = (nextMinutes: number) => {
    setAutoSyncMinutes(nextMinutes);
    persistAdAccountAutoSyncMinutes(nextMinutes);
  };

  const handleSyncSingleMeta = async (account: AdAccount) => {
    setSyncingId(account.id);
    setBannerError(null);
    try {
      const res = await importMetaAccountApi(account.metaAccountId);
      const remote = res?.account;
      if (!remote) {
        throw new Error((res as any)?.message || (res as any)?.error || 'Meta access token is not configured on the backend server.');
      }
      await withFirestoreWriteTimeout(
        updateAdAccountDetails(account, {
          accountName: remote.accountName,
          status: remote.status,
          amountSpent: remote.amountSpent,
          outstandingBalance: remote.outstandingBalance,
          activeCampaignCount: remote.activeCampaignCount,
          spentToday: remote.spentToday,
          spentThisMonth: remote.spentThisMonth,
          monthlySpend: remote.monthlySpend,
          metaActualSpendCap: remote.metaActualSpendCap,
          ...(remote.metaActualSpendCap > 0 ? { spendingLimit: remote.metaActualSpendCap } : {}),
          sourceType: 'meta_api',
          syncTimestamp: true,
        })
      );
      setBannerSuccess(`Synced ${remote.accountName} from Meta Marketing API.`);
    } catch (err: any) {
      const msg = formatFirestoreActionError(err, 'Meta sync failed.');
      setBannerError(msg);
      if (!isFirestoreQuotaError(err)) {
        await withFirestoreWriteTimeout(
          recordNotification({
            type: 'sync_failed',
            title: 'API Synchronization Failed',
            message: `Failed to sync ${account.accountName}: ${msg}`,
            targetType: 'ad_account',
            targetId: account.id,
          }),
          5_000
        ).catch(() => {});
      }
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAllMeta = async () => {
    if (syncingId !== null) return;
    const metaAccounts = accounts.filter(
      (a) => a.sourceType === 'meta_api' || /^\d+$/.test(a.metaAccountId.replace(/^act_/, ''))
    );
    if (metaAccounts.length === 0) return;
    setSyncingId('ALL');
    setSyncProgress(`0/${metaAccounts.length}`);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const result = await syncSequentialMetaAdAccounts(metaAccounts, {
        skipUnchanged: true,
        onProgress: (done, total) => setSyncProgress(`${done}/${total}`),
      });
      setLastAdAccountAutoPullAt(Date.now());
      if (result.updated > 0 || result.unchanged > 0) {
        const parts: string[] = [];
        if (result.updated > 0) parts.push(`${result.updated} updated`);
        if (result.unchanged > 0) parts.push(`${result.unchanged} up to date`);
        setBannerSuccess(
          `Pulled spending limits & balances for ${result.total} Meta Ad Account(s) (${parts.join(', ')}).`
        );
      }
      if (result.failed.length > 0) {
        setBannerError(result.failed.slice(0, 2).join(' · '));
      }
    } finally {
      setSyncProgress(null);
      setSyncingId(null);
    }
  };

  const handleDiscoverAndImportAll = async () => {
    setSyncingId('DISCOVER');
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await syncAllMetaAccountsFromToken(allAccounts);
      if (res.totalFound === 0) {
        setBannerError('No matching selected Meta Ad Accounts were found for this access token.');
      } else {
        setBannerSuccess(
          `Synced ${res.totalFound} selected Meta Ad Account(s): ${res.importedCount} imported, ${res.updatedCount} updated${
            res.removedCount > 0 ? `, ${res.removedCount} other account(s) removed` : ''
          }.`
        );
      }
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to discover Meta Ad Accounts.'));
    } finally {
      setSyncingId(null);
    }
  };

  const handlePruneExtraAccounts = async () => {
    setSyncingId('PRUNE');
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const removed = await withFirestoreWriteTimeout(pruneNonTargetAdAccounts(allAccounts));
      setBannerSuccess(`Removed ${removed} unselected Ad Account(s). Only your 5 selected Ad Accounts remain.`);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to remove extra Ad Accounts.'));
    } finally {
      setSyncingId(null);
    }
  };

  const handleCreateManualAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formClientName.trim() || !formAccountName.trim() || !formMetaId.trim()) return;
    setFormBusy(true);
    setBannerError(null);
    try {
      const rawInitialLimit = Math.max(0, Number(formLimit || 0));
      const initialFeeCalc =
        rawInitialLimit > 0 && formApplyCardFee ? computeCardFeeDeduction(rawInitialLimit) : null;
      const finalInitialLimit = initialFeeCalc ? initialFeeCalc.net : rawInitialLimit;
      const initialFeeNote = initialFeeCalc
        ? `Card fee (1%): -$${initialFeeCalc.fee.toFixed(2)} on $${initialFeeCalc.gross.toFixed(2)} added (net $${initialFeeCalc.net.toFixed(2)})`
        : '';
      await createAdAccount({
        clientId: formClientId || undefined,
        clientName: formClientName,
        accountName: formAccountName,
        metaAccountId: formMetaId,
        spendingLimit: finalInitialLimit,
        amountSpent: Number(formSpent || 0),
        notes: [formNotes.trim(), initialFeeNote].filter(Boolean).join(' · '),
        sourceType: 'manual',
      });
      setFormClientName('');
      setFormClientId('');
      setFormAccountName('');
      setFormMetaId('');
      setFormLimit('500');
      setFormSpent('0');
      setFormNotes('');
      setFormApplyCardFee(true);
      setModal(null);
      setBannerSuccess(
        initialFeeCalc
          ? `Ad Account registered with ${formatCurrency(finalInitialLimit, 'USD')} limit (after 1% card fee -$${initialFeeCalc.fee.toFixed(2)}).`
          : 'Ad Account registered successfully.'
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to add ad account.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleImportMetaAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importMetaId.trim()) return;
    setFormBusy(true);
    setBannerError(null);
    try {
      const res = await importMetaAccountApi(importMetaId);
      const remote = res?.account;
      if (!remote) {
        throw new Error((res as any)?.message || (res as any)?.error || 'Meta access token is not configured on the backend server.');
      }
      const clientLabel = importClientName.trim() || remote.accountName;
      const incomingKey = normalizeMetaAccountId(remote.metaAccountId);
      const existingAcc = allAccounts.find(
        (a) => normalizeMetaAccountId(a.metaAccountId) === incomingKey
      );
      if (existingAcc) {
        await withFirestoreWriteTimeout(
          updateAdAccountDetails(existingAcc, {
            accountName: remote.accountName,
            ...(importClientName.trim() ? { clientName: importClientName.trim() } : {}),
            status: remote.status,
            amountSpent: remote.amountSpent,
            outstandingBalance: remote.outstandingBalance,
            activeCampaignCount: remote.activeCampaignCount,
            spentToday: remote.spentToday,
            spentThisMonth: remote.spentThisMonth,
            monthlySpend: remote.monthlySpend,
            metaActualSpendCap: remote.metaActualSpendCap,
            ...(remote.metaActualSpendCap > 0 ? { spendingLimit: remote.metaActualSpendCap } : {}),
            sourceType: 'meta_api',
            syncTimestamp: true,
          })
        );
        setBannerSuccess(`Updated existing Ad Account ${remote.accountName} (${remote.metaAccountId}) from Meta API.`);
      } else {
        await withFirestoreWriteTimeout(
          createAdAccount({
            clientId: importClientId || undefined,
            clientName: clientLabel,
            accountName: remote.accountName,
            metaAccountId: remote.metaAccountId,
            spendingLimit: remote.spendingLimit,
            amountSpent: remote.amountSpent,
            outstandingBalance: remote.outstandingBalance,
            activeCampaignCount: remote.activeCampaignCount,
            spentToday: remote.spentToday,
            spentThisMonth: remote.spentThisMonth,
            monthlySpend: remote.monthlySpend,
            status: remote.status,
            currency: remote.currency,
            metaActualSpendCap: remote.metaActualSpendCap,
            timezoneName: remote.timezoneName,
            sourceType: 'meta_api',
          })
        );
        setBannerSuccess(`Imported ${remote.accountName} (${remote.metaAccountId}) from Meta API.`);
      }
      setImportMetaId('');
      setImportClientName('');
      setImportClientId('');
      setModal(null);
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Unable to import Meta Ad Account.'));
    } finally {
      setFormBusy(false);
    }
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modal?.type !== 'adjust') return;
    const account = accounts.find((a) => a.id === modal.account.id) || modal.account;
    const action = modal.action;
    const rawVal = Number(adjustAmount);
    if (!Number.isFinite(rawVal) || rawVal <= 0) {
      setBannerError('Please enter a valid positive USD amount.');
      return;
    }

    const deltaUsd = Number(rawVal.toFixed(2));
    let nextLimit = Number(account.spendingLimit.toFixed(2));
    let feeCalc: { gross: number; fee: number; net: number } | null = null;
    if (action === 'Increase') {
      const grossAdded =
        adjustMode === 'delta'
          ? deltaUsd
          : deltaUsd > account.spendingLimit
            ? deltaUsd - account.spendingLimit
            : 0;
      if (grossAdded > 0 && adjustApplyCardFee) {
        feeCalc = computeCardFeeDeduction(grossAdded);
        nextLimit = Number((account.spendingLimit + feeCalc.net).toFixed(2));
      } else {
        nextLimit =
          adjustMode === 'delta' ? Number((account.spendingLimit + deltaUsd).toFixed(2)) : deltaUsd;
      }
    } else if (action === 'Decrease') {
      nextLimit = adjustMode === 'delta' ? Number((account.spendingLimit - deltaUsd).toFixed(2)) : deltaUsd;
    } else if (action === 'Pull Back') {
      nextLimit = Number(Math.max(account.amountSpent, account.spendingLimit - deltaUsd).toFixed(2));
    }

    if (nextLimit < 0) {
      setBannerError('Spending limit cannot be negative.');
      return;
    }
    if (action === 'Decrease' && nextLimit >= account.spendingLimit) {
      setBannerError('Decreased limit must be lower than the current spending limit.');
      return;
    }
    if (action === 'Increase' && nextLimit <= account.spendingLimit) {
      setBannerError('Increased limit must be higher than the current spending limit.');
      return;
    }
    if (nextLimit < account.amountSpent) {
      setBannerError(
        `Cannot set spending limit (${formatCurrency(nextLimit, 'USD')}) below already spent amount (${formatCurrency(account.amountSpent, 'USD')}).`
      );
      return;
    }

    setFormBusy(true);
    setBannerError(null);
    try {
      let syncMode: 'meta_api' | 'internal_allocation' = 'internal_allocation';
      const feeNote = feeCalc
        ? `Card fee (1%): -$${feeCalc.fee.toFixed(2)} on $${feeCalc.gross.toFixed(2)} added (net +$${feeCalc.net.toFixed(2)})`
        : '';
      let extraNote = [adjustNotes.trim(), feeNote].filter(Boolean).join(' · ');
      let finalNewLimit = nextLimit;

      if (account.sourceType === 'meta_api') {
        const metaRes = await updateMetaSpendCapApi(account.metaAccountId, nextLimit, account.currency || 'USD');
        syncMode = metaRes.mode;
        if (metaRes.metaSynced && typeof metaRes.confirmedSpendCap === 'number' && metaRes.confirmedSpendCap > 0) {
          finalNewLimit = Number(metaRes.confirmedSpendCap.toFixed(2));
        }
        if (!metaRes.metaSynced && metaRes.metaError) {
          extraNote = extraNote ? `${extraNote} (${metaRes.metaError})` : metaRes.metaError;
        }
      }

      await adjustAdAccountLimit({
        account,
        newLimit: finalNewLimit,
        updateType: action,
        syncMode,
        notes: extraNote,
      });

      setAdjustAmount('');
      setAdjustNotes('');
      setAdjustApplyCardFee(true);
      setModal(null);
      setBannerSuccess(
        `${action} applied to ${account.accountName} (${account.metaAccountId}): ${formatCurrency(account.spendingLimit, 'USD')} -> ${formatCurrency(finalNewLimit, 'USD')}${feeCalc ? ` (after 1% card fee -$${feeCalc.fee.toFixed(2)})` : ''}.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update spending limit.');
    } finally {
      setFormBusy(false);
    }
  };

  const handleToggleDesignated = async (account: AdAccount) => {
    try {
      await updateAdAccountDetails(account, {
        isDesignatedCampaignAccount: !account.isDesignatedCampaignAccount,
      });
      await recordActivityLog({
        action: 'Designated Campaign Account Updated',
        targetType: 'ad_account',
        targetId: account.id,
        targetName: account.accountName,
        details: `${!account.isDesignatedCampaignAccount ? 'Set' : 'Unset'} as designated Campaign Service Ad Account`,
      });
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to update designated account.');
    }
  };

  const handleMoveToPersonal = async (account: AdAccount) => {
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await withFirestoreWriteTimeout(
        updateAdAccountDetails(account, { isPersonalClient: true }),
        12000
      );
      recordActivityLog({
        action: 'Moved Ad Account to Personal Client',
        targetType: 'ad_account',
        targetId: account.id,
        targetName: account.accountName,
        details: `${account.accountName} (${account.metaAccountId}) moved to Personal Client and excluded from Profit & Rates`,
      }).catch(() => {});
      setBannerSuccess(
        `Moved "${account.accountName}" to Personal Client (excluded from agency totals & Profit & Rates).`
      );
    } catch (err: any) {
      setBannerError(formatFirestoreActionError(err, 'Failed to move account to Personal Client.'));
    }
  };

  const exportHistoryCsv = (account: AdAccount, rows: SpendingHistory[]) => {
    const header = ['Date', 'Time', 'Previous Limit', 'Updated Limit', 'Change', 'Type', 'Sync Mode', 'Admin', 'Notes'];
    const lines = rows.map((r) => [
      formatDateShort(r.createdAt),
      formatTimeExact(r.createdAt),
      r.previousLimit.toFixed(2),
      r.newLimit.toFixed(2),
      `${r.deltaAmount >= 0 ? '+' : '-'}${Math.abs(r.deltaAmount).toFixed(2)}`,
      r.updateType,
      r.syncMode,
      r.adminEmail,
      `"${(r.notes || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [header.join(','), ...lines.map((l) => l.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${account.accountName.replace(/\s+/g, '_')}_spending_history.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Dedicated History View for a selected Ad Account
  if (historyAccountId) {
    const account = accounts.find((a) => a.id === historyAccountId);
    const accountHistory = history.filter((h) => h.accountId === historyAccountId);

    if (!account) {
      setHistoryAccountId(null);
      return null;
    }

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setHistoryAccountId(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Ad Accounts
            </button>
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                {account.accountName} — Spending Limit History
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Client: {account.clientName} · Meta ID: <span className="font-mono">{account.metaAccountId}</span> · Immutable Audit Log
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => exportHistoryCsv(account, accountHistory)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Current Spending Limit</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(account.spendingLimit)}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Lifetime Amount Spent</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {formatCurrency(account.amountSpent)}
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xs">
            <div className="text-xs text-slate-500 dark:text-slate-400">Remaining Spending Limit</div>
            <div className="mt-1 text-2xl font-bold text-blue-700 dark:text-blue-400 tabular-nums">
              {formatCurrency(account.remainingLimit)}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
          {accountHistory.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No spending limit events logged for this account yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {accountHistory.map((row) => (
                <div
                  key={row.id}
                  className="p-4 sm:px-5 sm:py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {row.updateType}
                      </span>
                      <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                        {formatDateShort(row.createdAt)} · {formatTimeExact(row.createdAt)}
                      </span>
                    </div>
                    <span
                      className={`text-sm font-bold font-mono tabular-nums ${
                        row.deltaAmount >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {row.deltaAmount >= 0 ? '+' : '-'}
                      {formatCurrency(Math.abs(row.deltaAmount))}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">Previous Limit</div>
                      <div className="mt-0.5 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatCurrency(row.previousLimit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">Updated Limit</div>
                      <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(row.newLimit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">Mode</div>
                      <div className="mt-0.5 text-slate-600 dark:text-slate-300 truncate">
                        {row.syncMode === 'meta_api' ? 'Official Meta API' : 'Internal Allocation'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-400">Admin</div>
                      <div className="mt-0.5 text-slate-600 dark:text-slate-300 truncate">
                        {row.adminEmail}
                      </div>
                    </div>
                  </div>

                  {row.notes && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                      Note: {row.notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const q = searchQuery.trim().toLowerCase();
  const filtered = accounts.filter((a) => {
    const matchStatus = statusFilter === 'All' || a.status === statusFilter;
    const matchQ =
      !q ||
      a.clientName.toLowerCase().includes(q) ||
      a.accountName.toLowerCase().includes(q) ||
      a.metaAccountId.toLowerCase().includes(q);
    return matchStatus && matchQ;
  });

  return (
    <div className="space-y-6">
      {/* Header & Clean Action Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 dark:text-white tracking-tight">
            Ad accounts
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Manage your client ad accounts, budgets, pullbacks, and shareable reports.
          </p>
        </div>

        {canManageAccounts && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={autoSyncMinutes}
              onChange={(e) => handleChangeAutoSyncMinutes(Number(e.target.value))}
              aria-label="Auto sync schedule"
              className="rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 focus:border-[#1668C4] focus:outline-none"
            >
              <option value={60}>Auto pull: 1h</option>
              <option value={15}>Auto pull: 15m</option>
              <option value={0}>Auto pull: Off</option>
            </select>

            <button
              type="button"
              onClick={handleSyncAllMeta}
              disabled={syncingId !== null}
              title="Pull latest spending limits, balances & spend for listed Meta Ad Accounts (sequentially)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingId === 'ALL' ? 'animate-spin' : ''}`} />
              {syncingId === 'ALL' ? `Pulling ${syncProgress || ''}…` : 'Pull All Limits'}
            </button>

            <button
              type="button"
              onClick={handleDiscoverAndImportAll}
              disabled={syncingId !== null}
              title="Discover and import missing target Meta Ad Accounts from token"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap transition-colors"
            >
              <Download className={`h-3.5 w-3.5 ${syncingId === 'DISCOVER' ? 'animate-bounce' : ''}`} />
              {syncingId === 'DISCOVER' ? 'Discovering…' : 'Discover New'}
            </button>

            <button
              type="button"
              onClick={() => {
                setBannerError(null);
                setModal({ type: 'import' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap transition-colors"
            >
              <UploadCloud className="h-3.5 w-3.5 text-[#1668C4] dark:text-blue-400" />
              Import ID
            </button>

            <button
              type="button"
              onClick={() => {
                setBannerError(null);
                setModal({ type: 'add' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] px-3.5 py-2 text-xs font-semibold text-white shadow-xs whitespace-nowrap transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Add account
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
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span>{bannerSuccess}</span>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {extraAccounts.length > 0 && canManageAccounts && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
          <span>
            {extraAccounts.length} duplicate Ad Account record(s) found and hidden automatically.
          </span>
          <button
            type="button"
            disabled={syncingId === 'PRUNE'}
            onClick={handlePruneExtraAccounts}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {syncingId === 'PRUNE' ? 'Removing…' : `Remove ${extraAccounts.length} Duplicate(s)`}
          </button>
        </div>
      )}

      {/* Portfolio Spending Limit & Remaining Summary */}
      {(() => {
        const totalSpendingLimit = accounts.reduce((sum, a) => sum + a.spendingLimit, 0);
        const totalAmountSpent = accounts.reduce((sum, a) => sum + a.amountSpent, 0);
        const totalRemainingSpending = accounts.reduce((sum, a) => sum + Math.max(0, a.remainingLimit), 0);
        const totalOutstandingBalance = accounts.reduce((sum, a) => sum + Number(a.outstandingBalance || 0), 0);
        const totalActiveCampaigns = accounts.reduce((sum, a) => sum + Number(a.activeCampaignCount || 0), 0);
        const totalSpentToday = accounts.reduce((sum, a) => sum + (a.spentToday || 0), 0);
        const totalSpentThisMonth = accounts.reduce((sum, a) => sum + (a.spentThisMonth || 0), 0);
        const remainingPct =
          totalSpendingLimit > 0 ? Math.max(0, Math.round((totalRemainingSpending / totalSpendingLimit) * 100)) : 0;

        return (
          <section className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
            <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                  Lifetime spent
                </span>
                <span className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display truncate">
                {formatCurrency(totalAmountSpent)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                Month {formatCurrency(totalSpentThisMonth)} · Today {formatCurrency(totalSpentToday)}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Budget left (Baki)
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-500/15 text-[#1668C4] dark:text-blue-400">
                  <Wallet className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-bold text-[#1668C4] dark:text-blue-400 tabular-nums font-display">
                {formatCurrency(totalRemainingSpending)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {remainingPct}% left of {formatCurrency(totalSpendingLimit)} cap
              </div>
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
              <div className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
                {formatNumber(totalActiveCampaigns)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Across {accounts.length} ad account{accounts.length === 1 ? '' : 's'}
              </div>
            </div>

            {isAdmin ? (
              <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Billing balance
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                    <CreditCard className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
                  {formatCurrency(totalOutstandingBalance)}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Admin-only Meta due
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 surface-card">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Total spending limit
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                    <CreditCard className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-white tabular-nums font-display">
                  {formatCurrency(totalSpendingLimit)}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {accounts.length} account{accounts.length === 1 ? '' : 's'}
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* Segmented Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-[#111a2e] p-1 max-w-full">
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
          Showing {filtered.length} of {accounts.length} ad account{accounts.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Horizontal Ad Account Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">No Ad Accounts Found</h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Add a client Ad Account manually or import live account limits and spend directly via the Meta Marketing API.
          </p>
          {canManageAccounts && (
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={handleDiscoverAndImportAll}
                disabled={syncingId === 'DISCOVER'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {syncingId === 'DISCOVER' ? 'Pulling All…' : 'Pull All from Meta Token'}
              </button>
              <button
                type="button"
                onClick={() => setModal({ type: 'import' })}
                className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-4 py-2 text-sm font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/70"
              >
                Import via Meta ID
              </button>
              <button
                type="button"
                onClick={() => setModal({ type: 'add' })}
                className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Add Ad Account
              </button>
            </div>
          )}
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
            const runningCount = Number(acc.activeCampaignCount ?? 0);

            return (
              <article
                key={acc.id}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] surface-card hover:border-blue-200 dark:hover:border-blue-800/80 transition-colors overflow-visible"
              >
                <div className="grid grid-cols-1 md:grid-cols-[204px_1fr_144px] xl:grid-cols-[224px_1fr_152px]">
                  {/* Zone 1: Left Budget Panel */}
                  <div className="flex flex-col justify-between bg-slate-50/85 dark:bg-slate-800/35 rounded-t-2xl md:rounded-l-2xl md:rounded-tr-none border-b md:border-b-0 md:border-r border-slate-200/75 dark:border-slate-800">
                    <div className="p-5 space-y-2">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Left to spend
                      </p>
                      <p
                        className={`text-2xl font-bold tabular-nums font-display tracking-tight ${
                          acc.remainingLimit <= 0.01
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-[#1668C4] dark:text-blue-400'
                        }`}
                      >
                        {formatCurrency(Math.max(0, acc.remainingLimit), acc.currency)}
                      </p>
                      <div className="space-y-1 pt-1">
                        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              pct >= 90 ? 'bg-amber-500' : 'bg-[#1668C4] dark:bg-blue-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {pct}% used · Cap {formatCurrency(acc.spendingLimit, acc.currency)}
                        </p>
                      </div>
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
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                            {acc.accountName}
                          </h3>
                          {acc.isDesignatedCampaignAccount && (
                            <Star
                              className="h-3.5 w-3.5 text-amber-500 fill-amber-400 shrink-0"
                              aria-label="Designated Campaign Account"
                            />
                          )}
                        </div>
                        <p className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                          {acc.metaAccountId} ·{' '}
                          {acc.sourceType === 'meta_api' ? 'Meta API' : 'Internal'}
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
                    <div
                      className={`grid grid-cols-2 ${
                        isAdmin ? 'sm:grid-cols-4' : 'sm:grid-cols-3'
                      } gap-4`}
                    >
                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Lifetime spent
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                          {formatCurrency(acc.amountSpent, acc.currency)}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          Month {formatCurrency(acc.spentThisMonth || 0, acc.currency)} · Today{' '}
                          {formatCurrency(acc.spentToday || 0, acc.currency)}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Campaigns
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {runningCount > 0 ? `${formatNumber(runningCount)} running` : '0 running'}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Budget edits
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                          {acc.budgetEditsCount} edit{acc.budgetEditsCount === 1 ? '' : 's'}
                        </p>
                      </div>

                      {isAdmin && (
                        <div>
                          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Billing due
                          </p>
                          <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white tabular-nums font-mono">
                            {formatCurrency(acc.outstandingBalance ?? 0, acc.currency)}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Bottom Utility Row: Quiet Quick Links + Sync Timestamp + Overflow Menu */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setModal({ type: 'campaigns', account: acc })}
                          title="View live Meta campaigns, Hook Rate, Hold Rate, CTR & ROAS (0 Firestore writes)"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#1668C4] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 transition-colors whitespace-nowrap"
                        >
                          <BarChart2 className="h-3.5 w-3.5" />
                          Campaigns
                        </button>

                        {canShareLinks && (
                          <button
                            type="button"
                            onClick={() => setModal({ type: 'share', account: acc })}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            <Link2 className="h-3.5 w-3.5 text-slate-400" />
                            Share{accountShareCount > 0 ? ` (${accountShareCount})` : ''}
                          </button>
                        )}

                        {canManageAccounts && (
                          <button
                            type="button"
                            onClick={() => handleSyncSingleMeta(acc)}
                            disabled={syncingId !== null}
                            title="Pull latest spending limit & balance for this Ad Account"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`h-3 w-3 text-slate-400 ${
                                syncingId === acc.id ? 'animate-spin' : ''
                              }`}
                            />
                            {syncingId === acc.id ? 'Pulling…' : 'Pull Limit'}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {acc.status === 'In Review' ? (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Meta is reviewing this account
                          </span>
                        ) : acc.lastSyncedAt ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Clock className="h-3 w-3" />
                            Synced {formatDateTime(acc.lastSyncedAt)}
                          </span>
                        ) : (
                          <span>Updated {formatDateShort(acc.updatedAt)}</span>
                        )}

                        {canManageAccounts && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuId(menuOpen ? null : acc.id);
                              }}
                              aria-label="More account actions"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>

                            {menuOpen && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 bottom-full mb-1.5 z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setAdjustMode('delta');
                                    setAdjustAmount('');
                                    setAdjustNotes('');
                                    setModal({ type: 'adjust', account: acc, action: 'Decrease' });
                                  }}
                                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <ArrowDownRight className="h-3.5 w-3.5 text-slate-400" />
                                  Decrease limit
                                </button>

                                <div className="px-2.5 py-1.5">
                                  <label className="block text-[10px] font-medium text-slate-400 mb-1">
                                    Status
                                  </label>
                                  <select
                                    value={acc.status}
                                    onChange={(e) => {
                                      setOpenMenuId(null);
                                      void updateAdAccountStatus(
                                        acc,
                                        e.target.value as AccountStatus
                                      );
                                    }}
                                    aria-label="Account status"
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200"
                                  >
                                    <option value="Active">Active</option>
                                    <option value="In Review">In Review</option>
                                    <option value="Disabled">Disabled</option>
                                  </select>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    void handleToggleDesignated(acc);
                                  }}
                                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${
                                      acc.isDesignatedCampaignAccount
                                        ? 'text-amber-500 fill-amber-400'
                                        : 'text-slate-400'
                                    }`}
                                  />
                                  {acc.isDesignatedCampaignAccount
                                    ? 'Unset campaign account'
                                    : 'Set as campaign account'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    void handleMoveToPersonal(acc);
                                  }}
                                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                                  Move to Personal client
                                </button>

                                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setDeleteTarget(acc);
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
                  </div>

                  {/* Zone 3: Right Stacked Primary Action Column */}
                  <div className="grid grid-cols-3 md:grid-cols-1 border-t md:border-t-0 md:border-l border-slate-200/75 dark:border-slate-800 divide-x md:divide-x-0 md:divide-y divide-slate-200/75 dark:divide-slate-800 rounded-b-2xl md:rounded-r-2xl md:rounded-bl-none overflow-hidden">
                    {canManageAccounts ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustMode('delta');
                            setAdjustAmount('');
                            setAdjustNotes('');
                            setModal({ type: 'adjust', account: acc, action: 'Increase' });
                          }}
                          className="flex items-center justify-center gap-1 bg-[#1668C4] hover:bg-[#1256a3] px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-semibold text-white transition-colors min-w-0 truncate"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Allocate</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setAdjustMode('delta');
                            setAdjustAmount('');
                            setAdjustNotes('');
                            setModal({ type: 'adjust', account: acc, action: 'Pull Back' });
                          }}
                          className="flex items-center justify-center gap-1 bg-slate-50/70 dark:bg-slate-800/35 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors min-w-0 truncate"
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                          <span className="truncate">Pull back</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setModal({ type: 'campaigns', account: acc })}
                        className="col-span-2 md:col-span-1 flex items-center justify-center gap-1 bg-[#1668C4] hover:bg-[#1256a3] px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-semibold text-white transition-colors min-w-0 truncate"
                      >
                        <BarChart2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Campaigns</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setHistoryAccountId(acc.id)}
                      className="flex items-center justify-center gap-1 bg-slate-50/70 dark:bg-slate-800/35 hover:bg-slate-100 dark:hover:bg-slate-800 px-2 sm:px-3 py-3 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors min-w-0 truncate"
                    >
                      <History className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span className="truncate">History</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Confirm Delete Modal (iFrame-safe) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Remove Ad Account?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Remove <strong className="text-slate-900 dark:text-white">{deleteTarget.accountName}</strong>{' '}
              ({deleteTarget.metaAccountId}) from your portal? This does not affect anything inside Meta
              Ads Manager.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  setBannerError(null);
                  try {
                    await withFirestoreWriteTimeout(deleteAdAccount(deleteTarget), 12000);
                    setBannerSuccess(`Removed "${deleteTarget.accountName}".`);
                    setDeleteTarget(null);
                  } catch (err: any) {
                    setBannerError(formatFirestoreActionError(err, 'Failed to remove ad account.'));
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Removing…' : 'Remove account'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Ad Account */}
      {modal?.type === 'add' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleCreateManualAccount}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add New Ad Account</h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {clients.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Select Existing Client (Optional)
                </label>
                <select
                  value={formClientId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setFormClientId(id);
                    const found = clients.find((c) => c.id === id);
                    if (found) setFormClientName(found.name);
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
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Name *</label>
              <input
                required
                type="text"
                value={formClientName}
                onChange={(e) => setFormClientName(e.target.value)}
                placeholder="e.g. Style Bazar"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Ad Account Name *</label>
                <input
                  required
                  type="text"
                  value={formAccountName}
                  onChange={(e) => setFormAccountName(e.target.value)}
                  placeholder="e.g. EM_Century Centre"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Meta Ad Account ID *</label>
                <input
                  required
                  type="text"
                  value={formMetaId}
                  onChange={(e) => setFormMetaId(e.target.value)}
                  placeholder="e.g. act_1093847561"
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Initial Spending Limit (USD) *
                </label>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={formLimit}
                  onChange={(e) => setFormLimit(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Current Amount Spent (USD)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formSpent}
                  onChange={(e) => setFormSpent(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
            </div>

            {(() => {
              const rawInit = Number(formLimit || 0);
              const initFee = rawInit > 0 && formApplyCardFee ? computeCardFeeDeduction(rawInit) : null;
              return (
                <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/30 p-3 space-y-1.5 text-xs">
                  <label className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={formApplyCardFee}
                      onChange={(e) => setFormApplyCardFee(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                    />
                    <span>Deduct 1% card fee ($1 per $100 added)</span>
                  </label>
                  {initFee && (
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
                      <span>Added: {formatCurrency(initFee.gross, 'USD')}</span>
                      <span>Fee (1%): −{formatCurrency(initFee.fee, 'USD')}</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        Net Limit: {formatCurrency(initFee.net, 'USD')}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Account Notes</label>
              <textarea
                rows={2}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Billing cycle, internal allocation notes…"
                className={inputCls}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formBusy}
                className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {formBusy ? 'Saving…' : 'Save Ad Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Ad Account ID Import (Meta API) */}
      {modal?.type === 'import' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleImportMetaAccount}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Ad Account ID Import</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Retrieve live account details via official Meta Marketing API
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Meta Ad Account ID *</label>
              <input
                required
                type="text"
                value={importMetaId}
                onChange={(e) => setImportMetaId(e.target.value)}
                placeholder="e.g. act_123456789012345 or 123456789012345"
                className={`${inputCls} font-mono`}
              />
            </div>

            {clients.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Assign Client (Optional)
                </label>
                <select
                  value={importClientId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setImportClientId(id);
                    const found = clients.find((c) => c.id === id);
                    if (found) setImportClientName(found.name);
                  }}
                  className={inputCls}
                >
                  <option value="">Use custom client label</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Client Label</label>
              <input
                type="text"
                value={importClientName}
                onChange={(e) => setImportClientName(e.target.value)}
                placeholder="Defaults to Meta Account Name if left blank"
                className={inputCls}
              />
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Retrieves Account Name, ID, Status, Currency, Spend Cap, Lifetime Spend, Today &amp; Monthly Spend using your server-side <code className="font-mono">META_ACCESS_TOKEN</code>.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModal(null)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formBusy}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <UploadCloud className="h-4 w-4" />
                {formBusy ? 'Importing…' : 'Import Data'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Increase / Decrease / Pull Back */}
      {modal?.type === 'adjust' &&
        (() => {
          const targetAcc = accounts.find((a) => a.id === modal.account.id) || modal.account;
          const parsedVal = Number(adjustAmount);
          const hasValidVal = Number.isFinite(parsedVal) && parsedVal > 0;
          const deltaPreview = hasValidVal ? Number(parsedVal.toFixed(2)) : 0;
          let previewLimit = targetAcc.spendingLimit;
          let previewFeeCalc: { gross: number; fee: number; net: number } | null = null;
          if (hasValidVal) {
            if (modal.action === 'Increase') {
              const grossAdded =
                adjustMode === 'delta'
                  ? deltaPreview
                  : deltaPreview > targetAcc.spendingLimit
                    ? deltaPreview - targetAcc.spendingLimit
                    : 0;
              if (grossAdded > 0 && adjustApplyCardFee) {
                previewFeeCalc = computeCardFeeDeduction(grossAdded);
                previewLimit = targetAcc.spendingLimit + previewFeeCalc.net;
              } else {
                previewLimit = adjustMode === 'delta' ? targetAcc.spendingLimit + deltaPreview : deltaPreview;
              }
            } else if (modal.action === 'Decrease') {
              previewLimit = adjustMode === 'delta' ? targetAcc.spendingLimit - deltaPreview : deltaPreview;
            } else {
              previewLimit = Math.max(targetAcc.amountSpent, targetAcc.spendingLimit - deltaPreview);
            }
          }
          previewLimit = Math.max(0, Number(previewLimit.toFixed(2)));
          const previewRemaining = Number((previewLimit - targetAcc.amountSpent).toFixed(2));
          const previewDelta = Number((previewLimit - targetAcc.spendingLimit).toFixed(2));

          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
              <form
                onSubmit={handleSubmitAdjustment}
                className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                      {modal.action === 'Pull Back' ? 'Pull Back Budget' : `${modal.action} Spending Limit`}
                    </h3>
                    <p className="text-xs font-semibold text-blue-700 dark:text-blue-400 mt-0.5">
                      {targetAcc.accountName} · <span className="font-mono">{targetAcc.metaAccountId}</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Updates ONLY this single Ad Account in USD ($)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModal(null)}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3.5 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Current Limit</div>
                    <div className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(targetAcc.spendingLimit, 'USD')}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Spent</div>
                    <div className="mt-0.5 font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                      {formatCurrency(targetAcc.amountSpent, 'USD')}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Remaining</div>
                    <div className="mt-0.5 font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                      {formatCurrency(targetAcc.remainingLimit, 'USD')}
                    </div>
                  </div>
                </div>

                {modal.action !== 'Pull Back' && (
                  <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                    <button
                      type="button"
                      onClick={() => setAdjustMode('delta')}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                        adjustMode === 'delta'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {modal.action} By USD ($)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustMode('absolute')}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                        adjustMode === 'absolute'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Set New Total (USD)
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {modal.action === 'Pull Back'
                      ? 'Amount to Pull Back (USD $)'
                      : adjustMode === 'delta'
                        ? 'Amount to Add / Subtract (USD $)'
                        : 'New Total Spending Limit (USD $)'}
                  </label>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    max={modal.action === 'Pull Back' ? Math.max(0.01, targetAcc.remainingLimit) : undefined}
                    value={adjustAmount}
                    onChange={(e) => setAdjustAmount(e.target.value)}
                    placeholder="e.g. 50"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>

                {modal.action === 'Increase' && (
                  <label className="flex items-center gap-2 rounded-xl border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={adjustApplyCardFee}
                      onChange={(e) => setAdjustApplyCardFee(e.target.checked)}
                      className="h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                    />
                    <span>
                      Deduct 1% card fee (<strong>$1 per $100 added</strong>)
                    </span>
                  </label>
                )}

                {hasValidVal && (
                  <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs space-y-1">
                    {previewFeeCalc && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/70 dark:border-blue-800/60 pb-1.5 font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
                        <span>Gross: {formatCurrency(previewFeeCalc.gross, 'USD')}</span>
                        <span>Card Fee (1%): −{formatCurrency(previewFeeCalc.fee, 'USD')}</span>
                        <span className="font-bold text-emerald-700 dark:text-emerald-400">
                          Net: +{formatCurrency(previewFeeCalc.net, 'USD')}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>Calculation (USD):</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatCurrency(targetAcc.spendingLimit, 'USD')}{' '}
                        {previewDelta >= 0 ? `+ ${formatCurrency(previewDelta, 'USD')}` : `- ${formatCurrency(Math.abs(previewDelta), 'USD')}`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-bold text-slate-900 dark:text-white">
                      <span>New Total Limit:</span>
                      <span className="font-mono tabular-nums text-blue-700 dark:text-blue-400">
                        {formatCurrency(previewLimit, 'USD')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                      <span>New Remaining:</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {formatCurrency(previewRemaining, 'USD')}
                      </span>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Reason / Audit Note</label>
                  <input
                    type="text"
                    value={adjustNotes}
                    onChange={(e) => setAdjustNotes(e.target.value)}
                    placeholder="Optional note recorded in permanent history"
                    className={inputCls}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModal(null)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={formBusy}
                    className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {formBusy ? 'Updating…' : `Confirm ${modal.action}`}
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {/* Modal: Live Ad Account Campaigns (0 Firestore writes) */}
      {modal?.type === 'campaigns' && (
        <AccountCampaignsModal account={modal.account} onClose={() => setModal(null)} />
      )}

      {/* Modal: Share Link Manager */}
      <ShareLinkModal
        open={modal?.type === 'share'}
        onClose={() => setModal(null)}
        linkType="ad_account"
        targetId={modal?.type === 'share' ? modal.account.id : ''}
        targetName={modal?.type === 'share' ? modal.account.accountName : ''}
        clientName={modal?.type === 'share' ? modal.account.clientName : ''}
        existingLinks={sharedLinks}
      />
    </div>
  );
};
