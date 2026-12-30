import type {
  AdAccount,
  Campaign,
  CampaignStatus,
  Client,
  DailyPoint,
  DollarPurchase,
  FacebookPage,
  WorkspacePricing,
} from '../types';

export const DEFAULT_BUYING_RATE = 122;
export const DEFAULT_SELLING_RATE = 135;
export const DEFAULT_CAMPAIGN_BUYING_RATE = 122;
export const DEFAULT_CAMPAIGN_SELLING_RATE = 135;

export const KHUZAMA_CAMPAIGN_ACCOUNT_ID = '1033298969800645';
export const KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID = `act_${KHUZAMA_CAMPAIGN_ACCOUNT_ID}`;
export const KHUZAMA_CAMPAIGN_ACCOUNT_NAME = 'Khuzama Media';

export const CARD_FEE_RATE = 0.01; // $1 deducted per $100 added (1% card cost)

export function computeCardFeeDeduction(grossUsd: number): {
  gross: number;
  fee: number;
  net: number;
} {
  const gross = Number.isFinite(grossUsd) && grossUsd > 0 ? Number(grossUsd.toFixed(2)) : 0;
  const fee = Number((gross * CARD_FEE_RATE).toFixed(2));
  const net = Number((gross - fee).toFixed(2));
  return { gross, fee, net };
}

export function doesCampaignMatchPage(
  campaign: Pick<Campaign, 'pageId' | 'pageName'> & { metaPageId?: string },
  page: Pick<FacebookPage, 'id' | 'metaPageId' | 'pageName'>,
  allPages?: Array<Pick<FacebookPage, 'id' | 'metaPageId'>>
): boolean {
  if (campaign.pageId === page.id) return true;
  const targetMetaId = (page.metaPageId || '').trim();
  const cmpMetaId = (
    campaign.metaPageId ||
    allPages?.find((p) => p.id === campaign.pageId)?.metaPageId ||
    ''
  ).trim();
  if (targetMetaId && cmpMetaId && targetMetaId === cmpMetaId) return true;
  const targetName = (page.pageName || '').trim().toLowerCase();
  const cmpName = (campaign.pageName || '').trim().toLowerCase();
  if (targetName && cmpName && targetName === cmpName) return true;
  return false;
}

export interface TargetAccountRule {
  label: string;
  nameTokens: string[];
  metaIds: string[];
}

export const TARGET_AD_ACCOUNTS: TargetAccountRule[] = [
  {
    label: 'Marhaba Food',
    nameTokens: ['marhabafood'],
    metaIds: [],
  },
  {
    label: '3052_Bunonghar.Fox Pro',
    nameTokens: ['3052bunongharfoxpro', '3052bunonghar'],
    metaIds: [],
  },
  {
    label: 'Style Bazar',
    nameTokens: [],
    metaIds: ['1780151276419080'],
  },
  {
    label: '3051_Pasoori.Fox Pro',
    nameTokens: ['3051pasoorifoxpro', '3051pasoori'],
    metaIds: [],
  },
  {
    label: 'Tasnim Business',
    nameTokens: ['tasnimbusiness'],
    metaIds: [],
  },
];

export function normalizeAlphaNum(value?: string | null): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function normalizeMetaAccountId(metaAccountId?: string | null): string {
  return (metaAccountId || '').trim().toLowerCase().replace(/^act_/, '');
}

export function isKhuzamaCampaignAccount(adAccountId?: string | null): boolean {
  return normalizeMetaAccountId(adAccountId) === KHUZAMA_CAMPAIGN_ACCOUNT_ID;
}

export function getDesignatedCampaignAccountIds(accounts: AdAccount[] = []): string[] {
  const ids = new Set<string>([KHUZAMA_CAMPAIGN_ACCOUNT_ID]);
  for (const acc of accounts) {
    if (acc?.isDesignatedCampaignAccount) {
      const norm = normalizeMetaAccountId(acc.metaAccountId);
      if (norm) ids.add(norm);
    }
  }
  return Array.from(ids);
}

export function isDesignatedCampaignAccountId(
  adAccountId?: string | null,
  allowedAccountIds?: string[]
): boolean {
  const norm = normalizeMetaAccountId(adAccountId);
  if (!norm) return false;
  if (!allowedAccountIds || allowedAccountIds.length === 0) {
    return norm === KHUZAMA_CAMPAIGN_ACCOUNT_ID;
  }
  return allowedAccountIds.some((id) => normalizeMetaAccountId(id) === norm);
}

export const EXCLUDED_ACCOUNT_NAME_TOKENS = ['zarvistudio', 'b036marhabafood', 'b036marhaba'];

export function isTargetAdAccount(acc: { accountName?: string | null; metaAccountId?: string | null }): boolean {
  const normId = normalizeMetaAccountId(acc.metaAccountId);
  const normName = normalizeAlphaNum(acc.accountName);

  if (normName && EXCLUDED_ACCOUNT_NAME_TOKENS.some((tok) => normName.includes(tok))) {
    return false;
  }

  return TARGET_AD_ACCOUNTS.some((rule) => {
    if (normId && rule.metaIds.includes(normId)) return true;
    if (normName && rule.nameTokens.some((tok) => normName === tok || normName.includes(tok))) {
      return true;
    }
    return false;
  });
}

function getTargetAccountOrder(acc: { accountName?: string | null; metaAccountId?: string | null }): number {
  const normId = normalizeMetaAccountId(acc.metaAccountId);
  const normName = normalizeAlphaNum(acc.accountName);
  const idx = TARGET_AD_ACCOUNTS.findIndex((rule) => {
    if (normId && rule.metaIds.includes(normId)) return true;
    if (normName && rule.nameTokens.some((tok) => normName === tok || normName.includes(tok))) return true;
    return false;
  });
  return idx === -1 ? 999 : idx;
}

