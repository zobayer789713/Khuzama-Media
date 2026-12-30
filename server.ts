import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

const shareRangeCache = new Map<string, { fetchedAt: number; data: any }>();
const SHARE_RANGE_TTL_MS = 45_000;

function sanitizeIsoDate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const dt = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return '';
  return s;
}

function normalizeIsoDateRange(rawSince: unknown, rawUntil: unknown): { since: string; until: string } | null {
  const a = sanitizeIsoDate(rawSince);
  const b = sanitizeIsoDate(rawUntil);
  if (!a && !b) return null;
  const s = a || b;
  const u = b || a;
  return s <= u ? { since: s, until: u } : { since: u, until: s };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();
const BOOTSTRAP_ADMIN_EMAILS = new Set(['hridoy.az789@gmail.com', 'bunonghar17@gmail.com']);
const META_GRAPH_VERSION = 'v21.0';
const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;

interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

const requirePermission = (allowedPerms: string[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing authentication token.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty authentication token.' });
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(token);
      if (!decoded.email_verified || !decoded.email) {
        res.status(403).json({ error: 'Forbidden: Verified email required.' });
        return;
      }

      const emailLower = decoded.email.toLowerCase();
      if (BOOTSTRAP_ADMIN_EMAILS.has(emailLower)) {
        req.user = decoded;
        next();
        return;
      }

      const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
      const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(
        dbId
      )}/documents/team_users/${encodeURIComponent(emailLower)}`;

      const userResp = await fetch(docUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!userResp.ok) {
        res.status(403).json({ error: 'Forbidden: Account does not have workspace access.' });
        return;
      }

      const docJson = (await userResp.json().catch(() => null)) as {
        fields?: {
          status?: { stringValue?: string };
          role?: { stringValue?: string };
          permissions?: { mapValue?: { fields?: Record<string, { booleanValue?: boolean }> } };
        };
      } | null;

      const fields = docJson?.fields;
      const status = fields?.status?.stringValue;
      const role = fields?.role?.stringValue;
      const permsMap = fields?.permissions?.mapValue?.fields || {};

      if (status !== 'Active') {
        res.status(403).json({ error: 'Forbidden: User account is suspended or inactive.' });
        return;
      }

      const hasAllowedPerm =
        role === 'admin' ||
        allowedPerms.some((p) => permsMap[p]?.booleanValue === true);

      if (!hasAllowedPerm) {
        res.status(403).json({ error: 'Forbidden: You lack permission for this Meta API operation.' });
        return;
      }

      req.user = decoded;
      next();
    } catch (err) {
      console.error('Token verification failed:', err);
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
    }
  };
};

function sanitizeAdAccountId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim().replace(/^act_/i, '');
  if (!/^\d{4,32}$/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeMetaId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!/^[a-zA-Z0-9_]{3,64}$/.test(trimmed)) return null;
  return trimmed;
}

function getMetaAccessToken(): string | null {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  return token && token.length > 0 ? token : null;
}

interface MetaGraphError {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
}

async function metaGraphFetch<T = any>(
  endpointPath: string,
  options: { method?: 'GET' | 'POST'; params?: Record<string, string>; body?: URLSearchParams } = {}
): Promise<T> {
  const accessToken = getMetaAccessToken();
  if (!accessToken) {
    const err = new Error(
      'META_ACCESS_TOKEN is not configured on the server. Add your Meta System User Access Token in Settings -> Secrets to enable live Meta Marketing API sync.'
    ) as Error & { status?: number; code?: string };
    err.status = 400;
    err.code = 'META_TOKEN_MISSING';
    throw err;
  }

  const url = new URL(`${META_GRAPH_BASE}${endpointPath}`);
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, v);
    }
  }

  const method = options.method || 'GET';
  if (method === 'GET') {
    url.searchParams.set('access_token', accessToken);
  }

  const fetchInit: RequestInit = {
    method,
    headers: {
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(25_000),
  };

  if (method === 'POST') {
    const form = options.body || new URLSearchParams();
    form.set('access_token', accessToken);
    fetchInit.body = form;
  }

  const response = await fetch(url.toString(), fetchInit);
  const data = (await response.json().catch(() => ({}))) as T & { error?: MetaGraphError };

  if (!response.ok || data.error) {
    const metaErr = data.error;
    const code = metaErr?.code;
    let userMessage = metaErr?.error_user_msg || metaErr?.message || `Meta API HTTP ${response.status}`;

    if (code === 190) {
      userMessage = 'Meta access token has expired or is invalid. Update META_ACCESS_TOKEN in server secrets.';
    } else if (code === 17 || code === 4 || code === 80004) {
      userMessage = 'Meta Marketing API rate limit reached. Please retry in a few minutes.';
    } else if (code === 200 || code === 10 || code === 294) {
      userMessage =
        'Missing required Meta API permissions (ads_read / ads_management / pages_read_engagement) for this asset.';
    }

    const err = new Error(userMessage) as Error & { status?: number; metaCode?: number };
    err.status = response.status >= 400 ? response.status : 400;
    err.metaCode = code;
    throw err;
  }

  return data;
}

const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'TWD']);

function minorUnitsToMajor(value: string | number | undefined, currency = 'USD'): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? num : Math.round(num) / 100;
}

function majorToMinorUnits(value: number, currency = 'USD'): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? Math.round(value) : Math.round(value * 100);
}

const TARGET_ACCOUNT_IDS = new Set(['1780151276419080']);
const TARGET_ACCOUNT_NAME_TOKENS = [
  'marhabafood',
  '3052bunongharfoxpro',
  '3052bunonghar',
  '3051pasoorifoxpro',
  '3051pasoori',
  'tasnimbusiness',
];

const EXCLUDED_ACCOUNT_NAME_TOKENS = ['zarvistudio', 'b036marhabafood', 'b036marhaba'];

function isAllowedTargetMetaAccount(acc: { id?: string; account_id?: string; name?: string }): boolean {
  const cleanId = (acc.account_id || acc.id || '').trim().toLowerCase().replace(/^act_/, '');
  const normName = (acc.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (normName && EXCLUDED_ACCOUNT_NAME_TOKENS.some((tok) => normName.includes(tok))) {
    return false;
  }
  if (cleanId && TARGET_ACCOUNT_IDS.has(cleanId)) return true;
  if (!normName) return false;
  return TARGET_ACCOUNT_NAME_TOKENS.some((tok) => normName === tok || normName.includes(tok));
}

function mapMetaAccountStatus(statusCode: number): 'Active' | 'Disabled' | 'In Review' {
  // Meta account_status codes: 1 = ACTIVE, 2 = DISABLED, 3 = UNSETTLED, 7 = PENDING_RISK_REVIEW,
  // 8 = PENDING_SETTLEMENT, 9 = IN_GRACE_PERIOD, 100 = PENDING_CLOSURE, 101 = CLOSED
  if (statusCode === 1) return 'Active';
  if (statusCode === 7 || statusCode === 8 || statusCode === 9) return 'In Review';
  return 'Disabled';
}

function isMetaLiveEntityStatus(status?: string): boolean {
  const s = (status || '').toUpperCase();
  return s === 'ACTIVE' || s === 'IN_PROCESS';
}

function isMetaEndedEntityStatus(status?: string): boolean {
  const s = (status || '').toUpperCase();
  return s === 'COMPLETED' || s === 'ENDED' || s === 'ARCHIVED' || s === 'DELETED';
}

function mapMetaCampaignStatus(
  effectiveStatus?: string,
  stopTime?: string,
  hasOngoingAdset = false,
  options: {
    campaignStopTime?: string;
    hasExplicitFutureActiveAdset?: boolean;
    hasAdsets?: boolean;
    allAdsetsEnded?: boolean;
    hasAnyPastAdsetEnd?: boolean;
    allAdsInactive?: boolean;
  } = {}
): 'Active' | 'Paused' | 'Completed' {
  const s = (effectiveStatus || '').toUpperCase();
  if (isMetaEndedEntityStatus(s)) {
    return 'Completed';
  }
  const now = Date.now();
  const campaignStopMs = options.campaignStopTime ? Date.parse(options.campaignStopTime) : NaN;
  const campaignStopPassed =
    Number.isFinite(campaignStopMs) && campaignStopMs < now && !options.hasExplicitFutureActiveAdset;

  const stopMs = stopTime ? Date.parse(stopTime) : NaN;
  const hasEnded =
    campaignStopPassed ||
    Boolean(options.allAdsetsEnded) ||
    (!hasOngoingAdset && Number.isFinite(stopMs) && stopMs < now);

  if (s === 'WITH_ISSUES') {
    return hasEnded || options.hasAnyPastAdsetEnd ? 'Completed' : 'Paused';
  }
  if (isMetaLiveEntityStatus(s)) {
    if (hasEnded) return 'Completed';
    if (options.hasAdsets && !hasOngoingAdset) {
      return options.hasAnyPastAdsetEnd ? 'Completed' : 'Paused';
    }
    if (options.allAdsInactive) {
      return options.hasAnyPastAdsetEnd ? 'Completed' : 'Paused';
    }
    return 'Active';
  }
  if (hasEnded) return 'Completed';
  return 'Paused';
}

const PURCHASE_ACTION_TYPES = [
  'omni_purchase',
  'offsite_conversion.fb_pixel_purchase',
  'purchase',
  'onsite_web_purchase',
  'onsite_web_app_purchase',
];
const MESSAGE_ACTION_TYPES = [
  'onsite_conversion.messaging_conversation_started_7d',
  'onsite_conversion.total_messaging_connection',
  'onsite_conversion.messaging_first_reply',
  'onsite_conversion.messaging_user_depth_2_message_send',
  'messaging_conversation_started_7d',
];
const LEAD_ACTION_TYPES = [
  'onsite_conversion.lead_grouped',
  'offsite_conversion.fb_pixel_lead',
  'lead',
];

function pickActionCount(actions: Array<{ action_type: string; value: string }> | undefined, priorityTypes: string[]): number {
  if (!Array.isArray(actions)) return 0;
  for (const t of priorityTypes) {
    const match = actions.find((a) => a.action_type === t);
    if (match) {
      const val = Number(match.value || 0);
      if (Number.isFinite(val) && val > 0) return val;
    }
  }
  return 0;
}

function pickFirstPositiveAction(actions: Array<{ action_type?: string; value?: string }> | undefined): number {
  if (!Array.isArray(actions)) return 0;
  for (const a of actions) {
    const val = Number(a?.value || 0);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return 0;
}

function extractVideo3sViews(row: any): number {
  return pickActionCount(row?.actions, ['video_view']);
}

function extractVideoThruPlays(row: any): number {
  const fromPriority = pickActionCount(row?.video_thruplay_watched_actions, ['video_view']);
  if (fromPriority > 0) return fromPriority;
  return pickFirstPositiveAction(row?.video_thruplay_watched_actions);
}

function extractOutboundClicks(row: any): number {
  const fromPriority = pickActionCount(row?.outbound_clicks, ['outbound_click']);
  if (fromPriority > 0) return fromPriority;
  return pickFirstPositiveAction(row?.outbound_clicks);
}

function extractPurchaseRoas(row: any, spend: number, purchaseValue: number): number {
  const fromMeta =
    pickActionCount(row?.purchase_roas, PURCHASE_ACTION_TYPES) ||
    pickFirstPositiveAction(row?.purchase_roas);
  if (fromMeta > 0) return Number(fromMeta.toFixed(2));
  if (spend > 0 && purchaseValue > 0) return Number((purchaseValue / spend).toFixed(2));
  return 0;
}

function computeRatePct(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0 || numerator <= 0) {
    return 0;
  }
  return Number(Math.min(100, (numerator / denominator) * 100).toFixed(2));
}

async function fetchActiveCampaignCount(cleanId: string): Promise<number> {
  try {
    let activeCount = 0;
    let afterCursor: string | undefined;
    const filtering = JSON.stringify([
      { field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'IN_PROCESS'] },
    ]);
    for (let pageIdx = 0; pageIdx < 3; pageIdx++) {
      const res = await metaGraphFetch<{
        data?: RawMetaCampaign[];
        paging?: { cursors?: { after?: string }; next?: string };
      }>(`/act_${cleanId}/campaigns`, {
        params: {
          fields:
            'id,status,effective_status,start_time,stop_time,updated_time,adsets.limit(15){status,effective_status,start_time,end_time},ads.limit(6){status,effective_status}',
          filtering,
          limit: '150',
          ...(afterCursor ? { after: afterCursor } : {}),
        },
      });
      if (Array.isArray(res.data)) {
        for (const c of res.data) {
          if (resolveFinalCampaignStatus(c, { adsLimit: 6 }) === 'Active') {
            activeCount++;
          }
        }
      }
      const nextAfter = res.paging?.next ? res.paging?.cursors?.after : undefined;
      if (!nextAfter) break;
      afterCursor = nextAfter;
    }
    return activeCount;
  } catch {
    return 0;
  }
}

const DEFAULT_META_TIMEZONE = 'Asia/Dhaka';

function formatDateInTimeZone(date: Date, timeZone = DEFAULT_META_TIMEZONE): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || DEFAULT_META_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function buildInclusiveTimeRange(daysBack: number, timeZone = DEFAULT_META_TIMEZONE): { since: string; until: string } {
  const now = new Date();
  const sinceDate = new Date(now.getTime() - daysBack * 86_400_000);
  return {
    since: formatDateInTimeZone(sinceDate, timeZone),
    until: formatDateInTimeZone(now, timeZone),
  };
}

function applyInclusiveDateRangeParams(
  params: Record<string, string>,
  options: { datePreset?: string; since?: string; until?: string; timeZone?: string }
): void {
  const tz = options.timeZone || DEFAULT_META_TIMEZONE;
  const preset = options.datePreset || 'maximum';
  if (options.since && options.until) {
    params.time_range = JSON.stringify({ since: options.since, until: options.until });
    return;
  }
  // Meta Graph API rolling presets (last_7d, last_30d, last_90d) stop at yesterday and omit today's live delivery.
  // Convert them to explicit inclusive time_range up to today in the ad account's timezone.
  if (preset === 'last_7d') {
    params.time_range = JSON.stringify(buildInclusiveTimeRange(6, tz));
    return;
  }
  if (preset === 'last_30d') {
    params.time_range = JSON.stringify(buildInclusiveTimeRange(29, tz));
    return;
  }
  if (preset === 'last_90d') {
    params.time_range = JSON.stringify(buildInclusiveTimeRange(89, tz));
    return;
  }
  // 'maximum', 'today', 'yesterday', 'this_month' natively resolve in the ad account's timezone and include today.
  params.date_preset = preset;
}

async function fetchMonthlySpendMap(
  cleanId: string,
  timezoneName = DEFAULT_META_TIMEZONE
): Promise<Record<string, number>> {
  const monthlySpend: Record<string, number> = {};
  try {
    const tz = timezoneName || DEFAULT_META_TIMEZONE;
    const until = formatDateInTimeZone(new Date(), tz);
    const [untilYear, untilMonth] = until.split('-').map(Number);
    const startUtc = new Date(Date.UTC(untilYear, (untilMonth || 1) - 12, 1));
    const since = `${startUtc.getUTCFullYear()}-${String(startUtc.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const res = await metaGraphFetch<{ data?: Array<{ date_start?: string; spend?: string }> }>(
      `/act_${cleanId}/insights`,
      {
        params: {
          time_increment: 'monthly',
          time_range: JSON.stringify({ since, until }),
          fields: 'spend',
          limit: '24',
        },
      }
    );
    for (const row of res.data || []) {
      const mk = (row.date_start || '').slice(0, 7);
      const spend = Number(row.spend || 0);
      if (/^\d{4}-\d{2}$/.test(mk) && Number.isFinite(spend)) {
        monthlySpend[mk] = Number(spend.toFixed(2));
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return monthlySpend;
}

async function fetchAccountOverviewFromMeta(cleanId: string) {
  const account = await metaGraphFetch<{
    id: string;
    account_id: string;
    name?: string;
    account_status?: number;
    currency?: string;
    spend_cap?: string;
    amount_spent?: string;
    balance?: string;
    timezone_name?: string;
  }>(`/act_${cleanId}`, {
    params: {
      fields: 'id,account_id,name,account_status,currency,spend_cap,amount_spent,balance,timezone_name',
    },
  });

  const currency = account.currency || 'USD';
  const amountSpent = minorUnitsToMajor(account.amount_spent, currency);
  const metaSpendCap = minorUnitsToMajor(account.spend_cap, currency);
  const outstandingBalance = minorUnitsToMajor(account.balance, currency);

  const accountTz = account.timezone_name || DEFAULT_META_TIMEZONE;
  let spentToday = 0;
  let spentThisMonth = 0;
  const [insightsOutcome, activeCampaignCount, monthlySpend] = await Promise.all([
    Promise.all([
      metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
        params: { date_preset: 'today', fields: 'spend' },
      }),
      metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
        params: { date_preset: 'this_month', fields: 'spend' },
      }),
    ]).catch(() => null),
    fetchActiveCampaignCount(cleanId),
    fetchMonthlySpendMap(cleanId, accountTz),
  ]);

  if (insightsOutcome) {
    spentToday = Number(insightsOutcome[0].data?.[0]?.spend || 0);
    spentThisMonth = Number(insightsOutcome[1].data?.[0]?.spend || 0);
  }
  const nowMk = formatDateInTimeZone(new Date(), accountTz).slice(0, 7);
  if (spentThisMonth > 0 && (monthlySpend[nowMk] === undefined || spentThisMonth > monthlySpend[nowMk])) {
    monthlySpend[nowMk] = Number(spentThisMonth.toFixed(2));
  }

  return {
    metaAccountId: account.id || `act_${cleanId}`,
    accountName: account.name || `Meta Ad Account ${cleanId}`,
    status: mapMetaAccountStatus(Number(account.account_status ?? 1)),
    currency,
    metaActualSpendCap: metaSpendCap,
    spendingLimit: metaSpendCap > 0 ? metaSpendCap : amountSpent,
    amountSpent,
    outstandingBalance,
    activeCampaignCount,
    spentToday,
    spentThisMonth,
    monthlySpend,
    timezoneName: account.timezone_name || 'UTC',
  };
}

async function fetchAccountBillingSnapshot(cleanId: string) {
  const account = await metaGraphFetch<{
    id: string;
    account_id: string;
    name?: string;
    account_status?: number;
    currency?: string;
    spend_cap?: string;
    amount_spent?: string;
    balance?: string;
    timezone_name?: string;
  }>(`/act_${cleanId}`, {
    params: {
      fields: 'id,account_id,name,account_status,currency,spend_cap,amount_spent,balance,timezone_name',
    },
  });

  const currency = account.currency || 'USD';
  const amountSpent = minorUnitsToMajor(account.amount_spent, currency);
  const metaSpendCap = minorUnitsToMajor(account.spend_cap, currency);
  const outstandingBalance = minorUnitsToMajor(account.balance, currency);

  return {
    metaAccountId: account.id || `act_${cleanId}`,
    accountName: (account.name || `Meta Ad Account ${cleanId}`).trim(),
    status: mapMetaAccountStatus(Number(account.account_status ?? 1)),
    currency,
    spendingLimit: metaSpendCap > 0 ? metaSpendCap : amountSpent,
    amountSpent,
    outstandingBalance,
    timezoneName: account.timezone_name || DEFAULT_META_TIMEZONE,
  };
}

type RawMetaCampaign = {
  id: string;
  name: string;
  status: string;
  effective_status?: string;
  objective?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  start_time?: string;
  stop_time?: string;
  updated_time?: string;
  promoted_object?: { page_id?: string };
  adsets?: {
    data?: Array<{
      status?: string;
      effective_status?: string;
      promoted_object?: { page_id?: string };
      start_time?: string;
      end_time?: string;
      optimization_goal?: string;
      destination_type?: string;
    }>;
  };
  ads?: {
    data?: Array<{
      status?: string;
      effective_status?: string;
      creative?: {
        id?: string;
        actor_id?: string;
        image_url?: string;
        thumbnail_url?: string;
        object_story_spec?: {
          page_id?: string;
          photo_data?: { url?: string };
          link_data?: {
            picture?: string;
            image_url?: string;
            child_attachments?: Array<{ picture?: string; image_url?: string }>;
          };
          video_data?: { image_url?: string };
          template_data?: {
            child_attachments?: Array<{ picture?: string; image_url?: string }>;
          };
        };
        effective_object_story_id?: string;
      };
    }>;
    paging?: { next?: string };
  };
};

function sanitizeHttpsImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) return '';
  if (!/^https:\/\//i.test(trimmed)) return '';
  return trimmed;
}

