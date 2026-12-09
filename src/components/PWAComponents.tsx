import React, { useState } from 'react';
import { Download, ExternalLink, Smartphone, WifiOff, X } from 'lucide-react';
import {
  getAndroidChromeIntentUrl,
  useOnlineStatus,
  usePWAInstall,
} from '../lib/pwa';
import { buildPublicPageUrl } from '../lib/format';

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
  title = 'Khuzama Media মোবাইল অ্যাপ ডাউনলোড / ইনস্টল করুন!',
  subtitle,
  buttonLabel = 'অ্যাপ ডাউনলোড',
  className = '',
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    apkDownloadUrl,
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
  const [busy, setBusy] = useState(false);

  const chromeIntentUrl =
    inAppBrowser.isInApp && platform === 'android'
      ? getAndroidChromeIntentUrl(buildPublicPageUrl())
      : null;

  const canDownloadApk = Boolean(apkDownloadUrl) && (platform === 'android' || !isInstallable);
  const canOneClickInstall = isInstallable && !isInIframe;
  const shouldShow = !isInstalled && !dismissed && (canDownloadApk || canOneClickInstall || Boolean(chromeIntentUrl));

  if (!shouldShow) return null;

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
    setBusy(true);
    try {
      await install();
    } finally {
      setBusy(false);
    }
  };

  return (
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
        {canDownloadApk && apkDownloadUrl ? (
          <a
            href={apkDownloadUrl}
            download="Khuzama-Media.apk"
            onClick={() => onBeforeInstall?.()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] px-4 py-2 text-xs sm:text-[13px] font-bold text-white dark:text-[#041827] shadow-xs transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            {buttonLabel} (.apk)
          </a>
        ) : canOneClickInstall ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleInstallClick()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] px-4 py-2 text-xs sm:text-[13px] font-bold text-white dark:text-[#041827] shadow-xs disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            {busy ? 'অপেক্ষা…' : buttonLabel}
          </button>
        ) : chromeIntentUrl ? (
          <a
            href={chromeIntentUrl}
            onClick={() => onBeforeInstall?.()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] px-4 py-2 text-xs sm:text-[13px] font-bold text-white dark:text-[#041827] shadow-xs transition-colors whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Chrome-এ খুলুন
          </a>
        ) : null}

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
  );
};

interface PWAInstallButtonProps {
  label?: string;
  appName?: string;
  scopeNote?: string;
  onBeforeInstall?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label = 'অ্যাপ ডাউনলোড',
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    apkDownloadUrl,
    inAppBrowser,
    platform,
    isInIframe,
    install,
  } = usePWAInstall();
  const [busy, setBusy] = useState(false);

  if (isInstalled) return null;

  const chromeIntentUrl =
    inAppBrowser.isInApp && platform === 'android'
      ? getAndroidChromeIntentUrl(buildPublicPageUrl())
      : null;

  const canDownloadApk = Boolean(apkDownloadUrl) && (platform === 'android' || !isInstallable);
  const canOneClickInstall = isInstallable && !isInIframe;

  if (canDownloadApk && apkDownloadUrl) {
    return (
      <a
        href={apkDownloadUrl}
        download="Khuzama-Media.apk"
        onClick={() => onBeforeInstall?.()}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#B5D5F5] dark:border-cyan-500/40 bg-[#E8F2FC] dark:bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-[#1158A8] dark:text-cyan-300 hover:bg-[#dcebfa] dark:hover:bg-cyan-500/25 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{label} (.apk)</span>
      </a>
    );
  }

  if (canOneClickInstall) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          onBeforeInstall?.();
          setBusy(true);
          try {
            await install();
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#B5D5F5] dark:border-cyan-500/40 bg-[#E8F2FC] dark:bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-[#1158A8] dark:text-cyan-300 hover:bg-[#dcebfa] dark:hover:bg-cyan-500/25 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{busy ? 'অপেক্ষা…' : label}</span>
      </button>
    );
  }

  if (chromeIntentUrl) {
    return (
      <a
        href={chromeIntentUrl}
        onClick={() => onBeforeInstall?.()}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#B5D5F5] dark:border-cyan-500/40 bg-[#E8F2FC] dark:bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-[#1158A8] dark:text-cyan-300 hover:bg-[#dcebfa] dark:hover:bg-cyan-500/25 transition-colors whitespace-nowrap shrink-0"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        <span>Chrome-এ খুলুন</span>
      </a>
    );
  }

  return null;
};

interface SidebarPWAInstallCardProps {
  appName?: string;
  scopeNote?: string;
  onBeforeInstall?: () => void;
}

export const SidebarPWAInstallCard: React.FC<SidebarPWAInstallCardProps> = ({
  onBeforeInstall,
}) => {
  const {
    isInstallable,
    isInstalled,
    apkDownloadUrl,
    inAppBrowser,
    platform,
    isInIframe,
    install,
  } = usePWAInstall();
  const [busy, setBusy] = useState(false);

  if (isInstalled) return null;

  const chromeIntentUrl =
    inAppBrowser.isInApp && platform === 'android'
      ? getAndroidChromeIntentUrl(buildPublicPageUrl())
      : null;

  const canDownloadApk = Boolean(apkDownloadUrl) && (platform === 'android' || !isInstallable);
  const canOneClickInstall = isInstallable && !isInIframe;

  if (!canDownloadApk && !canOneClickInstall && !chromeIntentUrl) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#C7DFF6] dark:border-cyan-500/25 bg-[#EEF5FD]/90 dark:bg-[#0c2338]/70 p-3 space-y-2.5">
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white dark:bg-cyan-400/15 text-[#1668C4] dark:text-cyan-300 shrink-0 shadow-2xs">
          <Smartphone className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight truncate">
            Khuzama মোবাইল অ্যাপ
          </p>
          <p className="text-[11px] text-slate-500 dark:text-cyan-100/70 leading-tight truncate">
            {canDownloadApk ? 'Android APK ডাউনলোড' : '১-ক্লিক সরাসরি ইনস্টল'}
          </p>
        </div>
      </div>

      {canDownloadApk && apkDownloadUrl ? (
        <a
          href={apkDownloadUrl}
          download="Khuzama-Media.apk"
          onClick={() => onBeforeInstall?.()}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] py-1.5 text-xs font-bold text-white dark:text-[#041827] transition-colors"
        >
          <Download className="h-3.5 w-3.5" />
          ডাউনলোড অ্যাপ (.apk)
        </a>
      ) : canOneClickInstall ? (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            onBeforeInstall?.();
            setBusy(true);
            try {
              await install();
            } finally {
              setBusy(false);
            }
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] py-1.5 text-xs font-bold text-white dark:text-[#041827] disabled:opacity-60 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          {busy ? 'অপেক্ষা…' : 'অ্যাপ ইনস্টল করুন'}
        </button>
      ) : chromeIntentUrl ? (
        <a
          href={chromeIntentUrl}
          onClick={() => onBeforeInstall?.()}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1668C4] hover:bg-[#1256a3] dark:bg-[#00C2F3] dark:hover:bg-[#23cdf9] py-1.5 text-xs font-bold text-white dark:text-[#041827] transition-colors"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Chrome-এ খুলুন
        </a>
      ) : null}
    </div>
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
