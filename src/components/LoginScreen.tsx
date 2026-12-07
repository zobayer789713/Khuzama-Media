import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { ThemeToggleButton } from '../lib/themeContext';
import { PWAInstallButton } from './PWAComponents';
import { clearInstalledShareToken } from '../lib/pwa';

type AuthTab = 'signin' | 'register';

export const LoginScreen: React.FC = () => {
  const {
    signIn,
    signInWithEmail,
    registerWithEmail,
    sendPasswordReset,
    authError,
    clearAuthError,
  } = useAuth();

  const [tab, setTab] = useState<AuthTab>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<'google' | 'email' | 'reset' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setInfoMsg(null);
    setBusy('google');
    try {
      await signIn();
    } finally {
      setBusy(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setLocalError('Please enter your Gmail address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }

    if (tab === 'register') {
      if (!displayName.trim()) {
        setLocalError('Please enter your full name.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }
    }

    setBusy('email');
    try {
      if (tab === 'signin') {
        await signInWithEmail(cleanEmail, password);
      } else {
        const res = await registerWithEmail(cleanEmail, password, displayName.trim());
        if (res.verificationSent) {
          setInfoMsg(`Account created. A verification link was sent to ${cleanEmail}.`);
        }
      }
    } catch {
      // authError is already populated in AuthContext
    } finally {
      setBusy(null);
    }
  };

  const handleForgotPassword = async () => {
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setLocalError('Enter your Gmail address first, then click "Forgot / Set Password?".');
      return;
    }

    setBusy('reset');
    try {
      await sendPasswordReset(cleanEmail);
      setInfoMsg(
        `Password setup / reset email sent to ${cleanEmail}. Check your Inbox and Spam folder.`
      );
    } catch {
      // authError populated in AuthContext
    } finally {
      setBusy(null);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
      <div className="pointer-events-none absolute -top-32 -left-32 h-96 w-96 rounded-full bg-blue-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />

      <div className="relative w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-xl">
        <div className="absolute right-5 top-5">
          <ThemeToggleButton />
        </div>

        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1877F2] to-indigo-600 text-white shadow-md shadow-blue-500/20">
            <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2.6">
              <path
                d="M8 21c0-4 2.8-7.5 6.4-7.5 2.2 0 3.7 1.2 5.1 3.3 1.4-2.1 2.9-3.3 5.1-3.3C28.2 13.5 31 17 31 21c0 2.9-1.8 4.7-4.2 4.7-2 0-3.3-1.1-4.6-2.9L19.5 19l-2.7 3.8c-1.3 1.8-2.6 2.9-4.6 2.9-2.4 0-4.2-1.8-4.2-4.7z"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="mt-4 text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Khuzama Media</h1>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            Sign in with one-click Google or your Gmail &amp; password to manage Ad Accounts and Campaigns.
          </p>
        </div>

        {/* Option 1: One-Click Google Login */}
        <div className="mt-6">
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-blue-500/20 hover:brightness-110 disabled:opacity-60 transition-all"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#1877F2]">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
            </span>
            {busy === 'google' ? 'Connecting Google…' : 'One-Click Google Sign-In'}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
            Lets you choose any authorized Gmail account in one click
          </p>
        </div>

        {/* Divider */}
        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Or Gmail &amp; Password
          </span>
          <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        </div>

        {/* Mode Toggle */}
        <div className="grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setLocalError(null);
              setInfoMsg(null);
              clearAuthError();
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
              tab === 'signin'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Sign In with Password
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setLocalError(null);
              setInfoMsg(null);
              clearAuthError();
            }}
            className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
              tab === 'register'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Create Email Login
          </button>
        </div>

        {displayError && (
          <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-700 dark:text-red-300 leading-relaxed">
            {displayError}
          </div>
        )}

        {infoMsg && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 p-3 text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* Option 2: Gmail + Password Form */}
        <form onSubmit={handleEmailSubmit} className="mt-4 space-y-3">
          {tab === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Khuzama Admin"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Gmail / Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your-email@gmail.com"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Password
              </label>
              {tab === 'signin' && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleForgotPassword}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                >
                  {busy === 'reset' ? 'Sending…' : 'Forgot / Set Password?'}
                </button>
              )}
            </div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-9 pr-10 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy !== null}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors"
          >
            <ShieldCheck className="h-4 w-4" />
            {busy === 'email'
              ? tab === 'signin'
                ? 'Signing in…'
                : 'Creating account…'
              : tab === 'signin'
              ? 'Sign In with Gmail & Password'
              : 'Create Account & Send Verification'}
          </button>
        </form>

        <div className="mt-4 flex justify-center">
          <PWAInstallButton onBeforeInstall={clearInstalledShareToken} />
        </div>
      </div>
    </div>
  );
};

export const EmailVerificationGate: React.FC = () => {
  const { user, signIn, signOut, resendVerificationEmail, refreshUserVerification } = useAuth();
  const [busy, setBusy] = useState<'refresh' | 'resend' | 'google' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRefresh = async () => {
    setBusy('refresh');
    setError(null);
    setMessage(null);
    try {
      const verified = await refreshUserVerification();
      if (!verified) {
        setMessage('Email is still unverified. Click the verification link sent to your Gmail first.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to refresh verification status.');
    } finally {
      setBusy(null);
    }
  };

  const handleResend = async () => {
    setBusy('resend');
    setError(null);
    setMessage(null);
    try {
      await resendVerificationEmail();
      setMessage(`Verification email re-sent to ${user?.email}. Check Inbox or Spam.`);
    } catch (err: any) {
      setError(err?.message || 'Unable to send verification email.');
    } finally {
      setBusy(null);
    }
  };

  const handleGoogleInstant = async () => {
    setBusy('google');
    setError(null);
    try {
      await signIn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
          <MailCheck className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">Verify Your Email Address</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Signed in as <strong className="text-slate-900 dark:text-white">{user?.email}</strong>. To protect workspace
          security, please verify your email via the link in your inbox, or sign in directly with One-Click Google.
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        {message && (
          <div className="mt-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/50 p-3 text-xs text-blue-800 dark:text-blue-300">
            {message}
          </div>
        )}

        <div className="mt-5 space-y-2.5">
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleRefresh}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${busy === 'refresh' ? 'animate-spin' : ''}`} />
            I&apos;ve Verified — Refresh Access
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={handleGoogleInstant}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-4 py-2.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-60"
          >
            Verify &amp; Enter Instantly with Google
          </button>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleResend}
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
            >
              Resend Link
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