function extractCampaignCreativeMedia(c: RawMetaCampaign): {
  highResUrl: string;
  fallbackThumbUrl: string;
  creativeId: string;
  storyId: string;
} {
  const ads = c.ads?.data || [];
  if (ads.length === 0) {
    return { highResUrl: '', fallbackThumbUrl: '', creativeId: '', storyId: '' };
  }

  // Prefer active/delivering ads first so the thumbnail reflects the live post
  const prioritized = [...ads].sort((a, b) => {
    const aActive = (a.effective_status || a.status || '').toUpperCase() === 'ACTIVE' ? 0 : 1;
    const bActive = (b.effective_status || b.status || '').toUpperCase() === 'ACTIVE' ? 0 : 1;
    return aActive - bActive;
  });

  let highResUrl = '';
  let fallbackThumbUrl = '';
  let creativeId = '';
  let storyId = '';

  for (const ad of prioritized) {
    const cr = ad.creative;
    if (!cr) continue;
    if (!creativeId && cr.id && /^\d+$/.test(cr.id)) creativeId = cr.id;
    if (!storyId && cr.effective_object_story_id) storyId = cr.effective_object_story_id;

    if (!highResUrl) {
      const candidates = [
        cr.image_url,
        cr.object_story_spec?.photo_data?.url,
        cr.object_story_spec?.video_data?.image_url,
        cr.object_story_spec?.link_data?.image_url,
        cr.object_story_spec?.link_data?.picture,
        cr.object_story_spec?.link_data?.child_attachments?.[0]?.image_url,
        cr.object_story_spec?.link_data?.child_attachments?.[0]?.picture,
        cr.object_story_spec?.template_data?.child_attachments?.[0]?.image_url,
        cr.object_story_spec?.template_data?.child_attachments?.[0]?.picture,
      ];
      for (const cand of candidates) {
        const clean = sanitizeHttpsImageUrl(cand);
        if (clean) {
          highResUrl = clean;
          break;
        }
      }
    }

    if (!fallbackThumbUrl) {
      const thumb = sanitizeHttpsImageUrl(cr.thumbnail_url);
      if (thumb) fallbackThumbUrl = thumb;
    }

    if (highResUrl) break;
  }

  return { highResUrl, fallbackThumbUrl, creativeId, storyId };
}

function resolvePageIdFromCampaign(c: RawMetaCampaign): string {
  if (c.promoted_object?.page_id) return c.promoted_object.page_id;
  const adsetPageId = c.adsets?.data?.find((a) => a.promoted_object?.page_id)?.promoted_object?.page_id;
  if (adsetPageId) return adsetPageId;
  const creativeSpecPageId = c.ads?.data?.find((ad) => ad.creative?.object_story_spec?.page_id)?.creative
    ?.object_story_spec?.page_id;
  if (creativeSpecPageId) return creativeSpecPageId;
  const actorId = c.ads?.data?.find((ad) => ad.creative?.actor_id)?.creative?.actor_id;
  if (actorId && /^\d+$/.test(actorId)) return actorId;
  const storyId = c.ads?.data?.find((ad) => ad.creative?.effective_object_story_id)?.creative
    ?.effective_object_story_id;
  if (storyId && storyId.includes('_')) {
    const prefix = storyId.split('_')[0];
    if (/^\d+$/.test(prefix)) return prefix;
  }
  return 'unassigned';
}

function resolveCampaignSchedule(c: RawMetaCampaign): {
  startTime: string;
  stopTime: string;
  hasOngoingAdset: boolean;
  hasExplicitFutureActiveAdset: boolean;
  hasAdsets: boolean;
  allAdsetsEnded: boolean;
  hasAnyPastAdsetEnd: boolean;
} {
  const adsets = c.adsets?.data || [];
  const adsetStarts = adsets
    .map((a) => a.start_time)
    .filter((v): v is string => Boolean(v))
    .sort((a, b) => Date.parse(a) - Date.parse(b));

  const now = Date.now();
  const futureAdsetEnds = adsets
    .map((a) => a.end_time)
    .filter((v): v is string => Boolean(v))
    .filter((v) => {
      const endMs = Date.parse(v);
      return Number.isFinite(endMs) && endMs >= now;
    })
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  const allAdsetEnds = adsets
    .map((a) => a.end_time)
    .filter((v): v is string => Boolean(v))
    .sort((a, b) => Date.parse(b) - Date.parse(a));

  const hasOngoingAdset = adsets.some((a) => {
    const adsetEff = a.effective_status || a.status;
    if (!isMetaLiveEntityStatus(adsetEff)) {
      return false;
    }
    if (!a.end_time) return true;
    const endMs = Date.parse(a.end_time);
    return Number.isFinite(endMs) && endMs >= now;
  });

  const hasExplicitFutureActiveAdset = adsets.some((a) => {
    const adsetEff = a.effective_status || a.status;
    if (!isMetaLiveEntityStatus(adsetEff) || !a.end_time) {
      return false;
    }
    const endMs = Date.parse(a.end_time);
    return Number.isFinite(endMs) && endMs >= now;
  });

  const hasAnyPastAdsetEnd = adsets.some((a) => {
    if (!a.end_time) return false;
    const endMs = Date.parse(a.end_time);
    return Number.isFinite(endMs) && endMs < now;
  });

  const allAdsetsEnded =
    adsets.length > 0 &&
    adsets.every((a) => {
      const adsetEff = a.effective_status || a.status;
      if (isMetaEndedEntityStatus(adsetEff)) return true;
      if (a.end_time) {
        const endMs = Date.parse(a.end_time);
        if (Number.isFinite(endMs) && endMs < now) return true;
      }
      return false;
    });

  const resolvedAdsetStop =
    futureAdsetEnds[0] || (hasOngoingAdset ? '' : allAdsetEnds[0] || '');

  return {
    startTime: c.start_time || adsetStarts[0] || '',
    stopTime: c.stop_time || resolvedAdsetStop,
    hasOngoingAdset,
    hasExplicitFutureActiveAdset,
    hasAdsets: adsets.length > 0,
    allAdsetsEnded,
    hasAnyPastAdsetEnd,
  };
}