export function filterAndDeduplicateTargetAccounts(accounts: AdAccount[]): AdAccount[] {
  const byKey = new Map<string, AdAccount>();

  for (const acc of accounts) {
    // Keep Khuzama Media campaign-only master account out of Ad Account rental cards only if never explicitly added
    const key = normalizeMetaAccountId(acc.metaAccountId) || normalizeAlphaNum(acc.accountName) || acc.id;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, acc);
      continue;
    }
    const existingScore =
      (existing.sourceType === 'meta_api' ? 10 : 0) +
      (existing.dollarSellingRate != null ? 5 : 0) +
      (existing.isDesignatedCampaignAccount ? 3 : 0);
    const nextScore =
      (acc.sourceType === 'meta_api' ? 10 : 0) +
      (acc.dollarSellingRate != null ? 5 : 0) +
      (acc.isDesignatedCampaignAccount ? 3 : 0);
    if (
      nextScore > existingScore ||
      (nextScore === existingScore && acc.updatedAt.getTime() > existing.updatedAt.getTime())
    ) {
      byKey.set(key, acc);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const orderDiff = getTargetAccountOrder(a) - getTargetAccountOrder(b);
    if (orderDiff !== 0) return orderDiff;
    return (a.accountName || '').localeCompare(b.accountName || '');
  });
}

export function findExtraNonTargetAccounts(accounts: AdAccount[]): AdAccount[] {
  const kept = filterAndDeduplicateTargetAccounts(accounts);
  const keptDocIds = new Set(kept.map((k) => k.id));
  return accounts.filter((a) => !keptDocIds.has(a.id));
}

/**
 * Only campaigns belonging to Khuzama Media (Ad Account ID: 1033298969800645)
 * should load in the Ad Campaign Service section. Campaigns from client Ad Accounts
 * (Marhaba Food, Style Bazar, etc.) stay out of the admin dashboard and only render
 * inside each client's private share link.
 */
export function filterCampaignsForDesignatedAccounts(
  campaigns: Campaign[],
  pages: FacebookPage[] = [],
  allowedAccountIds: string[] = [KHUZAMA_CAMPAIGN_ACCOUNT_ID]
): Campaign[] {
  const allowedSet = new Set(allowedAccountIds.map((id) => normalizeMetaAccountId(id)).filter(Boolean));
  if (allowedSet.size === 0) allowedSet.add(KHUZAMA_CAMPAIGN_ACCOUNT_ID);
  const pageById = new Map(pages.map((p) => [p.id, p]));
  return campaigns.filter((c) => {
    if (c.adAccountId && c.adAccountId.trim()) {
      return allowedSet.has(normalizeMetaAccountId(c.adAccountId));
    }
    const page = pageById.get(c.pageId);
    if (page?.designatedAccountId) {
      return allowedSet.has(normalizeMetaAccountId(page.designatedAccountId));
    }
    return false;
  });
}

export function filterPagesForDesignatedAccounts(
  pages: FacebookPage[],
  allowedCampaigns: Campaign[],
  allowedAccountIds: string[] = [KHUZAMA_CAMPAIGN_ACCOUNT_ID]
): FacebookPage[] {
  const allowedSet = new Set(allowedAccountIds.map((id) => normalizeMetaAccountId(id)).filter(Boolean));
  if (allowedSet.size === 0) allowedSet.add(KHUZAMA_CAMPAIGN_ACCOUNT_ID);
  const allowedPageIds = new Set(allowedCampaigns.map((c) => c.pageId));
  return pages.filter((p) => {
    if (allowedPageIds.has(p.id)) return true;
    if (p.designatedAccountId && p.designatedAccountId.trim()) {
      return allowedSet.has(normalizeMetaAccountId(p.designatedAccountId));
    }
    return false;
  });
}

export function filterCampaignsForAccount(
  campaigns: Campaign[],
  pages: FacebookPage[] = [],
  targetAccountId: string
): Campaign[] {
  return filterCampaignsForDesignatedAccounts(campaigns, pages, [targetAccountId]);
}

export function filterPagesForAccount(
  pages: FacebookPage[],
  accountCampaigns: Campaign[],
  targetAccountId: string
): FacebookPage[] {
  return filterPagesForDesignatedAccounts(pages, accountCampaigns, [targetAccountId]);
}

export function filterCampaignsForKhuzama(campaigns: Campaign[], pages: FacebookPage[] = []): Campaign[] {
  return filterCampaignsForDesignatedAccounts(campaigns, pages, [KHUZAMA_CAMPAIGN_ACCOUNT_ID]);
}

export function filterPagesForKhuzama(pages: FacebookPage[], khuzamaCampaigns: Campaign[]): FacebookPage[] {
  return filterPagesForDesignatedAccounts(pages, khuzamaCampaigns, [KHUZAMA_CAMPAIGN_ACCOUNT_ID]);
}

export function findNonKhuzamaCampaigns(
  campaigns: Campaign[],
  pages: FacebookPage[] = [],
  allowedAccountIds: string[] = [KHUZAMA_CAMPAIGN_ACCOUNT_ID]
): Campaign[] {
  const keptIds = new Set(
    filterCampaignsForDesignatedAccounts(campaigns, pages, allowedAccountIds).map((c) => c.id)
  );
  return campaigns.filter((c) => !keptIds.has(c.id));
}

export function findNonKhuzamaPages(
  pages: FacebookPage[],
  keptCampaigns: Campaign[],
  allowedAccountIds: string[] = [KHUZAMA_CAMPAIGN_ACCOUNT_ID]
): FacebookPage[] {
  const keptIds = new Set(
    filterPagesForDesignatedAccounts(pages, keptCampaigns, allowedAccountIds).map((p) => p.id)
  );
  return pages.filter((p) => !keptIds.has(p.id));
}

export function filterCampaignsForTargetAccounts(campaigns: Campaign[], _allAccounts: AdAccount[]): Campaign[] {
  return filterCampaignsForKhuzama(campaigns);
}

export function resolveEffectiveCampaignStatus(
  campaign: Pick<Campaign, 'status' | 'endDate'>
): CampaignStatus {
  if (campaign.status === 'Active' && campaign.endDate) {
    const endMs = Date.parse(campaign.endDate);
    if (Number.isFinite(endMs) && endMs < Date.now()) {
      return 'Completed';
    }
  }
  return campaign.status;
}

