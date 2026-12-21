import React, { useEffect, useState } from 'react';
import { Calendar, Check, Copy, ExternalLink, Layers, Link2, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  deleteShareLink,
  generateShareLink,
  regenerateShareLink,
  syncSnapshotsForTarget,
  toggleShareLink,
  updateShareLinkExpiration,
} from '../services/firestoreService';
import { buildShareUrl, formatDateShort } from '../lib/format';
import type { FacebookPage, SharedLink, ShareLinkType } from '../types';

interface ShareLinkModalProps {
  open: boolean;
  onClose: () => void;
  linkType: ShareLinkType;
  targetId: string;
  mergedPageIds?: string[];
  pages?: FacebookPage[];
  targetName: string;
  clientName?: string;
  initialSpendingLimit?: number | null;
  initialSpendingLimitNotes?: string;
  existingLinks: SharedLink[];
}

export const ShareLinkModal: React.FC<ShareLinkModalProps> = ({
  open,
  onClose,
  linkType,
  targetId,
  mergedPageIds,
  pages = [],
  targetName,
  clientName,
  initialSpendingLimit,
  initialSpendingLimitNotes,
  existingLinks,
}) => {
  const [expiryDate, setExpiryDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshingSnapshots, setRefreshingSnapshots] = useState(false);
  const [snapshotSyncedToast, setSnapshotSyncedToast] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isMergedRequest = linkType === 'campaign_report' && Array.isArray(mergedPageIds) && mergedPageIds.length > 1;
  const pageNameById = new Map(pages.map((p) => [p.id, p.pageName]));

  const targetLinks = existingLinks.filter((l) => {
    if (l.linkType !== linkType) return false;
    if (isMergedRequest) {
      const lIds = l.mergedPageIds || [];
      if (lIds.length === mergedPageIds!.length) {
        return lIds.every((id, idx) => id === mergedPageIds![idx]);
      }
      return l.targetId === targetId && l.targetName === targetName;
    }
    return l.targetId === targetId || (Array.isArray(l.mergedPageIds) && l.mergedPageIds.includes(targetId));
  });

  const targetLinkCount = targetLinks.length;
  useEffect(() => {
    if (!open || targetLinkCount === 0) return;
    let active = true;
    setRefreshingSnapshots(true);
    syncSnapshotsForTarget(linkType, targetId)
      .then(() => {
        if (active) setSnapshotSyncedToast(true);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setRefreshingSnapshots(false);
      });
    return () => {
      active = false;
    };
  }, [open, linkType, targetId, targetLinkCount]);

  if (!open) return null;

  const handleRefreshSnapshots = async () => {
    setRefreshingSnapshots(true);
    setError(null);
    setSnapshotSyncedToast(false);
    try {
      await syncSnapshotsForTarget(linkType, targetId);
      setSnapshotSyncedToast(true);
      setTimeout(() => setSnapshotSyncedToast(false), 3000);
    } catch (err: any) {
      setError(err?.message || 'Failed to refresh link snapshot data.');
    } finally {
      setRefreshingSnapshots(false);
    }
  };

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      const expiresAt = expiryDate ? new Date(`${expiryDate}T23:59:59`) : null;
      await generateShareLink({
        linkType,
        targetId,
        mergedPageIds: isMergedRequest ? mergedPageIds : undefined,
        targetName,
        clientName,
        ...(isMergedRequest && initialSpendingLimit && initialSpendingLimit > 0
          ? { spendingLimit: initialSpendingLimit, spendingLimitNotes: initialSpendingLimitNotes }
          : {}),
        expiresAt,
      });
      setExpiryDate('');
    } catch (err: any) {
      setError(err?.message || 'Failed to generate client link.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (token: string) => {
    const url = buildShareUrl(token);
    await navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleToggle = async (link: SharedLink) => {
    setBusy(true);
    try {
      await toggleShareLink(link, !link.isActive);
    } catch (err: any) {
      setError(err?.message || 'Failed to update link status.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerate = async (link: SharedLink) => {
    setBusy(true);
    try {
      await regenerateShareLink(link);
    } catch (err: any) {
      setError(err?.message || 'Failed to regenerate link.');
    } finally {
      setBusy(false);
    }
  };

  const handleExpirationUpdate = async (link: SharedLink, dateStr: string) => {
    setBusy(true);
    try {
      const next = dateStr ? new Date(`${dateStr}T23:59:59`) : null;
      await updateShareLinkExpiration(link, next);
    } catch (err: any) {
      setError(err?.message || 'Failed to update expiration date.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (link: SharedLink) => {
    setBusy(true);
    try {
      await deleteShareLink(link);
    } catch (err: any) {
      setError(err?.message || 'Failed to delete link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              {linkType === 'ad_account'
                ? 'Client Ad Account Share Links'
                : isMergedRequest
                  ? `Merged Page Report Links (${mergedPageIds!.length} Pages)`
                  : 'Facebook Page Campaign Report Links'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {targetName} {clientName ? `· ${clientName}` : ''} · Read-only mobile dashboard
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isMergedRequest && (
            <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-blue-800 dark:text-blue-300 mb-2">
                <Layers className="h-3.5 w-3.5" />
                Merged Page Display Order (Top to Bottom in Client View)
              </div>
              <div className="space-y-1">
                {mergedPageIds!.map((pid, idx) => (
                  <div key={pid} className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">#{idx + 1}</span>
                    <span>{pageNameById.get(pid) || pid}</span>
                    <span className="text-[11px] text-slate-400">
                      {idx === 0 ? '(Top Section)' : '(Below)'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4">
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional Expiration Date
                </label>
                <div className="relative">
                  <Calendar className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                <Link2 className="h-4 w-4" />
                {busy ? 'Generating…' : isMergedRequest ? 'Generate Merged Link' : 'Generate Private Link'}
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Links use a 256-bit random token and display only{' '}
              {linkType === 'ad_account'
                ? 'this Ad Account'
                : isMergedRequest
                  ? `these ${mergedPageIds!.length} merged Facebook Pages`
                  : 'this Facebook Page'}.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Active &amp; Saved Links ({targetLinks.length})
              </h4>
              {targetLinks.length > 0 && (
                <button
                  type="button"
                  disabled={refreshingSnapshots || busy}
                  onClick={handleRefreshSnapshots}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${refreshingSnapshots ? 'animate-spin' : ''}`} />
                  {refreshingSnapshots
                    ? 'Syncing Link Data…'
                    : snapshotSyncedToast
                      ? 'Snapshot Updated'
                      : 'Refresh Link Data'}
                </button>
              )}
            </div>

            {targetLinks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                No private share links generated yet. Create one above to share read-only metrics with the client.
              </div>
            ) : (
              targetLinks.map((link) => {
                const url = buildShareUrl(link.token);
                const isExpired = link.expiresAt ? link.expiresAt.getTime() < Date.now() : false;
                const linkPageCount = Array.isArray(link.mergedPageIds) ? link.mergedPageIds.length : 0;
                return (
                  <div
                    key={link.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`font-semibold ${
                            !link.isActive
                              ? 'text-slate-500 dark:text-slate-400'
                              : isExpired
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {!link.isActive ? 'Disabled' : isExpired ? 'Expired' : 'Active'}
                        </span>
                        {linkPageCount > 1 && (
                          <>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-semibold text-blue-700 dark:text-blue-400">
                              Merged {linkPageCount} Pages
                            </span>
                          </>
                        )}
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-500 dark:text-slate-400">Created {formatDateShort(link.createdAt)}</span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {link.expiresAt ? `Expires ${formatDateShort(link.expiresAt)}` : 'No expiration'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggle(link)}
                          disabled={busy}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {link.isActive ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerate(link)}
                          disabled={busy}
                          title="Revoke current token and generate a fresh link"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Regenerate
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(link)}
                          disabled={busy}
                          aria-label="Delete link"
                          className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:border-red-300 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={url}
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopy(link.token)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap"
                      >
                        {copiedToken === link.token ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedToken === link.token ? 'Copied' : 'Copy'}
                      </button>
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Preview
                      </a>
                    </div>

                    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <span>Update expiration:</span>
                      <input
                        type="date"
                        value={link.expiresAt ? link.expiresAt.toISOString().slice(0, 10) : ''}
                        onChange={(e) => handleExpirationUpdate(link, e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-800 dark:text-slate-200"
                      />
                      {link.expiresAt && (
                        <button
                          type="button"
                          onClick={() => handleExpirationUpdate(link, '')}
                          className="text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Clear expiration
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