function resolveFinalCampaignStatus(
  c: RawMetaCampaign,
  options: {
    spend?: number;
    budget?: number;
    budgetType?: 'daily' | 'lifetime';
    dailySeries?: Array<{ date: string; spend: number; impressions: number }>;
    allowSpendDormancyCheck?: boolean;
    adsLimit?: number;
  } = {}
): 'Active' | 'Paused' | 'Completed' {
  const sched = resolveCampaignSchedule(c);
  const ads = c.ads?.data || [];
  const adsCheckedAll =
    ads.length > 0 && !c.ads?.paging?.next && (options.adsLimit ? ads.length < options.adsLimit : true);
  const hasLiveAd = ads.some((ad) => isMetaLiveEntityStatus(ad.effective_status || ad.status));
  const allAdsInactive = adsCheckedAll && !hasLiveAd;

  const baseStatus = mapMetaCampaignStatus(
    c.effective_status || c.status,
    sched.stopTime,
    sched.hasOngoingAdset,
    {
      campaignStopTime: c.stop_time,
      hasExplicitFutureActiveAdset: sched.hasExplicitFutureActiveAdset,
      hasAdsets: sched.hasAdsets,
      allAdsetsEnded: sched.allAdsetsEnded,
      hasAnyPastAdsetEnd: sched.hasAnyPastAdsetEnd,
      allAdsInactive,
    }
  );

  if (baseStatus !== 'Active' || !options.allowSpendDormancyCheck) {
    return baseStatus;
  }

  const now = Date.now();
  const s = (c.effective_status || c.status || '').toUpperCase();
  const startMs = sched.startTime ? Date.parse(sched.startTime) : NaN;
  const updatedMs = c.updated_time ? Date.parse(c.updated_time) : NaN;
  const daysSinceStart = Number.isFinite(startMs) ? (now - startMs) / 86_400_000 : 0;
  const daysSinceUpdated = Number.isFinite(updatedMs) ? (now - updatedMs) / 86_400_000 : daysSinceStart;

  let lastActiveMs = NaN;
  for (const pt of options.dailySeries || []) {
    if ((pt.spend || 0) > 0 || (pt.impressions || 0) > 0) {
      const ptMs = Date.parse(pt.date);
      if (Number.isFinite(ptMs) && (!Number.isFinite(lastActiveMs) || ptMs > lastActiveMs)) {
        lastActiveMs = ptMs;
      }
    }
  }
  const daysSinceLastActivity = Number.isFinite(lastActiveMs) ? (now - lastActiveMs) / 86_400_000 : Infinity;

  if (s === 'IN_PROCESS' && daysSinceStart > 30 && daysSinceLastActivity > 30) {
    return 'Paused';
  }

  if (
    options.budgetType === 'lifetime' &&
    (options.budget || 0) > 0 &&
    (options.spend || 0) >= (options.budget || 0) * 0.98 &&
    daysSinceStart > 14 &&
    daysSinceLastActivity > 14
  ) {
    return 'Completed';
  }

  if ((options.spend || 0) > 0 && daysSinceStart > 30 && daysSinceUpdated > 30 && daysSinceLastActivity > 30) {
    return options.budgetType === 'lifetime' ? 'Completed' : 'Paused';
  }

  return baseStatus;
}

