import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Download,
  FileImage,
  Inbox,
  Megaphone,
  MessageSquare,
  Trash2,
  Volume2,
  VolumeX,
  Wallet,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { formatDateTime } from '../lib/format';
import {
  type BrowserNotificationState,
  playRequestAlertSound,
  requestBrowserNotificationPermission,
} from '../lib/requestAlerts';
import {
  deleteClientRequest,
  fetchClientRequestProof,
  formatFirestoreActionError,
  updateClientRequestStatus,
} from '../services/firestoreService';
import type { ClientRequest, ClientRequestProof, ClientRequestStatus } from '../types';
import type { AdminSection } from './AdminDashboard';

interface ClientRequestsViewProps {
  requests: ClientRequest[];
  searchQuery: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  reminderEnabled?: boolean;
  onToggleReminder?: () => void;
  notifPermission: BrowserNotificationState;
  onNotifPermissionChange: (state: BrowserNotificationState) => void;
  onNavigate: (section: AdminSection, opts?: { accountId?: string; pageId?: string }) => void;
}

type FilterTab = 'all' | 'pending' | 'campaign_request' | 'topup_request' | 'completed';

const STATUS_STYLE: Record<ClientRequestStatus, string> = {
  Pending: 'text-amber-700 dark:text-amber-300',
  'In Progress': 'text-[#1668C4] dark:text-sky-300',
  Approved: 'text-emerald-700 dark:text-emerald-400',
  Completed: 'text-emerald-700 dark:text-emerald-400',
  Rejected: 'text-red-600 dark:text-red-400',
};

const STATUS_DOT: Record<ClientRequestStatus, string> = {
  Pending: 'bg-amber-500',
  'In Progress': 'bg-[#1668C4] dark:bg-sky-400',
  Approved: 'bg-emerald-500',
  Completed: 'bg-emerald-600',
  Rejected: 'bg-red-500',
};

function formatRequestAmount(req: ClientRequest): string | null {
  if (typeof req.requestedAmount !== 'number' || !Number.isFinite(req.requestedAmount)) return null;
  const symbol = req.amountCurrency === 'USD' ? '$' : '৳';
  return `${symbol}${req.requestedAmount.toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`;
}

