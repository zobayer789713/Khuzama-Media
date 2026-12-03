import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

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

function isAllowedTargetMetaAccount(acc: { id?: string; account_id?: string; name?: string }): boolean {
  const cleanId = (acc.account_id || acc.id || '').trim().toLowerCase().replace(/^act_/, '');
  if (cleanId && TARGET_ACCOUNT_IDS.has(cleanId)) return true;
  const normName = (acc.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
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

function mapMetaCampaignStatus(effectiveStatus?: string, stopTime?: string): 'Active' | 'Paused' | 'Completed' {
  const s = (effectiveStatus || '').toUpperCase();
  if (s === 'COMPLETED' || s === 'ENDED' || s === 'ARCHIVED' || s === 'DELETED') {
    return 'Completed';
  }
  const stopMs = stopTime ? Date.parse(stopTime) : NaN;
  const hasEnded = Number.isFinite(stopMs) && stopMs < Date.now();
  if (s === 'ACTIVE' || s === 'IN_PROCESS' || s === 'WITH_ISSUES') {
    return hasEnded ? 'Completed' : 'Active';
  }
  if (hasEnded) return 'Completed';
  return 'Paused';
}

function extractActionCount(actions: Array<{ action_type: string; value: string }> | undefined, types: string[]): number {
  if (!Array.isArray(actions)) return 0;
  let total = 0;
  for (const t of types) {
    const match = actions.find((a) => a.action_type === t);
    if (match) {
      total += Number(match.value || 0);
    }
  }
  return total;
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

  let spentToday = 0;
  let spentThisMonth = 0;
  try {
    const [todayRes, monthRes] = await Promise.all([
      metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
        params: { date_preset: 'today', fields: 'spend' },
      }),
      metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
        params: { date_preset: 'this_month', fields: 'spend' },
      }),
    ]);
    spentToday = Number(todayRes.data?.[0]?.spend || 0);
    spentThisMonth = Number(monthRes.data?.[0]?.spend || 0);
  } catch {
    // Account insights may be empty on brand-new accounts; non-fatal
  }

  return {
    metaAccountId: account.id || `act_${cleanId}`,
    accountName: account.name || `Meta Ad Account ${cleanId}`,
    status: mapMetaAccountStatus(Number(account.account_status ?? 1)),
    currency,
    metaActualSpendCap: metaSpendCap,
    spendingLimit: metaSpendCap > 0 ? metaSpendCap : amountSpent,
    amountSpent,
    spentToday,
    spentThisMonth,
    timezoneName: account.timezone_name || 'UTC',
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
  promoted_object?: { page_id?: string };
  adsets?: { data?: Array<{ promoted_object?: { page_id?: string } }> };
  ads?: {
    data?: Array<{
      creative?: {
        object_story_spec?: { page_id?: string };
        effective_object_story_id?: string;
      };
    }>;
  };
};

function resolvePageIdFromCampaign(c: RawMetaCampaign): string {
  if (c.promoted_object?.page_id) return c.promoted_object.page_id;
  const adsetPageId = c.adsets?.data?.find((a) => a.promoted_object?.page_id)?.promoted_object?.page_id;
  if (adsetPageId) return adsetPageId;
  const creativeSpecPageId = c.ads?.data?.find((ad) => ad.creative?.object_story_spec?.page_id)?.creative
    ?.object_story_spec?.page_id;
  if (creativeSpecPageId) return creativeSpecPageId;
  const storyId = c.ads?.data?.find((ad) => ad.creative?.effective_object_story_id)?.creative
    ?.effective_object_story_id;
  if (storyId && storyId.includes('_')) {
    const prefix = storyId.split('_')[0];
    if (/^\d+$/.test(prefix)) return prefix;
  }
  return 'unassigned';
}