function resolveAdSetRouting(c: RawMetaCampaign): { destinationType: string; optimizationGoal: string } {
  const adsets = c.adsets?.data || [];
  const dest = adsets.map((a) => a.destination_type).find((v) => Boolean(v)) || '';
  const opt = adsets.map((a) => a.optimization_goal).find((v) => Boolean(v)) || '';
  return {
    destinationType: dest.slice(0, 60),
    optimizationGoal: opt.slice(0, 60),
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

function isFatalMetaError(err: any): boolean {
  const code = Number(err?.metaCode);
  return code === 190 || code === 200 || code === 10 || code === 294;
}

function isRateLimitMetaError(err: any): boolean {
  const code = Number(err?.metaCode);
  return code === 17 || code === 4 || code === 80004 || code === 613;
}

async function fetchPaginatedMetaInsights(
  endpointPath: string,
  params: Record<string, string>,
  maxPages = 6
): Promise<any[]> {
  const rows: any[] = [];
  let afterCursor: string | undefined;
  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const res = await metaGraphFetch<{
      data?: any[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(endpointPath, {
      params: {
        ...params,
        ...(afterCursor ? { after: afterCursor } : {}),
      },
    });
    if (Array.isArray(res.data)) {
      rows.push(...res.data);
    }
    const nextAfter = res.paging?.next ? res.paging?.cursors?.after : undefined;
    if (!nextAfter) break;
    afterCursor = nextAfter;
  }
  return rows;
}

async function fetchMetaInsightsWithFallback(
  endpointPath: string,
  variants: Array<Record<string, string>>,
  maxPages = 6
): Promise<{ rows: any[]; failedError: any | null }> {
  let lastError: any = null;
  for (const params of variants) {
    try {
      const rows = await fetchPaginatedMetaInsights(endpointPath, params, maxPages);
      return { rows, failedError: null };
    } catch (err: any) {
      if (isFatalMetaError(err) || isRateLimitMetaError(err)) {
        throw err;
      }
      lastError = err;
      console.warn(`[Meta Insights Fallback] ${endpointPath} failed (${err?.metaCode || err?.status}): ${err?.message}`);
    }
  }
  return { rows: [], failedError: lastError };
}

function resolveAccurateCampaignResultCount(params: {
  objective?: string;
  destinationType?: string;
  optimizationGoal?: string;
  campaignName?: string;
  purchases: number;
  messagingConversations: number;
  leads: number;
  linkClicks: number;
  clicks: number;
}): number {
  const obj = (params.objective || '').toUpperCase();
  const dest = (params.destinationType || '').toUpperCase();
  const optGoal = (params.optimizationGoal || '').toUpperCase();
  const name = (params.campaignName || '').toLowerCase();
  const purchases = Math.max(0, Number(params.purchases || 0));
  const msgs = Math.max(0, Number(params.messagingConversations || 0));
  const leads = Math.max(0, Number(params.leads || 0));

  const isExplicitMsgDest =
    dest.includes('MESSAG') ||
    dest.includes('WHATSAPP') ||
    dest.includes('INSTAGRAM_DIRECT') ||
    dest.includes('DIRECT') ||
    optGoal === 'CONVERSATIONS' ||
    optGoal === 'MESSAGING_PURCHASE_CONVERSION' ||
    obj.includes('MESSAG') ||
    obj.includes('INBOX');

  const isExplicitWebsiteDest =
    dest === 'WEBSITE' ||
    dest === 'SHOP_AND_WEBSITE' ||
    dest === 'APP' ||
    optGoal === 'OFFSITE_CONVERSIONS' ||
    optGoal === 'VALUE' ||
    obj === 'CONVERSIONS' ||
    obj === 'PRODUCT_CATALOG_SALES';

  if (isExplicitMsgDest && !isExplicitWebsiteDest) return msgs;
  if (isExplicitWebsiteDest && !isExplicitMsgDest) {
    if (purchases > 0 || msgs === 0) return purchases;
    return msgs;
  }
  if (msgs > 0 && purchases === 0) return msgs;
  if (purchases > 0 && msgs === 0) return purchases;
  if (msgs > 0 && purchases > 0) {
    const nameLooksWeb = /\b(web|website|site|pixel|catalog|cart|checkout|landing|shop|ecom)\b/.test(name);
    const nameLooksMsg = /\b(msg|message|messages|inbox|whatsapp|wa|chat|dm)\b/.test(name);
    if (nameLooksMsg && !nameLooksWeb) return msgs;
    if (nameLooksWeb && !nameLooksMsg) return purchases;
    return msgs >= purchases ? msgs : purchases;
  }
  if (leads > 0 || obj.includes('LEAD')) return leads;
  if (
    obj.includes('SALES') ||
    obj.includes('CONVERSION') ||
    obj.includes('PURCHASE') ||
    obj.includes('CATALOG') ||
    obj.includes('ENGAGEMENT')
  ) {
    return 0;
  }
  return Math.max(0, Number(params.linkClicks || 0) || Number(params.clicks || 0));
}

function mapRawDailyRow(row: any) {
  const rowMsgs = pickActionCount(row.actions, MESSAGE_ACTION_TYPES);
  const rowLeads = pickActionCount(row.actions, LEAD_ACTION_TYPES);
  const rowPurch = pickActionCount(row.actions, PURCHASE_ACTION_TYPES);
  const rowPurchVal = pickActionCount(row.action_values, PURCHASE_ACTION_TYPES);
  const rowLinkClicks = Number(row.inline_link_clicks || 0);
  const rowOutboundClicks = extractOutboundClicks(row);
  const rowVideo3s = extractVideo3sViews(row);
  const rowThruPlays = extractVideoThruPlays(row);
  const rowResults = rowMsgs + rowLeads + rowPurch;
  const point: {
    date: string;
    spend: number;
    impressions: number;
    reach: number;
    clicks: number;
    results: number;
    purchases: number;
    messagingConversations: number;
    leads: number;
    linkClicks?: number;
    outboundClicks?: number;
    purchaseValue?: number;
    video3sViews?: number;
    videoThruPlays?: number;
  } = {
    date: String(row.date_start || ''),
    spend: Number(row.spend || 0),
    impressions: Number(row.impressions || 0),
    reach: Number(row.reach || 0),
    clicks: Number(row.clicks || 0),
    results: rowResults,
    purchases: rowPurch,
    messagingConversations: rowMsgs,
    leads: rowLeads,
  };
  if (rowLinkClicks > 0) point.linkClicks = rowLinkClicks;
  if (rowOutboundClicks > 0) point.outboundClicks = rowOutboundClicks;
  if (rowPurchVal > 0) point.purchaseValue = Number(rowPurchVal.toFixed(2));
  if (rowVideo3s > 0) point.video3sViews = rowVideo3s;
  if (rowThruPlays > 0) point.videoThruPlays = rowThruPlays;
  return point;
}

async function fetchAccountCampaignsFromMeta(
  cleanId: string,
  options: {
    datePreset?: string;
    since?: string;
    until?: string;
    currency?: string;
    timezoneName?: string;
    targetMetaPageId?: string;
    targetPageName?: string;
  } = {}
) {
  const datePreset = options.datePreset || 'maximum';
  const since = options.since || '';
  const until = options.until || '';
  const currency = options.currency || 'USD';
  const timezoneName = options.timezoneName || DEFAULT_META_TIMEZONE;
  const targetMetaPageId = (options.targetMetaPageId || '').trim();
  const targetPageName = (options.targetPageName || '').trim();
  const hasPageScope = Boolean(targetMetaPageId || targetPageName);

  // Try full creative payload first; automatically downgrade nested fields if Meta hits payload-size error (code 1)
  const campaignFieldTiers = [
    {
      limit: '60',
      adsLimit: 6,
      fields:
        'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,updated_time,promoted_object,adsets.limit(20){status,effective_status,promoted_object,start_time,end_time,optimization_goal,destination_type},ads.limit(6){status,effective_status,creative{id,actor_id,image_url,thumbnail_url,object_story_spec,effective_object_story_id}}',
    },
    {
      limit: '60',
      adsLimit: 6,
      fields:
        'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,updated_time,promoted_object,adsets.limit(20){status,effective_status,promoted_object,start_time,end_time,optimization_goal,destination_type},ads.limit(6){status,effective_status,creative{id,actor_id,image_url,thumbnail_url,effective_object_story_id}}',
    },
    {
      limit: '40',
      adsLimit: 4,
      fields:
        'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,updated_time,promoted_object,adsets.limit(15){status,effective_status,promoted_object,start_time,end_time,optimization_goal,destination_type},ads.limit(4){status,effective_status,creative{id,actor_id,effective_object_story_id,object_story_spec{page_id}}}',
    },
    {
      limit: '100',
      adsLimit: 0,
      fields:
        'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,updated_time,promoted_object,adsets.limit(15){status,effective_status,promoted_object,start_time,end_time,optimization_goal,destination_type}',
    },
  ];

  const rawCampaigns: RawMetaCampaign[] = [];
  let campaignsLoaded = false;
  let usedAdsLimit = 6;
  let lastCampaignErr: any = null;
  const activeFilter = JSON.stringify([
    { field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'IN_PROCESS'] },
  ]);

  for (const tier of campaignFieldTiers) {
    rawCampaigns.length = 0;
    const seenCampaignIds = new Set<string>();
    try {
      // 1. Always fetch all Active / delivering campaigns first so they are never omitted on huge accounts
      let activeCursor: string | undefined;
      for (let pageIdx = 0; pageIdx < 6; pageIdx++) {
        const activeRes = await metaGraphFetch<{
          data?: RawMetaCampaign[];
          paging?: { cursors?: { after?: string }; next?: string };
        }>(`/act_${cleanId}/campaigns`, {
          params: {
            fields: tier.fields,
            filtering: activeFilter,
            limit: tier.limit,
            ...(activeCursor ? { after: activeCursor } : {}),
          },
        });
        for (const c of activeRes.data || []) {
          if (c?.id && !seenCampaignIds.has(c.id)) {
            seenCampaignIds.add(c.id);
            rawCampaigns.push(c);
          }
        }
        const nextAfter = activeRes.paging?.next ? activeRes.paging?.cursors?.after : undefined;
        if (!nextAfter) break;
        activeCursor = nextAfter;
      }

      // 2. Fetch full campaign history (up to 10 pages = 750–1,000 recent campaigns)
      let afterCursor: string | undefined;
      for (let pageIdx = 0; pageIdx < 10; pageIdx++) {
        const campaignsRes = await metaGraphFetch<{
          data?: RawMetaCampaign[];
          paging?: { cursors?: { after?: string }; next?: string };
        }>(`/act_${cleanId}/campaigns`, {
          params: {
            fields: tier.fields,
            limit: tier.limit,
            ...(afterCursor ? { after: afterCursor } : {}),
          },
        });
        for (const c of campaignsRes.data || []) {
          if (c?.id && !seenCampaignIds.has(c.id)) {
            seenCampaignIds.add(c.id);
            rawCampaigns.push(c);
          }
        }
        const nextAfter = campaignsRes.paging?.next ? campaignsRes.paging?.cursors?.after : undefined;
        if (!nextAfter) break;
        afterCursor = nextAfter;
      }
      campaignsLoaded = true;
      usedAdsLimit = tier.adsLimit;
      break;
    } catch (err: any) {
      if (isFatalMetaError(err) || isRateLimitMetaError(err)) {
        throw err;
      }
      lastCampaignErr = err;
      console.warn(`[Meta Campaigns Fallback] Retrying with lighter fields: ${err?.message}`);
    }
  }

  if (!campaignsLoaded && lastCampaignErr) {
    throw lastCampaignErr;
  }

  const pageIdSet = new Set<string>();
  const campaignPageMap = new Map<string, string>();

  for (const c of rawCampaigns) {
    const pId = resolvePageIdFromCampaign(c);
    campaignPageMap.set(c.id, pId);
    if (pId !== 'unassigned') pageIdSet.add(pId);
  }

  const insightFields =
    'campaign_id,spend,impressions,reach,clicks,inline_link_clicks,inline_link_click_ctr,outbound_clicks,actions,action_values,purchase_roas,video_thruplay_watched_actions,cpm,cpc,ctr';
  const fallbackInsightFields =
    'campaign_id,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,cpm,cpc,ctr';

  const primaryAggParams: Record<string, string> = {
    level: 'campaign',
    fields: insightFields,
    use_unified_attribution_setting: 'true',
    limit: '500',
  };
  applyInclusiveDateRangeParams(primaryAggParams, { datePreset, since, until, timeZone: timezoneName });

  const noUnifiedAggParams: Record<string, string> = {
    level: 'campaign',
    fields: insightFields,
    limit: '500',
  };
  applyInclusiveDateRangeParams(noUnifiedAggParams, { datePreset, since, until, timeZone: timezoneName });

  const aggVariants: Array<Record<string, string>> = [primaryAggParams, noUnifiedAggParams];
  if (!since && !until && datePreset === 'maximum') {
    const range1095 = JSON.stringify(buildInclusiveTimeRange(1095, timezoneName));
    const range365 = JSON.stringify(buildInclusiveTimeRange(365, timezoneName));
    const range179 = JSON.stringify(buildInclusiveTimeRange(179, timezoneName));
    aggVariants.push(
      // Preserve full sales/video fields using 36-month & 12-month windows if Meta v21 rejects 'maximum'
      {
        level: 'campaign',
        fields: insightFields,
        use_unified_attribution_setting: 'true',
        time_range: range1095,
        limit: '500',
      },
      {
        level: 'campaign',
        fields: insightFields,
        time_range: range1095,
        limit: '500',
      },
      {
        level: 'campaign',
        fields: insightFields,
        time_range: range365,
        limit: '500',
      },
      {
        level: 'campaign',
        fields: insightFields,
        time_range: range179,
        limit: '500',
      },
      {
        level: 'campaign',
        fields: fallbackInsightFields,
        time_range: range179,
        limit: '500',
      },
      {
        level: 'campaign',
        fields: fallbackInsightFields,
        time_range: JSON.stringify(buildInclusiveTimeRange(29, timezoneName)),
        limit: '500',
      }
    );
  } else {
    const liteAggParams: Record<string, string> = {
      level: 'campaign',
      fields: fallbackInsightFields,
      limit: '500',
    };
    applyInclusiveDateRangeParams(liteAggParams, { datePreset, since, until, timeZone: timezoneName });
    aggVariants.push(liteAggParams);
  }

  const dailyRange60 = JSON.stringify(buildInclusiveTimeRange(59, timezoneName));
  const dailyRange35 = JSON.stringify(buildInclusiveTimeRange(34, timezoneName));
  const customRange = since && until ? JSON.stringify({ since, until }) : '';

  const dailyVariants: Array<Record<string, string>> = customRange
    ? [
        {
          level: 'campaign',
          fields: insightFields,
          time_increment: '1',
          use_unified_attribution_setting: 'true',
          time_range: customRange,
          limit: '500',
        },
        {
          level: 'campaign',
          fields: insightFields,
          time_increment: '1',
          time_range: customRange,
          limit: '500',
        },
      ]
    : [
        {
          level: 'campaign',
          fields: insightFields,
          time_increment: '1',
          use_unified_attribution_setting: 'true',
          time_range: dailyRange60,
          limit: '500',
        },
        {
          level: 'campaign',
          fields: insightFields,
          time_increment: '1',
          time_range: dailyRange60,
          limit: '500',
        },
        {
          level: 'campaign',
          fields: insightFields,
          time_increment: '1',
          time_range: dailyRange35,
          limit: '500',
        },
        {
          level: 'campaign',
          fields: fallbackInsightFields,
          time_increment: '1',
          date_preset: 'this_month',
          limit: '500',
        },
      ];

  const pagesMap = new Map<string, { metaPageId: string; pageName: string; profileImageUrl: string }>();

  const fetchPagesMetadata = async (pageIds: string[]) => {
    await mapWithConcurrency(pageIds, 6, async (pId) => {
      if (!pId || pId === 'unassigned') return;
      try {
        const p = await metaGraphFetch<{
          id: string;
          name?: string;
          picture?: { data?: { url?: string; is_silhouette?: boolean } };
        }>(`/${pId}`, {
          params: { fields: 'id,name,picture.type(large){url,is_silhouette}' },
        });
        const picUrl = p.picture?.data?.is_silhouette ? '' : p.picture?.data?.url || '';
        pagesMap.set(pId, {
          metaPageId: p.id,
          pageName: p.name || `Page ${p.id}`,
          profileImageUrl: picUrl,
        });
      } catch {
        pagesMap.set(pId, {
          metaPageId: pId,
          pageName: `Facebook Page ${pId}`,
          profileImageUrl: '',
        });
      }
    });
  };

  let scopedRawCampaigns = rawCampaigns;
  let bulkAggResult: { rows: any[]; failedError: any | null } = { rows: [], failedError: null };
  let bulkDailyResult: { rows: any[]; failedError: any | null } = { rows: [], failedError: null };

  if (hasPageScope) {
    const matchedPageIds = new Set<string>();
    if (targetMetaPageId) {
      const hasDirectIdMatches = rawCampaigns.some((c) => campaignPageMap.get(c.id) === targetMetaPageId);
      if (hasDirectIdMatches) {
        matchedPageIds.add(targetMetaPageId);
        if (targetMetaPageId !== 'unassigned') {
          await fetchPagesMetadata([targetMetaPageId]);
        }
      }
    }

    if (targetPageName) {
      const uncachedPageIds = Array.from(pageIdSet).filter((id) => !pagesMap.has(id));
      if (uncachedPageIds.length > 0) {
        await fetchPagesMetadata(uncachedPageIds);
      }
      const normTarget = targetPageName.toLowerCase();
      for (const [pId, meta] of pagesMap.entries()) {
        if (meta.pageName.trim().toLowerCase() === normTarget) {
          matchedPageIds.add(pId);
        }
      }
    }

    scopedRawCampaigns =
      matchedPageIds.size > 0
        ? rawCampaigns.filter((c) => matchedPageIds.has(campaignPageMap.get(c.id) || 'unassigned'))
        : [];

    if (scopedRawCampaigns.length > 0) {
      const scopedCampaignIds = scopedRawCampaigns.map((c) => c.id);
      const canFilterInsights = scopedCampaignIds.length <= 50;
      const campaignFilterParam = canFilterInsights
        ? JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: scopedCampaignIds }])
        : '';

      const scopedAggVariants = campaignFilterParam
        ? aggVariants.map((v) => ({ ...v, filtering: campaignFilterParam }))
        : aggVariants;
      const scopedDailyVariants = campaignFilterParam
        ? dailyVariants.map((v) => ({ ...v, filtering: campaignFilterParam }))
        : dailyVariants;
      const insightsPageCap = canFilterInsights ? 10 : 20;

      const [aggRes, dailyRes] = await Promise.all([
        fetchMetaInsightsWithFallback(`/act_${cleanId}/insights`, scopedAggVariants, insightsPageCap),
        fetchMetaInsightsWithFallback(`/act_${cleanId}/insights`, scopedDailyVariants, insightsPageCap),
      ]);
      bulkAggResult = aggRes;
      bulkDailyResult = dailyRes;
    }
  } else {
    // Full account pull: fetch Facebook Pages + Bulk account-level campaign aggregates + Bulk daily breakdown in parallel
    const [, aggRes, dailyRes] = await Promise.all([
      fetchPagesMetadata(Array.from(pageIdSet)),
      rawCampaigns.length > 0
        ? fetchMetaInsightsWithFallback(`/act_${cleanId}/insights`, aggVariants, 20)
        : Promise.resolve({ rows: [], failedError: null }),
      rawCampaigns.length > 0
        ? fetchMetaInsightsWithFallback(`/act_${cleanId}/insights`, dailyVariants, 20)
        : Promise.resolve({ rows: [], failedError: null }),
    ]);
    bulkAggResult = aggRes;
    bulkDailyResult = dailyRes;
  }

  if (bulkAggResult.failedError && bulkDailyResult.failedError && scopedRawCampaigns.length > 0) {
    throw bulkAggResult.failedError;
  }

  const aggByCampaignId = new Map<string, any>();
  for (const row of bulkAggResult.rows) {
    if (row?.campaign_id) {
      aggByCampaignId.set(String(row.campaign_id), row);
    }
  }

  const dailyMapByCampaignId = new Map<string, Map<string, ReturnType<typeof mapRawDailyRow>>>();
  for (const row of bulkDailyResult.rows) {
    const cid = row?.campaign_id ? String(row.campaign_id) : '';
    const dt = row?.date_start ? String(row.date_start) : '';
    if (!cid || !dt) continue;
    let perDate = dailyMapByCampaignId.get(cid);
    if (!perDate) {
      perDate = new Map();
      dailyMapByCampaignId.set(cid, perDate);
    }
    perDate.set(dt, mapRawDailyRow(row));
  }

  // Optional crisp 240x240 thumbnail upgrade ONLY for Active campaigns missing a high-res image (capped to 15 calls)
  const creativeMediaById = new Map<string, ReturnType<typeof extractCampaignCreativeMedia>>();
  const scheduleById = new Map<string, { startTime: string; stopTime: string; mappedStatus: 'Active' | 'Paused' | 'Completed' }>();
  const thumbByCampaignId = new Map<string, string>();
  const upgradeQueue: Array<{ campaignId: string; creativeId: string; storyId: string; hasThumb: boolean }> = [];

  const allowSpendDormancyCheck = datePreset === 'maximum' && !since && !until;
  for (const c of scopedRawCampaigns) {
    const media = extractCampaignCreativeMedia(c);
    creativeMediaById.set(c.id, media);
    const sched = resolveCampaignSchedule(c);
    const preliminaryAgg = aggByCampaignId.get(c.id);
    const preliminaryPerDate = dailyMapByCampaignId.get(c.id);
    const preliminaryDaily = preliminaryPerDate
      ? Array.from(preliminaryPerDate.values()).sort((a, b) => a.date.localeCompare(b.date))
      : [];
    const preliminarySpend = Math.max(
      Number(preliminaryAgg?.spend || 0),
      preliminaryDaily.reduce((s, d) => s + Number(d.spend || 0), 0)
    );
    const hasDailyBudget = Number(c.daily_budget || 0) > 0;
    const preliminaryBudget = hasDailyBudget
      ? minorUnitsToMajor(c.daily_budget, currency)
      : minorUnitsToMajor(c.lifetime_budget, currency);
    const mappedStatus = resolveFinalCampaignStatus(c, {
      spend: preliminarySpend,
      budget: preliminaryBudget,
      budgetType: hasDailyBudget ? 'daily' : 'lifetime',
      dailySeries: preliminaryDaily,
      allowSpendDormancyCheck,
      adsLimit: usedAdsLimit,
    });
    scheduleById.set(c.id, {
      startTime: sched.startTime,
      stopTime: sched.stopTime,
      mappedStatus,
    });

    const initialThumb = media.highResUrl || media.fallbackThumbUrl;
    if (initialThumb) thumbByCampaignId.set(c.id, initialThumb);

    if (!media.highResUrl && (media.creativeId || media.storyId) && mappedStatus === 'Active' && upgradeQueue.length < 10) {
      upgradeQueue.push({
        campaignId: c.id,
        creativeId: media.creativeId,
        storyId: media.storyId,
        hasThumb: Boolean(initialThumb),
      });
    }
  }

  if (upgradeQueue.length > 0) {
    await mapWithConcurrency(upgradeQueue, 4, async (item) => {
      if (item.creativeId) {
        const hiRes = await metaGraphFetch<{ thumbnail_url?: string; image_url?: string }>(`/${item.creativeId}`, {
          params: {
            fields: 'image_url,thumbnail_url',
            thumbnail_width: '240',
            thumbnail_height: '240',
          },
        }).catch(() => null);
        const upgraded =
          sanitizeHttpsImageUrl(hiRes?.image_url) || sanitizeHttpsImageUrl(hiRes?.thumbnail_url);
        if (upgraded) {
          thumbByCampaignId.set(item.campaignId, upgraded);
          return;
        }
      }
      if (!item.hasThumb && item.storyId && /^\d+_\d+$/.test(item.storyId)) {
        const postRes = await metaGraphFetch<{ full_picture?: string }>(`/${item.storyId}`, {
          params: { fields: 'full_picture' },
        }).catch(() => null);
        const postPic = sanitizeHttpsImageUrl(postRes?.full_picture);
        if (postPic) thumbByCampaignId.set(item.campaignId, postPic);
      }
    });
  }

  // Safety fill: if any campaign with spend in aggregate missed bulk daily pagination, fetch its daily rows directly (Active first)
  const missingDailyCap = hasPageScope ? 15 : 30;
  const missingDailySpendIds = scopedRawCampaigns
    .filter((c) => {
      const agg = aggByCampaignId.get(c.id);
      return Number(agg?.spend || 0) > 0 && !dailyMapByCampaignId.has(c.id);
    })
    .sort((a, b) => {
      const aActive = scheduleById.get(a.id)?.mappedStatus === 'Active' ? 0 : 1;
      const bActive = scheduleById.get(b.id)?.mappedStatus === 'Active' ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return Number(aggByCampaignId.get(b.id)?.spend || 0) - Number(aggByCampaignId.get(a.id)?.spend || 0);
    })
    .slice(0, missingDailyCap)
    .map((c) => c.id);

  if (missingDailySpendIds.length > 0) {
    await mapWithConcurrency(missingDailySpendIds, 5, async (cid) => {
      const res = await metaGraphFetch<{ data?: any[] }>(`/${cid}/insights`, {
        params: {
          fields: insightFields,
          time_increment: '1',
          time_range: customRange || dailyRange60,
          limit: '100',
        },
      }).catch(() => null);
      if (Array.isArray(res?.data) && res.data.length > 0) {
        const perDate = new Map<string, ReturnType<typeof mapRawDailyRow>>();
        for (const row of res.data) {
          if (row?.date_start) perDate.set(String(row.date_start), mapRawDailyRow(row));
        }
        dailyMapByCampaignId.set(cid, perDate);
      }
    });
  }

  const nonNeg = (val: unknown): number => {
    const n = Number(val ?? 0);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  };

  const syncedCampaigns = scopedRawCampaigns.map((c) => {
    const pId = campaignPageMap.get(c.id) || 'unassigned';
    const pageMeta = pagesMap.get(pId) || {
      metaPageId: pId,
      pageName: pId === 'unassigned' ? 'General Campaigns' : `Facebook Page ${pId}`,
      profileImageUrl: '',
    };

    const sched = scheduleById.get(c.id) || {
      startTime: '',
      stopTime: '',
      mappedStatus: 'Paused' as const,
    };
    const agg = aggByCampaignId.get(c.id);
    const perDate = dailyMapByCampaignId.get(c.id);
    const dailySeries = perDate
      ? Array.from(perDate.values())
          .sort((a, b) => a.date.localeCompare(b.date))
          .slice(-90)
      : [];

    const dailySpend = nonNeg(dailySeries.reduce((s, d) => s + nonNeg(d.spend), 0).toFixed(2));
    const dailyImpr = dailySeries.reduce((s, d) => s + nonNeg(d.impressions), 0);
    const dailyReach = dailySeries.reduce((s, d) => s + nonNeg(d.reach), 0);
    const dailyClicks = dailySeries.reduce((s, d) => s + nonNeg(d.clicks), 0);
    const dailyLinkClicks = dailySeries.reduce((s, d) => s + nonNeg(d.linkClicks), 0);
    const dailyOutbound = dailySeries.reduce((s, d) => s + nonNeg(d.outboundClicks), 0);
    const dailyMsgs = dailySeries.reduce((s, d) => s + nonNeg(d.messagingConversations), 0);
    const dailyLeads = dailySeries.reduce((s, d) => s + nonNeg(d.leads), 0);
    const dailyPurch = dailySeries.reduce((s, d) => s + nonNeg(d.purchases), 0);
    const dailyPurchVal = nonNeg(dailySeries.reduce((s, d) => s + nonNeg(d.purchaseValue), 0).toFixed(2));
    const dailyVideo3s = dailySeries.reduce((s, d) => s + nonNeg(d.video3sViews), 0);
    const dailyThruPlays = dailySeries.reduce((s, d) => s + nonNeg(d.videoThruPlays), 0);

    const aggSpend = agg ? nonNeg(agg.spend) : 0;
    const preferFresherDaily = !agg || (datePreset === 'maximum' && !since && !until && dailySpend > aggSpend);

    const spend = preferFresherDaily ? Math.max(aggSpend, dailySpend) : aggSpend;
    const impressions = preferFresherDaily
      ? Math.max(agg ? nonNeg(agg.impressions) : 0, dailyImpr)
      : nonNeg(agg?.impressions);
    const reach = agg && !preferFresherDaily
      ? nonNeg(agg.reach)
      : Math.max(agg ? nonNeg(agg.reach) : 0, dailyReach);
    const clicks = preferFresherDaily
      ? Math.max(agg ? nonNeg(agg.clicks) : 0, dailyClicks)
      : nonNeg(agg?.clicks);
    const linkClicks = preferFresherDaily
      ? Math.max(agg ? nonNeg(agg.inline_link_clicks) : 0, dailyLinkClicks)
      : nonNeg(agg?.inline_link_clicks);
    const outboundClicks = preferFresherDaily
      ? Math.max(agg ? nonNeg(extractOutboundClicks(agg)) : 0, dailyOutbound)
      : nonNeg(extractOutboundClicks(agg));
    const messagingConversations = preferFresherDaily
      ? Math.max(agg ? nonNeg(pickActionCount(agg.actions, MESSAGE_ACTION_TYPES)) : 0, dailyMsgs)
      : nonNeg(pickActionCount(agg?.actions, MESSAGE_ACTION_TYPES));
    const leads = preferFresherDaily
      ? Math.max(agg ? nonNeg(pickActionCount(agg.actions, LEAD_ACTION_TYPES)) : 0, dailyLeads)
      : nonNeg(pickActionCount(agg?.actions, LEAD_ACTION_TYPES));
    const purchases = preferFresherDaily
      ? Math.max(agg ? nonNeg(pickActionCount(agg.actions, PURCHASE_ACTION_TYPES)) : 0, dailyPurch)
      : nonNeg(pickActionCount(agg?.actions, PURCHASE_ACTION_TYPES));
    const purchaseValue = preferFresherDaily
      ? Math.max(agg ? nonNeg(pickActionCount(agg.action_values, PURCHASE_ACTION_TYPES)) : 0, dailyPurchVal)
      : nonNeg(pickActionCount(agg?.action_values, PURCHASE_ACTION_TYPES));

    const { destinationType, optimizationGoal } = resolveAdSetRouting(c);
    const results = nonNeg(
      resolveAccurateCampaignResultCount({
        objective: c.objective || 'OUTCOME_ENGAGEMENT',
        destinationType,
        optimizationGoal,
        campaignName: c.name,
        purchases,
        messagingConversations,
        leads,
        linkClicks,
        clicks,
      })
    );
    const costPerResult = results > 0 && spend > 0 ? nonNeg((spend / results).toFixed(2)) : 0;
    const cpm = nonNeg(!preferFresherDaily && agg?.cpm ? agg.cpm : impressions > 0 ? (spend / impressions) * 1000 : 0);
    const cpc = nonNeg(!preferFresherDaily && agg?.cpc ? agg.cpc : clicks > 0 ? spend / clicks : 0);
    const ctr = nonNeg(!preferFresherDaily && agg?.ctr ? agg.ctr : impressions > 0 ? (clicks / impressions) * 100 : 0);
    const linkCtr = nonNeg(
      !preferFresherDaily && agg?.inline_link_click_ctr
        ? agg.inline_link_click_ctr
        : impressions > 0 && linkClicks > 0
          ? (linkClicks / impressions) * 100
          : 0
    );
    const roas =
      !preferFresherDaily && agg
        ? nonNeg(extractPurchaseRoas(agg, spend, purchaseValue))
        : spend > 0 && purchaseValue > 0
          ? nonNeg((purchaseValue / spend).toFixed(2))
          : 0;
    const video3sViews = preferFresherDaily
      ? Math.max(agg ? nonNeg(extractVideo3sViews(agg)) : 0, dailyVideo3s)
      : nonNeg(extractVideo3sViews(agg));
    const videoThruPlays = preferFresherDaily
      ? Math.max(agg ? nonNeg(extractVideoThruPlays(agg)) : 0, dailyThruPlays)
      : nonNeg(extractVideoThruPlays(agg));
    const hookRate = nonNeg(computeRatePct(video3sViews, impressions));
    const holdRate = nonNeg(computeRatePct(videoThruPlays, video3sViews));

    const hasDaily = Number(c.daily_budget || 0) > 0;
    const budget = nonNeg(
      hasDaily
        ? minorUnitsToMajor(c.daily_budget, currency)
        : minorUnitsToMajor(c.lifetime_budget, currency)
    );
    const budgetType = (hasDaily ? 'daily' : 'lifetime') as 'daily' | 'lifetime';
    const finalStatus = resolveFinalCampaignStatus(c, {
      spend,
      budget,
      budgetType,
      dailySeries,
      allowSpendDormancyCheck,
      adsLimit: usedAdsLimit,
    });

    return {
      id: c.id,
      metaCampaignId: c.id,
      adAccountId: `act_${cleanId}`,
      metaPageId: pageMeta.metaPageId,
      pageName: pageMeta.pageName,
      pageProfileImageUrl: pageMeta.profileImageUrl,
      campaignName: (c.name || '').trim() || `Campaign ${c.id}`,
      thumbnailUrl: thumbByCampaignId.get(c.id) || '',
      status: finalStatus,
      objective: c.objective || 'OUTCOME_ENGAGEMENT',
      destinationType,
      optimizationGoal,
      budget,
      budgetType,
      amountSpent: spend,
      impressions,
      reach,
      clicks,
      linkClicks,
      outboundClicks,
      messagingConversations,
      leads,
      purchases,
      purchaseValue,
      results,
      costPerResult,
      cpm: nonNeg(cpm.toFixed(2)),
      cpc: nonNeg(cpc.toFixed(2)),
      ctr: nonNeg(ctr.toFixed(2)),
      linkCtr: nonNeg(linkCtr.toFixed(2)),
      roas,
      video3sViews,
      videoThruPlays,
      hookRate,
      holdRate,
      startDate: sched.startTime ? sched.startTime.slice(0, 40) : '',
      endDate: sched.stopTime ? sched.stopTime.slice(0, 40) : '',
      dailySeries,
    };
  });

  const statusPriority: Record<'Active' | 'Paused' | 'Completed', number> = {
    Active: 0,
    Paused: 1,
    Completed: 2,
  };
  syncedCampaigns.sort((a, b) => {
    const pa = statusPriority[a.status] ?? 1;
    const pb = statusPriority[b.status] ?? 1;
    if (pa !== pb) return pa - pb;
    const aLastDaily = a.dailySeries.length > 0 ? a.dailySeries[a.dailySeries.length - 1].date : '';
    const bLastDaily = b.dailySeries.length > 0 ? b.dailySeries[b.dailySeries.length - 1].date : '';
    const aRecent = aLastDaily > (a.startDate || '').slice(0, 10) ? aLastDaily : (a.startDate || '').slice(0, 10);
    const bRecent = bLastDaily > (b.startDate || '').slice(0, 10) ? bLastDaily : (b.startDate || '').slice(0, 10);
    if (bRecent !== aRecent) return bRecent.localeCompare(aRecent);
    return (b.startDate || '').localeCompare(a.startDate || '');
  });

  return {
    adAccountId: `act_${cleanId}`,
    pages: Array.from(pagesMap.values()),
    campaigns: syncedCampaigns,
  };
}

