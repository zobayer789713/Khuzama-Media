import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type DevicePlatform = 'ios' | 'android' | 'desktop';

export interface InAppBrowserInfo {
  isInApp: boolean;
  appLabel: string | null;
}

interface StoredShareInstall {
  token: string;
  label?: string;
  savedAt: number;
}

const INSTALLED_SHARE_KEY = 'khuzama_installed_share_v1';

declare global {
  interface Window {
    __khuzamaInstallPrompt?: BeforeInstallPromptEvent | null;
    __khuzamaAppInstalled?: boolean;
  }
}

// Module-level singleton state so early beforeinstallprompt events fired
// before components mount (or before JS module bundles finish parsing) are never lost.
let deferredPromptStore: BeforeInstallPromptEvent | null = null;
let installedStore = false;
let alreadyInstalledOnDeviceStore = false;
let swReadyStore = false;
let apkUrlStore: string | null = null;
let apkProbeStarted = false;
let initialized = false;
const listeners = new Set<() => void>();

function resolveEnvApkUrl(): string | null {
  try {
    const raw = (
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ANDROID_APK_URL ||
      ''
    ).trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return raw;
  } catch {
    // Ignore env read issues
  }
  return null;
}

function probeAndroidApkAvailability(): void {
  if (apkProbeStarted || typeof window === 'undefined') return;
  apkProbeStarted = true;
  const envUrl = resolveEnvApkUrl();
  if (envUrl) {
    apkUrlStore = envUrl;
    notifyListeners();
    return;
  }
  fetch('/khuzama-media.apk', { method: 'HEAD' })
    .then((res) => {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && !ct.includes('text/html')) {
        apkUrlStore = '/khuzama-media.apk';
        notifyListeners();
      }
    })
    .catch(() => {
      // No static APK hosted yet
    });
}

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function detectDevicePlatform(): DevicePlatform {
  if (typeof window === 'undefined') return 'desktop';
  const ua = window.navigator.userAgent.toLowerCase();
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1;
  if (/iphone|ipad|ipod/.test(ua) || isIPadOS) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function detectIsInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function detectInAppBrowser(): InAppBrowserInfo {
  if (typeof window === 'undefined') return { isInApp: false, appLabel: null };
  const ua = window.navigator.userAgent || '';
  if (/WhatsApp/i.test(ua)) return { isInApp: true, appLabel: 'WhatsApp' };
  if (/FB_IAB|FBAN|FBAV|Messenger/i.test(ua)) {
    return { isInApp: true, appLabel: 'Facebook / Messenger' };
  }
  if (/Instagram/i.test(ua)) return { isInApp: true, appLabel: 'Instagram' };
  if (/Telegram/i.test(ua)) return { isInApp: true, appLabel: 'Telegram' };
  if (/\bLine\//i.test(ua)) return { isInApp: true, appLabel: 'LINE' };
  if (/; wv\)/i.test(ua) && /Android/i.test(ua)) {
    return { isInApp: true, appLabel: 'In-App Browser' };
  }
  return { isInApp: false, appLabel: null };
}

export function getAndroidChromeIntentUrl(targetUrl: string): string | null {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const hostAndPath = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const scheme = parsed.protocol.replace(':', '');
    return `intent://${hostAndPath}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(
      targetUrl
    )};end`;
  } catch {
    return null;
  }
}

export function markSWReady(): void {
  if (!swReadyStore) {
    swReadyStore = true;
    notifyListeners();
  }
}

export function initPWAListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  installedStore = isStandaloneMode() || Boolean(window.__khuzamaAppInstalled);
  if (!installedStore && window.__khuzamaInstallPrompt) {
    deferredPromptStore = window.__khuzamaInstallPrompt;
  }
  probeAndroidApkAvailability();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    const promptEvent = e as BeforeInstallPromptEvent;
    deferredPromptStore = promptEvent;
    window.__khuzamaInstallPrompt = promptEvent;
    alreadyInstalledOnDeviceStore = false;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    installedStore = true;
    alreadyInstalledOnDeviceStore = true;
    deferredPromptStore = null;
    window.__khuzamaAppInstalled = true;
    window.__khuzamaInstallPrompt = null;
    notifyListeners();
  });

  if ('serviceWorker' in window.navigator) {
    if (window.navigator.serviceWorker.controller) {
      swReadyStore = true;
    }
    window.navigator.serviceWorker.addEventListener('controllerchange', () => {
      markSWReady();
    });
    window.navigator.serviceWorker
      .getRegistration('/')
      .then((reg) => {
        if (reg?.active) {
          markSWReady();
        }
      })
      .catch(() => {
        // Ignore registration check errors
      });
    window.navigator.serviceWorker.ready
      .then(() => {
        markSWReady();
      })
      .catch(() => {
        // Ignore SW readiness check errors in restricted contexts
      });
  }

  // Best-effort check on Android Chrome whether the PWA/WebAPK is already installed
  const navWithRelated = window.navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<Array<{ id?: string; platform?: string; url?: string }>>;
  };
  if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
    navWithRelated
      .getInstalledRelatedApps()
      .then((apps) => {
        if (Array.isArray(apps) && apps.length > 0 && !deferredPromptStore) {
          alreadyInstalledOnDeviceStore = true;
          notifyListeners();
        }
      })
      .catch(() => {
        // Ignore unsupported browsers / iframe restrictions
      });
  }

  const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
  if (mediaQuery) {
    const onDisplayChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        installedStore = true;
        alreadyInstalledOnDeviceStore = true;
        deferredPromptStore = null;
        window.__khuzamaAppInstalled = true;
        window.__khuzamaInstallPrompt = null;
        notifyListeners();
      }
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onDisplayChange);
    }
  }
}

