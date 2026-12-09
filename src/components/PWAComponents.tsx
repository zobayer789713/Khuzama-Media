import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Monitor,
  MoreVertical,
  RefreshCw,
  Share,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import {
  type DevicePlatform,
  type InAppBrowserInfo,
  getAndroidChromeIntentUrl,
  useOnlineStatus,
  usePWAInstall,
} from '../lib/pwa';
import { buildPublicPageUrl } from '../lib/format';

interface InstallGuideModalProps {
  open: boolean;
  onClose: () => void;
  appName: string;
  defaultPlatform: DevicePlatform;
  isInIframe: boolean;
  inAppBrowser: InAppBrowserInfo;
  swReady: boolean;
  isInstallable: boolean;
  alreadyInstalledOnDevice?: boolean;
  onTriggerInstall?: () => Promise<void>;
  scopeNote?: string;
}

const InstallGuideModal: React.FC<InstallGuideModalProps> = ({
  open,
  onClose,
  appName,
  defaultPlatform,
  isInIframe,
  inAppBrowser,
  swReady,
  isInstallable,
  alreadyInstalledOnDevice = false,
  onTriggerInstall,
  scopeNote,
}) => {
  const [tab, setTab] = useState<DevicePlatform>(defaultPlatform);
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(defaultPlatform);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, defaultPlatform, onClose]);

  if (!open) return null;

  const currentUrl = buildPublicPageUrl();
  const chromeIntentUrl =
    defaultPlatform === 'android' ? getAndroidChromeIntentUrl(currentUrl) : null;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-guide-title"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E6F1FC] dark:bg-cyan-500/15 text-[#1668C4] dark:text-cyan-300 shrink-0">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="pwa-install-guide-title"
                className="text-base font-bold text-slate-900 dark:text-white truncate"
              >
                {appName} ইনস্টল করুন
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ফোন বা পিসিতে সরাসরি অ্যাপ হিসেবে ব্যবহার করুন
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isInstallable && onTriggerInstall && !isInIframe && (
          <div className="mt-4 rounded-xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 space-y-2.5">
            <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200 leading-relaxed">
              ১-ক্লিক ইনস্টল এখন রেডি! নিচের বাটনে ট্যাপ করে Chrome পপ-আপে <strong>Install</strong> চাপুন।
            </p>
            <button
              type="button"
              disabled={installing}
              onClick={async () => {
                setInstalling(true);
                try {
                  await onTriggerInstall();
                } finally {
                  setInstalling(false);
                }
              }}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 py-2.5 text-sm font-bold text-white shadow-xs disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" />
              {installing ? 'ইনস্টল খুলছে…' : 'এখনই ইনস্টল করুন'}
            </button>
          </div>
        )}

        {inAppBrowser.isInApp && !isInIframe && (
          <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/35 p-3.5 text-xs text-amber-950 dark:text-amber-100 space-y-2.5">
            <p className="leading-relaxed">
              আপনি এখন <strong>{inAppBrowser.appLabel || 'In-App'}</strong>-এর ভেতরের ব্রাউজারে আছেন, তাই এখান থেকে সরাসরি অ্যাপ ইনস্টল পপ-আপ আসে না।
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {chromeIntentUrl && (
                <a
                  href={chromeIntentUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] px-3 py-1.5 text-xs font-bold text-white transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Chrome-এ খুলুন
                </a>
              )}
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white/85 dark:bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-slate-900 transition-colors"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                {copied ? 'লিংক কপি হয়েছে' : 'লিংক কপি করুন'}
              </button>
            </div>
          </div>
        )}

        {alreadyInstalledOnDevice && !isInstallable && !isInIframe && (
          <div className="mt-4 rounded-xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
            <strong>{appName}</strong> অ্যাপটি আপনার ডিভাইসে ইতিমধ্যেই ইনস্টল করা আছে — হোম স্ক্রিন বা অ্যাপ ড্রয়ার থেকে ওপেন করুন।
          </div>
        )}

        {isInIframe && (
          <div className="mt-4 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
            <div className="flex items-start gap-2">
              <ExternalLink className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <p className="leading-relaxed">
                প্রিভিউ ফ্রেমের ভেতর থেকে ব্রাউজার অ্যাপ ইনস্টল করতে দেয় না। সরাসরি আপনার লাইভ সাইট{' '}
                <strong className="font-semibold">khuzamamedia.xyz</strong> Chrome, Edge বা Safari-তে
                ওপেন করে <strong>ইনস্টল</strong> বাটনে ক্লিক করুন।
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-white/80 dark:bg-slate-900/60 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-white dark:hover:bg-slate-900 transition-colors"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {copied ? 'লিংক কপি হয়েছে' : 'বর্তমান লিংক কপি করুন'}
            </button>
          </div>
        )}

        {/* Platform selector tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/70 p-1">
          {(
            [
              { id: 'android', label: 'Android', icon: Smartphone },
              { id: 'ios', label: 'iPhone', icon: Smartphone },
              { id: 'desktop', label: 'PC / Mac', icon: Monitor },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-white dark:bg-slate-900 text-[#1668C4] dark:text-cyan-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Step-by-step instructions */}
        <div className="mt-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 text-sm text-slate-700 dark:text-slate-200 space-y-2.5 leading-relaxed">
          {tab === 'android' && (
            <ol className="space-y-2 text-xs sm:text-[13px]">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  1
                </span>
                <span>
                  <strong>Google Chrome</strong> ব্রাউজারে এই পেজটি ওপেন করুন এবং উপরের ডানদিকের{' '}
                  <MoreVertical className="inline h-3.5 w-3.5 align-text-bottom" /> (তিন ডট) মেনুতে
                  ট্যাপ করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  2
                </span>
                <span>
                  <strong>Install app</strong> অথবা <strong>Add to Home screen → Install</strong> সিলেক্ট করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  3
                </span>
                <span>
                  কনফার্ম করতে <strong>Install</strong> ট্যাপ করুন — ফোনের অ্যাপ লিস্ট ও হোম স্ক্রিনে আইকন চলে আসবে।
                </span>
              </li>
              {!isInstallable && !alreadyInstalledOnDevice && !isInIframe && !inAppBrowser.isInApp && (
                <li className="pt-1.5 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {swReady
                      ? '১-ক্লিক পপ-আপ না আসলে: উপরের Chrome মেনু (⋮) থেকে "Add to Home screen → Install" ব্যবহার করুন অথবা পেজটি ১ বার রিফ্রেশ করুন।'
                      : 'অ্যাপ সার্ভিস ওয়ার্কার লোড হচ্ছে — ১ বার রিফ্রেশ করলে ইনস্টল অপশন রেডি হয়ে যাবে।'}
                  </p>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    পেজ রিফ্রেশ করে আবার চেষ্টা করুন
                  </button>
                </li>
              )}
            </ol>
          )}

          {tab === 'ios' && (
            <ol className="space-y-2 text-xs sm:text-[13px]">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  1
                </span>
                <span>
                  <strong>Safari</strong> ব্রাউজারের নিচের বারে{' '}
                  <Share className="inline h-3.5 w-3.5 align-text-bottom" /> <strong>Share</strong>{' '}
                  আইকনে ট্যাপ করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  2
                </span>
                <span>
                  নিচে স্ক্রল করে <strong>Add to Home Screen</strong> সিলেক্ট করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  3
                </span>
                <span>
                  উপরের ডানদিকে <strong>Add</strong> ট্যাপ করুন।
                </span>
              </li>
            </ol>
          )}

          {tab === 'desktop' && (
            <ol className="space-y-2 text-xs sm:text-[13px]">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  1
                </span>
                <span>
                  <strong>Chrome</strong> বা <strong>Edge</strong>-এর অ্যাড্রেস বারের ডান পাশে থাকা{' '}
                  <strong>Install</strong> আইকনে ক্লিক করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  2
                </span>
                <span>
                  আইকন না দেখলে মেনু (<MoreVertical className="inline h-3.5 w-3.5 align-text-bottom" />) →{' '}
                  <strong>Cast, save, and share</strong> → <strong>Install page as app</strong> ক্লিক
                  করুন।
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#1668C4]/10 dark:bg-cyan-400/15 text-[11px] font-bold text-[#1668C4] dark:text-cyan-300">
                  3
                </span>
                <span>
                  <strong>Install</strong> বাটনে ক্লিক করলে পিসিতে আলাদা অ্যাপ হিসেবে সেভ হয়ে যাবে।
                </span>
              </li>
            </ol>
          )}
        </div>

        <div className="mt-3.5 flex items-start gap-2 rounded-xl bg-[#EEF5FD] dark:bg-slate-800/60 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
          <ShieldCheck className="h-3.5 w-3.5 mt-0.5 text-[#1668C4] dark:text-cyan-300 shrink-0" />
          <span>
            {scopeNote ||
              'ইনস্টল করার পর প্রত্যেক ইউজার শুধু তার অনুমোদিত পারমিশন অনুযায়ী ড্যাশবোর্ড, অ্যাড অ্যাকাউন্ট বা ক্যাম্পেইন রিপোর্টই দেখতে পারবেন।'}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-[#1668C4] dark:bg-[#00C2F3] py-2.5 text-sm font-bold text-white dark:text-[#041827] hover:bg-[#1256a3] dark:hover:bg-[#23cdf9] transition-colors"
        >
          বুঝেছি
        </button>
      </div>
    </div>
  );
};