type FirestoreRestValue = {
  stringValue?: string;
  booleanValue?: boolean;
  doubleValue?: number;
  integerValue?: string;
  timestampValue?: string;
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
  arrayValue?: { values?: FirestoreRestValue[] };
};

function readFsString(v?: FirestoreRestValue): string {
  return v?.stringValue || '';
}

function readFsNumber(v?: FirestoreRestValue): number | undefined {
  if (typeof v?.doubleValue === 'number') return v.doubleValue;
  if (v?.integerValue !== undefined) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const SHARE_SYNC_TTL_MS = 60_000;
const shareSyncCache = new Map<string, { fetchedAt: number; data: any }>();
const shareAllowedCampaignsCache = new Map<
  string,
  { fetchedAt: number; accountIds: string[]; campaignIds: Set<string> }
>();

async function startServer() {
  const app = express();

  const defaultAllowedOrigins = new Set([
    `https://${firebaseConfig.projectId}.web.app`,
    `https://${firebaseConfig.projectId}.firebaseapp.com`,
    'https://khuzama-media-portal.web.app',
    'https://khuzama-media-portal.firebaseapp.com',
    'https://khuzamamedia.xyz',
    'https://www.khuzamamedia.xyz',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
  const envOriginsRaw = (process.env.CORS_ALLOWED_ORIGINS || '').trim();
  const allowAllOrigins = envOriginsRaw === '*';
  const configuredOrigins = new Set(
    envOriginsRaw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );

  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (
      origin &&
      (allowAllOrigins || configuredOrigins.has(origin) || defaultAllowedOrigins.has(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', allowAllOrigins ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'adpulse-meta-suite',
      metaConfigured: Boolean(getMetaAccessToken()),
    });
  });

  // Check Meta API connection status (never exposes token)
  app.get(
    '/api/meta/status',
    requirePermission(['manageAdAccounts', 'manageCampaigns', 'viewAdAccounts', 'viewCampaigns', 'manageUsers']),
    async (_req, res) => {
    const token = getMetaAccessToken();
    const defaultAccountId = process.env.META_DEFAULT_AD_ACCOUNT_ID?.trim() || '';
    if (!token) {
      res.json({
        configured: false,
        valid: false,
        defaultAccountId,
        message: 'Server META_ACCESS_TOKEN is not configured yet.',
      });
      return;
    }

    try {
      const me = await metaGraphFetch<{ id: string; name?: string }>('/me', {
        params: { fields: 'id,name' },
      });
      res.json({
        configured: true,
        valid: true,
        accountOwnerName: me.name || 'Meta System User',
        defaultAccountId,
      });
    } catch (err: any) {
      res.json({
        configured: true,
        valid: false,
        defaultAccountId,
        message: err.message || 'Meta token validation failed.',
      });
    }
  });

  // Fetch lightweight Ad Account billing summary (e.g. Khuzama Media Outstanding Balance)
  app.post(
    '/api/meta/account-summary',
    requirePermission(['viewCampaigns', 'manageCampaigns', 'viewAdAccounts', 'manageAdAccounts']),
    async (req, res) => {
      const rawAccountId = req.body?.adAccountId || process.env.META_DEFAULT_AD_ACCOUNT_ID;
      const cleanId = sanitizeAdAccountId(rawAccountId);
      if (!cleanId) {
        res.status(400).json({ error: 'Invalid Meta Ad Account ID.' });
        return;
      }

      try {
        const account = await fetchAccountBillingSnapshot(cleanId);
        res.json({ ok: true, account });
      } catch (err: any) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to fetch Meta Ad Account balance.' });
      }
    }
  );

  // Import or refresh a Meta Ad Account via official Graph API
  app.post('/api/meta/import-account', requirePermission(['manageAdAccounts']), async (req, res) => {
    const cleanId = sanitizeAdAccountId(req.body?.adAccountId);
    if (!cleanId) {
      res.status(400).json({ error: 'Invalid Meta Ad Account ID. Provide digits (e.g. 1234567890 or act_1234567890).' });
      return;
    }

    try {
      const account = await fetchAccountOverviewFromMeta(cleanId);
      res.json({
        ok: true,
        account,
      });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to import Meta Ad Account.' });
    }
  });

  // Discover & fetch selected Meta Ad Accounts accessible by the configured META_ACCESS_TOKEN
  app.post('/api/meta/discover-accounts', requirePermission(['manageAdAccounts']), async (req, res) => {
    const includeAll = req.body?.includeAll === true;
    try {
      type MetaRawAccount = {
        id: string;
        account_id: string;
        name?: string;
        account_status?: number;
        currency?: string;
        spend_cap?: string;
        amount_spent?: string;
        balance?: string;
        timezone_name?: string;
      };

      const allRaw: MetaRawAccount[] = [];
      let afterCursor: string | undefined;
      for (let pageIdx = 0; pageIdx < 5; pageIdx++) {
        const listRes = await metaGraphFetch<{
          data?: MetaRawAccount[];
          paging?: { cursors?: { after?: string }; next?: string };
        }>('/me/adaccounts', {
          params: {
            fields: 'id,account_id,name,account_status,currency,spend_cap,amount_spent,balance,timezone_name',
            limit: '100',
            ...(afterCursor ? { after: afterCursor } : {}),
          },
        });
        if (Array.isArray(listRes.data)) {
          allRaw.push(...listRes.data);
        }
        const nextAfter = listRes.paging?.next ? listRes.paging?.cursors?.after : undefined;
        if (!nextAfter) break;
        afterCursor = nextAfter;
      }

      // Ensure explicit target IDs (e.g. Style Bazar act_1780151276419080) are always checked directly if omitted from /me/adaccounts
      const existingRawIds = new Set(
        allRaw.map((a) => (a.account_id || a.id || '').trim().toLowerCase().replace(/^act_/, ''))
      );
      for (const reqId of TARGET_ACCOUNT_IDS) {
        if (!existingRawIds.has(reqId)) {
          try {
            const directAcc = await metaGraphFetch<MetaRawAccount>(`/act_${reqId}`, {
              params: {
                fields: 'id,account_id,name,account_status,currency,spend_cap,amount_spent,balance,timezone_name',
              },
            });
            if (directAcc && (directAcc.id || directAcc.account_id)) {
              allRaw.push(directAcc);
            }
          } catch {
            // Token may not have permission for this direct ID
          }
        }
      }

      const filteredRaw = includeAll ? allRaw : allRaw.filter((a) => isAllowedTargetMetaAccount(a));

      // Deduplicate by normalized account_id
      const seenIds = new Set<string>();
      const rawAccounts = filteredRaw.filter((a) => {
        const clean = (a.account_id || a.id || '').replace(/^act_/, '');
        if (!clean || seenIds.has(clean)) return false;
        seenIds.add(clean);
        return true;
      });

      const enriched = await mapWithConcurrency(
        rawAccounts,
        4,
        async (account) => {
          const cleanId = account.account_id || account.id.replace(/^act_/, '');
          const currency = account.currency || 'USD';
          const amountSpent = minorUnitsToMajor(account.amount_spent, currency);
          const metaSpendCap = minorUnitsToMajor(account.spend_cap, currency);
          const outstandingBalance = minorUnitsToMajor(account.balance, currency);

          const accountTz = account.timezone_name || DEFAULT_META_TIMEZONE;
          let spentToday = 0;
          let spentThisMonth = 0;
          const [insightsOutcome, activeCampaignCount, monthlySpend] = await Promise.all([
            Promise.all([
              metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
                params: { date_preset: 'today', fields: 'spend' },
              }),
              metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
                params: { date_preset: 'this_month', fields: 'spend' },
              }),
            ]).catch(() => null),
            fetchActiveCampaignCount(cleanId),
            fetchMonthlySpendMap(cleanId, accountTz),
          ]);

          if (insightsOutcome) {
            spentToday = Number(insightsOutcome[0].data?.[0]?.spend || 0);
            spentThisMonth = Number(insightsOutcome[1].data?.[0]?.spend || 0);
          }
          const nowMk = formatDateInTimeZone(new Date(), accountTz).slice(0, 7);
          if (spentThisMonth > 0 && (monthlySpend[nowMk] === undefined || spentThisMonth > monthlySpend[nowMk])) {
            monthlySpend[nowMk] = Number(spentThisMonth.toFixed(2));
          }

          return {
            metaAccountId: account.id || `act_${cleanId}`,
            accountName: (account.name || `Meta Ad Account ${cleanId}`).trim(),
            status: mapMetaAccountStatus(Number(account.account_status ?? 1)),
            currency,
            metaActualSpendCap: metaSpendCap,
            spendingLimit: metaSpendCap > 0 ? metaSpendCap : amountSpent,
            amountSpent,
            outstandingBalance,
            activeCampaignCount,
            spentToday,
            spentThisMonth,
            monthlySpend,
            timezoneName: account.timezone_name || 'UTC',
          };
        }
      );

      res.json({
        ok: true,
        accounts: enriched,
        totalDiscovered: allRaw.length,
        filteredOutCount: Math.max(0, allRaw.length - rawAccounts.length),
      });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to discover Meta Ad Accounts.' });
    }
  });

  // Attempt official Meta Ad Account spend_cap update (strictly single account, in major currency units / USD)
  app.post('/api/meta/update-spend-cap', requirePermission(['manageAdAccounts']), async (req, res) => {
    const cleanId = sanitizeAdAccountId(req.body?.adAccountId);
    const spendCapUsd = Number(req.body?.spendCapUsd);
    const currency = typeof req.body?.currency === 'string' && req.body.currency.trim() ? req.body.currency.trim() : 'USD';

    if (!cleanId || !Number.isFinite(spendCapUsd) || spendCapUsd < 0) {
      res.status(400).json({ error: 'Valid adAccountId and non-negative spendCapUsd are required.' });
      return;
    }

    const targetMajor = Number(spendCapUsd.toFixed(2));

    if (!getMetaAccessToken()) {
      res.json({
        ok: true,
        metaSynced: false,
        mode: 'internal_allocation',
        confirmedSpendCap: targetMajor,
        metaError: 'META_ACCESS_TOKEN is not configured; saved as internal client spending allocation.',
      });
      return;
    }

    try {
      // Meta POST /act_<id> spend_cap expects major currency units (e.g. "50" for $50 USD),
      // unlike GET /act_<id> which returns minor units ("5000"). Sending minor units causes a 100x cap jump.
      const form = new URLSearchParams();
      form.set('spend_cap', String(targetMajor));
      await metaGraphFetch(`/act_${cleanId}`, {
        method: 'POST',
        body: form,
      });

      // Read-after-write verification so the returned spend cap matches exact dollars
      let confirmedSpendCap = targetMajor;
      try {
        const verified = await metaGraphFetch<{ spend_cap?: string; currency?: string }>(`/act_${cleanId}`, {
          params: { fields: 'spend_cap,currency' },
        });
        const actualCurrency = verified.currency || currency;
        let verifiedMajor = minorUnitsToMajor(verified.spend_cap, actualCurrency);

        // Safety fallback: if a specific currency/account endpoint treated the POST value as minor units (1/100th)
        if (targetMajor > 5 && verifiedMajor > 0 && Math.abs(verifiedMajor * 100 - targetMajor) <= 1) {
          const minorForm = new URLSearchParams();
          minorForm.set('spend_cap', String(majorToMinorUnits(targetMajor, actualCurrency)));
          await metaGraphFetch(`/act_${cleanId}`, {
            method: 'POST',
            body: minorForm,
          });
          const recheck = await metaGraphFetch<{ spend_cap?: string; currency?: string }>(`/act_${cleanId}`, {
            params: { fields: 'spend_cap,currency' },
          });
          verifiedMajor = minorUnitsToMajor(recheck.spend_cap, recheck.currency || actualCurrency);
        }

        if (targetMajor === 0 || verifiedMajor > 0) {
          confirmedSpendCap = Number(verifiedMajor.toFixed(2));
        }
      } catch {
        // Non-fatal verification fallback; keep targetMajor
      }

      res.json({
        ok: true,
        metaSynced: true,
        mode: 'meta_api',
        confirmedSpendCap,
      });
    } catch (err: any) {
      res.json({
        ok: true,
        metaSynced: false,
        mode: 'internal_allocation',
        confirmedSpendCap: targetMajor,
        metaError: err.message || 'Meta API did not allow updating spend_cap; tracked as internal allocation.',
      });
    }
  });

  // Sync campaigns and Facebook Pages for a designated Meta Ad Account
  app.post('/api/meta/sync-campaigns', requirePermission(['manageCampaigns']), async (req, res) => {
    const rawAccountId = req.body?.adAccountId || process.env.META_DEFAULT_AD_ACCOUNT_ID;
    const cleanId = sanitizeAdAccountId(rawAccountId);
    if (!cleanId) {
      res.status(400).json({ error: 'Provide a valid Meta Ad Account ID to sync campaigns.' });
      return;
    }

    const datePreset = typeof req.body?.datePreset === 'string' ? req.body.datePreset : 'maximum';
    const since = typeof req.body?.since === 'string' ? req.body.since : '';
    const until = typeof req.body?.until === 'string' ? req.body.until : '';
    const targetMetaPageId = typeof req.body?.targetMetaPageId === 'string' ? req.body.targetMetaPageId.trim() : '';
    const targetPageName = typeof req.body?.targetPageName === 'string' ? req.body.targetPageName.trim() : '';

    try {
      const accountSummary = await fetchAccountBillingSnapshot(cleanId).catch(() => null);
      const result = await fetchAccountCampaignsFromMeta(cleanId, {
        datePreset,
        since,
        until,
        currency: accountSummary?.currency,
        timezoneName: accountSummary?.timezoneName,
        targetMetaPageId,
        targetPageName,
      });
      res.json({
        ok: true,
        ...result,
        accountSummary,
      });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to sync campaigns from Meta API.' });
    }
  });

  // Fetch live campaign data for an Ad Account specifically to embed inside a private client share snapshot
  // (never persists client Ad Account campaigns into the admin workspace collections)
  app.post(
    '/api/meta/share-account-data',
    requirePermission(['manageShareLinks', 'manageAdAccounts', 'viewAdAccounts']),
    async (req, res) => {
      const cleanId = sanitizeAdAccountId(req.body?.adAccountId);
      if (!cleanId) {
        res.status(400).json({ error: 'Invalid Meta Ad Account ID.' });
        return;
      }
      if (!getMetaAccessToken()) {
        res.json({ ok: true, configured: false, account: null, campaigns: [] });
        return;
      }

      const rawPreset = typeof req.body?.datePreset === 'string' ? req.body.datePreset.trim() : 'maximum';
      const allowedPresets = new Set(['maximum', 'today', 'yesterday', 'last_7d', 'last_30d', 'this_month']);
      const datePreset = allowedPresets.has(rawPreset) ? rawPreset : 'maximum';

      try {
        const account = await fetchAccountOverviewFromMeta(cleanId);
        const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
          datePreset,
          currency: account.currency,
          timezoneName: account.timezoneName,
        });
        res.json({
          ok: true,
          configured: true,
          datePreset,
          account,
          campaigns: cmpRes.campaigns,
        });
      } catch (err: any) {
        res.status(err.status || 500).json({ error: err.message || 'Failed to fetch share campaign data.' });
      }
    }
  );

  // Public 15-minute live sync endpoint for active client share links (validated against Firestore shared_snapshots)
  app.post('/api/share/sync', async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const force = req.body?.force === true;
    if (!/^[a-zA-Z0-9_-]{24,128}$/.test(rawToken)) {
      res.status(400).json({ error: 'Invalid share token.' });
      return;
    }

    if (!getMetaAccessToken()) {
      res.json({
        ok: false,
        configured: false,
        syncedAt: new Date().toISOString(),
        message: 'Live Meta sync token is not configured on the server.',
      });
      return;
    }

    const cached = shareSyncCache.get(rawToken);
    if (!force && cached && Date.now() - cached.fetchedAt < SHARE_SYNC_TTL_MS) {
      res.json(cached.data);
      return;
    }

    try {
      const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
      const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(
        dbId
      )}/documents/shared_snapshots/${encodeURIComponent(rawToken)}`;

      const snapResp = await fetch(docUrl);
      if (!snapResp.ok) {
        res.status(403).json({ error: 'Share link is invalid, disabled, or expired.' });
        return;
      }

      const snapJson = (await snapResp.json().catch(() => null)) as {
        fields?: Record<string, FirestoreRestValue>;
      } | null;

      const fields = snapJson?.fields;
      if (!fields || fields.isActive?.booleanValue !== true) {
        res.status(403).json({ error: 'Share link is disabled.' });
        return;
      }

      const expiresTs = fields.expiresAt?.timestampValue;
      if (expiresTs && Number.isFinite(Date.parse(expiresTs)) && Date.parse(expiresTs) < Date.now()) {
        res.status(403).json({ error: 'Share link has expired.' });
        return;
      }

      const linkType = readFsString(fields.linkType);
      const payloadFields = fields.payload?.mapValue?.fields || {};
      const syncedAt = new Date().toISOString();

      if (linkType === 'ad_account') {
        const metaAccountId = readFsString(payloadFields.metaAccountId);
        const cleanId = sanitizeAdAccountId(metaAccountId);
        if (!cleanId) {
          res.json({ ok: false, configured: true, syncedAt, message: 'No Meta Ad Account ID linked.' });
          return;
        }

        const snapshotLimit = readFsNumber(payloadFields.spendingLimit);
        const account = await fetchAccountOverviewFromMeta(cleanId);
        let cmpErrorMsg = '';
        const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
          datePreset: 'maximum',
          currency: account.currency,
          timezoneName: account.timezoneName,
        }).catch((err: any) => {
          cmpErrorMsg = err?.message || 'Could not refresh live campaigns from Meta.';
          return null;
        });

        const effectiveLimit =
          account.metaActualSpendCap > 0
            ? account.metaActualSpendCap
            : snapshotLimit !== undefined
              ? snapshotLimit
              : account.spendingLimit;
        const effectiveRemaining = Number((effectiveLimit - account.amountSpent).toFixed(2));
        const activeCampaignCount = cmpRes
          ? cmpRes.campaigns.filter((c) => c.status === 'Active').length
          : account.activeCampaignCount;

        const resultPayload = {
          ok: true,
          configured: true,
          linkType: 'ad_account',
          syncedAt,
          campaignsSynced: Boolean(cmpRes),
          ...(cmpErrorMsg ? { campaignsError: cmpErrorMsg } : {}),
          account: {
            accountName: account.accountName,
            metaAccountId: account.metaAccountId,
            status: account.status,
            currency: account.currency,
            spendingLimit: effectiveLimit,
            amountSpent: account.amountSpent,
            remainingLimit: effectiveRemaining,
            spentToday: account.spentToday,
            spentThisMonth: account.spentThisMonth,
            activeCampaignCount,
            ...(cmpRes ? { lastSyncedAt: syncedAt } : {}),
          },
          ...(cmpRes
            ? {
                campaigns: cmpRes.campaigns.slice(0, 80).map((c) => ({
                  ...c,
                  dailySeries: c.dailySeries.slice(-90),
                })),
              }
            : {}),
        };

        if (cmpRes) {
          shareSyncCache.set(rawToken, { fetchedAt: Date.now(), data: resultPayload });
        }
        res.json(resultPayload);
        return;
      }

      if (linkType === 'campaign_report') {
        const rawAdAccountId = readFsString(payloadFields.adAccountId);
        const metaPageId = readFsString(payloadFields.metaPageId);
        const rootPageName = readFsString(payloadFields.pageName);
        const rawGroups = payloadFields.pageGroups?.arrayValue?.values || [];

        const accountIdCandidates: string[] = [];
        if (rawAdAccountId) accountIdCandidates.push(rawAdAccountId);
        for (const item of payloadFields.adAccountIds?.arrayValue?.values || []) {
          const val = typeof item?.stringValue === 'string' ? item.stringValue.trim() : '';
          if (val) accountIdCandidates.push(val);
        }
        for (const gv of rawGroups) {
          const gf = gv?.mapValue?.fields || {};
          const gAcc = readFsString(gf.adAccountId);
          if (gAcc) accountIdCandidates.push(gAcc);
        }
        if (accountIdCandidates.length === 0) {
          accountIdCandidates.push(process.env.META_DEFAULT_AD_ACCOUNT_ID || '1033298969800645');
        }

        const uniqueCleanIds = Array.from(
          new Set(
            accountIdCandidates
              .map((id) => sanitizeAdAccountId(id))
              .filter((id): id is string => Boolean(id))
          )
        ).slice(0, 10);

        if (uniqueCleanIds.length === 0) {
          res.json({ ok: false, configured: true, syncedAt, message: 'No Meta Ad Account ID linked.' });
          return;
        }

        let singleTargetMetaPageId = '';
        let singleTargetPageName = '';
        if (rawGroups.length === 1) {
          const gf = rawGroups[0]?.mapValue?.fields || {};
          singleTargetMetaPageId = readFsString(gf.metaPageId) || metaPageId;
          singleTargetPageName = readFsString(gf.pageName) || rootPageName;
        } else if (rawGroups.length === 0) {
          singleTargetMetaPageId = metaPageId;
          singleTargetPageName = rootPageName;
        }

        let allCampaigns: Awaited<ReturnType<typeof fetchAccountCampaignsFromMeta>>['campaigns'] = [];
        if (uniqueCleanIds.length === 1) {
          const cleanId = uniqueCleanIds[0];
          const accountSnapshot = await fetchAccountBillingSnapshot(cleanId).catch(() => null);
          const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
            datePreset: 'maximum',
            currency: accountSnapshot?.currency || undefined,
            timezoneName: accountSnapshot?.timezoneName || undefined,
            ...(singleTargetMetaPageId ? { targetMetaPageId: singleTargetMetaPageId } : {}),
            ...(singleTargetPageName ? { targetPageName: singleTargetPageName } : {}),
          });
          allCampaigns = cmpRes.campaigns;
        } else {
          let firstErr: any = null;
          let anySucceeded = false;
          const byId = new Map<string, (typeof allCampaigns)[number]>();
          await mapWithConcurrency(uniqueCleanIds, 2, async (cleanId) => {
            try {
              const accountSnapshot = await fetchAccountBillingSnapshot(cleanId).catch(() => null);
              const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
                datePreset: 'maximum',
                currency: accountSnapshot?.currency || undefined,
                timezoneName: accountSnapshot?.timezoneName || undefined,
              });
              anySucceeded = true;
              for (const c of cmpRes.campaigns) {
                if (!byId.has(c.id)) byId.set(c.id, c);
              }
            } catch (err: any) {
              if (!firstErr) firstErr = err;
            }
          });
          if (!anySucceeded && firstErr) {
            throw firstErr;
          }
          const prio: Record<'Active' | 'Paused' | 'Completed', number> = {
            Active: 0,
            Paused: 1,
            Completed: 2,
          };
          allCampaigns = Array.from(byId.values()).sort((a, b) => {
            const pa = prio[a.status] ?? 1;
            const pb = prio[b.status] ?? 1;
            if (pa !== pb) return pa - pb;
            return (b.startDate || '').localeCompare(a.startDate || '');
          });
        }

        if (rawGroups.length > 0) {
          const pageGroups = rawGroups.map((gv) => {
            const gf = gv.mapValue?.fields || {};
            const groupPageId = readFsString(gf.pageId);
            const groupMetaPageId = readFsString(gf.metaPageId);
            const groupAdAccountId = readFsString(gf.adAccountId);
            const groupPageName = readFsString(gf.pageName);
            const groupProfileImg = readFsString(gf.profileImageUrl);
            const rawGroupLimit =
              gf.spendingLimit?.doubleValue ??
              (gf.spendingLimit?.integerValue !== undefined ? Number(gf.spendingLimit.integerValue) : undefined);
            const groupSpendingLimit =
              typeof rawGroupLimit === 'number' && Number.isFinite(rawGroupLimit) && rawGroupLimit > 0
                ? rawGroupLimit
                : undefined;
            const normGroupName = groupPageName.trim().toLowerCase();

            const matched = allCampaigns.filter((c) => {
              const idMatch = Boolean(groupMetaPageId && c.metaPageId && c.metaPageId === groupMetaPageId);
              const nameMatch = Boolean(normGroupName && c.pageName.trim().toLowerCase() === normGroupName);
              return idMatch || nameMatch;
            });

            return {
              pageId: groupPageId,
              metaPageId: groupMetaPageId,
              ...(groupAdAccountId ? { adAccountId: groupAdAccountId } : {}),
              pageName: groupPageName,
              profileImageUrl: groupProfileImg,
              ...(groupSpendingLimit !== undefined ? { spendingLimit: groupSpendingLimit } : {}),
              campaigns: matched.slice(0, 80).map((c) => ({
                ...c,
                dailySeries: c.dailySeries.slice(-90),
              })),
            };
          });

          const rootSpendingLimitRaw =
            payloadFields.spendingLimit?.doubleValue ??
            (payloadFields.spendingLimit?.integerValue !== undefined
              ? Number(payloadFields.spendingLimit.integerValue)
              : undefined);
          const rootSpendingLimit =
            typeof rootSpendingLimitRaw === 'number' &&
            Number.isFinite(rootSpendingLimitRaw) &&
            rootSpendingLimitRaw > 0
              ? rootSpendingLimitRaw
              : undefined;
          const rootSpendingLimitNotes = readFsString(payloadFields.spendingLimitNotes);

          const flattened = pageGroups.flatMap((g) => g.campaigns).slice(0, 200);
          const resultPayload = {
            ok: true,
            configured: true,
            campaignsSynced: true,
            linkType: 'campaign_report',
            syncedAt,
            ...(rootSpendingLimit !== undefined ? { spendingLimit: rootSpendingLimit } : {}),
            ...(rootSpendingLimitNotes ? { spendingLimitNotes: rootSpendingLimitNotes } : {}),
            pageGroups,
            campaigns: flattened,
          };

          const matchedIds = new Set<string>();
          for (const c of flattened) {
            if (c.id) {
              matchedIds.add(c.id);
              matchedIds.add(c.id.replace(/^meta_/, ''));
            }
          }
          shareAllowedCampaignsCache.set(rawToken, {
            fetchedAt: Date.now(),
            accountIds: uniqueCleanIds,
            campaignIds: matchedIds,
          });
          shareSyncCache.set(rawToken, { fetchedAt: Date.now(), data: resultPayload });
          res.json(resultPayload);
          return;
        }

        const normRootPageName = rootPageName.trim().toLowerCase();
        const pageCampaigns =
          metaPageId || normRootPageName
            ? allCampaigns.filter((c) => {
                const idMatch = Boolean(metaPageId && c.metaPageId === metaPageId);
                const nameMatch = Boolean(normRootPageName && c.pageName.trim().toLowerCase() === normRootPageName);
                return idMatch || nameMatch;
              })
            : allCampaigns;

        const singleLimitRaw =
          payloadFields.spendingLimit?.doubleValue ??
          (payloadFields.spendingLimit?.integerValue !== undefined
            ? Number(payloadFields.spendingLimit.integerValue)
            : undefined);
        const singleLimit =
          typeof singleLimitRaw === 'number' && Number.isFinite(singleLimitRaw) && singleLimitRaw > 0
            ? singleLimitRaw
            : undefined;
        const singleLimitNotes = readFsString(payloadFields.spendingLimitNotes);

        const resultPayload = {
          ok: true,
          configured: true,
          campaignsSynced: true,
          linkType: 'campaign_report',
          syncedAt,
          ...(singleLimit !== undefined ? { spendingLimit: singleLimit } : {}),
          ...(singleLimitNotes ? { spendingLimitNotes: singleLimitNotes } : {}),
          campaigns: pageCampaigns.slice(0, 80).map((c) => ({
            ...c,
            dailySeries: c.dailySeries.slice(-90),
          })),
        };

        const matchedSingleIds = new Set<string>();
        for (const c of pageCampaigns) {
          if (c.id) {
            matchedSingleIds.add(c.id);
            matchedSingleIds.add(c.id.replace(/^meta_/, ''));
          }
        }
        shareAllowedCampaignsCache.set(rawToken, {
          fetchedAt: Date.now(),
          accountIds: uniqueCleanIds,
          campaignIds: matchedSingleIds,
        });
        shareSyncCache.set(rawToken, { fetchedAt: Date.now(), data: resultPayload });
        res.json(resultPayload);
        return;
      }

      res.status(400).json({ error: 'Unsupported share link type.' });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to sync share data.' });
    }
  });

  // Direct live Meta range insights (aggregate exact totals per campaign for any From – To date range)
  async function fetchLiveRangeByCampaign(
    cleanIds: string[],
    since: string,
    until: string,
    includeDaily = false
  ): Promise<{
    rows: Array<{
      metaCampaignId: string;
      adAccountId: string;
      campaignName: string;
      objective: string;
      spend: number;
      impressions: number;
      reach: number;
      clicks: number;
      linkClicks: number;
      outboundClicks: number;
      messagingConversations: number;
      leads: number;
      purchases: number;
      purchaseValue: number;
      results: number;
      costPerResult: number;
      cpm: number;
      cpc: number;
      ctr: number;
      roas: number;
    }>;
    dailyByCampaign: Record<string, ReturnType<typeof mapRawDailyRow>[]>;
  }> {
    const baseFields =
      'campaign_id,campaign_name,objective,spend,impressions,reach,clicks,inline_link_clicks,outbound_clicks,actions,action_values,purchase_roas,cpm,cpc,ctr';
    const liteFields =
      'campaign_id,campaign_name,objective,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,cpm,cpc,ctr';
    const timeRange = JSON.stringify({ since, until });

    const byCampaign = new Map<string, any>();
    const dailyByCampaign: Record<string, ReturnType<typeof mapRawDailyRow>[]> = {};
    let firstErr: any = null;
    let anySucceeded = false;

    await mapWithConcurrency(cleanIds, 2, async (cleanId) => {
      try {
        const aggVariants: Array<Record<string, string>> = [
          {
            level: 'campaign',
            fields: baseFields,
            time_range: timeRange,
            use_unified_attribution_setting: 'true',
            limit: '500',
          },
          {
            level: 'campaign',
            fields: baseFields,
            time_range: timeRange,
            limit: '500',
          },
          {
            level: 'campaign',
            fields: liteFields,
            time_range: timeRange,
            limit: '500',
          },
        ];

        const aggRes = await fetchMetaInsightsWithFallback(`/act_${cleanId}/insights`, aggVariants, 20);
        if (aggRes.failedError && aggRes.rows.length === 0) {
          throw aggRes.failedError;
        }
        anySucceeded = true;

        for (const r of aggRes.rows) {
          const cid = r?.campaign_id ? String(r.campaign_id) : '';
          if (!cid) continue;
          const spend = Math.max(0, Number(r.spend || 0));
          const impressions = Math.max(0, Number(r.impressions || 0));
          const reach = Math.max(0, Number(r.reach || 0));
          const clicks = Math.max(0, Number(r.clicks || 0));
          const linkClicks = Math.max(0, Number(r.inline_link_clicks || 0));
          const outboundClicks = Math.max(0, extractOutboundClicks(r));
          const messagingConversations = Math.max(0, pickActionCount(r.actions, MESSAGE_ACTION_TYPES));
          const leads = Math.max(0, pickActionCount(r.actions, LEAD_ACTION_TYPES));
          const purchases = Math.max(0, pickActionCount(r.actions, PURCHASE_ACTION_TYPES));
          const purchaseValue = Math.max(0, pickActionCount(r.action_values, PURCHASE_ACTION_TYPES));
          const results = Math.max(
            0,
            resolveAccurateCampaignResultCount({
              objective: r.objective || '',
              campaignName: r.campaign_name || '',
              purchases,
              messagingConversations,
              leads,
              linkClicks,
              clicks,
            })
          );
          const costPerResult = results > 0 && spend > 0 ? Number((spend / results).toFixed(4)) : 0;
          const cpm = Math.max(0, Number(r.cpm || (impressions > 0 ? (spend / impressions) * 1000 : 0)));
          const cpc = Math.max(0, Number(r.cpc || (clicks > 0 ? spend / clicks : 0)));
          const ctr = Math.max(0, Number(r.ctr || (impressions > 0 ? (clicks / impressions) * 100 : 0)));
          const roasRaw = Array.isArray(r.purchase_roas) ? Number(r.purchase_roas[0]?.value || 0) : 0;
          const roas = roasRaw > 0 ? roasRaw : spend > 0 && purchaseValue > 0 ? purchaseValue / spend : 0;

          byCampaign.set(cid, {
            metaCampaignId: cid,
            adAccountId: `act_${cleanId}`,
            campaignName: String(r.campaign_name || cid),
            objective: String(r.objective || ''),
            spend: Number(spend.toFixed(2)),
            impressions,
            reach,
            clicks,
            linkClicks,
            outboundClicks,
            messagingConversations,
            leads,
            purchases,
            purchaseValue: Number(purchaseValue.toFixed(2)),
            results,
            costPerResult,
            cpm: Number(cpm.toFixed(4)),
            cpc: Number(cpc.toFixed(4)),
            ctr: Number(ctr.toFixed(4)),
            roas: Number(roas.toFixed(4)),
          });
        }

        if (includeDaily) {
          const dayDiff = Math.max(
            1,
            Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000) + 1
          );
          if (dayDiff <= 95) {
            const dailyRes = await fetchMetaInsightsWithFallback(
              `/act_${cleanId}/insights`,
              [
                {
                  level: 'campaign',
                  fields: liteFields,
                  time_range: timeRange,
                  time_increment: '1',
                  use_unified_attribution_setting: 'true',
                  limit: '500',
                },
                {
                  level: 'campaign',
                  fields: liteFields,
                  time_range: timeRange,
                  time_increment: '1',
                  limit: '500',
                },
              ],
              15
            ).catch(() => ({ rows: [] as any[], failedError: null }));
            for (const row of dailyRes.rows) {
              const cid = row?.campaign_id ? String(row.campaign_id) : '';
              if (!cid || !row?.date_start) continue;
              if (!dailyByCampaign[cid]) dailyByCampaign[cid] = [];
              dailyByCampaign[cid].push(mapRawDailyRow(row));
            }
          }
        }
      } catch (err: any) {
        if (!firstErr) firstErr = err;
      }
    });

    if (!anySucceeded && firstErr) {
      throw firstErr;
    }

    for (const cid of Object.keys(dailyByCampaign)) {
      dailyByCampaign[cid].sort((a, b) => a.date.localeCompare(b.date));
    }

    return {
      rows: Array.from(byCampaign.values()),
      dailyByCampaign,
    };
  }

  // Authenticated live From – To Meta insights query (used by Admin Campaigns, Employees Payment & Live AI Monitor)
  app.post('/api/meta/range-insights', requirePermission(['viewCampaigns', 'manageCampaigns']), async (req, res) => {
    const range = normalizeIsoDateRange(req.body?.since, req.body?.until);
    if (!range) {
      res.status(400).json({ error: 'Provide valid since and until dates (YYYY-MM-DD).' });
      return;
    }
    if (!getMetaAccessToken()) {
      res.status(503).json({ error: 'Meta API token is not configured on the server.' });
      return;
    }

    const rawIds: unknown[] = Array.isArray(req.body?.adAccountIds)
      ? req.body.adAccountIds
      : req.body?.adAccountId
        ? [req.body.adAccountId]
        : [process.env.META_DEFAULT_AD_ACCOUNT_ID || '1033298969800645'];

    const cleanIds = Array.from(
      new Set(rawIds.map((id) => sanitizeAdAccountId(String(id || ''))).filter((id): id is string => Boolean(id)))
    ).slice(0, 6);

    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Provide at least one valid Meta Ad Account ID.' });
      return;
    }

    const includeDaily = req.body?.includeDaily === true;
    try {
      const result = await fetchLiveRangeByCampaign(cleanIds, range.since, range.until, includeDaily);
      res.json({
        ok: true,
        since: range.since,
        until: range.until,
        fetchedAt: new Date().toISOString(),
        ...result,
      });
    } catch (err: any) {
      res.status(err?.status || 500).json({ error: err?.message || 'Failed to fetch live range insights from Meta.' });
    }
  });

  // Public live From – To Meta insights query for active client share links
  app.post('/api/share/range-insights', async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const range = normalizeIsoDateRange(req.body?.since, req.body?.until);
    if (!/^[a-zA-Z0-9_-]{24,128}$/.test(rawToken)) {
      res.status(400).json({ error: 'Invalid share token.' });
      return;
    }
    if (!range) {
      res.status(400).json({ error: 'Provide valid since and until dates (YYYY-MM-DD).' });
      return;
    }
    if (!getMetaAccessToken()) {
      res.status(503).json({ error: 'Live Meta API is not configured on the server.' });
      return;
    }

    const cacheKey = `${rawToken}|${range.since}|${range.until}`;
    const cached = shareRangeCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < SHARE_RANGE_TTL_MS) {
      res.json(cached.data);
      return;
    }

    try {
      const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
      const docUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(
        dbId
      )}/documents/shared_snapshots/${encodeURIComponent(rawToken)}`;

      const snapResp = await fetch(docUrl);
      if (!snapResp.ok) {
        res.status(403).json({ error: 'Share link is invalid, disabled, or expired.' });
        return;
      }

      const snapJson = (await snapResp.json().catch(() => null)) as {
        fields?: Record<string, FirestoreRestValue>;
      } | null;

      const fields = snapJson?.fields;
      if (!fields || fields.isActive?.booleanValue !== true) {
        res.status(403).json({ error: 'Share link is disabled.' });
        return;
      }

      const expiresTs = fields.expiresAt?.timestampValue;
      if (expiresTs && Number.isFinite(Date.parse(expiresTs)) && Date.parse(expiresTs) < Date.now()) {
        res.status(403).json({ error: 'Share link has expired.' });
        return;
      }

      const payloadFields = fields.payload?.mapValue?.fields || {};
      const accountIdCandidates: string[] = [];
      const rawAdAccountId = readFsString(payloadFields.adAccountId);
      const rawMetaAccountId = readFsString(payloadFields.metaAccountId);
      if (rawAdAccountId) accountIdCandidates.push(rawAdAccountId);
      if (rawMetaAccountId) accountIdCandidates.push(rawMetaAccountId);
      for (const item of payloadFields.adAccountIds?.arrayValue?.values || []) {
        const val = typeof item?.stringValue === 'string' ? item.stringValue.trim() : '';
        if (val) accountIdCandidates.push(val);
      }
      const rawGroups = payloadFields.pageGroups?.arrayValue?.values || [];
      for (const gv of rawGroups) {
        const gf = gv?.mapValue?.fields || {};
        const gAcc = readFsString(gf.adAccountId);
        if (gAcc) accountIdCandidates.push(gAcc);
      }
      const liveCachedScope = shareAllowedCampaignsCache.get(rawToken);
      if (liveCachedScope) {
        for (const accId of liveCachedScope.accountIds) {
          accountIdCandidates.push(accId);
        }
      }
      if (accountIdCandidates.length === 0) {
        accountIdCandidates.push(process.env.META_DEFAULT_AD_ACCOUNT_ID || '1033298969800645');
      }

      const cleanIds = Array.from(
        new Set(accountIdCandidates.map((id) => sanitizeAdAccountId(id)).filter((id): id is string => Boolean(id)))
      ).slice(0, 10);

      if (cleanIds.length === 0) {
        res.status(400).json({ error: 'No Meta Ad Account ID linked to this share link.' });
        return;
      }

      // Collect allowed campaign IDs strictly from this share snapshot (plus its live-synced scope)
      const allowedCampaignIds = new Set<string>();
      const pushCmpIds = (arr?: FirestoreRestValue[]) => {
        for (const cv of arr || []) {
          const cf = cv?.mapValue?.fields || {};
          const rawId = readFsString(cf.id) || readFsString(cf.metaCampaignId);
          if (rawId) {
            allowedCampaignIds.add(rawId);
            allowedCampaignIds.add(rawId.replace(/^meta_/, ''));
          }
        }
      };
      pushCmpIds(payloadFields.campaigns?.arrayValue?.values);
      for (const gv of rawGroups) {
        pushCmpIds(gv?.mapValue?.fields?.campaigns?.arrayValue?.values);
      }
      if (liveCachedScope) {
        for (const cid of liveCachedScope.campaignIds) {
          allowedCampaignIds.add(cid);
          allowedCampaignIds.add(cid.replace(/^meta_/, ''));
        }
      }

      const linkType = readFsString(fields.linkType);
      const liveResult = await fetchLiveRangeByCampaign(cleanIds, range.since, range.until, true);
      const filteredRows =
        allowedCampaignIds.size > 0
          ? liveResult.rows.filter(
              (r) => allowedCampaignIds.has(r.metaCampaignId) || allowedCampaignIds.has(`meta_${r.metaCampaignId}`)
            )
          : linkType === 'ad_account'
            ? liveResult.rows
            : [];

      const filteredDaily: Record<string, ReturnType<typeof mapRawDailyRow>[]> = {};
      for (const r of filteredRows) {
        if (liveResult.dailyByCampaign[r.metaCampaignId]) {
          filteredDaily[r.metaCampaignId] = liveResult.dailyByCampaign[r.metaCampaignId];
        }
      }

      const payload = {
        ok: true,
        since: range.since,
        until: range.until,
        fetchedAt: new Date().toISOString(),
        rows: filteredRows,
        dailyByCampaign: filteredDaily,
      };
      shareRangeCache.set(cacheKey, { fetchedAt: Date.now(), data: payload });
      if (shareRangeCache.size > 100) {
        const oldestKey = shareRangeCache.keys().next().value;
        if (oldestKey) shareRangeCache.delete(oldestKey);
      }
      res.json(payload);
    } catch (err: any) {
      res.status(err?.status || 500).json({ error: err?.message || 'Failed to fetch live range insights.' });
    }
  });

  // Live date-range insights query for a single campaign
  app.post('/api/meta/campaign-insights', requirePermission(['manageCampaigns', 'viewCampaigns']), async (req, res) => {
    const campaignId = sanitizeMetaId(req.body?.campaignId);
    if (!campaignId) {
      res.status(400).json({ error: 'Invalid Meta Campaign ID.' });
      return;
    }

    const datePreset = typeof req.body?.datePreset === 'string' ? req.body.datePreset : 'maximum';
    const normRange = normalizeIsoDateRange(req.body?.since, req.body?.until);
    const since = normRange ? normRange.since : '';
    const until = normRange ? normRange.until : '';

    const baseFields =
      'spend,impressions,reach,clicks,inline_link_clicks,inline_link_click_ctr,outbound_clicks,actions,action_values,purchase_roas,video_thruplay_watched_actions,cpm,cpc,ctr';
    const liteFields = 'spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,cpm,cpc,ctr';
    const primaryParams: Record<string, string> = {
      fields: baseFields,
      time_increment: '1',
      use_unified_attribution_setting: 'true',
      limit: '100',
    };
    applyInclusiveDateRangeParams(primaryParams, { datePreset, since, until });

    const fallbackParams: Record<string, string> = {
      fields: baseFields,
      time_increment: '1',
      limit: '100',
    };
    applyInclusiveDateRangeParams(fallbackParams, { datePreset, since, until });

    const liteParams: Record<string, string> = {
      fields: liteFields,
      time_increment: '1',
      limit: '100',
    };
    applyInclusiveDateRangeParams(liteParams, { datePreset, since, until });

    try {
      const { rows, failedError } = await fetchMetaInsightsWithFallback(
        `/${campaignId}/insights`,
        [primaryParams, fallbackParams, liteParams],
        4
      );
      if (failedError && rows.length === 0) {
        throw failedError;
      }
      const dailySeries = rows.map(mapRawDailyRow).sort((a, b) => a.date.localeCompare(b.date));

      res.json({ ok: true, dailySeries });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to fetch campaign insights.' });
    }
  });

  // Serve Vite in dev, or built static bundle in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, allowedHosts: true },
      appType: 'spa',
    });

    // HMR is disabled in preview; provide a clean WebSocket-free /@vite/client
    // module so Vite's client runtime never attempts an unwanted WebSocket connection.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript');
      res.send(`import "/@vite/env";
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {
  close() {
    this.remove();
  }
}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtmlPath);
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({ ok: true, service: 'adpulse-meta-suite', mode: 'api-only' });
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