const CAMPAIGN_STATUS_PRIORITY: Record<CampaignStatus, number> = {
  Active: 0,
  Paused: 1,
  Completed: 2,
};

export function sortCampaignsByPriority<
  T extends {
    status: CampaignStatus;
    updatedAt?: Date | string | null;
    startDate?: string | null;
    dailySeries?: Array<{ date?: string | null; spend?: number | null }> | null;
  }
>(list: T[]): T[] {
  const resolveLatestActivityDate = (item: T): string => {
    let latestDaily = '';
    if (Array.isArray(item.dailySeries) && item.dailySeries.length > 0) {
      for (let i = item.dailySeries.length - 1; i >= 0; i--) {
        const dt = item.dailySeries[i]?.date ? String(item.dailySeries[i].date).slice(0, 10) : '';
        if (dt && dt > latestDaily) latestDaily = dt;
      }
    }
    const startDt = item.startDate ? String(item.startDate).slice(0, 10) : '';
    return latestDaily > startDt ? latestDaily : startDt;
  };

  return [...list].sort((a, b) => {
    const pa = CAMPAIGN_STATUS_PRIORITY[a.status] ?? 1;
    const pb = CAMPAIGN_STATUS_PRIORITY[b.status] ?? 1;
    if (pa !== pb) return pa - pb;
    const da = resolveLatestActivityDate(a);
    const db = resolveLatestActivityDate(b);
    if (db !== da) return db.localeCompare(da);
    const sa = a.startDate || '';
    const sb = b.startDate || '';
    if (sb !== sa) return sb.localeCompare(sa);
    const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return tb - ta;
  });
}

export function findAccountForCampaign(
  campaign: Pick<Campaign, 'adAccountId'>,
  accounts: AdAccount[]
): AdAccount | undefined {
  const raw = (campaign.adAccountId || '').trim().toLowerCase();
  if (!raw) return undefined;
  const norm = normalizeMetaAccountId(raw);
  return accounts.find(
    (a) =>
      a.id.toLowerCase() === raw ||
      a.metaAccountId.toLowerCase() === raw ||
      normalizeMetaAccountId(a.metaAccountId) === norm
  );
}

/**
 * Ad Account dollar rate resolution (separate from Ad Campaign rates).
 */
export function resolveAccountRates(
  account: Pick<AdAccount, 'dollarBuyingRate' | 'dollarSellingRate'> | undefined,
  pricing: WorkspacePricing | null
): { buyingRate: number; sellingRate: number; source: 'account' | 'default' } {
  const globalBuy = pricing?.defaultBuyingRate ?? DEFAULT_BUYING_RATE;
  const globalSell = pricing?.defaultSellingRate ?? DEFAULT_SELLING_RATE;
  const hasBuy = account?.dollarBuyingRate !== undefined && account?.dollarBuyingRate !== null;
  const hasSell = account?.dollarSellingRate !== undefined && account?.dollarSellingRate !== null;
  const buyingRate = hasBuy ? Number(account!.dollarBuyingRate) : globalBuy;
  const sellingRate = hasSell ? Number(account!.dollarSellingRate) : globalSell;
  return { buyingRate, sellingRate, source: hasBuy || hasSell ? 'account' : 'default' };
}

/**
 * Ad Campaign dollar rate resolution (completely separate from Ad Account rates).
 */
export function resolveCampaignRates(
  campaign: Pick<Campaign, 'dollarBuyingRate' | 'dollarSellingRate' | 'adAccountId'>,
  pricingOrAccounts: WorkspacePricing | null | AdAccount[],
  maybePricing?: WorkspacePricing | null
): { buyingRate: number; sellingRate: number; source: 'campaign' | 'default' } {
  const pricing = Array.isArray(pricingOrAccounts) ? (maybePricing ?? null) : pricingOrAccounts;
  const cmpDefaultBuy = pricing?.campaignBuyingRate ?? pricing?.defaultBuyingRate ?? DEFAULT_CAMPAIGN_BUYING_RATE;
  const cmpDefaultSell = pricing?.campaignSellingRate ?? pricing?.defaultSellingRate ?? DEFAULT_CAMPAIGN_SELLING_RATE;

  const hasCmpBuy = campaign.dollarBuyingRate !== undefined && campaign.dollarBuyingRate !== null;
  const hasCmpSell = campaign.dollarSellingRate !== undefined && campaign.dollarSellingRate !== null;

  const buyingRate = hasCmpBuy ? Number(campaign.dollarBuyingRate) : cmpDefaultBuy;
  const sellingRate = hasCmpSell ? Number(campaign.dollarSellingRate) : cmpDefaultSell;

  return {
    buyingRate,
    sellingRate,
    source: hasCmpBuy || hasCmpSell ? 'campaign' : 'default',
  };
}

export function computeCampaignProfit(amountSpentUsd: number, buyingRate: number, sellingRate: number) {
  const spent = Math.max(0, Number(amountSpentUsd || 0));
  const buy = Math.max(0, Number(buyingRate || 0));
  const sell = Math.max(0, Number(sellingRate || 0));
  const buyingCostBdt = spent * buy;
  const salesRevenueBdt = spent * sell;
  const profitBdt = salesRevenueBdt - buyingCostBdt;
  const profitPerUsd = sell - buy;
  const marginPct = salesRevenueBdt > 0 ? (profitBdt / salesRevenueBdt) * 100 : 0;

  return {
    spent,
    buyingRate: buy,
    sellingRate: sell,
    buyingCostBdt,
    salesRevenueBdt,
    profitBdt,
    profitPerUsd,
    marginPct,
  };
}

export interface CampaignResultMetric {
  mode: 'order' | 'message' | 'lead' | 'result';
  resultCount: number;
  costValue: number;
  resultLabel: string;
  resultShortLabel: string;
  costLabel: string;
  costShortLabel: string;
}

