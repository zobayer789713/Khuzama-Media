import type { AdAccount, Campaign, CampaignStatus, FacebookPage, WorkspacePricing } from '../types';

export const DEFAULT_BUYING_RATE = 122;
export const DEFAULT_SELLING_RATE = 135;
export const DEFAULT_CAMPAIGN_BUYING_RATE = 122;
export const DEFAULT_CAMPAIGN_SELLING_RATE = 135;

export const KHUZAMA_CAMPAIGN_ACCOUNT_ID = '1033298969800645';
export const KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID = `act_${KHUZAMA_CAMPAIGN_ACCOUNT_ID}`;
export const KHUZAMA_CAMPAIGN_ACCOUNT_NAME = 'Khuzama Media';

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

export function isTargetAdAccount(acc: { accountName?: string | null; metaAccountId?: string | null }): boolean {
  const normId = normalizeMetaAccountId(acc.metaAccountId);
  const normName = normalizeAlphaNum(acc.accountName);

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
  const matching = accounts.filter((a) => isTargetAdAccount(a));
  const byKey = new Map<string, AdAccount>();

  for (const acc of matching) {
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

  return Array.from(byKey.values()).sort((a, b) => getTargetAccountOrder(a) - getTargetAccountOrder(b));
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
export function filterCampaignsForKhuzama(campaigns: Campaign[], pages: FacebookPage[] = []): Campaign[] {
  const pageById = new Map(pages.map((p) => [p.id, p]));
  return campaigns.filter((c) => {
    if (c.adAccountId && c.adAccountId.trim()) {
      return isKhuzamaCampaignAccount(c.adAccountId);
    }
    const page = pageById.get(c.pageId);
    if (page?.designatedAccountId) {
      return isKhuzamaCampaignAccount(page.designatedAccountId);
    }
    return false;
  });
}

export function filterPagesForKhuzama(pages: FacebookPage[], khuzamaCampaigns: Campaign[]): FacebookPage[] {
  const khuzamaPageIds = new Set(khuzamaCampaigns.map((c) => c.pageId));
  return pages.filter((p) => {
    if (p.designatedAccountId && p.designatedAccountId.trim()) {
      return isKhuzamaCampaignAccount(p.designatedAccountId);
    }
    return khuzamaPageIds.has(p.id);
  });
}

export function findNonKhuzamaCampaigns(campaigns: Campaign[], pages: FacebookPage[] = []): Campaign[] {
  const keptIds = new Set(filterCampaignsForKhuzama(campaigns, pages).map((c) => c.id));
  return campaigns.filter((c) => !keptIds.has(c.id));
}

export function findNonKhuzamaPages(pages: FacebookPage[], khuzamaCampaigns: Campaign[]): FacebookPage[] {
  const keptIds = new Set(filterPagesForKhuzama(pages, khuzamaCampaigns).map((p) => p.id));
  return pages.filter((p) => !keptIds.has(p.id));
}

export function filterCampaignsForTargetAccounts(campaigns: Campaign[], _allAccounts: AdAccount[]): Campaign[] {
  return filterCampaignsForKhuzama(campaigns);
}

const CAMPAIGN_STATUS_PRIORITY: Record<CampaignStatus, number> = {
  Active: 0,
  Paused: 1,
  Completed: 2,
};

export function sortCampaignsByPriority<
  T extends { status: CampaignStatus; updatedAt?: Date | string | null; startDate?: string | null }
>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const pa = CAMPAIGN_STATUS_PRIORITY[a.status] ?? 1;
    const pb = CAMPAIGN_STATUS_PRIORITY[b.status] ?? 1;
    if (pa !== pb) return pa - pb;
    const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    if (tb !== ta) return tb - ta;
    return (b.startDate || '').localeCompare(a.startDate || '');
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