async function fetchAccountCampaignsFromMeta(
  cleanId: string,
  options: { datePreset?: string; since?: string; until?: string; currency?: string } = {}
) {
  const datePreset = options.datePreset || 'last_30d';
  const since = options.since || '';
  const until = options.until || '';
  const currency = options.currency || 'USD';

  const rawCampaigns: RawMetaCampaign[] = [];
  let afterCursor: string | undefined;

  for (let pageIdx = 0; pageIdx < 5; pageIdx++) {
    const campaignsRes = await metaGraphFetch<{
      data?: RawMetaCampaign[];
      paging?: { cursors?: { after?: string }; next?: string };
    }>(`/act_${cleanId}/campaigns`, {
      params: {
        fields:
          'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,promoted_object,adsets.limit(10){promoted_object},ads.limit(5){creative{object_story_spec,effective_object_story_id}}',
        limit: '100',
        ...(afterCursor ? { after: afterCursor } : {}),
      },
    });
    if (Array.isArray(campaignsRes.data)) {
      rawCampaigns.push(...campaignsRes.data);
    }
    const nextAfter = campaignsRes.paging?.next ? campaignsRes.paging?.cursors?.after : undefined;
    if (!nextAfter) break;
    afterCursor = nextAfter;
  }

  const pageIdSet = new Set<string>();
  const campaignPageMap = new Map<string, string>();

  for (const c of rawCampaigns) {
    const pId = resolvePageIdFromCampaign(c);
    campaignPageMap.set(c.id, pId);
    if (pId !== 'unassigned') pageIdSet.add(pId);
  }

  const pagesMap = new Map<string, { metaPageId: string; pageName: string; profileImageUrl: string }>();
  await Promise.all(
    Array.from(pageIdSet).map(async (pId) => {
      try {
        const p = await metaGraphFetch<{ id: string; name?: string; picture?: { data?: { url?: string } } }>(`/${pId}`, {
          params: { fields: 'id,name,picture{url}' },
        });
        pagesMap.set(pId, {
          metaPageId: p.id,
          pageName: p.name || `Page ${p.id}`,
          profileImageUrl: p.picture?.data?.url || '',
        });
      } catch {
        pagesMap.set(pId, {
          metaPageId: pId,
          pageName: `Facebook Page ${pId}`,
          profileImageUrl: '',
        });
      }
    })
  );

  const insightParams: Record<string, string> = {
    fields: 'spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,cpm,cpc,ctr',
  };
  if (since && until) {
    insightParams.time_range = JSON.stringify({ since, until });
  } else {
    insightParams.date_preset = datePreset;
  }

  const syncedCampaigns = await Promise.all(
    rawCampaigns.map(async (c) => {
      const pId = campaignPageMap.get(c.id) || 'unassigned';
      const pageMeta = pagesMap.get(pId) || {
        metaPageId: pId,
        pageName: pId === 'unassigned' ? 'General Campaigns' : `Facebook Page ${pId}`,
        profileImageUrl: '',
      };

      let agg: any = {};
      let dailySeries: Array<{
        date: string;
        spend: number;
        impressions: number;
        reach: number;
        clicks: number;
        results: number;
      }> = [];

      try {
        const [aggRes, dailyRes] = await Promise.all([
          metaGraphFetch<{ data?: any[] }>(`/${c.id}/insights`, { params: insightParams }),
          metaGraphFetch<{ data?: any[] }>(`/${c.id}/insights`, {
            params: { ...insightParams, time_increment: '1' },
          }),
        ]);
        agg = aggRes.data?.[0] || {};
        dailySeries = (dailyRes.data || []).slice(-60).map((row) => {
          const rowMsgs = extractActionCount(row.actions, ['onsite_conversion.messaging_conversation_started_7d']);
          const rowLeads = extractActionCount(row.actions, ['lead', 'onsite_conversion.lead_grouped']);
          const rowPurch = extractActionCount(row.actions, ['purchase', 'omni_purchase']);
          const rowResults = rowMsgs + rowLeads + rowPurch || Number(row.inline_link_clicks || row.clicks || 0);
          return {
            date: row.date_start,
            spend: Number(row.spend || 0),
            impressions: Number(row.impressions || 0),
            reach: Number(row.reach || 0),
            clicks: Number(row.clicks || 0),
            results: rowResults,
          };
        });
      } catch {
        // Campaign may have zero delivery in range
      }

      const spend = Number(agg.spend || 0);
      const impressions = Number(agg.impressions || 0);
      const reach = Number(agg.reach || 0);
      const clicks = Number(agg.clicks || 0);
      const linkClicks = Number(agg.inline_link_clicks || 0);
      const messagingConversations = extractActionCount(agg.actions, [
        'onsite_conversion.messaging_conversation_started_7d',
      ]);
      const leads = extractActionCount(agg.actions, ['lead', 'onsite_conversion.lead_grouped']);
      const purchases = extractActionCount(agg.actions, ['purchase', 'omni_purchase']);
      const purchaseValue = extractActionCount(agg.action_values, ['purchase', 'omni_purchase']);
      const results = messagingConversations + leads + purchases || linkClicks || clicks;
      const costPerResult = results > 0 ? Number((spend / results).toFixed(2)) : 0;
      const cpm = Number(agg.cpm || (impressions > 0 ? (spend / impressions) * 1000 : 0));
      const cpc = Number(agg.cpc || (clicks > 0 ? spend / clicks : 0));
      const ctr = Number(agg.ctr || (impressions > 0 ? (clicks / impressions) * 100 : 0));
      const roas = spend > 0 && purchaseValue > 0 ? Number((purchaseValue / spend).toFixed(2)) : 0;

      const hasDaily = Number(c.daily_budget || 0) > 0;
      const budget = hasDaily
        ? minorUnitsToMajor(c.daily_budget, currency)
        : minorUnitsToMajor(c.lifetime_budget, currency);

      return {
        id: c.id,
        metaCampaignId: c.id,
        adAccountId: `act_${cleanId}`,
        metaPageId: pageMeta.metaPageId,
        pageName: pageMeta.pageName,
        pageProfileImageUrl: pageMeta.profileImageUrl,
        campaignName: c.name,
        status: mapMetaCampaignStatus(c.effective_status || c.status, c.stop_time),
        objective: c.objective || 'OUTCOME_ENGAGEMENT',
        budget,
        budgetType: (hasDaily ? 'daily' : 'lifetime') as 'daily' | 'lifetime',
        amountSpent: spend,
        impressions,
        reach,
        clicks,
        linkClicks,
        messagingConversations,
        leads,
        purchases,
        purchaseValue,
        results,
        costPerResult,
        cpm: Number(cpm.toFixed(2)),
        cpc: Number(cpc.toFixed(2)),
        ctr: Number(ctr.toFixed(2)),
        roas,
        startDate: c.start_time ? c.start_time.slice(0, 10) : '',
        endDate: c.stop_time ? c.stop_time.slice(0, 10) : '',
        dailySeries,
      };
    })
  );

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'adpulse-meta-suite' });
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

      const enriched = await Promise.all(
        rawAccounts.map(async (account) => {
          const cleanId = account.account_id || account.id.replace(/^act_/, '');
          const currency = account.currency || 'USD';
          const amountSpent = minorUnitsToMajor(account.amount_spent, currency);
          const metaSpendCap = minorUnitsToMajor(account.spend_cap, currency);

          let spentToday = 0;
          let spentThisMonth = 0;
          try {
            const [todayRes, monthRes] = await Promise.all([
              metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
                params: { date_preset: 'today', fields: 'spend' },
              }),
              metaGraphFetch<{ data?: Array<{ spend?: string }> }>(`/act_${cleanId}/insights`, {
                params: { date_preset: 'this_month', fields: 'spend' },
              }),
            ]);
            spentToday = Number(todayRes.data?.[0]?.spend || 0);
            spentThisMonth = Number(monthRes.data?.[0]?.spend || 0);
          } catch {
            // Non-fatal if insights are empty
          }

          return {
            metaAccountId: account.id || `act_${cleanId}`,
            accountName: (account.name || `Meta Ad Account ${cleanId}`).trim(),
            status: mapMetaAccountStatus(Number(account.account_status ?? 1)),
            currency,
            metaActualSpendCap: metaSpendCap,
            spendingLimit: metaSpendCap > 0 ? metaSpendCap : amountSpent,
            amountSpent,
            spentToday,
            spentThisMonth,
            timezoneName: account.timezone_name || 'UTC',
          };
        })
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

  // Attempt official Meta Ad Account spend_cap update
  app.post('/api/meta/update-spend-cap', requirePermission(['manageAdAccounts']), async (req, res) => {
    const cleanId = sanitizeAdAccountId(req.body?.adAccountId);
    const spendCapUsd = Number(req.body?.spendCapUsd);
    const currency = typeof req.body?.currency === 'string' ? req.body.currency : 'USD';

    if (!cleanId || !Number.isFinite(spendCapUsd) || spendCapUsd < 0) {
      res.status(400).json({ error: 'Valid adAccountId and non-negative spendCapUsd are required.' });
      return;
    }

    if (!getMetaAccessToken()) {
      res.json({
        ok: true,
        metaSynced: false,
        mode: 'internal_allocation',
        metaError: 'META_ACCESS_TOKEN is not configured; saved as internal client spending allocation.',
      });
      return;
    }

    try {
      const form = new URLSearchParams();
      form.set('spend_cap', String(majorToMinorUnits(spendCapUsd, currency)));
      await metaGraphFetch(`/act_${cleanId}`, {
        method: 'POST',
        body: form,
      });

      res.json({
        ok: true,
        metaSynced: true,
        mode: 'meta_api',
      });
    } catch (err: any) {
      res.json({
        ok: true,
        metaSynced: false,
        mode: 'internal_allocation',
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

    const datePreset = typeof req.body?.datePreset === 'string' ? req.body.datePreset : 'last_30d';
    const since = typeof req.body?.since === 'string' ? req.body.since : '';
    const until = typeof req.body?.until === 'string' ? req.body.until : '';

    try {
      const result = await fetchAccountCampaignsFromMeta(cleanId, { datePreset, since, until });
      res.json({
        ok: true,
        ...result,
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

      try {
        const account = await fetchAccountOverviewFromMeta(cleanId);
        const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
          datePreset: 'last_30d',
          currency: account.currency,
        });
        res.json({
          ok: true,
          configured: true,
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
        const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, {
          datePreset: 'last_30d',
          currency: account.currency,
        });

        const effectiveLimit =
          account.metaActualSpendCap > 0
            ? account.metaActualSpendCap
            : snapshotLimit !== undefined
              ? snapshotLimit
              : account.spendingLimit;
        const effectiveRemaining = Number((effectiveLimit - account.amountSpent).toFixed(2));
        const activeCampaignCount = cmpRes.campaigns.filter((c) => c.status === 'Active').length;

        const resultPayload = {
          ok: true,
          configured: true,
          linkType: 'ad_account',
          syncedAt,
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
            lastSyncedAt: syncedAt,
          },
          campaigns: cmpRes.campaigns.slice(0, 60).map((c) => ({
            ...c,
            dailySeries: c.dailySeries.slice(-30),
          })),
        };

        shareSyncCache.set(rawToken, { fetchedAt: Date.now(), data: resultPayload });
        res.json(resultPayload);
        return;
      }

      if (linkType === 'campaign_report') {
        const adAccountId = readFsString(payloadFields.adAccountId);
        const metaPageId = readFsString(payloadFields.metaPageId);
        const cleanId = sanitizeAdAccountId(adAccountId);
        if (!cleanId) {
          res.json({ ok: false, configured: true, syncedAt, message: 'No Meta Ad Account ID linked.' });
          return;
        }

        const cmpRes = await fetchAccountCampaignsFromMeta(cleanId, { datePreset: 'last_30d' });
        const pageCampaigns = metaPageId
          ? cmpRes.campaigns.filter((c) => c.metaPageId === metaPageId)
          : cmpRes.campaigns;

        const resultPayload = {
          ok: true,
          configured: true,
          linkType: 'campaign_report',
          syncedAt,
          campaigns: pageCampaigns.slice(0, 60).map((c) => ({
            ...c,
            dailySeries: c.dailySeries.slice(-30),
          })),
        };

        shareSyncCache.set(rawToken, { fetchedAt: Date.now(), data: resultPayload });
        res.json(resultPayload);
        return;
      }

      res.status(400).json({ error: 'Unsupported share link type.' });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to sync share data.' });
    }
  });

  // Live date-range insights query for a single campaign
  app.post('/api/meta/campaign-insights', requirePermission(['manageCampaigns', 'viewCampaigns']), async (req, res) => {
    const campaignId = sanitizeMetaId(req.body?.campaignId);
    if (!campaignId) {
      res.status(400).json({ error: 'Invalid Meta Campaign ID.' });
      return;
    }

    const datePreset = typeof req.body?.datePreset === 'string' ? req.body.datePreset : 'last_30d';
    const since = typeof req.body?.since === 'string' ? req.body.since : '';
    const until = typeof req.body?.until === 'string' ? req.body.until : '';

    const params: Record<string, string> = {
      fields: 'spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,cpm,cpc,ctr',
      time_increment: '1',
    };
    if (since && until) {
      params.time_range = JSON.stringify({ since, until });
    } else {
      params.date_preset = datePreset;
    }

    try {
      const dailyRes = await metaGraphFetch<{ data?: any[] }>(`/${campaignId}/insights`, { params });
      const dailySeries = (dailyRes.data || []).map((row) => {
        const msgs = extractActionCount(row.actions, ['onsite_conversion.messaging_conversation_started_7d']);
        const leads = extractActionCount(row.actions, ['lead', 'onsite_conversion.lead_grouped']);
        const purch = extractActionCount(row.actions, ['purchase', 'omni_purchase']);
        const results = msgs + leads + purch || Number(row.inline_link_clicks || row.clicks || 0);
        return {
          date: row.date_start,
          spend: Number(row.spend || 0),
          impressions: Number(row.impressions || 0),
          reach: Number(row.reach || 0),
          clicks: Number(row.clicks || 0),
          results,
        };
      });

      res.json({ ok: true, dailySeries });
    } catch (err: any) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to fetch campaign insights.' });
    }
  });

  // Serve Vite in dev, or built static bundle in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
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
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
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
