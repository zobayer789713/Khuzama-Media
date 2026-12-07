import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type DevicePlatform = 'ios' | 'android' | 'desktop';

interface StoredShareInstall {
  token: string;
  label?: string;
  savedAt: number;
}

const INSTALLED_SHARE_KEY = 'khuzama_installed_share_v1';

// Module-level singleton state so early beforeinstallprompt events fired
// before components mount (or across login -> workspace transitions) are never lost.
let deferredPromptStore: BeforeInstallPromptEvent | null = null;
let installedStore = false;
let initialized = false;
const listeners = new Set<() => void>();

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

export function initPWAListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  installedStore = isStandaloneMode();

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPromptStore = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    installedStore = true;
    deferredPromptStore = null;
    notifyListeners();
  });

  const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
  if (mediaQuery) {
    const onDisplayChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        installedStore = true;
        deferredPromptStore = null;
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
    const promptEvent = deferredPromptStore;
    if (!promptEvent) return 'unavailable';
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      deferredPromptStore = null;
      if (outcome === 'accepted') {
        installedStore = true;
      }
      notifyListeners();
      return outcome;
    } catch {
      return 'unavailable';
    }
  };

  return {
    isInstallable: Boolean(deferredPromptStore),
    isInstalled: installedStore,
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
 * Dynamically overrides the active web app manifest while viewing a private
 * client share link (`?share=<token>`) so installing the app from that page
 * pins the client's isolated Ad Account Overview or Campaign Report directly.
 */
export function applyDynamicShareManifest(params: {
  token: string;
  targetName: string;
  description: string;
}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const origin = window.location.origin;
  const encodedToken = encodeURIComponent(params.token);
  const startUrl = `${origin}/?share=${encodedToken}`;
  const cleanTarget = params.targetName.trim() || 'Client Report';
  const manifestName = `${cleanTarget} — Khuzama`;
  const shortName = buildShortName(cleanTarget);

  const manifestData = {
    id: `/?share=${encodedToken}`,
    name: manifestName,
    short_name: shortName,
    description: params.description,
    start_url: startUrl,
    scope: `${origin}/`,
    display: 'standalone',
    theme_color: '#1668C4',
    background_color: '#eef3f9',
    icons: [
      {
        src: `${origin}/pwa-192x192.png`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `${origin}/pwa-512x512.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `${origin}/pwa-maskable-512x512.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };

  let blobUrl: string | null = null;
  let linkEl = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  const createdLink = !linkEl;
  const previousHref = linkEl?.getAttribute('href') ?? null;
  const previousTitle = document.title;
  const appleTitleMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]'
  );
  const previousAppleTitle = appleTitleMeta?.getAttribute('content') ?? null;

  try {
    const blob = new Blob([JSON.stringify(manifestData)], {
      type: 'application/manifest+json',
    });
    blobUrl = URL.createObjectURL(blob);

    if (!linkEl) {
      linkEl = document.createElement('link');
      linkEl.rel = 'manifest';
      document.head.appendChild(linkEl);
    }
    linkEl.href = blobUrl;

    document.title = manifestName;
    if (appleTitleMeta) {
      appleTitleMeta.setAttribute('content', shortName);
    }
  } catch {
    // Silently keep default manifest if browser blocks Blob manifest creation
  }

  return () => {
    try {
      document.title = previousTitle;
      if (appleTitleMeta && previousAppleTitle !== null) {
        appleTitleMeta.setAttribute('content', previousAppleTitle);
      }
      if (linkEl) {
        if (createdLink) {
          linkEl.remove();
        } else if (previousHref !== null) {
          linkEl.setAttribute('href', previousHref);
        }
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    } catch {
      // Ignore cleanup failures
    }
  };
}
