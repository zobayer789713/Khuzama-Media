const SOUND_PREF_KEY = 'khuzama_request_sound_enabled_v1';
const REMINDER_PREF_KEY = 'khuzama_request_reminder_5m_v1';
const VIEWED_REQUESTS_KEY = 'khuzama_viewed_request_ids_v1';

export const REQUEST_REMINDER_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export type BrowserNotificationState = 'granted' | 'denied' | 'default' | 'unsupported';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockWired = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio API on the user's first click/tap/keypress so real-time
 * incoming request chimes play immediately without browser autoplay blocks.
 */
export function wireAudioUnlock(): void {
  if (audioUnlockWired || typeof window === 'undefined') return;
  audioUnlockWired = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

export function isRequestSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SOUND_PREF_KEY);
    if (raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function setRequestSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
}

export function isRequestReminderEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(REMINDER_PREF_KEY);
    if (raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function setRequestReminderEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMINDER_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
}

export function getViewedRequestIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(VIEWED_REQUESTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

export function markRequestsViewed(ids: string[]): Set<string> {
  const current = Array.from(getViewedRequestIds());
  const nextSet = new Set(current);
  let changed = false;
  for (const id of ids) {
    if (id && !nextSet.has(id)) {
      nextSet.add(id);
      changed = true;
    }
  }
  if (changed && typeof window !== 'undefined') {
    try {
      const capped = Array.from(nextSet).slice(-150);
      window.localStorage.setItem(VIEWED_REQUESTS_KEY, JSON.stringify(capped));
      return new Set(capped);
    } catch {
      // Ignore storage quota errors
    }
  }
  return nextSet;
}

/**
 * Plays a clear, pleasant two-burst ascending notification chime (works offline on PC & mobile).
 */
export async function playRequestAlertSound(force = false): Promise<boolean> {
  if (!force && !isRequestSoundEnabled()) return false;
  if (typeof window === 'undefined') return false;

  // Gentle mobile vibration pattern alongside sound
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 80, 180, 80, 220]);
    }
  } catch {
    // Ignore vibration errors on unsupported devices
  }

  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const now = ctx.currentTime;
    const notes: Array<{ freq: number; start: number; duration: number; gain: number }> = [
      // First crisp 3-note chime (C6 -> E6 -> G6)
      { freq: 1046.5, start: 0.0, duration: 0.16, gain: 0.2 },
      { freq: 1318.5, start: 0.12, duration: 0.18, gain: 0.22 },
      { freq: 1568.0, start: 0.25, duration: 0.34, gain: 0.24 },
      // Soft repeat echo so it is hard to miss in another tab
      { freq: 1318.5, start: 0.72, duration: 0.15, gain: 0.16 },
      { freq: 1568.0, start: 0.85, duration: 0.38, gain: 0.2 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gainNode.gain.setValueAtTime(0.0001, now + note.start);
      gainNode.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.018);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    return true;
  } catch {
    return false;
  }
}

export function getNotificationPermissionState(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

/**
 * Triggers a native PC or Mobile (Android PWA) OS notification when permission is granted.
 */
export async function showNativeRequestNotification(params: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body: params.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: params.tag,
    renotify: true,
    vibrate: [180, 80, 180],
    data: { url: '/?section=requests' },
  };

  // Prefer ServiceWorkerRegistration.showNotification (required on Android Chrome PWA)
  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 800)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor below
  }

  try {
    const notif = new Notification(params.title, {
      body: params.body,
      icon: '/pwa-192x192.png',
      tag: params.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore focus error
      }
      params.onClick?.();
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