interface PWAInstallBannerProps {
  scopeKey?: string;
  appName?: string;
  title?: string;
  subtitle?: string;
  buttonLabel?: string;
  scopeNote?: string;
  className?: string;
  onBeforeInstall?: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({
  scopeKey = 'default',
  appName = 'Khuzama Media',
  title = 'Khuzama Media অ্যাপ আপনার ফোন বা পিসিতে ইনস্টল করুন!',
  subtitle,
  buttonLabel = 'ইনস্টল',
  scopeNote,
  className = '',
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    alreadyInstalledOnDevice,
    swReady,
    inAppBrowser,
    platform,
    isInIframe,
    install,
  } = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(`khuzama_pwa_dismissed_${scopeKey}`) === '1';
    } catch {
      return false;
    }
  });
  const [showGuide, setShowGuide] = useState(false);
  const [busy, setBusy] = useState(false);

  if (isInstalled || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(`khuzama_pwa_dismissed_${scopeKey}`, '1');
    } catch {
      // Ignore storage failures
    }
  };

  const handleInstallClick = async () => {
    onBeforeInstall?.();
    if (isInstallable) {
      setBusy(true);
      try {
        const result = await install();
        if (result === 'unavailable') {
          setShowGuide(true);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <div
        className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-2xl border border-[#B5D5F5] dark:border-cyan-400/35 bg-gradient-to-r from-[#E6F2FC] via-[#EFF6FD] to-[#E2EFFC] dark:from-[#0b2338] dark:via-[#0d2d46] dark:to-[#0a2135] px-4 py-3 shadow-xs transition-colors ${className}`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/90 dark:bg-cyan-400/15 border border-[#C6DFF7] dark:border-cyan-400/25 text-[#1668C4] dark:text-cyan-300">
            <Smartphone className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
              {title}
            </p>
            {subtitle && (
              <p className="mt-0.5 text-[11px] sm:text-xs text-slate-600 dark:text-cyan-100/75 leading-snug truncate sm:whitespace-normal">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleInstallClick()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] px-4 py-2 text-xs sm:text-[13px] font-bold text-white dark:text-[#041827] shadow-xs disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            {busy ? 'অপেক্ষা…' : buttonLabel}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
            title="বন্ধ করুন"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-white/70 hover:text-slate-800 dark:text-cyan-200/70 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <InstallGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        appName={appName}
        defaultPlatform={platform}
        isInIframe={isInIframe}
        inAppBrowser={inAppBrowser}
        swReady={swReady}
        isInstallable={isInstallable}
        alreadyInstalledOnDevice={alreadyInstalledOnDevice}
        onTriggerInstall={async () => {
          onBeforeInstall?.();
          const res = await install();
          if (res === 'accepted') setShowGuide(false);
        }}
        scopeNote={scopeNote}
      />
    </>
  );
};

interface PWAInstallButtonProps {
  label?: string;
  appName?: string;
  scopeNote?: string;
  onBeforeInstall?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label = 'ইনস্টল অ্যাপ',
  appName = 'Khuzama Media',
  scopeNote,
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    alreadyInstalledOnDevice,
    swReady,
    inAppBrowser,
    platform,
    isInIframe,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [busy, setBusy] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    onBeforeInstall?.();
    if (isInstallable) {
      setBusy(true);
      try {
        const result = await install();
        if (result === 'unavailable') setShowGuide(true);
      } finally {
        setBusy(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleClick()}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#B5D5F5] dark:border-cyan-500/40 bg-[#E8F2FC] dark:bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-[#1158A8] dark:text-cyan-300 hover:bg-[#dcebfa] dark:hover:bg-cyan-500/25 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{busy ? 'অপেক্ষা…' : label}</span>
        {isInstallable && !busy && (
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        )}
      </button>
      <InstallGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        appName={appName}
        defaultPlatform={platform}
        isInIframe={isInIframe}
        inAppBrowser={inAppBrowser}
        swReady={swReady}
        isInstallable={isInstallable}
        alreadyInstalledOnDevice={alreadyInstalledOnDevice}
        onTriggerInstall={async () => {
          onBeforeInstall?.();
          const res = await install();
          if (res === 'accepted') setShowGuide(false);
        }}
        scopeNote={scopeNote}
      />
    </>
  );
};

interface SidebarPWAInstallCardProps {
  appName?: string;
  scopeNote?: string;
  onBeforeInstall?: () => void;
}

export const SidebarPWAInstallCard: React.FC<SidebarPWAInstallCardProps> = ({
  appName = 'Khuzama Media',
  scopeNote,
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    alreadyInstalledOnDevice,
    swReady,
    inAppBrowser,
    platform,
    isInIframe,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [busy, setBusy] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    onBeforeInstall?.();
    if (isInstallable) {
      setBusy(true);
      try {
        const result = await install();
        if (result === 'unavailable') setShowGuide(true);
      } finally {
        setBusy(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <div className="rounded-xl border border-[#C7DFF6] dark:border-cyan-500/25 bg-[#EEF5FD]/90 dark:bg-[#0c2338]/70 p-3 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white dark:bg-cyan-400/15 text-[#1668C4] dark:text-cyan-300 shrink-0 shadow-2xs">
            <Smartphone className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight truncate">
              Khuzama অ্যাপ
            </p>
            <p className="text-[11px] text-slate-500 dark:text-cyan-100/70 leading-tight truncate">
              ফোন ও পিসির জন্য
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleClick()}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] py-1.5 text-xs font-bold text-white dark:text-[#041827] disabled:opacity-60 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          {busy ? 'অপেক্ষা…' : 'ইনস্টল করুন'}
        </button>
      </div>
      <InstallGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        appName={appName}
        defaultPlatform={platform}
        isInIframe={isInIframe}
        inAppBrowser={inAppBrowser}
        swReady={swReady}
        isInstallable={isInstallable}
        alreadyInstalledOnDevice={alreadyInstalledOnDevice}
        onTriggerInstall={async () => {
          onBeforeInstall?.();
          const res = await install();
          if (res === 'accepted') setShowGuide(false);
        }}
        scopeNote={scopeNote}
      />
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Offline Mode — Displaying cached workspace data</span>
    </div>
  );
};
