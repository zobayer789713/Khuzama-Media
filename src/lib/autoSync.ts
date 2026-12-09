import type { Campaign, FacebookPage } from '../types';

export const AD_ACCOUNT_AUTO_SYNC_MINS_KEY = 'khuzama_ad_account_auto_sync_mins_v1';
export const AD_ACCOUNT_LAST_AUTO_PULL_AT_KEY = 'khuzama_ad_account_auto_pull_at_v1';

export const CAMPAIGN_STAGGER_AUTO_PULL_KEY = 'khuzama_campaign_stagger_auto_pull_v1';
export const CAMPAIGN_LAST_STAGGER_PULL_AT_KEY = 'khuzama_campaign_last_stagger_pull_at_v1';
export const CAMPAIGN_PAGE_LAST_PULL_MAP_KEY = 'khuzama_campaign_page_last_pull_map_v1';

export const AUTO_SYNC_SETTINGS_CHANGED_EVENT = 'khuzama:autosync-settings-changed';

export const DEFAULT_AD_ACCOUNT_AUTO_SYNC_MINUTES = 60; // 1 hour
export const CAMPAIGN_STAGGER_STEP_MS = 60 * 1000; // Pull 1 page every 1 minute
export const CAMPAIGN_BURST_WINDOW_MS = 10 * 60 * 1000; // Finish all pages within ~10 minutes each hour
export const CAMPAIGN_PAGE_COOLDOWN_MS = 60 * 60 * 1000; // Wait 1 hour (60 minutes) before re-pulling the same page

export function getCampaignStaggerStepMs(pageCount: number): number {
  if (!Number.isFinite(pageCount) || pageCount <= 10) {
    return CAMPAIGN_STAGGER_STEP_MS;
  }
  return Math.max(20_000, Math.min(CAMPAIGN_STAGGER_STEP_MS, Math.floor(CAMPAIGN_BURST_WINDOW_MS / pageCount)));
}

function readStorageNumber(key: string, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageString(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function emitAutoSyncSettingsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(AUTO_SYNC_SETTINGS_CHANGED_EVENT));
}

export function getAdAccountAutoSyncMinutes(): number {
  const val = readStorageNumber(
    AD_ACCOUNT_AUTO_SYNC_MINS_KEY,
    DEFAULT_AD_ACCOUNT_AUTO_SYNC_MINUTES
  );
  if (val === 0 || val === 5 || val === 15 || val === 60) return val;
  return DEFAULT_AD_ACCOUNT_AUTO_SYNC_MINUTES;
}

export function setAdAccountAutoSyncMinutes(minutes: number): void {
  const normalized = minutes === 0 || minutes === 5 || minutes === 15 || minutes === 60 ? minutes : 60;
  writeStorageString(AD_ACCOUNT_AUTO_SYNC_MINS_KEY, String(normalized));
  emitAutoSyncSettingsChanged();
}

export function getLastAdAccountAutoPullAt(): number {
  return readStorageNumber(AD_ACCOUNT_LAST_AUTO_PULL_AT_KEY, 0);
}

export function setLastAdAccountAutoPullAt(ts = Date.now()): void {
  writeStorageString(AD_ACCOUNT_LAST_AUTO_PULL_AT_KEY, String(Math.max(0, Math.round(ts))));
}

export function isCampaignStaggerAutoPullEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(CAMPAIGN_STAGGER_AUTO_PULL_KEY);
    if (raw === null) return true;
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function setCampaignStaggerAutoPullEnabled(enabled: boolean): void {
  writeStorageString(CAMPAIGN_STAGGER_AUTO_PULL_KEY, enabled ? '1' : '0');
  emitAutoSyncSettingsChanged();
}

export function getLastCampaignStaggerPullAt(): number {
  return readStorageNumber(CAMPAIGN_LAST_STAGGER_PULL_AT_KEY, 0);
}

export function setLastCampaignStaggerPullAt(ts = Date.now()): void {
  writeStorageString(CAMPAIGN_LAST_STAGGER_PULL_AT_KEY, String(Math.max(0, Math.round(ts))));
}

export function getCampaignPagePullMap(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CAMPAIGN_PAGE_LAST_PULL_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function setPageLastAutoPullAt(pageId: string, ts = Date.now()): void {
  if (typeof window === 'undefined' || !pageId) return;
  try {
    const current = getCampaignPagePullMap();
    current[pageId] = Math.max(0, Math.round(ts));
    window.localStorage.setItem(CAMPAIGN_PAGE_LAST_PULL_MAP_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage errors
  }
}

export function markAllPagesPulledAt(pages: FacebookPage[], ts = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getCampaignPagePullMap();
    const rounded = Math.max(0, Math.round(ts));
    for (const p of pages) {
      if (p?.id) current[p.id] = rounded;
    }
    window.localStorage.setItem(CAMPAIGN_PAGE_LAST_PULL_MAP_KEY, JSON.stringify(current));
    setLastCampaignStaggerPullAt(rounded);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Picks at most ONE Facebook Page whose campaigns are stale (>= 60m since last pull),
 * rotating round-robin from oldest-synced to newest-synced so campaign pulls are
 * staggered gently over time instead of hitting Meta Graph API all at once.
 */
export function pickNextStaggeredPage(
  pages: FacebookPage[],
  campaigns: Campaign[],
  now = Date.now()
): FacebookPage | null {
  if (pages.length === 0) return null;
  const pullMap = getCampaignPagePullMap();
  const activePageIds = new Set(
    campaigns.filter((c) => c.status === 'Active' && c.pageId).map((c) => c.pageId)
  );

  const candidates = pages
    .map((page) => {
      const localTs = pullMap[page.id] || 0;
      const docTs = page.lastSyncedAt instanceof Date ? page.lastSyncedAt.getTime() : 0;
      const lastPull = Math.max(localTs, Number.isFinite(docTs) ? docTs : 0);
      return {
        page,
        lastPull,
        hasActive: activePageIds.has(page.id),
      };
    })
    .filter((item) => now - item.lastPull >= CAMPAIGN_PAGE_COOLDOWN_MS);

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.lastPull !== b.lastPull) return a.lastPull - b.lastPull;
    if (a.hasActive !== b.hasActive) return a.hasActive ? -1 : 1;
    return a.page.pageName.localeCompare(b.page.pageName);
  });

  return candidates[0].page;
}