// Auto-initialize in browser environments immediately upon module evaluation
if (typeof window !== 'undefined') {
  initPWAListeners();
}

export function usePWAInstall() {
  const [, setTick] = useState(0);
  const [platform] = useState<DevicePlatform>(() => detectDevicePlatform());
  const [isInIframe] = useState<boolean>(() => detectIsInIframe());
  const [inAppBrowser] = useState<InAppBrowserInfo>(() => detectInAppBrowser());

  useEffect(() => {
    initPWAListeners();
    const bump = () => setTick((t) => t + 1);
    listeners.add(bump);
    // Sync standalone state once on mount in case it flipped before subscription
    if (isStandaloneMode() && !installedStore) {
      installedStore = true;
      bump();
    }
    return () => {
      listeners.delete(bump);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent =
      deferredPromptStore || (typeof window !== 'undefined' ? window.__khuzamaInstallPrompt || null : null);
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      deferredPromptStore = null;
      if (typeof window !== 'undefined') {
        window.__khuzamaInstallPrompt = null;
      }
      if (outcome === 'accepted') {
        installedStore = true;
        alreadyInstalledOnDeviceStore = true;
        if (typeof window !== 'undefined') {
          window.__khuzamaAppInstalled = true;
        }
      }
      notifyListeners();
      return outcome;
    } catch {
      return 'unavailable';
    }
  };

  const hasPrompt = Boolean(
    deferredPromptStore || (typeof window !== 'undefined' && window.__khuzamaInstallPrompt)
  );

  return {
    isInstallable: hasPrompt,
    isInstalled: installedStore,
    alreadyInstalledOnDevice: alreadyInstalledOnDeviceStore,
    swReady: swReadyStore,
    apkDownloadUrl: apkUrlStore,
    inAppBrowser,
    isIOS: platform === 'ios',
    isAndroid: platform === 'android',
    isDesktop: platform === 'desktop',
    platform,
    isInIframe,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function saveInstalledShareToken(token: string, label?: string): void {
  if (typeof window === 'undefined' || !token.trim()) return;
  try {
    const payload: StoredShareInstall = {
      token: token.trim(),
      label: label?.trim() || undefined,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(INSTALLED_SHARE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function getInstalledShareToken(): StoredShareInstall | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(INSTALLED_SHARE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredShareInstall>;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.trim()) return null;
    return {
      token: parsed.token.trim(),
      label: typeof parsed.label === 'string' ? parsed.label : undefined,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearInstalledShareToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(INSTALLED_SHARE_KEY);
  } catch {
    // Ignore storage failures
  }
}

function buildShortName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Khuzama';
  if (cleaned.length <= 12) return cleaned;
  const firstWord = cleaned.split(' ')[0];
  if (firstWord.length >= 3 && firstWord.length <= 12) return firstWord;
  return cleaned.slice(0, 12).trim();
}

/**
 * Updates document title and iOS web-app title while viewing a private client
 * share link (`?share=<token>`). Keeps the real HTTPS `/manifest.webmanifest`
 * untouched so Chromium (Android Chrome / Desktop Chrome & Edge) reliably fires
 * the native 1-click `beforeinstallprompt` WebAPK install dialog; standalone
 * launches automatically restore the client's saved share token via localStorage.
 */
export function applyDynamicShareManifest(params: {
  token: string;
  targetName: string;
  description: string;
}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const cleanTarget = params.targetName.trim() || 'Client Report';
  const manifestName = `${cleanTarget} — Khuzama`;
  const shortName = buildShortName(cleanTarget);

  const previousTitle = document.title;
  const appleTitleMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]'
  );
  const previousAppleTitle = appleTitleMeta?.getAttribute('content') ?? null;

  try {
    document.title = manifestName;
    if (appleTitleMeta) {
      appleTitleMeta.setAttribute('content', shortName);
    }
  } catch {
    // Ignore title update errors
  }

  return () => {
    try {
      document.title = previousTitle;
      if (appleTitleMeta && previousAppleTitle !== null) {
        appleTitleMeta.setAttribute('content', previousAppleTitle);
      }
    } catch {
      // Ignore cleanup failures
    }
  };
}