export function resolveCampaignResultMetric(
  campaign: Pick<
    Campaign,
    | 'objective'
    | 'destinationType'
    | 'optimizationGoal'
    | 'campaignName'
    | 'amountSpent'
    | 'purchases'
    | 'messagingConversations'
    | 'leads'
    | 'results'
    | 'costPerResult'
  >
): CampaignResultMetric {
  const obj = (campaign.objective || '').toUpperCase();
  const dest = (campaign.destinationType || '').toUpperCase();
  const optGoal = (campaign.optimizationGoal || '').toUpperCase();
  const name = (campaign.campaignName || '').toLowerCase();
  const spent = Math.max(0, Number(campaign.amountSpent || 0));
  const purchases = Math.max(0, Number(campaign.purchases || 0));
  const msgs = Math.max(0, Number(campaign.messagingConversations || 0));
  const leads = Math.max(0, Number(campaign.leads || 0));
  const totalResults = Math.max(0, Number(campaign.results || 0));
  const fallbackCpr = Math.max(0, Number(campaign.costPerResult || 0));

  const buildOrder = (countInput?: number): CampaignResultMetric => {
    const count = countInput !== undefined ? countInput : purchases > 0 ? purchases : totalResults;
    const cost = count > 0 && spent > 0 ? Number((spent / count).toFixed(2)) : fallbackCpr;
    return {
      mode: 'order',
      resultCount: count,
      costValue: cost,
      resultLabel: 'Orders',
      resultShortLabel: 'Orders',
      costLabel: 'Cost / Order',
      costShortLabel: 'Cost/Order',
    };
  };

  const buildMessage = (countInput?: number): CampaignResultMetric => {
    const count = countInput !== undefined ? countInput : msgs > 0 ? msgs : totalResults;
    const cost = count > 0 && spent > 0 ? Number((spent / count).toFixed(2)) : fallbackCpr;
    return {
      mode: 'message',
      resultCount: count,
      costValue: cost,
      resultLabel: 'Messages',
      resultShortLabel: 'Messages',
      costLabel: 'Cost / Message',
      costShortLabel: 'Cost / Message',
    };
  };

  const buildLead = (countInput?: number): CampaignResultMetric => {
    const count = countInput !== undefined ? countInput : leads > 0 ? leads : totalResults;
    const cost = count > 0 && spent > 0 ? Number((spent / count).toFixed(2)) : fallbackCpr;
    return {
      mode: 'lead',
      resultCount: count,
      costValue: cost,
      resultLabel: 'Leads',
      resultShortLabel: 'Leads',
      costLabel: 'Cost / Lead',
      costShortLabel: 'Cost/Lead',
    };
  };

  // 1. Explicit Meta Ad Set Destination / Optimization Goal (most reliable!)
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

  if (isExplicitMsgDest && !isExplicitWebsiteDest) {
    // Even if Messenger triggered omni_purchase ("Orders in Messenger"), messaging campaigns show Messages unless purchases dominate on an explicit website campaign
    return buildMessage(msgs > 0 ? msgs : totalResults);
  }

  if (isExplicitWebsiteDest && !isExplicitMsgDest) {
    // Website objective, but if zero purchases and actual messaging started (fallback), check carefully:
    if (purchases > 0 || msgs === 0) {
      return buildOrder(purchases > 0 ? purchases : totalResults);
    }
    return buildMessage(msgs);
  }

  // 2. When Meta adset metadata is missing or ambiguous (e.g., older synced OUTCOME_SALES / OUTCOME_ENGAGEMENT campaigns):
  // If messages were recorded and zero purchases -> ALWAYS Messages (fixes OUTCOME_SALES -> Messenger showing Orders!)
  if (msgs > 0 && purchases === 0) {
    return buildMessage(msgs);
  }

  // If purchases were recorded and zero messages -> ALWAYS Orders
  if (purchases > 0 && msgs === 0) {
    return buildOrder(purchases);
  }

  // If BOTH messages and purchases > 0 (e.g., Messenger campaigns that also fire omni_purchase):
  if (msgs > 0 && purchases > 0) {
    const nameLooksWeb = /\b(web|website|site|pixel|catalog|cart|checkout|landing|shop|ecom)\b/.test(name);
    const nameLooksMsg = /\b(msg|message|messages|inbox|whatsapp|wa|chat|dm)\b/.test(name);
    if (nameLooksMsg && !nameLooksWeb) return buildMessage(msgs);
    if (nameLooksWeb && !nameLooksMsg) return buildOrder(purchases);
    // In Bangladesh Messenger commerce, messagingConversations is usually >= purchases; if msgs > purchases show Messages
    return msgs >= purchases ? buildMessage(msgs) : buildOrder(purchases);
  }

  // 3. Zero-action / objective fallbacks when both msgs === 0 && purchases === 0
  const nameLooksMsg = /\b(msg|message|messages|inbox|whatsapp|wa|chat|dm)\b/.test(name);
  const nameLooksWeb = /\b(web|website|site|pixel|catalog|cart|checkout|order|landing)\b/.test(name);

  if (nameLooksMsg && !nameLooksWeb) {
    return buildMessage(totalResults);
  }

  const isSalesObj =
    obj.includes('SALES') ||
    obj.includes('CONVERSION') ||
    obj.includes('PURCHASE') ||
    obj.includes('CATALOG') ||
    obj.includes('WEBSITE') ||
    obj.includes('ORDER');

  if (isSalesObj && (nameLooksWeb || !obj.includes('ENGAGEMENT'))) {
    // Only assume Order if name looks like website or it's explicit website objective
    if (nameLooksWeb || obj === 'CONVERSIONS' || obj === 'PRODUCT_CATALOG_SALES') {
      return buildOrder(totalResults);
    }
  }

  if (leads > 0 || obj.includes('LEAD')) {
    return buildLead(leads > 0 ? leads : totalResults);
  }

  if (obj.includes('ENGAGEMENT') || nameLooksMsg) {
    return buildMessage(totalResults);
  }

  if (isSalesObj) {
    return buildOrder(totalResults);
  }

  const cost = totalResults > 0 && spent > 0 ? Number((spent / totalResults).toFixed(2)) : fallbackCpr;
  return {
    mode: 'result',
    resultCount: totalResults,
    costValue: cost,
    resultLabel: 'Results',
    resultShortLabel: 'Results',
    costLabel: 'Cost / Result',
    costShortLabel: 'Cost/Res',
  };
}

