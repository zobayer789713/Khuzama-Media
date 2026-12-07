import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, KeyRound, LogOut, RefreshCw, Shield, ShieldAlert, X } from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { PERMISSION_DEFINITIONS, ROLE_LABELS } from '../lib/permissions';
import { fetchMetaStatus } from '../services/firestoreService';
import type { MetaApiStatus } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose }) => {
  const { user, teamUser, permissions, isSuperAdmin, hasPasswordProvider, linkOrUpdatePassword, can, signOut } =
    useAuth();
  const [status, setStatus] = useState<MetaApiStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const canCheckMeta = isSuperAdmin || can('manageAdAccounts') || can('manageCampaigns');

  const checkStatus = async () => {
    if (!canCheckMeta) return;
    setChecking(true);
    try {
      const res = await fetchMetaStatus();
      setStatus(res);
    } catch (err: any) {
      setStatus({ configured: false, valid: false, message: err?.message || 'Status check failed.' });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (open && canCheckMeta) void checkStatus();
  }, [open, canCheckMeta]);

  useEffect(() => {
    if (!open) {
      setNewPassword('');
      setConfirmPassword('');
      setPwError(null);
      setPwSuccess(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    if (newPassword.length < 6) {
      setPwError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('Passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await linkOrUpdatePassword(newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setPwSuccess(`Password saved. You can now sign in anytime using ${user?.email} and this password.`);
    } catch (err: any) {
      setPwError(err?.message || 'Unable to save password.');
    } finally {
      setPwBusy(false);
    }
  };

  const activeRoleLabel = isSuperAdmin
    ? 'Workspace Owner (Full Access)'
    : ROLE_LABELS[teamUser?.role || 'viewer'];
  const enabledPermissions = PERMISSION_DEFINITIONS.filter((def) => can(def.key));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">
            Profile, Role &amp; Workspace Settings
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* User Profile */}
        <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="h-11 w-11 rounded-full overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-200 dark:bg-slate-700 shrink-0 inline-flex">
              <img
                src="/assets/aistudio/image_30990ba0.png"
                alt="Al Zobayer Hridoy"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-[54%_16%] scale-125"
              />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {user?.email?.trim().toLowerCase() === 'hridoy.az789@gmail.com'
                  ? 'Al Zobayer Hridoy'
                  : teamUser?.displayName || user?.displayName || 'Workspace User'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{user?.email}</div>
              <div className="mt-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                {activeRoleLabel}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              void signOut();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        {/* Active Role & Permissions Summary */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Shield className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Active Permissions ({enabledPermissions.length}/{PERMISSION_DEFINITIONS.length})
            </h4>
          </div>
          {enabledPermissions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No workspace permissions enabled. Contact your administrator.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {enabledPermissions.map((perm) => (
                <span
                  key={perm.key}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                >
                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  {perm.label}
                </span>
              ))}
            </div>
          )}
          {!isSuperAdmin && !permissions.manageUsers && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Permissions are managed by the Khuzama Media workspace administrator.
            </p>
          )}
        </div>

        {/* Email + Password Login Setup */}
        <form
          onSubmit={handleSavePassword}
          className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Gmail &amp; Password Login
            </h4>
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                hasPasswordProvider
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {hasPasswordProvider ? 'Password Linked' : 'Google Only'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {hasPasswordProvider
              ? `Update the password used alongside ${user?.email} on the Email & Password sign-in tab.`
              : `Set a password for ${user?.email} so you can log in directly with your Gmail & password in addition to One-Click Google Sign-In.`}
          </p>

          {pwError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {pwError}
            </div>
          )}
          {pwSuccess && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
              {pwSuccess}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (6+ chars)"
              autoComplete="new-password"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
            />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm password"
              autoComplete="new-password"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={pwBusy}
            className="rounded-xl bg-slate-900 dark:bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-60"
          >
            {pwBusy ? 'Saving…' : hasPasswordProvider ? 'Update Password' : 'Set Password for Gmail Login'}
          </button>
        </form>

        {/* Meta Marketing API Server Status (only for Meta API authorized roles) */}
        {canCheckMeta && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Official Meta Marketing API (v21.0)</h4>
              <button
                type="button"
                onClick={checkStatus}
                disabled={checking}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                Verify Token
              </button>
            </div>

            {status?.valid ? (
              <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Connected ({status.accountOwnerName})</div>
                  <div className="mt-0.5">
                    Server-side <code className="font-mono">META_ACCESS_TOKEN</code> is verified. All Ad Account imports and Campaign Insights sync securely via the backend.
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 p-3 text-xs text-amber-800 dark:text-amber-300">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Meta API Token Not Connected</div>
                  <div className="mt-0.5 leading-relaxed">
                    {status?.message ||
                      'Configure META_ACCESS_TOKEN in Settings -> Secrets to enable live Meta Marketing API imports and insights synchronization. Tokens are stored strictly server-side.'}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