export const ClientRequestsView: React.FC<ClientRequestsViewProps> = ({
  requests,
  searchQuery,
  soundEnabled,
  onToggleSound,
  reminderEnabled = true,
  onToggleReminder,
  notifPermission,
  onNotifPermissionChange,
  onNavigate,
}) => {
  const { can } = useAuth();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // On-demand proof cache so clicking View Proof a second time costs 0 Firestore reads
  const [proofCache, setProofCache] = useState<Record<string, ClientRequestProof>>({});
  const [viewingProofReq, setViewingProofReq] = useState<ClientRequest | null>(null);
  const [loadingProof, setLoadingProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  // Optional inline admin note drafting
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');

  // iFrame-safe delete confirmation modal
  const [confirmDeleteReq, setConfirmDeleteReq] = useState<ClientRequest | null>(null);

  useEffect(() => {
    if (!viewingProofReq && !confirmDeleteReq) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setViewingProofReq(null);
        setConfirmDeleteReq(null);
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingProofReq, confirmDeleteReq]);

  const canManageReq = (req: ClientRequest): boolean => {
    if (can('manageUsers')) return true;
    if (req.requestType === 'topup_request') return can('manageAdAccounts');
    return can('manageCampaigns');
  };

  const counts = useMemo(() => {
    let pending = 0;
    let campaign = 0;
    let topup = 0;
    let completed = 0;
    for (const r of requests) {
      if (r.status === 'Pending' || r.status === 'In Progress') pending += 1;
      if (r.requestType === 'campaign_request') campaign += 1;
      if (r.requestType === 'topup_request') topup += 1;
      if (r.status === 'Completed' || r.status === 'Approved') completed += 1;
    }
    return { all: requests.length, pending, campaign, topup, completed };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (filter === 'pending' && r.status !== 'Pending' && r.status !== 'In Progress') return false;
      if (filter === 'campaign_request' && r.requestType !== 'campaign_request') return false;
      if (filter === 'topup_request' && r.requestType !== 'topup_request') return false;
      if (filter === 'completed' && r.status !== 'Completed' && r.status !== 'Approved') return false;
      if (q) {
        const hay = [
          r.targetName,
          r.clientName || '',
          r.selectedPageName || '',
          r.metaAccountId || '',
          r.note || '',
          r.transactionRef || '',
          r.paymentMethod || '',
          r.adminNote || '',
          r.id,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, filter, searchQuery]);

  const handleOpenProof = async (req: ClientRequest) => {
    setViewingProofReq(req);
    setProofError(null);
    setZoomed(false);
    if (proofCache[req.id]) return;

    setLoadingProof(true);
    try {
      const proof = await fetchClientRequestProof(req.id);
      if (!proof || !proof.imageDataUrl) {
        setProofError('পেমেন্ট প্রুফ ইমেজটি খুঁজে পাওয়া যায়নি (সম্ভবত মুছে ফেলা হয়েছে)।');
      } else {
        setProofCache((prev) => ({ ...prev, [req.id]: proof }));
      }
    } catch (err) {
      setProofError(formatFirestoreActionError(err, 'পেমেন্ট প্রুফ লোড করা যায়নি।'));
    } finally {
      setLoadingProof(false);
    }
  };

  const handleStatusChange = async (
    req: ClientRequest,
    status: ClientRequestStatus,
    noteOverride?: string
  ) => {
    setBusyId(req.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await updateClientRequestStatus(req, {
        status,
        adminNote: noteOverride !== undefined ? noteOverride : req.adminNote,
      });
      setBannerSuccess(`"${req.targetName}" রিকোয়েস্ট ${status} হিসেবে আপডেট হয়েছে।`);
      if (editingNoteId === req.id) setEditingNoteId(null);
    } catch (err) {
      setBannerError(formatFirestoreActionError(err, 'স্ট্যাটাস আপডেট করা যায়নি।'));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteReq) return;
    const target = confirmDeleteReq;
    setBusyId(target.id);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      await deleteClientRequest(target);
      setProofCache((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      setConfirmDeleteReq(null);
      setBannerSuccess(`"${target.targetName}" রিকোয়েস্ট ডিলিট করা হয়েছে।`);
    } catch (err) {
      setBannerError(formatFirestoreActionError(err, 'রিকোয়েস্ট ডিলিট করা যায়নি।'));
    } finally {
      setBusyId(null);
    }
  };

  const handleEnableBrowserAlerts = async () => {
    const result = await requestBrowserNotificationPermission();
    onNotifPermissionChange(result);
    if (result === 'granted') {
      void playRequestAlertSound(true);
      setBannerSuccess('PC / Mobile নোটিফিকেশন চালু হয়েছে! নতুন রিকোয়েস্ট এলে সাউন্ডসহ অ্যালার্ট আসবে।');
    } else if (result === 'denied') {
      setBannerError(
        'ব্রাউজার নোটিফিকেশন ব্লক করা আছে। অ্যাড্রেস বারের লক/সাইট সেটিংস থেকে Notifications Allow করুন।'
      );
    }
  };

  const handleTestSound = async () => {
    const ok = await playRequestAlertSound(true);
    if (!ok) {
      setBannerError('এই ডিভাইসে অডিও প্লে করা যায়নি। ভলিউম বা ব্রাউজার সাউন্ড সেটিংস চেক করুন।');
    }
  };

  const activeProof = viewingProofReq ? proofCache[viewingProofReq.id] : null;

  return (
    <div className="space-y-5">
      {/* Header + Sound / PC-Mobile Alert Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            Client requests
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            ক্লায়েন্টদের পাঠানো Campaign Request এবং Ad Account Top-Up Request ও পেমেন্ট প্রুফ এখানে লাইভ দেখা যাবে।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleSound}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              soundEnabled
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] text-slate-600 dark:text-slate-300'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {soundEnabled ? 'Sound On' : 'Sound Off'}
          </button>

          {onToggleReminder && (
            <button
              type="button"
              onClick={onToggleReminder}
              title="কেউ রিকোয়েস্ট না দেখলে প্রতি ৫ মিনিট পর পর আবার নোটিফিকেশন বাজবে"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                reminderEnabled
                  ? 'border-amber-200 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] text-slate-600 dark:text-slate-300'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              {reminderEnabled ? '5m Repeat: On' : '5m Repeat: Off'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleTestSound()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111a2e] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <BellRing className="h-3.5 w-3.5 text-[#1668C4] dark:text-sky-300" />
            Test Sound
          </button>

          {notifPermission !== 'unsupported' && (
            <button
              type="button"
              onClick={() => void handleEnableBrowserAlerts()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                notifPermission === 'granted'
                  ? 'border border-[#B6D6F6] dark:border-sky-500/30 bg-[#E6F1FC] dark:bg-sky-500/15 text-[#1158A8] dark:text-sky-300'
                  : 'bg-[#1668C4] hover:bg-[#1256a3] text-white shadow-xs'
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              {notifPermission === 'granted'
                ? 'PC / Mobile Alert Active'
                : notifPermission === 'denied'
                  ? 'Alerts Blocked'
                  : 'Enable PC / Mobile Alert'}
            </button>
          )}
        </div>
      </div>

      {/* Feedback alerts */}
      {bannerError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} className="p-1 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {bannerSuccess && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 text-xs sm:text-sm text-emerald-700 dark:text-emerald-300">
          <span>{bannerSuccess}</span>
          <button type="button" onClick={() => setBannerSuccess(null)} className="p-1 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Airy KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 surface-card">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending Review</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-300">
            {counts.pending}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 surface-card">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Campaign Requests</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
            {counts.campaign}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 surface-card">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Top-Up Requests</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#1668C4] dark:text-sky-300">
            {counts.topup}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-4 surface-card">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Approved / Done</div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.completed}
          </div>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-slate-200/80 dark:border-slate-800 pb-2">
        {(
          [
            { id: 'all', label: 'All', count: counts.all },
            { id: 'pending', label: 'Pending', count: counts.pending },
            { id: 'campaign_request', label: 'Campaign Requests', count: counts.campaign },
            { id: 'topup_request', label: 'Top-Up Requests', count: counts.topup },
            { id: 'completed', label: 'Approved / Done', count: counts.completed },
          ] as const
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#1668C4] text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800/70'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  active ? 'text-white/85 dark:text-slate-900/80' : 'text-slate-400'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Request List */}
      {filteredRequests.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-12 text-center surface-card">
          <Inbox className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-white">
            কোনো রিকোয়েস্ট পাওয়া যায়নি
          </h3>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            ক্লায়েন্টরা তাদের Campaign Report বা Ad Account শেয়ার লিংক থেকে রিকোয়েস্ট পাঠালে এখানে সাথে সাথে নোটিফিকেশনসহ চলে আসবে।
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRequests.map((req) => {
            const isTopUp = req.requestType === 'topup_request';
            const amountText = formatRequestAmount(req);
            const editable = canManageReq(req);
            const isBusy = busyId === req.id;

            return (
              <article
                key={req.id}
                className={`rounded-2xl border bg-white dark:bg-[#111a2e] p-4 sm:p-5 surface-card transition-colors ${
                  req.status === 'Pending'
                    ? 'border-amber-300/80 dark:border-amber-500/40'
                    : 'border-slate-200/75 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  {/* Left: Identity + Details */}
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                        isTopUp
                          ? 'bg-[#E6F1FC] dark:bg-sky-500/15 text-[#1668C4] dark:text-sky-300'
                          : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                      }`}
                    >
                      {isTopUp ? <Wallet className="h-5 w-5" /> : <Megaphone className="h-5 w-5" />}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      {/* Header line */}
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {isTopUp ? 'Top-Up Request' : 'Campaign Request'}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${STATUS_STYLE[req.status]}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[req.status]}`} />
                          {req.status}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <Clock className="h-3 w-3" />
                          {formatDateTime(req.createdAt)}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          #{req.id.slice(-8).toUpperCase()}
                        </span>
                      </div>

                      {/* Target Name & Client */}
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                          {req.targetName}
                        </h3>
                        {req.clientName && req.clientName !== req.targetName && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Client: <strong className="font-medium text-slate-700 dark:text-slate-200">{req.clientName}</strong>
                          </span>
                        )}
                        {req.selectedPageName && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Page: <strong className="font-medium text-slate-700 dark:text-slate-200">{req.selectedPageName}</strong>
                          </span>
                        )}
                        {req.metaAccountId && (
                          <span className="font-mono text-[11px] text-slate-400">
                            {req.metaAccountId}
                          </span>
                        )}
                      </div>

                      {/* Inline payment metrics */}
                      {(amountText || req.paymentMethod || req.transactionRef) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 pt-0.5">
                          {amountText && (
                            <span>
                              Amount:{' '}
                              <strong className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                                {amountText}
                              </strong>
                            </span>
                          )}
                          {req.paymentMethod && (
                            <span>
                              Method:{' '}
                              <strong className="font-semibold text-slate-900 dark:text-white">
                                {req.paymentMethod}
                              </strong>
                            </span>
                          )}
                          {req.transactionRef && (
                            <span>
                              Ref/TrxID:{' '}
                              <strong className="font-mono font-semibold text-slate-900 dark:text-white">
                                {req.transactionRef}
                              </strong>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Client Note Box Content */}
                      {req.note && (
                        <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                          {req.note}
                        </div>
                      )}

                      {/* Admin Note Display / Inline Editor */}
                      {editingNoteId === req.id ? (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={1000}
                            value={draftNote}
                            onChange={(e) => setDraftNote(e.target.value)}
                            placeholder="অ্যাডমিন নোট লিখুন (যেমন: $50 লিমিট যোগ করা হয়েছে)…"
                            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-[#1668C4] focus:outline-none"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleStatusChange(req, req.status, draftNote)}
                              className="rounded-lg bg-[#1668C4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1256a3] disabled:opacity-60"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : req.adminNote ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Admin note:
                          </span>{' '}
                          {req.adminNote}
                          {req.reviewedByEmail ? ` (${req.reviewedByEmail})` : ''}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {/* Right: Action Column */}
                  <div className="flex flex-wrap lg:flex-col items-stretch gap-2 shrink-0 lg:w-48">
                    {req.hasPaymentProof && (
                      <button
                        type="button"
                        onClick={() => void handleOpenProof(req)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E6F1FC] hover:bg-[#d7e8fa] dark:bg-sky-500/15 dark:hover:bg-sky-500/25 border border-[#BBD8F6] dark:border-sky-500/30 px-3 py-2 text-xs font-bold text-[#1158A8] dark:text-sky-300 transition-colors cursor-pointer"
                      >
                        <FileImage className="h-3.5 w-3.5" />
                        View Payment Proof
                      </button>
                    )}

                    {editable && (
                      <div className="flex items-center gap-1.5">
                        <select
                          disabled={isBusy}
                          value={req.status}
                          onChange={(e) =>
                            void handleStatusChange(req, e.target.value as ClientRequestStatus)
                          }
                          aria-label="Update request status"
                          className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-[#1668C4] focus:outline-none disabled:opacity-60"
                        >
                          <option value="Pending">Pending</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Approved">Approved</option>
                          <option value="Completed">Completed</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                        {req.status === 'Pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            title="Mark Completed"
                            onClick={() => void handleStatusChange(req, 'Completed')}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          isTopUp
                            ? onNavigate('accounts', { accountId: req.targetId })
                            : onNavigate('campaigns', { pageId: req.targetId })
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        {isTopUp ? 'Open Account' : 'Campaigns'}
                        <ArrowUpRight className="h-3 w-3" />
                      </button>

                      {editable && (
                        <>
                          <button
                            type="button"
                            title="Add / Edit Admin Note"
                            onClick={() => {
                              setEditingNoteId(req.id);
                              setDraftNote(req.adminNote || '');
                            }}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-500 hover:text-slate-800 dark:hover:text-white transition-colors cursor-pointer"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Delete Request"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteReq(req)}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-500 hover:border-red-300 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Payment Proof Lightbox Modal */}
      {viewingProofReq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-3 sm:p-6"
          onClick={() => {
            setViewingProofReq(null);
            setZoomed(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Payment Proof — {viewingProofReq.targetName}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {viewingProofReq.proofFileName || 'payment-proof.jpg'}
                  {formatRequestAmount(viewingProofReq)
                    ? ` · ${formatRequestAmount(viewingProofReq)}`
                    : ''}
                  {viewingProofReq.paymentMethod ? ` · ${viewingProofReq.paymentMethod}` : ''}
                  {viewingProofReq.transactionRef ? ` · Ref: ${viewingProofReq.transactionRef}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeProof && (
                  <>
                    <button
                      type="button"
                      onClick={() => setZoomed((z) => !z)}
                      title={zoomed ? 'Zoom out' : 'Zoom in'}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
                    </button>
                    <a
                      href={activeProof.imageDataUrl}
                      download={activeProof.fileName || `proof-${viewingProofReq.id}.jpg`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] px-3 py-2 text-xs font-semibold text-white transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setViewingProofReq(null);
                    setZoomed(false);
                  }}
                  aria-label="Close payment proof"
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 dark:bg-slate-950 p-4 flex items-center justify-center min-h-[280px]">
              {loadingProof ? (
                <div className="flex flex-col items-center gap-3 py-12">
                  <div className="h-8 w-8 animate-spin rounded-full border-3 border-blue-200 dark:border-slate-800 border-t-[#1668C4]" />
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    পেমেন্ট প্রুফ লোড হচ্ছে…
                  </p>
                </div>
              ) : proofError ? (
                <p className="text-sm text-red-600 dark:text-red-400 text-center px-4">
                  {proofError}
                </p>
              ) : activeProof ? (
                <img
                  src={activeProof.imageDataUrl}
                  alt={`Payment proof for ${viewingProofReq.targetName}`}
                  onClick={() => setZoomed((z) => !z)}
                  className={`rounded-xl shadow-md transition-transform cursor-zoom-in ${
                    zoomed ? 'max-w-none w-[140%] cursor-zoom-out' : 'max-h-[70vh] max-w-full object-contain'
                  }`}
                />
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal (iFrame-safe) */}
      {confirmDeleteReq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setConfirmDeleteReq(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              রিকোয়েস্ট ডিলিট করবেন?
            </h3>
            <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <strong>{confirmDeleteReq.targetName}</strong>-এর এই রিকোয়েস্ট ও এর সাথে থাকা পেমেন্ট প্রুফ স্থায়ীভাবে মুছে যাবে।
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteReq(null)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDeleteReq.id}
                onClick={() => void handleConfirmDelete()}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {busyId === confirmDeleteReq.id ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