export function resolveDailyPointResults(
  point: DailyPoint,
  mode: CampaignResultMetric['mode']
): number {
  const hasSplit =
    point.purchases !== undefined ||
    point.messagingConversations !== undefined ||
    point.leads !== undefined;
  if (hasSplit) {
    if (mode === 'order') return Math.max(0, Number(point.purchases || 0));
    if (mode === 'message') return Math.max(0, Number(point.messagingConversations || 0));
    if (mode === 'lead') return Math.max(0, Number(point.leads || 0));
  }
  return Math.max(0, Number(point.results || 0));
}

export type SharedPeriodFilter =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_30d'
  | 'this_month'
  | 'custom';

export function formatDateInTimeZone(date: Date, timeZone = 'Asia/Dhaka'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

export function filterDailySeriesByPeriod(
  series: DailyPoint[],
  period: SharedPeriodFilter,
  timeZone = 'Asia/Dhaka',
  customStart = '',
  customEnd = ''
): DailyPoint[] {
  if (!Array.isArray(series) || series.length === 0 || period === 'all') return series || [];
  const now = new Date();
  const todayStr = formatDateInTimeZone(now, timeZone);
  const yesterdayStr = formatDateInTimeZone(new Date(now.getTime() - 86_400_000), timeZone);

  if (period === 'today') return series.filter((d) => d.date === todayStr);
  if (period === 'yesterday') return series.filter((d) => d.date === yesterdayStr);
  if (period === 'last_7d') {
    const startStr = formatDateInTimeZone(new Date(now.getTime() - 6 * 86_400_000), timeZone);
    return series.filter((d) => d.date >= startStr && d.date <= todayStr);
  }
  if (period === 'last_30d') {
    const startStr = formatDateInTimeZone(new Date(now.getTime() - 29 * 86_400_000), timeZone);
    return series.filter((d) => d.date >= startStr && d.date <= todayStr);
  }
  if (period === 'this_month') {
    const ym = todayStr.slice(0, 7);
    return series.filter((d) => d.date.startsWith(ym));
  }
  if (period === 'custom') {
    if (customStart && customEnd) {
      return series.filter((d) => d.date >= customStart && d.date <= customEnd);
    }
    if (customStart && !customEnd) {
      return series.filter((d) => d.date === customStart);
    }
    if (!customStart && customEnd) {
      return series.filter((d) => d.date === customEnd);
    }
  }
  return series;
}

export interface WebsiteSalesMetrics {
  isWebsiteSales: boolean;
  hasVideoData: boolean;
  hasThruPlayData: boolean;
  hookRate: number; // 3-Second Video Plays / Impressions * 100
  holdRate: number; // ThruPlays / 3-Second Video Plays * 100
  video3sViews: number;
  videoThruPlays: number;
  ctrAll: number;
  ctrLink: number;
  displayCtr: number;
  isLinkCtr: boolean;
  linkClicks: number;
  outboundClicks: number;
  displayOutboundClicks: number;
  hasExactOutboundClicks: boolean;
  roas: number;
  hasRoas: boolean;
  purchaseValue: number;
  impressions: number;
  spend: number;
}

export function computeWebsiteSalesMetrics(
  campaign: Pick<
    Campaign,
    | 'objective'
    | 'destinationType'
    | 'optimizationGoal'
    | 'campaignName'
    | 'amountSpent'
    | 'impressions'
    | 'clicks'
    | 'linkClicks'
    | 'outboundClicks'
    | 'purchases'
    | 'purchaseValue'
    | 'messagingConversations'
    | 'leads'
    | 'results'
    | 'costPerResult'
    | 'ctr'
    | 'linkCtr'
    | 'roas'
    | 'video3sViews'
    | 'videoThruPlays'
    | 'hookRate'
    | 'holdRate'
  >,
  filteredSeries?: Array<{
    spend: number;
    impressions: number;
    clicks: number;
    linkClicks?: number;
    outboundClicks?: number;
    purchaseValue?: number;
    video3sViews?: number;
    videoThruPlays?: number;
  }> | null
): WebsiteSalesMetrics {
  const mode = resolveCampaignResultMetric(campaign).mode;
  const isWebsiteSales = mode === 'order';

  const useSeries = Array.isArray(filteredSeries) && filteredSeries.length > 0;
  const spend = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.spend || 0), 0)
    : Math.max(0, Number(campaign.amountSpent || 0));
  const impressions = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.impressions || 0), 0)
    : Math.max(0, Number(campaign.impressions || 0));
  const clicks = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.clicks || 0), 0)
    : Math.max(0, Number(campaign.clicks || 0));
  const linkClicks = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.linkClicks || 0), 0)
    : Math.max(0, Number(campaign.linkClicks || 0));
  const outboundClicks = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.outboundClicks || 0), 0)
    : Math.max(0, Number(campaign.outboundClicks || 0));
  const hasExactOutboundClicks = outboundClicks > 0;
  const displayOutboundClicks = hasExactOutboundClicks ? outboundClicks : linkClicks;

  const video3sViews = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.video3sViews || 0), 0)
    : Math.max(0, Number(campaign.video3sViews || 0));
  const videoThruPlays = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.videoThruPlays || 0), 0)
    : Math.max(0, Number(campaign.videoThruPlays || 0));
  const purchaseValue = useSeries
    ? filteredSeries.reduce((s, d) => s + Number(d.purchaseValue || 0), 0)
    : Math.max(0, Number(campaign.purchaseValue || 0));

  const storedHook = Math.max(0, Number(campaign.hookRate || 0));
  const storedHold = Math.max(0, Number(campaign.holdRate || 0));

  const hookRate =
    impressions > 0 && video3sViews > 0
      ? Number(Math.min(100, (video3sViews / impressions) * 100).toFixed(2))
      : !useSeries && storedHook > 0
        ? Number(Math.min(100, storedHook).toFixed(2))
        : 0;

  const holdRate =
    video3sViews > 0 && videoThruPlays > 0
      ? Number(Math.min(100, (videoThruPlays / video3sViews) * 100).toFixed(2))
      : !useSeries && storedHold > 0
        ? Number(Math.min(100, storedHold).toFixed(2))
        : 0;

  const hasVideoData = video3sViews > 0 || (!useSeries && storedHook > 0);
  const hasThruPlayData = (video3sViews > 0 && videoThruPlays > 0) || (!useSeries && storedHold > 0);

  const ctrAll = useSeries
    ? impressions > 0
      ? Number(((clicks / impressions) * 100).toFixed(2))
      : 0
    : Number((Number(campaign.ctr || 0) || (impressions > 0 ? (clicks / impressions) * 100 : 0)).toFixed(2));

  const storedLinkCtr = Math.max(0, Number(campaign.linkCtr || 0));
  const ctrLink = useSeries
    ? impressions > 0 && linkClicks > 0
      ? Number(((linkClicks / impressions) * 100).toFixed(2))
      : 0
    : Number((storedLinkCtr || (impressions > 0 && linkClicks > 0 ? (linkClicks / impressions) * 100 : 0)).toFixed(2));

  const hasAllCtr = ctrAll > 0;
  const isLinkCtr = !hasAllCtr && ctrLink > 0;
  const displayCtr = hasAllCtr ? ctrAll : ctrLink;

  const storedRoas = Math.max(0, Number(campaign.roas || 0));
  const roas = useSeries
    ? spend > 0 && purchaseValue > 0
      ? Number((purchaseValue / spend).toFixed(2))
      : 0
    : storedRoas > 0
      ? Number(storedRoas.toFixed(2))
      : spend > 0 && purchaseValue > 0
        ? Number((purchaseValue / spend).toFixed(2))
        : 0;

  return {
    isWebsiteSales,
    hasVideoData,
    hasThruPlayData,
    hookRate,
    holdRate,
    video3sViews,
    videoThruPlays,
    ctrAll,
    ctrLink,
    displayCtr,
    isLinkCtr,
    linkClicks,
    outboundClicks,
    displayOutboundClicks,
    hasExactOutboundClicks,
    roas,
    hasRoas: roas > 0,
    purchaseValue,
    impressions,
    spend,
  };
}

export function summarizeCampaignCostMetric<
  T extends Pick<
    Campaign,
    | 'objective'
    | 'destinationType'
    | 'optimizationGoal'
    | 'campaignName'
    | 'amountSpent'
    | 'purchases'
    | 'messagingConversations'
    | 'leads'
    | 'results'
    | 'costPerResult'
  >
>(campaigns: T[]) {
  let orderCount = 0;
  let orderSpent = 0;
  let msgCount = 0;
  let msgSpent = 0;
  let leadCount = 0;
  let leadSpent = 0;
  let totalResults = 0;
  let totalSpent = 0;
  let hasOrderCampaigns = false;
  let hasMsgCampaigns = false;
  let hasLeadCampaigns = false;

  for (const c of campaigns) {
    const metric = resolveCampaignResultMetric(c);
    const spent = Math.max(0, Number(c.amountSpent || 0));
    totalSpent += spent;
    totalResults += metric.resultCount;

    if (metric.mode === 'order') {
      hasOrderCampaigns = true;
      orderCount += metric.resultCount;
      orderSpent += spent;
    } else if (metric.mode === 'message') {
      hasMsgCampaigns = true;
      msgCount += metric.resultCount;
      msgSpent += spent;
    } else if (metric.mode === 'lead') {
      hasLeadCampaigns = true;
      leadCount += metric.resultCount;
      leadSpent += spent;
    }
  }

  const costPerOrder = orderCount > 0 ? orderSpent / orderCount : 0;
  const costPerMessage = msgCount > 0 ? msgSpent / msgCount : 0;
  const costPerLead = leadCount > 0 ? leadSpent / leadCount : 0;
  const fallbackCpr = totalResults > 0 ? totalSpent / totalResults : 0;

  if (hasOrderCampaigns && !hasMsgCampaigns) {
    return {
      mode: 'order' as const,
      primaryResultLabel: 'Orders',
      primaryResultCount: orderCount || totalResults,
      primaryCostLabel: 'Cost / Order',
      primaryCostValue: costPerOrder || fallbackCpr,
      hasOrderCampaigns,
      hasMsgCampaigns,
      hasLeadCampaigns,
      orderCount,
      costPerOrder,
      msgCount,
      costPerMessage,
      leadCount,
      costPerLead,
    };
  }

  if (hasMsgCampaigns && !hasOrderCampaigns) {
    return {
      mode: 'message' as const,
      primaryResultLabel: 'Messages',
      primaryResultCount: msgCount || totalResults,
      primaryCostLabel: 'Cost / Message',
      primaryCostValue: costPerMessage || fallbackCpr,
      hasOrderCampaigns,
      hasMsgCampaigns,
      hasLeadCampaigns,
      orderCount,
      costPerOrder,
      msgCount,
      costPerMessage,
      leadCount,
      costPerLead,
    };
  }

  if (hasLeadCampaigns && !hasOrderCampaigns && !hasMsgCampaigns) {
    return {
      mode: 'lead' as const,
      primaryResultLabel: 'Leads',
      primaryResultCount: leadCount || totalResults,
      primaryCostLabel: 'Cost / Lead',
      primaryCostValue: costPerLead || fallbackCpr,
      hasOrderCampaigns,
      hasMsgCampaigns,
      hasLeadCampaigns,
      orderCount,
      costPerOrder,
      msgCount,
      costPerMessage,
      leadCount,
      costPerLead,
    };
  }

  return {
    mode: 'mixed' as const,
    primaryResultLabel: 'Results',
    primaryResultCount: totalResults,
    primaryCostLabel: 'Cost Per Result',
    primaryCostValue: fallbackCpr,
    hasOrderCampaigns,
    hasMsgCampaigns,
    hasLeadCampaigns,
    orderCount,
    costPerOrder,
    msgCount,
    costPerMessage,
    leadCount,
    costPerLead,
  };
}

// --- Monthly Dollar Purchase & Profit Ledger Helpers ---

export function getCurrentMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatMonthLabel(monthKey: string): string {
  if (monthKey === 'ALL') return 'All Months';
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

export function resolveClientForAccount(
  account: Pick<AdAccount, 'id' | 'clientId' | 'clientName' | 'accountName'>,
  clients: Client[]
): Client | undefined {
  if (account.clientId) {
    const exact = clients.find((c) => c.id === account.clientId);
    if (exact) return exact;
  }
  const normAcc = normalizeAlphaNum(account.accountName);
  const normCli = normalizeAlphaNum(account.clientName);
  const adClients = clients.filter((c) => c.clientType !== 'campaign_page');
  const pool = adClients.length > 0 ? [...adClients, ...clients.filter((c) => c.clientType === 'campaign_page')] : clients;
  return pool.find((c) => {
    const nc = normalizeAlphaNum(c.name);
    if (!nc) return false;
    return nc === normAcc || nc === normCli || (normAcc && (normAcc.includes(nc) || nc.includes(normAcc)));
  });
}

export function resolveClientForPage(
  page: Pick<FacebookPage, 'id' | 'clientId' | 'clientName' | 'pageName'>,
  clients: Client[]
): Client | undefined {
  if (page.clientId) {
    const exact = clients.find((c) => c.id === page.clientId);
    if (exact) return exact;
  }
  const mergedOwner = clients.find((c) => Array.isArray(c.mergedPageIds) && c.mergedPageIds.includes(page.id));
  if (mergedOwner) return mergedOwner;

  const normPage = normalizeAlphaNum(page.pageName);
  const normCli = normalizeAlphaNum(page.clientName);
  const cmpClients = clients.filter((c) => c.clientType !== 'ad_account');
  const pool = cmpClients.length > 0 ? [...cmpClients, ...clients.filter((c) => c.clientType === 'ad_account')] : clients;
  return pool.find((c) => {
    const nc = normalizeAlphaNum(c.name);
    if (!nc) return false;
    return nc === normPage || nc === normCli;
  });
}

export function getAccountMonthlySpend(account: AdAccount, monthKey: string): number {
  if (monthKey === 'ALL') {
    return Math.max(0, Number(account.amountSpent || 0));
  }
  const mapVal = account.monthlySpend?.[monthKey];
  if (mapVal !== undefined && mapVal !== null && Number.isFinite(Number(mapVal))) {
    return Math.max(0, Number(mapVal));
  }
  if (monthKey === getCurrentMonthKey()) {
    return Math.max(0, Number(account.spentThisMonth || 0));
  }
  return 0;
}

export function getCampaignMonthlySpend(
  campaign: Pick<Campaign, 'amountSpent' | 'startDate' | 'dailySeries'>,
  monthKey: string
): number {
  if (monthKey === 'ALL') {
    return Math.max(0, Number(campaign.amountSpent || 0));
  }
  const series = Array.isArray(campaign.dailySeries) ? campaign.dailySeries : [];
  if (series.length > 0) {
    let sum = 0;
    let hasMonthPoint = false;
    for (const pt of series) {
      if ((pt.date || '').slice(0, 7) === monthKey) {
        hasMonthPoint = true;
        sum += Math.max(0, Number(pt.spend || 0));
      }
    }
    if (hasMonthPoint) return Number(sum.toFixed(2));
    // If series exists but covers other dates, check whether campaign ran in this month
    return 0;
  }
  const startMonth = (campaign.startDate || '').slice(0, 7);
  const currentMonth = getCurrentMonthKey();
  if (startMonth === monthKey || (!startMonth && monthKey === currentMonth)) {
    return Math.max(0, Number(campaign.amountSpent || 0));
  }
  return 0;
}

export function getAvailableMonths(
  accounts: AdAccount[],
  campaigns: Campaign[],
  dollarPurchases: DollarPurchase[]
): string[] {
  const keys = new Set<string>([getCurrentMonthKey()]);
  for (const dp of dollarPurchases) {
    if (/^\d{4}-\d{2}$/.test(dp.monthKey)) keys.add(dp.monthKey);
  }
  for (const acc of accounts) {
    if (acc.monthlySpend) {
      for (const k of Object.keys(acc.monthlySpend)) {
        if (/^\d{4}-\d{2}$/.test(k)) keys.add(k);
      }
    }
  }
  for (const cmp of campaigns) {
    for (const pt of cmp.dailySeries || []) {
      const mk = (pt.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(mk)) keys.add(mk);
    }
    const sm = (cmp.startDate || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(sm)) keys.add(sm);
  }
  return Array.from(keys).sort((a, b) => b.localeCompare(a));
}

export interface MonthlyAccountRow {
  account: AdAccount;
  client?: Client;
  spentUsd: number;
  sellingRateBdt: number;
  buyingRateBdt: number;
  salesRevenueBdt: number;
  buyingCostBdt: number;
  profitBdt: number;
  hasCustomSellingRate: boolean;
}

export interface MonthlyPageRow {
  page: FacebookPage;
  client?: Client;
  campaignCount: number;
  spentUsd: number;
  sellingRateBdt: number;
  buyingRateBdt: number;
  salesRevenueBdt: number;
  buyingCostBdt: number;
  profitBdt: number;
  hasCustomSellingRate: boolean;
}

export interface MonthlyLedgerSummary {
  monthKey: string;
  monthPurchases: DollarPurchase[];
  totalPurchasedUsd: number;
  totalPurchasedCostBdt: number;
  weightedBuyingRateBdt: number;
  rateSource: 'month' | 'cumulative' | 'none';
  accountRows: MonthlyAccountRow[];
  pageRows: MonthlyPageRow[];
  accountSpendUsd: number;
  accountSalesBdt: number;
  accountCostBdt: number;
  accountProfitBdt: number;
  campaignSpendUsd: number;
  campaignSalesBdt: number;
  campaignCostBdt: number;
  campaignProfitBdt: number;
  totalSpendUsd: number;
  totalSalesBdt: number;
  totalCostBdt: number;
  totalProfitBdt: number;
}

export function computeMonthlyLedger(params: {
  monthKey: string;
  dollarPurchases: DollarPurchase[];
  accounts: AdAccount[];
  campaigns: Campaign[];
  pages: FacebookPage[];
  clients: Client[];
}): MonthlyLedgerSummary {
  const { monthKey, dollarPurchases, accounts, campaigns, pages, clients } = params;

  const monthPurchases =
    monthKey === 'ALL' ? dollarPurchases : dollarPurchases.filter((dp) => dp.monthKey === monthKey);

  let totalPurchasedUsd = monthPurchases.reduce((s, p) => s + Math.max(0, Number(p.usdAmount || 0)), 0);
  let totalPurchasedCostBdt = monthPurchases.reduce(
    (s, p) => s + Math.max(0, Number(p.totalCostBdt || p.usdAmount * p.buyingRateBdt || 0)),
    0
  );

  let rateSource: 'month' | 'cumulative' | 'none' = totalPurchasedUsd > 0 ? 'month' : 'none';
  let weightedBuyingRateBdt = totalPurchasedUsd > 0 ? totalPurchasedCostBdt / totalPurchasedUsd : 0;

  if (weightedBuyingRateBdt === 0 && dollarPurchases.length > 0) {
    const priorOrAll =
      monthKey === 'ALL'
        ? dollarPurchases
        : dollarPurchases.filter((dp) => dp.monthKey <= monthKey);
    const pool = priorOrAll.length > 0 ? priorOrAll : dollarPurchases;
    const poolUsd = pool.reduce((s, p) => s + Math.max(0, Number(p.usdAmount || 0)), 0);
    const poolCost = pool.reduce(
      (s, p) => s + Math.max(0, Number(p.totalCostBdt || p.usdAmount * p.buyingRateBdt || 0)),
      0
    );
    if (poolUsd > 0) {
      weightedBuyingRateBdt = poolCost / poolUsd;
      rateSource = 'cumulative';
    }
  }

  const billableAccounts = accounts.filter((a) => !a.isPersonalClient);

  const accountRows: MonthlyAccountRow[] = billableAccounts.map((account) => {
    const client = resolveClientForAccount(account, clients);
    const clientRate = client?.sellingRateBdt;
    const accRate = account.dollarSellingRate;
    const hasCustomSellingRate =
      (clientRate !== undefined && clientRate !== null && Number(clientRate) > 0) ||
      (accRate !== undefined && accRate !== null && Number(accRate) > 0);
    const sellingRateBdt =
      clientRate !== undefined && clientRate !== null
        ? Number(clientRate)
        : accRate !== undefined && accRate !== null
          ? Number(accRate)
          : DEFAULT_SELLING_RATE;
    const spentUsd = getAccountMonthlySpend(account, monthKey);
    const buyingRateBdt = weightedBuyingRateBdt;
    const salesRevenueBdt = spentUsd * sellingRateBdt;
    const buyingCostBdt = spentUsd * buyingRateBdt;
    const profitBdt = buyingRateBdt > 0 ? salesRevenueBdt - buyingCostBdt : 0;

    return {
      account,
      client,
      spentUsd,
      sellingRateBdt,
      buyingRateBdt,
      salesRevenueBdt,
      buyingCostBdt,
      profitBdt,
      hasCustomSellingRate,
    };
  });

  const pageRows: MonthlyPageRow[] = pages.map((page) => {
    const client = resolveClientForPage(page, clients);
    const pageCampaigns = campaigns.filter((c) => c.pageId === page.id);
    const spentUsd = pageCampaigns.reduce((s, c) => s + getCampaignMonthlySpend(c, monthKey), 0);
    const firstCmpRate = pageCampaigns.find((c) => c.dollarSellingRate != null)?.dollarSellingRate;
    const clientRate = client?.sellingRateBdt;
    const hasCustomSellingRate =
      (clientRate !== undefined && clientRate !== null && Number(clientRate) > 0) ||
      (firstCmpRate !== undefined && firstCmpRate !== null && Number(firstCmpRate) > 0);
    const sellingRateBdt =
      clientRate !== undefined && clientRate !== null
        ? Number(clientRate)
        : firstCmpRate !== undefined && firstCmpRate !== null
          ? Number(firstCmpRate)
          : DEFAULT_SELLING_RATE;
    const buyingRateBdt = weightedBuyingRateBdt;
    const salesRevenueBdt = spentUsd * sellingRateBdt;
    const buyingCostBdt = spentUsd * buyingRateBdt;
    const profitBdt = buyingRateBdt > 0 ? salesRevenueBdt - buyingCostBdt : 0;

    return {
      page,
      client,
      campaignCount: pageCampaigns.length,
      spentUsd,
      sellingRateBdt,
      buyingRateBdt,
      salesRevenueBdt,
      buyingCostBdt,
      profitBdt,
      hasCustomSellingRate,
    };
  });

  const accountSpendUsd = accountRows.reduce((s, r) => s + r.spentUsd, 0);
  const accountSalesBdt = accountRows.reduce((s, r) => s + r.salesRevenueBdt, 0);
  const accountCostBdt = accountRows.reduce((s, r) => s + r.buyingCostBdt, 0);
  const accountProfitBdt = accountRows.reduce((s, r) => s + r.profitBdt, 0);

  const campaignSpendUsd = pageRows.reduce((s, r) => s + r.spentUsd, 0);
  const campaignSalesBdt = pageRows.reduce((s, r) => s + r.salesRevenueBdt, 0);
  const campaignCostBdt = pageRows.reduce((s, r) => s + r.buyingCostBdt, 0);
  const campaignProfitBdt = pageRows.reduce((s, r) => s + r.profitBdt, 0);

  return {
    monthKey,
    monthPurchases,
    totalPurchasedUsd,
    totalPurchasedCostBdt,
    weightedBuyingRateBdt,
    rateSource,
    accountRows,
    pageRows,
    accountSpendUsd,
    accountSalesBdt,
    accountCostBdt,
    accountProfitBdt,
    campaignSpendUsd,
    campaignSalesBdt,
    campaignCostBdt,
    campaignProfitBdt,
    totalSpendUsd: accountSpendUsd + campaignSpendUsd,
    totalSalesBdt: accountSalesBdt + campaignSalesBdt,
    totalCostBdt: accountCostBdt + campaignCostBdt,
    totalProfitBdt: accountProfitBdt + campaignProfitBdt,
  };
}


