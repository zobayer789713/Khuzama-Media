import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AccountStatus,
  ActivityLog,
  AdAccount,
  AdAccountSharePayload,
  AppNotification,
  Campaign,
  CampaignReportSharePayload,
  CampaignStatus,
  Client,
  ClientRequest,
  ClientRequestProof,
  ClientRequestStatus,
  ClientRequestType,
  ClientType,
  DailyPoint,
  DollarPurchase,
  FacebookPage,
  MetaApiStatus,
  NotificationType,
  RequestCurrency,
  SharedCampaignItem,
  SharedLink,
  SharedPageGroup,
  SharedSnapshot,
  ShareLinkType,
  SpendingHistory,
  SyncMode,
  TeamRole,
  TeamUser,
  TeamUserStatus,
  UpdateType,
  UserPermissions,
  WorkspacePricing,
} from '../types';
import { normalizePermissions } from '../lib/permissions';
import {
  DEFAULT_BUYING_RATE,
  DEFAULT_CAMPAIGN_BUYING_RATE,
  DEFAULT_CAMPAIGN_SELLING_RATE,
  DEFAULT_SELLING_RATE,
  filterCampaignsForDesignatedAccounts,
  findExtraNonTargetAccounts,
  findNonKhuzamaCampaigns,
  findNonKhuzamaPages,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  KHUZAMA_CAMPAIGN_ACCOUNT_ID,
  normalizeMetaAccountId,
  resolveCampaignRates,
  resolveCampaignResultMetric,
  resolveEffectiveCampaignStatus,
  sortCampaignsByPriority,
} from '../lib/accountFilters';

export function makeId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now()}_${hex}`;
}

export function generateSecureToken(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const bytes = new Uint8Array(36);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function toDate(val: any): Date {
  if (!val) return new Date();
  if (val instanceof Timestamp) return val.toDate();
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  return new Date(val);
}

function toOptionalDate(val: any): Date | null {
  if (!val) return null;
  return toDate(val);
}

// --- Real-time Subscriptions ---

export function subscribeClients(onData: (items: Client[]) => void) {
  const q = query(collection(db, 'clients'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            name: v.name || '',
            clientType: v.clientType === 'ad_account' || v.clientType === 'campaign_page' ? (v.clientType as ClientType) : undefined,
            sellingRateBdt:
              v.sellingRateBdt !== undefined && v.sellingRateBdt !== null ? Number(v.sellingRateBdt) : null,
            mergedPageIds: Array.isArray(v.mergedPageIds)
              ? v.mergedPageIds.filter((id: unknown): id is string => typeof id === 'string')
              : [],
            phone: v.phone || '',
            email: v.email || '',
            notes: v.notes || '',
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'clients')
  );
}

export function subscribeAdAccounts(onData: (items: AdAccount[]) => void) {
  const q = query(collection(db, 'ad_accounts'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            clientId: v.clientId || '',
            clientName: v.clientName || '',
            accountName: v.accountName || '',
            metaAccountId: v.metaAccountId || '',
            status: (v.status as AccountStatus) || 'Active',
            currency: v.currency || 'USD',
            spendingLimit: Number(v.spendingLimit || 0),
            amountSpent: Number(v.amountSpent || 0),
            remainingLimit: Number(v.remainingLimit ?? Math.max(0, Number(v.spendingLimit || 0) - Number(v.amountSpent || 0))),
            outstandingBalance: Number(v.outstandingBalance || 0),
            activeCampaignCount: Number(v.activeCampaignCount || 0),
            spentToday: Number(v.spentToday || 0),
            spentThisMonth: Number(v.spentThisMonth || 0),
            monthlySpend: v.monthlySpend && typeof v.monthlySpend === 'object' ? v.monthlySpend : {},
            budgetEditsCount: Number(v.budgetEditsCount || 0),
            sourceType: v.sourceType === 'meta_api' ? 'meta_api' : 'manual',
            metaActualSpendCap: v.metaActualSpendCap ?? null,
            isDesignatedCampaignAccount: Boolean(v.isDesignatedCampaignAccount),
            isPersonalClient: Boolean(v.isPersonalClient),
            dollarBuyingRate: v.dollarBuyingRate !== undefined && v.dollarBuyingRate !== null ? Number(v.dollarBuyingRate) : null,
            dollarSellingRate: v.dollarSellingRate !== undefined && v.dollarSellingRate !== null ? Number(v.dollarSellingRate) : null,
            notes: v.notes || '',
            timezoneName: v.timezoneName || 'UTC',
            lastSyncedAt: toOptionalDate(v.lastSyncedAt),
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'ad_accounts')
  );
}

export function subscribeSpendingHistory(onData: (items: SpendingHistory[]) => void) {
  const q = query(collection(db, 'spending_history'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            accountId: v.accountId,
            accountName: v.accountName,
            clientName: v.clientName,
            previousLimit: Number(v.previousLimit || 0),
            newLimit: Number(v.newLimit || 0),
            deltaAmount: Number(v.deltaAmount || 0),
            updateType: v.updateType as UpdateType,
            syncMode: (v.syncMode as SyncMode) || 'internal_allocation',
            adminEmail: v.adminEmail,
            adminUid: v.adminUid,
            notes: v.notes || '',
            createdAt: toDate(v.createdAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'spending_history')
  );
}

export function subscribeFacebookPages(onData: (items: FacebookPage[]) => void) {
  const q = query(collection(db, 'facebook_pages'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            metaPageId: v.metaPageId || '',
            pageName: v.pageName || '',
            profileImageUrl: v.profileImageUrl || '',
            clientId: v.clientId || '',
            clientName: v.clientName || '',
            designatedAccountId: v.designatedAccountId || '',
            spendingLimit:
              v.spendingLimit !== undefined && v.spendingLimit !== null ? Number(v.spendingLimit) : null,
            spendingLimitNotes: typeof v.spendingLimitNotes === 'string' ? v.spendingLimitNotes : '',
            notes: v.notes || '',
            lastSyncedAt: toOptionalDate(v.lastSyncedAt),
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'facebook_pages')
  );
}

export function subscribeCampaigns(onData: (items: Campaign[]) => void) {
  const q = query(collection(db, 'campaigns'), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            pageId: v.pageId,
            pageName: v.pageName,
            adAccountId: v.adAccountId || '',
            metaCampaignId: v.metaCampaignId || '',
            campaignName: v.campaignName,
            thumbnailUrl: typeof v.thumbnailUrl === 'string' ? v.thumbnailUrl : '',
            status: resolveEffectiveCampaignStatus({
              status: (v.status as CampaignStatus) || 'Active',
              endDate: v.endDate || '',
            }),
            objective: v.objective || 'Engagement',
            destinationType: v.destinationType || '',
            optimizationGoal: v.optimizationGoal || '',
            budget: Number(v.budget || 0),
            budgetType: v.budgetType === 'lifetime' ? 'lifetime' : 'daily',
            amountSpent: Number(v.amountSpent || 0),
            impressions: Number(v.impressions || 0),
            reach: Number(v.reach || 0),
            clicks: Number(v.clicks || 0),
            linkClicks: Number(v.linkClicks || 0),
            outboundClicks: Number(v.outboundClicks || 0),
            messagingConversations: Number(v.messagingConversations || 0),
            leads: Number(v.leads || 0),
            purchases: Number(v.purchases || 0),
            purchaseValue: Number(v.purchaseValue || 0),
            results: Number(v.results || 0),
            costPerResult: Number(v.costPerResult || 0),
            cpm: Number(v.cpm || 0),
            cpc: Number(v.cpc || 0),
            ctr: Number(v.ctr || 0),
            linkCtr: Number(v.linkCtr || 0),
            roas: Number(v.roas || 0),
            video3sViews: Number(v.video3sViews || 0),
            videoThruPlays: Number(v.videoThruPlays || 0),
            hookRate: Number(v.hookRate || 0),
            holdRate: Number(v.holdRate || 0),
            startDate: v.startDate || '',
            endDate: v.endDate || '',
            dailySeries: Array.isArray(v.dailySeries) ? v.dailySeries : [],
            dollarBuyingRate: v.dollarBuyingRate !== undefined && v.dollarBuyingRate !== null ? Number(v.dollarBuyingRate) : null,
            dollarSellingRate: v.dollarSellingRate !== undefined && v.dollarSellingRate !== null ? Number(v.dollarSellingRate) : null,
            sourceType: v.sourceType === 'meta_api' ? 'meta_api' : 'manual',
            lastSyncedAt: toOptionalDate(v.lastSyncedAt),
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'campaigns')
  );
}

export function subscribeDollarPurchases(onData: (items: DollarPurchase[]) => void) {
  const q = query(collection(db, 'dollar_purchases'), orderBy('purchaseDate', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            purchaseDate: v.purchaseDate || '',
            monthKey: v.monthKey || (v.purchaseDate || '').slice(0, 7),
            usdAmount: Number(v.usdAmount || 0),
            buyingRateBdt: Number(v.buyingRateBdt || 0),
            totalCostBdt: Number(v.totalCostBdt || 0),
            notes: v.notes || '',
            createdByEmail: v.createdByEmail || '',
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'dollar_purchases')
  );
}

export async function createDollarPurchase(input: {
  purchaseDate: string;
  usdAmount: number;
  buyingRateBdt: number;
  notes?: string;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required');

  const id = makeId('usd');
  const purchaseDate = input.purchaseDate.trim().slice(0, 20);
  const monthKey = purchaseDate.slice(0, 7);
  const usdAmount = Math.max(0.01, Number(Number(input.usdAmount).toFixed(2)));
  const buyingRateBdt = Math.max(0.01, Number(Number(input.buyingRateBdt).toFixed(2)));
  const totalCostBdt = Number((usdAmount * buyingRateBdt).toFixed(2));

  try {
    await setDoc(doc(db, 'dollar_purchases', id), {
      id,
      purchaseDate,
      monthKey,
      usdAmount,
      buyingRateBdt,
      totalCostBdt,
      notes: (input.notes || '').trim().slice(0, 500) || null,
      createdByEmail: (user.email || 'admin@adpulse.app').slice(0, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordActivityLog({
      action: 'Dollar Purchase Logged',
      targetType: 'dollar_purchase',
      targetId: id,
      targetName: `$${usdAmount.toFixed(2)} @ ৳${buyingRateBdt.toFixed(2)}`,
      details: `Bought $${usdAmount.toFixed(2)} on ${purchaseDate} at ৳${buyingRateBdt.toFixed(2)}/$ (Total ৳${totalCostBdt.toLocaleString()})`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `dollar_purchases/${id}`);
  }
}

export async function deleteDollarPurchase(item: DollarPurchase) {
  try {
    await deleteDoc(doc(db, 'dollar_purchases', item.id));
    await recordActivityLog({
      action: 'Dollar Purchase Deleted',
      targetType: 'dollar_purchase',
      targetId: item.id,
      targetName: `$${item.usdAmount.toFixed(2)} (${item.purchaseDate})`,
      details: `Removed dollar purchase entry of $${item.usdAmount.toFixed(2)} @ ৳${item.buyingRateBdt.toFixed(2)}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `dollar_purchases/${item.id}`);
  }
}

export function subscribeWorkspacePricing(onData: (pricing: WorkspacePricing | null) => void) {
  return onSnapshot(
    doc(db, 'workspace_settings', 'pricing'),
    (snap) => {
      if (!snap.exists()) {
        onData({
          id: 'pricing',
          defaultBuyingRate: DEFAULT_BUYING_RATE,
          defaultSellingRate: DEFAULT_SELLING_RATE,
          campaignBuyingRate: DEFAULT_CAMPAIGN_BUYING_RATE,
          campaignSellingRate: DEFAULT_CAMPAIGN_SELLING_RATE,
          currencyCode: 'BDT',
          updatedAt: new Date(),
        });
        return;
      }
      const v = snap.data();
      const defBuy = Number(v.defaultBuyingRate ?? DEFAULT_BUYING_RATE);
      const defSell = Number(v.defaultSellingRate ?? DEFAULT_SELLING_RATE);
      onData({
        id: 'pricing',
        defaultBuyingRate: defBuy,
        defaultSellingRate: defSell,
        campaignBuyingRate: Number(v.campaignBuyingRate ?? defBuy ?? DEFAULT_CAMPAIGN_BUYING_RATE),
        campaignSellingRate: Number(v.campaignSellingRate ?? defSell ?? DEFAULT_CAMPAIGN_SELLING_RATE),
        currencyCode: v.currencyCode || 'BDT',
        updatedByEmail: v.updatedByEmail || '',
        updatedAt: toDate(v.updatedAt),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, 'workspace_settings/pricing')
  );
}

export async function saveWorkspacePricing(input: {
  defaultBuyingRate?: number;
  defaultSellingRate?: number;
  campaignBuyingRate?: number;
  campaignSellingRate?: number;
}) {
  const user = auth.currentUser;
  const ref = doc(db, 'workspace_settings', 'pricing');
  let cur: Record<string, any> = {};
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) cur = existing.data();
  } catch {
    // Fallback to defaults if unreadable
  }

  const accBuy = Math.max(
    0,
    Number(input.defaultBuyingRate ?? cur.defaultBuyingRate ?? DEFAULT_BUYING_RATE)
  );
  const accSell = Math.max(
    0,
    Number(input.defaultSellingRate ?? cur.defaultSellingRate ?? DEFAULT_SELLING_RATE)
  );
  const cmpBuy = Math.max(
    0,
    Number(input.campaignBuyingRate ?? cur.campaignBuyingRate ?? accBuy ?? DEFAULT_CAMPAIGN_BUYING_RATE)
  );
  const cmpSell = Math.max(
    0,
    Number(input.campaignSellingRate ?? cur.campaignSellingRate ?? accSell ?? DEFAULT_CAMPAIGN_SELLING_RATE)
  );

  try {
    await setDoc(ref, {
      id: 'pricing',
      defaultBuyingRate: Number(accBuy.toFixed(2)),
      defaultSellingRate: Number(accSell.toFixed(2)),
      campaignBuyingRate: Number(cmpBuy.toFixed(2)),
      campaignSellingRate: Number(cmpSell.toFixed(2)),
      currencyCode: 'BDT',
      updatedByEmail: (user?.email || 'hridoy.az789@gmail.com').slice(0, 200),
      updatedAt: serverTimestamp(),
    });
    await recordActivityLog({
      action: 'Dollar Rates Updated',
      targetType: 'workspace_settings',
      targetId: 'pricing',
      targetName: 'Dynamic USD Rates',
      details: `Ad Account Rate: Buy ৳${accBuy.toFixed(2)} / Sell ৳${accSell.toFixed(2)} · Ad Campaign Rate: Buy ৳${cmpBuy.toFixed(2)} / Sell ৳${cmpSell.toFixed(2)}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspace_settings/pricing');
  }
}

export function subscribeEmployeesPaymentConfig(
  onData: (excludedPageIds: string[]) => void
) {
  return onSnapshot(
    doc(db, 'workspace_settings', 'employees_payment'),
    (snap) => {
      if (!snap.exists()) {
        onData([]);
        return;
      }
      const v = snap.data();
      const raw = Array.isArray(v.excludedPageIds) ? v.excludedPageIds : [];
      onData(
        raw
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 200)
      );
    },
    (err) => handleFirestoreError(err, OperationType.GET, 'workspace_settings/employees_payment')
  );
}

export async function saveEmployeesPaymentExcludedPages(excludedPageIds: string[]) {
  const user = auth.currentUser;
  const cleanIds = Array.from(
    new Set(
      excludedPageIds
        .map((id) => String(id || '').trim())
        .filter((id) => id.length > 0 && id.length <= 128)
    )
  ).slice(0, 200);

  try {
    await setDoc(doc(db, 'workspace_settings', 'employees_payment'), {
      id: 'employees_payment',
      excludedPageIds: cleanIds,
      updatedByEmail: (user?.email || 'hridoy.az789@gmail.com').slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspace_settings/employees_payment');
  }
}

export function subscribeSharedLinks(onData: (items: SharedLink[]) => void) {
  const q = query(collection(db, 'shared_links'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            token: v.token,
            linkType: v.linkType as ShareLinkType,
            targetId: v.targetId,
            mergedPageIds: Array.isArray(v.mergedPageIds)
              ? v.mergedPageIds.filter((id: unknown): id is string => typeof id === 'string')
              : [],
            targetName: v.targetName,
            clientName: v.clientName || '',
            spendingLimit:
              v.spendingLimit !== undefined && v.spendingLimit !== null && Number.isFinite(Number(v.spendingLimit))
                ? Number(v.spendingLimit)
                : null,
            spendingLimitNotes: typeof v.spendingLimitNotes === 'string' ? v.spendingLimitNotes : '',
            isActive: Boolean(v.isActive),
            expiresAt: toOptionalDate(v.expiresAt),
            createdByEmail: v.createdByEmail,
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'shared_links')
  );
}

export function subscribeNotifications(onData: (items: AppNotification[]) => void) {
  const q = query(collection(db, 'notifications'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            type: v.type as NotificationType,
            title: v.title,
            message: v.message,
            targetType: v.targetType || '',
            targetId: v.targetId || '',
            isRead: Boolean(v.isRead),
            createdAt: toDate(v.createdAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
  );
}

export function subscribeActivityLogs(onData: (items: ActivityLog[]) => void) {
  const q = query(collection(db, 'activity_logs'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            action: v.action,
            actorEmail: v.actorEmail,
            actorUid: v.actorUid,
            targetType: v.targetType,
            targetId: v.targetId || '',
            targetName: v.targetName,
            details: v.details,
            createdAt: toDate(v.createdAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'activity_logs')
  );
}

// --- Audit & Notification Helpers ---

export async function recordNotification(input: {
  type: NotificationType;
  title: string;
  message: string;
  targetType?: string;
  targetId?: string;
}) {
  const id = makeId('notif');
  try {
    await setDoc(doc(db, 'notifications', id), {
      id,
      type: input.type,
      title: input.title.slice(0, 160),
      message: input.message.slice(0, 500),
      targetType: input.targetType || null,
      targetId: input.targetId || null,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function recordActivityLog(input: {
  action: string;
  targetType: string;
  targetId?: string;
  targetName: string;
  details: string;
}) {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('log');
  try {
    await setDoc(doc(db, 'activity_logs', id), {
      id,
      action: input.action.slice(0, 100),
      actorEmail: (user.email || 'admin@adpulse.app').slice(0, 200),
      actorUid: user.uid,
      targetType: input.targetType.slice(0, 60),
      targetId: input.targetId || null,
      targetName: input.targetName.slice(0, 160),
      details: input.details.slice(0, 1000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `activity_logs/${id}`);
  }
}

export async function markNotificationRead(id: string) {
  try {
    await updateDoc(doc(db, 'notifications', id), { isRead: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function markAllNotificationsRead(ids: string[]) {
  await Promise.all(ids.map((id) => markNotificationRead(id)));
}

// --- Clients CRUD ---

export async function createClient(input: {
  name: string;
  clientType?: ClientType;
  sellingRateBdt?: number | null;
  mergedPageIds?: string[];
  phone?: string;
  email?: string;
  notes?: string;
}): Promise<string> {
  const id = makeId('cli');
  try {
    await setDoc(doc(db, 'clients', id), {
      id,
      name: input.name.trim().slice(0, 140),
      clientType: input.clientType || 'ad_account',
      sellingRateBdt:
        input.sellingRateBdt !== undefined && input.sellingRateBdt !== null
          ? Math.max(0, Number(Number(input.sellingRateBdt).toFixed(2)))
          : null,
      mergedPageIds: Array.isArray(input.mergedPageIds) ? input.mergedPageIds.slice(0, 20) : [],
      phone: (input.phone || '').trim().slice(0, 40) || null,
      email: (input.email || '').trim().slice(0, 200) || null,
      notes: (input.notes || '').trim().slice(0, 2000) || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await recordActivityLog({
      action: 'Client Added',
      targetType: 'client',
      targetId: id,
      targetName: input.name.trim(),
      details: `Added ${input.clientType === 'campaign_page' ? 'Ad Campaign (Page)' : 'Ad Account'} client profile ${input.name.trim()}`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `clients/${id}`);
  }
}

export async function updateClient(
  id: string,
  input: {
    name: string;
    clientType?: ClientType;
    sellingRateBdt?: number | null;
    mergedPageIds?: string[];
    phone?: string;
    email?: string;
    notes?: string;
  }
) {
  try {
    const payload: Record<string, any> = {
      name: input.name.trim().slice(0, 140),
      phone: (input.phone || '').trim().slice(0, 40) || null,
      email: (input.email || '').trim().slice(0, 200) || null,
      notes: (input.notes || '').trim().slice(0, 2000) || null,
      updatedAt: serverTimestamp(),
    };
    if (input.clientType !== undefined) payload.clientType = input.clientType;
    if (input.sellingRateBdt !== undefined) {
      payload.sellingRateBdt =
        input.sellingRateBdt === null ? null : Math.max(0, Number(Number(input.sellingRateBdt).toFixed(2)));
    }
    if (input.mergedPageIds !== undefined) {
      payload.mergedPageIds = input.mergedPageIds.slice(0, 20);
    }

    await updateDoc(doc(db, 'clients', id), payload);
    await recordActivityLog({
      action: 'Client Updated',
      targetType: 'client',
      targetId: id,
      targetName: input.name.trim(),
      details: `Updated client profile details`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `clients/${id}`);
  }
}

export async function updateClientRateOrPages(
  id: string,
  updates: { sellingRateBdt?: number | null; mergedPageIds?: string[] }
) {
  const payload: Record<string, any> = { updatedAt: serverTimestamp() };
  if (updates.sellingRateBdt !== undefined) {
    payload.sellingRateBdt =
      updates.sellingRateBdt === null ? null : Math.max(0, Number(Number(updates.sellingRateBdt).toFixed(2)));
  }
  if (updates.mergedPageIds !== undefined) {
    payload.mergedPageIds = updates.mergedPageIds.slice(0, 20);
  }
  try {
    await updateDoc(doc(db, 'clients', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `clients/${id}`);
  }
}

export async function deleteClient(id: string, name: string) {
  try {
    await deleteDoc(doc(db, 'clients', id));
    await recordActivityLog({
      action: 'Client Deleted',
      targetType: 'client',
      targetId: id,
      targetName: name,
      details: `Removed client profile ${name}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `clients/${id}`);
  }
}

// --- Ad Accounts & Spending Limits ---

export async function createAdAccount(input: {
  clientId?: string;
  clientName: string;
  accountName: string;
  metaAccountId: string;
  spendingLimit: number;
  amountSpent?: number;
  outstandingBalance?: number;
  activeCampaignCount?: number;
  spentToday?: number;
  spentThisMonth?: number;
  monthlySpend?: Record<string, number>;
  status?: AccountStatus;
  currency?: string;
  sourceType?: 'meta_api' | 'manual';
  metaActualSpendCap?: number | null;
  timezoneName?: string;
  notes?: string;
  isDesignatedCampaignAccount?: boolean;
  isPersonalClient?: boolean;
}): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin authentication required');

  const id = makeId('acc');
  const limit = Math.max(0, Number(input.spendingLimit || 0));
  const spent = Math.max(0, Number(input.amountSpent || 0));
  const remaining = Number((limit - spent).toFixed(2));
  const sourceType = input.sourceType || 'manual';

  try {
    await setDoc(doc(db, 'ad_accounts', id), {
      id,
      clientId: input.clientId || null,
      clientName: input.clientName.trim().slice(0, 140),
      accountName: input.accountName.trim().slice(0, 160),
      metaAccountId: input.metaAccountId.trim().slice(0, 80),
      status: input.status || 'Active',
      currency: (input.currency || 'USD').slice(0, 10),
      spendingLimit: limit,
      amountSpent: spent,
      remainingLimit: remaining,
      outstandingBalance: Number(input.outstandingBalance || 0),
      activeCampaignCount: Math.max(0, Math.round(Number(input.activeCampaignCount || 0))),
      spentToday: Number(input.spentToday || 0),
      spentThisMonth: Number(input.spentThisMonth || spent),
      monthlySpend: input.monthlySpend || {},
      budgetEditsCount: 0,
      sourceType,
      metaActualSpendCap: input.metaActualSpendCap ?? null,
      isDesignatedCampaignAccount: Boolean(input.isDesignatedCampaignAccount),
      isPersonalClient: Boolean(input.isPersonalClient),
      notes: (input.notes || '').trim().slice(0, 2000) || null,
      timezoneName: (input.timezoneName || 'UTC').slice(0, 80),
      lastSyncedAt: sourceType === 'meta_api' ? serverTimestamp() : null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const histId = makeId('hist');
    await setDoc(doc(db, 'spending_history', histId), {
      id: histId,
      accountId: id,
      accountName: input.accountName.trim().slice(0, 160),
      clientName: input.clientName.trim().slice(0, 140),
      previousLimit: 0,
      newLimit: limit,
      deltaAmount: limit,
      updateType: sourceType === 'meta_api' ? 'Meta Sync' : 'Initial',
      syncMode: sourceType === 'meta_api' ? 'meta_api' : 'internal_allocation',
      adminEmail: user.email || 'admin@adpulse.app',
      adminUid: user.uid,
      notes: sourceType === 'meta_api' ? 'Imported via Meta Marketing API' : 'Initial ad account setup',
      createdAt: serverTimestamp(),
    });

    await Promise.all([
      recordNotification({
        type: 'account_added',
        title: 'New Ad Account Added',
        message: `${input.accountName.trim()} (${input.clientName.trim()}) registered with $${limit.toFixed(2)} limit.`,
        targetType: 'ad_account',
        targetId: id,
      }),
      recordActivityLog({
        action: sourceType === 'meta_api' ? 'Meta Ad Account Imported' : 'Ad Account Added',
        targetType: 'ad_account',
        targetId: id,
        targetName: input.accountName.trim(),
        details: `Client: ${input.clientName.trim()} · Meta ID: ${input.metaAccountId.trim()} · Limit: $${limit.toFixed(2)}`,
      }),
    ]);

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `ad_accounts/${id}`);
  }
}

export async function adjustAdAccountLimit(input: {
  account: AdAccount;
  newLimit: number;
  updateType: 'Increase' | 'Decrease' | 'Pull Back';
  syncMode: SyncMode;
  notes?: string;
}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin authentication required');

  const { account, newLimit, updateType, syncMode, notes } = input;
  const previousLimit = account.spendingLimit;
  const roundedNew = Math.max(0, Number(newLimit.toFixed(2)));
  const deltaAmount = Number((roundedNew - previousLimit).toFixed(2));
  const remainingLimit = Number((roundedNew - account.amountSpent).toFixed(2));

  try {
    await updateDoc(doc(db, 'ad_accounts', account.id), {
      spendingLimit: roundedNew,
      remainingLimit,
      budgetEditsCount: account.budgetEditsCount + 1,
      metaActualSpendCap: syncMode === 'meta_api' ? roundedNew : account.metaActualSpendCap ?? null,
      updatedAt: serverTimestamp(),
    });

    const histId = makeId('hist');
    await setDoc(doc(db, 'spending_history', histId), {
      id: histId,
      accountId: account.id,
      accountName: account.accountName,
      clientName: account.clientName,
      previousLimit,
      newLimit: roundedNew,
      deltaAmount,
      updateType,
      syncMode,
      adminEmail: user.email || 'admin@adpulse.app',
      adminUid: user.uid,
      notes: (notes || '').trim().slice(0, 1000) || null,
      createdAt: serverTimestamp(),
    });

    const sign = deltaAmount >= 0 ? '+' : '-';
    await Promise.all([
      recordNotification({
        type: 'limit_updated',
        title: `Spending Limit ${updateType}`,
        message: `${account.accountName} updated from $${previousLimit.toFixed(2)} to $${roundedNew.toFixed(2)} (${sign}$${Math.abs(deltaAmount).toFixed(2)}).`,
        targetType: 'ad_account',
        targetId: account.id,
      }),
      recordActivityLog({
        action: `Spending Limit ${updateType}`,
        targetType: 'ad_account',
        targetId: account.id,
        targetName: account.accountName,
        details: `${updateType}: $${previousLimit.toFixed(2)} -> $${roundedNew.toFixed(2)} (${syncMode === 'meta_api' ? 'Synced via Meta API' : 'Internal Allocation'})`,
      }),
      syncSnapshotsForTarget('ad_account', account.id),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `ad_accounts/${account.id}`);
  }
}

export async function updateAdAccountStatus(account: AdAccount, status: AccountStatus) {
  try {
    await updateDoc(doc(db, 'ad_accounts', account.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await Promise.all([
      recordNotification({
        type: 'status_changed',
        title: 'Account Status Changed',
        message: `${account.accountName} status changed from ${account.status} to ${status}.`,
        targetType: 'ad_account',
        targetId: account.id,
      }),
      recordActivityLog({
        action: 'Account Status Changed',
        targetType: 'ad_account',
        targetId: account.id,
        targetName: account.accountName,
        details: `Status updated: ${account.status} -> ${status}`,
      }),
      syncSnapshotsForTarget('ad_account', account.id),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `ad_accounts/${account.id}`);
  }
}

export async function updateAdAccountDetails(
  account: AdAccount,
  updates: Partial<{
    clientId: string;
    clientName: string;
    accountName: string;
    notes: string;
    amountSpent: number;
    outstandingBalance: number;
    activeCampaignCount: number;
    spentToday: number;
    spentThisMonth: number;
    monthlySpend: Record<string, number>;
    status: AccountStatus;
    spendingLimit: number;
    metaActualSpendCap: number | null;
    isDesignatedCampaignAccount: boolean;
    isPersonalClient: boolean;
    dollarBuyingRate: number | null;
    dollarSellingRate: number | null;
    sourceType: 'meta_api' | 'manual';
    syncTimestamp: boolean;
  }>
) {
  const nextLimit = updates.spendingLimit !== undefined ? updates.spendingLimit : account.spendingLimit;
  const nextSpent = updates.amountSpent !== undefined ? updates.amountSpent : account.amountSpent;
  const payload: Record<string, any> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.clientId !== undefined) payload.clientId = updates.clientId || null;
  if (updates.clientName !== undefined) payload.clientName = updates.clientName.slice(0, 140);
  if (updates.accountName !== undefined) payload.accountName = updates.accountName.slice(0, 160);
  if (updates.notes !== undefined) payload.notes = updates.notes.slice(0, 2000) || null;
  if (updates.amountSpent !== undefined) payload.amountSpent = nextSpent;
  if (updates.outstandingBalance !== undefined) payload.outstandingBalance = Number(updates.outstandingBalance || 0);
  if (updates.activeCampaignCount !== undefined) {
    payload.activeCampaignCount = Math.max(0, Math.round(Number(updates.activeCampaignCount || 0)));
  }
  if (updates.spentToday !== undefined) payload.spentToday = updates.spentToday;
  if (updates.spentThisMonth !== undefined) payload.spentThisMonth = updates.spentThisMonth;
  if (updates.monthlySpend !== undefined) payload.monthlySpend = updates.monthlySpend;
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.spendingLimit !== undefined) payload.spendingLimit = nextLimit;
  if (updates.metaActualSpendCap !== undefined) payload.metaActualSpendCap = updates.metaActualSpendCap;
  if (updates.isDesignatedCampaignAccount !== undefined)
    payload.isDesignatedCampaignAccount = updates.isDesignatedCampaignAccount;
  if (updates.isPersonalClient !== undefined) payload.isPersonalClient = updates.isPersonalClient;
  if (updates.dollarBuyingRate !== undefined) {
    payload.dollarBuyingRate =
      updates.dollarBuyingRate === null ? null : Math.max(0, Number(Number(updates.dollarBuyingRate).toFixed(2)));
  }
  if (updates.dollarSellingRate !== undefined) {
    payload.dollarSellingRate =
      updates.dollarSellingRate === null ? null : Math.max(0, Number(Number(updates.dollarSellingRate).toFixed(2)));
  }
  if (updates.sourceType !== undefined) payload.sourceType = updates.sourceType;
  if (updates.syncTimestamp) payload.lastSyncedAt = serverTimestamp();

  payload.remainingLimit = Number((nextLimit - nextSpent).toFixed(2));

  try {
    await updateDoc(doc(db, 'ad_accounts', account.id), payload);
    await syncSnapshotsForTarget('ad_account', account.id);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `ad_accounts/${account.id}`);
  }
}

export async function applyRatesToAdAccounts(
  accounts: AdAccount[],
  rates: { dollarBuyingRate: number; dollarSellingRate: number }
) {
  const buy = Math.max(0, Number(rates.dollarBuyingRate.toFixed(2)));
  const sell = Math.max(0, Number(rates.dollarSellingRate.toFixed(2)));
  await Promise.all(
    accounts.map((acc) =>
      updateDoc(doc(db, 'ad_accounts', acc.id), {
        dollarBuyingRate: buy,
        dollarSellingRate: sell,
        updatedAt: serverTimestamp(),
      })
    )
  );
}

export async function deleteAdAccount(account: AdAccount) {
  try {
    await deleteDoc(doc(db, 'ad_accounts', account.id));
    await recordActivityLog({
      action: 'Ad Account Removed',
      targetType: 'ad_account',
      targetId: account.id,
      targetName: account.accountName,
      details: `Deleted Ad Account ${account.accountName} (${account.metaAccountId})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `ad_accounts/${account.id}`);
  }
}

// --- Facebook Pages & Campaigns ---

const FACEBOOK_PAGE_ALLOWED_KEYS = new Set<string>([
  'id',
  'metaPageId',
  'pageName',
  'profileImageUrl',
  'clientId',
  'clientName',
  'designatedAccountId',
  'spendingLimit',
  'spendingLimitNotes',
  'notes',
  'lastSyncedAt',
  'createdAt',
  'updatedAt',
]);

function sanitizePageImageUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n]+/g, '').trim();
  if (!cleaned || cleaned.length > 500 || !/^https?:\/\/\S+$/i.test(cleaned)) return null;
  return cleaned.replace(/^https?:\/\//i, (m) => m.toLowerCase());
}

export async function createFacebookPage(input: {
  metaPageId?: string;
  pageName: string;
  profileImageUrl?: string;
  clientId?: string;
  clientName: string;
  designatedAccountId?: string;
  notes?: string;
  skipAuditLogs?: boolean;
}): Promise<string> {
  const id = makeId('page');
  const cleanPageName = input.pageName.trim().slice(0, 160) || 'Facebook Page';
  const cleanClientName = input.clientName.trim().slice(0, 140) || cleanPageName.slice(0, 140) || 'Client';
  try {
    await setDoc(doc(db, 'facebook_pages', id), {
      id,
      metaPageId: (input.metaPageId || '').trim().slice(0, 80) || null,
      pageName: cleanPageName,
      profileImageUrl: sanitizePageImageUrl(input.profileImageUrl),
      clientId: input.clientId ? String(input.clientId).trim().slice(0, 128) || null : null,
      clientName: cleanClientName,
      designatedAccountId: input.designatedAccountId ? String(input.designatedAccountId).trim().slice(0, 128) || null : null,
      notes: (input.notes || '').trim().slice(0, 1000) || null,
      lastSyncedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (!input.skipAuditLogs) {
      await recordActivityLog({
        action: 'Facebook Page Added',
        targetType: 'facebook_page',
        targetId: id,
        targetName: cleanPageName,
        details: `Linked Facebook Page ${cleanPageName} to client ${cleanClientName}`,
      }).catch(() => {});
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `facebook_pages/${id}`);
  }
}

export function isFirestoreQuotaError(err: unknown): boolean {
  const code = (err as any)?.code;
  if (code === 'resource-exhausted' || code === 'firestore-write-timeout') return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /resource-exhausted|quota\s+(limit\s+)?exceeded|firestore-write-timeout/i.test(msg);
}

export function withFirestoreWriteTimeout<T>(promise: Promise<T>, timeoutMs = 12_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err: any = new Error(
        'Database write timed out — your daily free Firestore write quota may be exhausted and retrying in the background. It resets at midnight Pacific (2:00 PM BD time).'
      );
      err.code = 'firestore-write-timeout';
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export function formatFirestoreActionError(err: unknown, fallback: string): string {
  const code = (err as any)?.code;
  if (code === 'firestore-write-timeout') {
    return 'Database write timed out — Firestore is likely rate-limited by the daily free write quota (resets at midnight Pacific / 2:00 PM BD time).';
  }
  if (isFirestoreQuotaError(err)) {
    return 'Daily free Firestore write quota exceeded. Live data will resume saving after the daily reset (midnight Pacific / 2:00 PM BD time).';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (!msg) return fallback;
  if (msg.startsWith('{') && msg.includes('"error"')) {
    try {
      const parsed = JSON.parse(msg);
      if (typeof parsed?.error === 'string' && parsed.error) {
        const ctx = [parsed.operationType, parsed.path].filter(Boolean).join(' ');
        return ctx ? `${parsed.error} (${ctx})` : parsed.error;
      }
    } catch {
      // ignore
    }
  }
  return msg;
}

export async function updateFacebookPage(
  id: string,
  updates: Partial<{
    id: string;
    metaPageId: string;
    pageName: string;
    profileImageUrl: string;
    clientId: string;
    clientName: string;
    designatedAccountId: string;
    spendingLimit: number | null;
    spendingLimitNotes: string;
    notes: string;
    syncTimestamp: boolean;
  }>,
  options: { skipSnapshotSync?: boolean; repairMissingCreatedAt?: boolean; suppressPermissionErrorLog?: boolean } = {}
) {
  const payload: Record<string, any> = { updatedAt: serverTimestamp() };
  if (updates.id === id) payload.id = id;
  if (updates.metaPageId !== undefined) payload.metaPageId = (updates.metaPageId || '').trim().slice(0, 80) || null;
  if (updates.pageName !== undefined) payload.pageName = updates.pageName.trim().slice(0, 160) || 'Facebook Page';
  if (updates.profileImageUrl !== undefined) payload.profileImageUrl = sanitizePageImageUrl(updates.profileImageUrl);
  if (updates.clientId !== undefined) payload.clientId = updates.clientId ? String(updates.clientId).trim().slice(0, 128) || null : null;
  if (updates.clientName !== undefined) payload.clientName = updates.clientName.trim().slice(0, 140) || 'Client';
  if (updates.designatedAccountId !== undefined) {
    payload.designatedAccountId = updates.designatedAccountId ? String(updates.designatedAccountId).trim().slice(0, 128) || null : null;
  }
  if (updates.spendingLimit !== undefined) {
    payload.spendingLimit =
      updates.spendingLimit === null || !Number.isFinite(Number(updates.spendingLimit))
        ? null
        : Math.max(0, Number(Number(updates.spendingLimit).toFixed(2)));
  }
  if (updates.spendingLimitNotes !== undefined) {
    payload.spendingLimitNotes = updates.spendingLimitNotes.trim().slice(0, 500) || null;
  }
  if (updates.notes !== undefined) payload.notes = updates.notes.trim().slice(0, 1000) || null;
  if (updates.syncTimestamp) payload.lastSyncedAt = serverTimestamp();
  if (options.repairMissingCreatedAt) payload.createdAt = serverTimestamp();

  try {
    await updateDoc(doc(db, 'facebook_pages', id), payload);
    if (!options.skipSnapshotSync) {
      await syncSnapshotsForTarget('campaign_report', id);
    }
  } catch (err: any) {
    const errCode = String(err?.code || '');
    const errMsg = String(err?.message || '');
    const isPermErr = errCode === 'permission-denied' || /Missing or insufficient permissions/i.test(errMsg);
    if (options.suppressPermissionErrorLog && isPermErr) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `facebook_pages/${id}`);
  }
}

export async function updateFacebookPageSpendingLimit(input: {
  page: FacebookPage;
  spendingLimit: number | null;
  notes?: string;
}) {
  const { page, spendingLimit, notes } = input;
  const previousLimit = page.spendingLimit ?? null;
  const cleanLimit =
    spendingLimit === null || !Number.isFinite(Number(spendingLimit))
      ? null
      : Math.max(0, Number(Number(spendingLimit).toFixed(2)));

  await updateFacebookPage(page.id, {
    spendingLimit: cleanLimit,
    ...(notes !== undefined ? { spendingLimitNotes: notes } : {}),
  });

  await recordActivityLog({
    action: cleanLimit === null ? 'Page Spending Limit Removed' : 'Page Spending Limit Updated',
    targetType: 'facebook_page',
    targetId: page.id,
    targetName: page.pageName,
    details:
      cleanLimit === null
        ? `Removed spending limit from ${page.pageName} (was ${previousLimit !== null ? `$${previousLimit.toFixed(2)}` : 'none'})`
        : `Updated ${page.pageName} spending limit: ${previousLimit !== null ? `$${previousLimit.toFixed(2)}` : 'none'} -> $${cleanLimit.toFixed(2)}${notes?.trim() ? ` (${notes.trim()})` : ''}`,
  }).catch(() => {});
}

export async function deleteFacebookPage(id: string, name: string) {
  try {
    await deleteDoc(doc(db, 'facebook_pages', id));
    await recordActivityLog({
      action: 'Facebook Page Removed',
      targetType: 'facebook_page',
      targetId: id,
      targetName: name,
      details: `Removed Facebook Page ${name}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `facebook_pages/${id}`);
  }
}

function sanitizeThumbnailUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n]+/g, '').trim();
  if (!cleaned || cleaned.length > 2000 || !/^https?:\/\/\S+$/i.test(cleaned)) return null;
  return cleaned.replace(/^https?:\/\//i, (m) => m.toLowerCase());
}

function sanitizeDailySeries(raw?: DailyPoint[] | null): DailyPoint[] {
  if (!Array.isArray(raw)) return [];
  const finiteNonNeg = (val: unknown): number => {
    const n = Number(val ?? 0);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  };
  return raw
    .filter((pt): pt is DailyPoint => Boolean(pt && typeof pt === 'object' && typeof pt.date === 'string' && pt.date.trim().length > 0))
    .slice(-90)
    .map((pt) => {
      const clean: DailyPoint = {
        date: String(pt.date).trim().slice(0, 40),
        spend: finiteNonNeg(pt.spend),
        impressions: finiteNonNeg(pt.impressions),
        reach: finiteNonNeg(pt.reach),
        clicks: finiteNonNeg(pt.clicks),
        results: finiteNonNeg(pt.results),
      };
      if (pt.linkClicks !== undefined) clean.linkClicks = finiteNonNeg(pt.linkClicks);
      if (pt.outboundClicks !== undefined) clean.outboundClicks = finiteNonNeg(pt.outboundClicks);
      if (pt.messagingConversations !== undefined) clean.messagingConversations = finiteNonNeg(pt.messagingConversations);
      if (pt.leads !== undefined) clean.leads = finiteNonNeg(pt.leads);
      if (pt.purchases !== undefined) clean.purchases = finiteNonNeg(pt.purchases);
      if (pt.purchaseValue !== undefined) clean.purchaseValue = finiteNonNeg(pt.purchaseValue);
      if (pt.video3sViews !== undefined) clean.video3sViews = finiteNonNeg(pt.video3sViews);
      if (pt.videoThruPlays !== undefined) clean.videoThruPlays = finiteNonNeg(pt.videoThruPlays);
      return clean;
    });
}

function mergeDailySeriesByDate(existing?: DailyPoint[] | null, incoming?: DailyPoint[] | null): DailyPoint[] {
  const byDate = new Map<string, DailyPoint>();
  for (const pt of Array.isArray(existing) ? existing : []) {
    if (pt && typeof pt.date === 'string' && pt.date.trim()) {
      byDate.set(pt.date.slice(0, 10), { ...pt, date: pt.date.slice(0, 10) });
    }
  }
  for (const pt of Array.isArray(incoming) ? incoming : []) {
    if (pt && typeof pt.date === 'string' && pt.date.trim()) {
      byDate.set(pt.date.slice(0, 10), { ...pt, date: pt.date.slice(0, 10) });
    }
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-90);
}

function sanitizeOptionalRate(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Number(n.toFixed(2));
}

const CAMPAIGN_REQUIRED_KEYS = [
  'id',
  'pageId',
  'pageName',
  'campaignName',
  'status',
  'objective',
  'budget',
  'amountSpent',
  'impressions',
  'reach',
  'clicks',
  'results',
  'costPerResult',
  'sourceType',
  'createdAt',
  'updatedAt',
] as const;

const CAMPAIGN_ALLOWED_KEYS = new Set<string>([
  'id',
  'pageId',
  'pageName',
  'adAccountId',
  'metaCampaignId',
  'campaignName',
  'thumbnailUrl',
  'status',
  'objective',
  'destinationType',
  'optimizationGoal',
  'budget',
  'budgetType',
  'amountSpent',
  'impressions',
  'reach',
  'clicks',
  'linkClicks',
  'outboundClicks',
  'messagingConversations',
  'leads',
  'purchases',
  'purchaseValue',
  'results',
  'costPerResult',
  'cpm',
  'cpc',
  'ctr',
  'linkCtr',
  'roas',
  'video3sViews',
  'videoThruPlays',
  'hookRate',
  'holdRate',
  'startDate',
  'endDate',
  'dailySeries',
  'dollarBuyingRate',
  'dollarSellingRate',
  'sourceType',
  'lastSyncedAt',
  'createdAt',
  'updatedAt',
]);

function diagnoseCampaignDoc(docData: Record<string, any>, docId: string): Record<string, unknown> {
  const keys = Object.keys(docData);
  const missingRequired = CAMPAIGN_REQUIRED_KEYS.filter((k) => !(k in docData));
  const extraKeys = keys.filter((k) => !CAMPAIGN_ALLOWED_KEYS.has(k));
  const failedChecks: string[] = [];

  const isIdOk = (v: unknown) => typeof v === 'string' && v.length >= 1 && v.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(v);
  if (!isIdOk(docId)) failedChecks.push(`docId:${typeof docId}:${String(docId).length}`);
  if (!isIdOk(docData.id)) failedChecks.push(`id:${typeof docData.id}:${String(docData.id).length}`);
  if (docData.id !== docId) failedChecks.push('id!=docId');
  if (!isIdOk(docData.pageId)) failedChecks.push(`pageId:${typeof docData.pageId}:${String(docData.pageId || '').slice(0, 40)}`);
  if (typeof docData.pageName !== 'string' || docData.pageName.length < 1 || docData.pageName.length > 160) {
    failedChecks.push(`pageName:${typeof docData.pageName}:${String(docData.pageName || '').length}`);
  }
  if (typeof docData.campaignName !== 'string' || docData.campaignName.length < 1 || docData.campaignName.length > 200) {
    failedChecks.push(`campaignName:${typeof docData.campaignName}:${String(docData.campaignName || '').length}`);
  }
  if (docData.thumbnailUrl !== undefined && docData.thumbnailUrl !== null && docData.thumbnailUrl !== '') {
    if (
      typeof docData.thumbnailUrl !== 'string' ||
      docData.thumbnailUrl.length > 2000 ||
      (!docData.thumbnailUrl.startsWith('https://') && !docData.thumbnailUrl.startsWith('http://'))
    ) {
      failedChecks.push(`thumbnailUrl:${typeof docData.thumbnailUrl}:${String(docData.thumbnailUrl).length}`);
    }
  }
  if (!['Active', 'Paused', 'Completed'].includes(docData.status)) failedChecks.push(`status:${String(docData.status)}`);
  if (typeof docData.objective !== 'string' || docData.objective.length < 1 || docData.objective.length > 100) {
    failedChecks.push(`objective:${typeof docData.objective}:${String(docData.objective || '').length}`);
  }
  if (docData.budgetType !== undefined && docData.budgetType !== null && !['daily', 'lifetime'].includes(docData.budgetType)) {
    failedChecks.push(`budgetType:${String(docData.budgetType)}`);
  }
  if (!['meta_api', 'manual'].includes(docData.sourceType)) failedChecks.push(`sourceType:${String(docData.sourceType)}`);

  const optStrChecks: Array<[string, number]> = [
    ['adAccountId', 128],
    ['metaCampaignId', 80],
    ['destinationType', 60],
    ['optimizationGoal', 60],
    ['startDate', 40],
    ['endDate', 40],
  ];
  for (const [k, maxLen] of optStrChecks) {
    const v = docData[k];
    if (v !== undefined && v !== null && (typeof v !== 'string' || v.length > maxLen)) {
      failedChecks.push(`${k}:${typeof v}:${String(v).length}`);
    }
  }

  const nonNegRequired = ['budget', 'amountSpent', 'impressions', 'reach', 'clicks', 'results', 'costPerResult'];
  for (const k of nonNegRequired) {
    const v = docData[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      failedChecks.push(`${k}:${typeof v}:${String(v)}`);
    }
  }

  const optNonNeg = [
    'linkClicks',
    'outboundClicks',
    'messagingConversations',
    'leads',
    'purchases',
    'purchaseValue',
    'cpm',
    'cpc',
    'ctr',
    'linkCtr',
    'roas',
    'video3sViews',
    'videoThruPlays',
    'hookRate',
    'holdRate',
    'dollarBuyingRate',
    'dollarSellingRate',
  ];
  for (const k of optNonNeg) {
    const v = docData[k];
    if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
      failedChecks.push(`${k}:${typeof v}:${String(v)}`);
    }
  }

  if ('dailySeries' in docData) {
    const ds = docData.dailySeries;
    if (!Array.isArray(ds) || ds.length > 90 || (ds.length > 0 && (typeof ds[0] !== 'object' || ds[0] === null))) {
      failedChecks.push(`dailySeries:${Array.isArray(ds) ? ds.length : typeof ds}`);
    }
  }

  return {
    missingRequired,
    extraKeys,
    failedChecks,
    dailySeriesCount: Array.isArray(docData.dailySeries) ? docData.dailySeries.length : null,
    dailySeries0IsMap:
      Array.isArray(docData.dailySeries) && docData.dailySeries.length > 0
        ? typeof docData.dailySeries[0] === 'object' &&
          docData.dailySeries[0] !== null &&
          !Array.isArray(docData.dailySeries[0])
        : null,
    hasThumb: Boolean(docData.thumbnailUrl),
    thumbLen: typeof docData.thumbnailUrl === 'string' ? docData.thumbnailUrl.length : 0,
    thumbScheme: typeof docData.thumbnailUrl === 'string' ? docData.thumbnailUrl.slice(0, 8) : '',
    pageIdLen: typeof docData.pageId === 'string' ? docData.pageId.length : -1,
    pageNameLen: typeof docData.pageName === 'string' ? docData.pageName.length : -1,
    campaignNameLen: typeof docData.campaignName === 'string' ? docData.campaignName.length : -1,
    objectiveLen: typeof docData.objective === 'string' ? docData.objective.length : -1,
    statusVal: docData.status ?? null,
    budgetTypeVal: docData.budgetType ?? null,
    adAccountIdType: docData.adAccountId === null ? 'null' : typeof docData.adAccountId,
    metaCampaignIdType: docData.metaCampaignId === null ? 'null' : typeof docData.metaCampaignId,
    buyRate: docData.dollarBuyingRate ?? null,
    sellRate: docData.dollarSellingRate ?? null,
    sourceType: docData.sourceType,
  };
}

export async function createCampaign(input: {
  pageId: string;
  pageName: string;
  adAccountId?: string;
  metaCampaignId?: string;
  campaignName: string;
  thumbnailUrl?: string;
  status: CampaignStatus;
  objective: string;
  destinationType?: string;
  optimizationGoal?: string;
  budget: number;
  budgetType: 'daily' | 'lifetime';
  amountSpent: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  outboundClicks?: number;
  messagingConversations: number;
  leads: number;
  purchases: number;
  purchaseValue: number;
  results?: number;
  ctr?: number;
  linkCtr?: number;
  roas?: number;
  video3sViews?: number;
  videoThruPlays?: number;
  hookRate?: number;
  holdRate?: number;
  startDate?: string;
  endDate?: string;
  dailySeries?: DailyPoint[];
  dollarBuyingRate?: number | null;
  dollarSellingRate?: number | null;
  sourceType?: 'meta_api' | 'manual';
  skipSnapshotSync?: boolean;
  skipAuditLogs?: boolean;
  diagnosticContext?: Record<string, unknown>;
}): Promise<string> {
  const id = makeId('cmp');
  const cleanSpent = Math.max(0, Number.isFinite(Number(input.amountSpent)) ? Number(input.amountSpent) : 0);
  const cleanImpr = Math.max(0, Number.isFinite(Number(input.impressions)) ? Number(input.impressions) : 0);
  const cleanClicks = Math.max(0, Number.isFinite(Number(input.clicks)) ? Number(input.clicks) : 0);
  const cleanLinkClicks = Math.max(0, Number.isFinite(Number(input.linkClicks)) ? Number(input.linkClicks) : 0);
  const cleanPurchVal = Math.max(0, Number.isFinite(Number(input.purchaseValue)) ? Number(input.purchaseValue) : 0);
  const results =
    input.results !== undefined
      ? Math.max(0, Number.isFinite(Number(input.results)) ? Number(input.results) : 0)
      : Math.max(0, Number(input.messagingConversations || 0) + Number(input.leads || 0) + Number(input.purchases || 0));
  const costPerResult = results > 0 ? Math.max(0, Number((cleanSpent / results).toFixed(2))) : 0;
  const cpm = cleanImpr > 0 ? Math.max(0, Number(((cleanSpent / cleanImpr) * 1000).toFixed(2))) : 0;
  const cpc = cleanClicks > 0 ? Math.max(0, Number((cleanSpent / cleanClicks).toFixed(2))) : 0;
  const ctr =
    input.ctr !== undefined && Number.isFinite(Number(input.ctr))
      ? Math.max(0, Number(Number(input.ctr).toFixed(2)))
      : cleanImpr > 0
        ? Math.max(0, Number(((cleanClicks / cleanImpr) * 100).toFixed(2)))
        : 0;
  const linkCtr =
    input.linkCtr !== undefined && Number.isFinite(Number(input.linkCtr))
      ? Math.max(0, Number(Number(input.linkCtr).toFixed(2)))
      : cleanImpr > 0 && cleanLinkClicks > 0
        ? Math.max(0, Number(((cleanLinkClicks / cleanImpr) * 100).toFixed(2)))
        : 0;
  const roas =
    input.roas !== undefined && Number.isFinite(Number(input.roas)) && Number(input.roas) > 0
      ? Math.max(0, Number(Number(input.roas).toFixed(2)))
      : cleanSpent > 0 && cleanPurchVal > 0
        ? Math.max(0, Number((cleanPurchVal / cleanSpent).toFixed(2)))
        : 0;
  const video3sViews = Math.max(0, Number(input.video3sViews || 0));
  const videoThruPlays = Math.max(0, Number(input.videoThruPlays || 0));
  const hookRate =
    input.hookRate !== undefined && Number.isFinite(Number(input.hookRate))
      ? Math.max(0, Math.min(100, Number(Number(input.hookRate).toFixed(2))))
      : input.impressions > 0 && video3sViews > 0
        ? Number(Math.min(100, (video3sViews / input.impressions) * 100).toFixed(2))
        : 0;
  const holdRate =
    input.holdRate !== undefined && Number.isFinite(Number(input.holdRate))
      ? Math.max(0, Math.min(100, Number(Number(input.holdRate).toFixed(2))))
      : video3sViews > 0 && videoThruPlays > 0
        ? Number(Math.min(100, (videoThruPlays / video3sViews) * 100).toFixed(2))
        : 0;

  const payload = {
    id,
    pageId: input.pageId,
    pageName: input.pageName.trim().slice(0, 160) || 'Facebook Page',
    adAccountId: input.adAccountId ? String(input.adAccountId).trim().slice(0, 128) || null : null,
    metaCampaignId: input.metaCampaignId ? String(input.metaCampaignId).trim().slice(0, 80) || null : null,
    campaignName: input.campaignName.trim().slice(0, 200) || 'Untitled Campaign',
    thumbnailUrl: sanitizeThumbnailUrl(input.thumbnailUrl),
    status: input.status === 'Paused' || input.status === 'Completed' ? input.status : 'Active',
    objective: input.objective.trim().slice(0, 100) || 'OUTCOME_ENGAGEMENT',
    destinationType: input.destinationType ? input.destinationType.trim().slice(0, 60) || null : null,
    optimizationGoal: input.optimizationGoal ? input.optimizationGoal.trim().slice(0, 60) || null : null,
    budget: Math.max(0, Number.isFinite(Number(input.budget)) ? Number(input.budget) : 0),
    budgetType: input.budgetType === 'lifetime' ? 'lifetime' : 'daily',
    amountSpent: Math.max(0, Number.isFinite(Number(input.amountSpent)) ? Number(input.amountSpent) : 0),
    impressions: Math.max(0, Number.isFinite(Number(input.impressions)) ? Number(input.impressions) : 0),
    reach: Math.max(0, Number.isFinite(Number(input.reach)) ? Number(input.reach) : 0),
    clicks: Math.max(0, Number.isFinite(Number(input.clicks)) ? Number(input.clicks) : 0),
    linkClicks: Math.max(0, Number.isFinite(Number(input.linkClicks)) ? Number(input.linkClicks) : 0),
    outboundClicks: Math.max(0, Number.isFinite(Number(input.outboundClicks)) ? Number(input.outboundClicks) : 0),
    messagingConversations: Math.max(0, Number.isFinite(Number(input.messagingConversations)) ? Number(input.messagingConversations) : 0),
    leads: Math.max(0, Number.isFinite(Number(input.leads)) ? Number(input.leads) : 0),
    purchases: Math.max(0, Number.isFinite(Number(input.purchases)) ? Number(input.purchases) : 0),
    purchaseValue: Math.max(0, Number.isFinite(Number(input.purchaseValue)) ? Number(input.purchaseValue) : 0),
    results: Math.max(0, Number.isFinite(Number(results)) ? Number(results) : 0),
    costPerResult: Math.max(0, Number.isFinite(Number(costPerResult)) ? Number(costPerResult) : 0),
    cpm: Math.max(0, Number.isFinite(Number(cpm)) ? Number(cpm) : 0),
    cpc: Math.max(0, Number.isFinite(Number(cpc)) ? Number(cpc) : 0),
    ctr: Math.max(0, Number.isFinite(Number(ctr)) ? Number(ctr) : 0),
    linkCtr: Math.max(0, Number.isFinite(Number(linkCtr)) ? Number(linkCtr) : 0),
    roas: Math.max(0, Number.isFinite(Number(roas)) ? Number(roas) : 0),
    video3sViews: Math.max(0, Number.isFinite(Number(video3sViews)) ? Number(video3sViews) : 0),
    videoThruPlays: Math.max(0, Number.isFinite(Number(videoThruPlays)) ? Number(videoThruPlays) : 0),
    hookRate: Math.max(0, Number.isFinite(Number(hookRate)) ? Number(hookRate) : 0),
    holdRate: Math.max(0, Number.isFinite(Number(holdRate)) ? Number(holdRate) : 0),
    startDate: input.startDate ? String(input.startDate).trim().slice(0, 40) || null : null,
    endDate: input.endDate ? String(input.endDate).trim().slice(0, 40) || null : null,
    dailySeries: sanitizeDailySeries(input.dailySeries),
    dollarBuyingRate: sanitizeOptionalRate(input.dollarBuyingRate),
    dollarSellingRate: sanitizeOptionalRate(input.dollarSellingRate),
    sourceType: input.sourceType === 'meta_api' ? 'meta_api' : 'manual',
    lastSyncedAt: input.sourceType === 'meta_api' ? serverTimestamp() : null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'campaigns', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `campaigns/${id}`, {
      ...diagnoseCampaignDoc(payload, id),
      ...(input.diagnosticContext || {}),
    });
  }

  const followUps: Array<Promise<unknown>> = [];
  if (!input.skipAuditLogs) {
    followUps.push(
      recordNotification({
        type: 'campaign_detected',
        title: 'Campaign Added',
        message: `${input.campaignName.trim()} added under ${input.pageName}.`,
        targetType: 'campaign',
        targetId: id,
      }).catch(() => {}),
      recordActivityLog({
        action: 'Campaign Created',
        targetType: 'campaign',
        targetId: id,
        targetName: input.campaignName.trim(),
        details: `Page: ${input.pageName} · Status: ${input.status} · Budget: $${Number(input.budget || 0).toFixed(2)}`,
      }).catch(() => {})
    );
  }
  if (!input.skipSnapshotSync) {
    followUps.push(syncSnapshotsForTarget('campaign_report', input.pageId).catch(() => {}));
  }
  if (followUps.length > 0) {
    await Promise.all(followUps);
  }

  return id;
}

export async function updateCampaignStatus(campaign: Campaign, status: CampaignStatus) {
  try {
    await updateDoc(doc(db, 'campaigns', campaign.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    const notifType: NotificationType =
      status === 'Paused' ? 'campaign_paused' : status === 'Completed' ? 'campaign_completed' : 'campaign_detected';
    await Promise.all([
      recordNotification({
        type: notifType,
        title: `Campaign ${status}`,
        message: `${campaign.campaignName} (${campaign.pageName}) marked as ${status}.`,
        targetType: 'campaign',
        targetId: campaign.id,
      }),
      recordActivityLog({
        action: `Campaign ${status}`,
        targetType: 'campaign',
        targetId: campaign.id,
        targetName: campaign.campaignName,
        details: `Status changed: ${campaign.status} -> ${status}`,
      }),
      syncSnapshotsForTarget('campaign_report', campaign.pageId),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `campaigns/${campaign.id}`);
  }
}

export async function updateCampaignMetrics(
  campaign: Campaign,
  updates: Partial<{
    id: string;
    pageId: string;
    pageName: string;
    adAccountId: string | null;
    metaCampaignId: string | null;
    campaignName: string;
    thumbnailUrl?: string;
    status: CampaignStatus;
    objective: string;
    destinationType: string;
    optimizationGoal: string;
    budget: number;
    budgetType: 'daily' | 'lifetime';
    amountSpent: number;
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
    linkCtr: number;
    roas: number;
    video3sViews: number;
    videoThruPlays: number;
    hookRate: number;
    holdRate: number;
    startDate: string;
    endDate: string;
    dailySeries: DailyPoint[];
    dollarBuyingRate: number | null;
    dollarSellingRate: number | null;
    sourceType: 'meta_api' | 'manual';
  }>,
  options: { skipSnapshotSync?: boolean; repairMissingCreatedAt?: boolean; suppressPermissionErrorLog?: boolean } = {}
) {
  try {
    const nonNeg = (val: unknown) => {
      const n = Number(val ?? 0);
      return Number.isFinite(n) ? Math.max(0, n) : 0;
    };
    const cleanUpdates: Record<string, any> = {};
    if (updates.id === campaign.id) {
      cleanUpdates.id = campaign.id;
    }
    if (typeof updates.pageId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(updates.pageId)) {
      cleanUpdates.pageId = updates.pageId;
    }
    if (typeof updates.pageName === 'string') {
      cleanUpdates.pageName =
        updates.pageName.trim().slice(0, 160) || (campaign.pageName || '').trim().slice(0, 160) || 'Facebook Page';
    }
    if ('adAccountId' in updates) {
      cleanUpdates.adAccountId =
        typeof updates.adAccountId === 'string' && updates.adAccountId.trim()
          ? updates.adAccountId.trim().slice(0, 128)
          : null;
    }
    if ('metaCampaignId' in updates) {
      cleanUpdates.metaCampaignId =
        typeof updates.metaCampaignId === 'string' && updates.metaCampaignId.trim()
          ? updates.metaCampaignId.trim().slice(0, 80)
          : null;
    }
    if (typeof updates.campaignName === 'string') {
      cleanUpdates.campaignName =
        updates.campaignName.trim().slice(0, 200) ||
        (campaign.campaignName || '').trim().slice(0, 200) ||
        'Untitled Campaign';
    }
    if (typeof updates.objective === 'string') {
      cleanUpdates.objective =
        updates.objective.trim().slice(0, 100) ||
        (campaign.objective || '').trim().slice(0, 100) ||
        'OUTCOME_ENGAGEMENT';
    }
    if (updates.status === 'Active' || updates.status === 'Paused' || updates.status === 'Completed') {
      cleanUpdates.status = updates.status;
    }
    if ('budgetType' in updates) {
      cleanUpdates.budgetType = updates.budgetType === 'lifetime' ? 'lifetime' : 'daily';
    }
    if ('sourceType' in updates) {
      cleanUpdates.sourceType = updates.sourceType === 'meta_api' ? 'meta_api' : 'manual';
    }
    if (typeof updates.startDate === 'string') cleanUpdates.startDate = updates.startDate.trim().slice(0, 40) || null;
    if (typeof updates.endDate === 'string') cleanUpdates.endDate = updates.endDate.trim().slice(0, 40) || null;
    if (typeof updates.destinationType === 'string') {
      cleanUpdates.destinationType = updates.destinationType.trim().slice(0, 60) || null;
    }
    if (typeof updates.optimizationGoal === 'string') {
      cleanUpdates.optimizationGoal = updates.optimizationGoal.trim().slice(0, 60) || null;
    }
    if ('thumbnailUrl' in updates) {
      cleanUpdates.thumbnailUrl = sanitizeThumbnailUrl(updates.thumbnailUrl);
    }
    if ('dollarBuyingRate' in updates) {
      cleanUpdates.dollarBuyingRate = sanitizeOptionalRate(updates.dollarBuyingRate);
    }
    if ('dollarSellingRate' in updates) {
      cleanUpdates.dollarSellingRate = sanitizeOptionalRate(updates.dollarSellingRate);
    }
    const numericKeys = [
      'budget',
      'amountSpent',
      'impressions',
      'reach',
      'clicks',
      'linkClicks',
      'outboundClicks',
      'messagingConversations',
      'leads',
      'purchases',
      'purchaseValue',
      'results',
      'costPerResult',
      'cpm',
      'cpc',
      'ctr',
      'linkCtr',
      'roas',
      'video3sViews',
      'videoThruPlays',
      'hookRate',
      'holdRate',
    ] as const;
    for (const k of numericKeys) {
      if (k in updates && updates[k] !== undefined) {
        cleanUpdates[k] = nonNeg(updates[k]);
      }
    }
    const existingValidLastSyncedAt =
      campaign.lastSyncedAt instanceof Date && Number.isFinite(campaign.lastSyncedAt.getTime())
        ? campaign.lastSyncedAt
        : null;
    await updateDoc(doc(db, 'campaigns', campaign.id), {
      ...cleanUpdates,
      dailySeries: sanitizeDailySeries(updates.dailySeries ? updates.dailySeries : campaign.dailySeries),
      lastSyncedAt: cleanUpdates.sourceType === 'meta_api' ? serverTimestamp() : existingValidLastSyncedAt,
      ...(options.repairMissingCreatedAt ? { createdAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
    if (!options.skipSnapshotSync) {
      await syncSnapshotsForTarget('campaign_report', cleanUpdates.pageId || campaign.pageId);
    }
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    const isPermErr = code === 'permission-denied' || /Missing or insufficient permissions/i.test(msg);
    if (options.suppressPermissionErrorLog && isPermErr) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `campaigns/${campaign.id}`);
  }
}

export async function updateCampaignRates(
  campaign: Campaign,
  rates: { dollarBuyingRate: number | null; dollarSellingRate: number | null }
) {
  try {
    await updateDoc(doc(db, 'campaigns', campaign.id), {
      dollarBuyingRate: sanitizeOptionalRate(rates.dollarBuyingRate),
      dollarSellingRate: sanitizeOptionalRate(rates.dollarSellingRate),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `campaigns/${campaign.id}`);
  }
}

export async function applyRatesToCampaigns(
  campaigns: Campaign[],
  rates: { dollarBuyingRate: number; dollarSellingRate: number }
) {
  const buy = sanitizeOptionalRate(rates.dollarBuyingRate) ?? 0;
  const sell = sanitizeOptionalRate(rates.dollarSellingRate) ?? 0;
  await Promise.all(
    campaigns.map((cmp) =>
      updateDoc(doc(db, 'campaigns', cmp.id), {
        dollarBuyingRate: buy,
        dollarSellingRate: sell,
        updatedAt: serverTimestamp(),
      })
    )
  );
}

export async function deleteCampaign(campaign: Campaign) {
  try {
    await deleteDoc(doc(db, 'campaigns', campaign.id));
    await syncSnapshotsForTarget('campaign_report', campaign.pageId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `campaigns/${campaign.id}`);
  }
}

// --- Client Private Share Links & Snapshots ---

async function buildAccountSnapshotPayload(accountId: string): Promise<AdAccountSharePayload | null> {
  const accSnap = await getDoc(doc(db, 'ad_accounts', accountId));
  if (!accSnap.exists()) return null;
  const a = accSnap.data();

  const histQ = query(collection(db, 'spending_history'), where('accountId', '==', accountId));
  const histSnap = await getDocs(histQ);
  const histList = histSnap.docs
    .map((d) => {
      const v = d.data();
      return {
        date: toDate(v.createdAt).toISOString(),
        previousLimit: Number(v.previousLimit || 0),
        newLimit: Number(v.newLimit || 0),
        deltaAmount: Number(v.deltaAmount || 0),
        updateType: String(v.updateType || 'Update'),
      };
    })
    .sort((x, y) => y.date.localeCompare(x.date));

  let limit = Number(a.spendingLimit || 0);
  let spent = Number(a.amountSpent || 0);
  let spentToday = Number(a.spentToday || 0);
  let spentThisMonth = Number(a.spentThisMonth || spent);
  let status = (a.status as AccountStatus) || 'Active';
  let lastSyncedAt = a.lastSyncedAt ? toDate(a.lastSyncedAt).toISOString() : null;
  let sharedCampaigns: SharedCampaignItem[] = [];
  let activeCampaignCount = Math.max(0, Math.round(Number(a.activeCampaignCount || 0)));

  // Pull live campaign & account telemetry on share-link generation/refresh without
  // writing client Ad Account campaigns into the admin workspace collections.
  if (a.metaAccountId) {
    try {
      const liveRes = await fetchShareAccountDataApi(a.metaAccountId);
      if (liveRes.configured) {
        if (liveRes.account) {
          spent = Number(liveRes.account.amountSpent ?? spent);
          spentToday = Number(liveRes.account.spentToday ?? spentToday);
          spentThisMonth = Number(liveRes.account.spentThisMonth ?? spentThisMonth);
          status = liveRes.account.status || status;
          if (liveRes.account.metaActualSpendCap > 0) {
            limit = liveRes.account.metaActualSpendCap;
          }
          if (typeof liveRes.account.activeCampaignCount === 'number') {
            activeCampaignCount = liveRes.account.activeCampaignCount;
          }
          lastSyncedAt = new Date().toISOString();
        }
        sharedCampaigns = sortCampaignsByPriority(
          (liveRes.campaigns || []).map((c) => ({
            id: c.id || c.metaCampaignId,
            campaignName: c.campaignName,
            thumbnailUrl: sanitizeThumbnailUrl(c.thumbnailUrl) || '',
            pageName: c.pageName || '',
            status: resolveEffectiveCampaignStatus({
              status: c.status,
              endDate: c.endDate || '',
            }),
            objective: c.objective,
            destinationType: c.destinationType || '',
            optimizationGoal: c.optimizationGoal || '',
            budget: Number(c.budget || 0),
            budgetType: (c.budgetType === 'lifetime' ? 'lifetime' : 'daily') as 'daily' | 'lifetime',
            amountSpent: Number(c.amountSpent || 0),
            impressions: Number(c.impressions || 0),
            reach: Number(c.reach || 0),
            clicks: Number(c.clicks || 0),
            linkClicks: Number(c.linkClicks || 0),
            outboundClicks: Number(c.outboundClicks || 0),
            messagingConversations: Number(c.messagingConversations || 0),
            leads: Number(c.leads || 0),
            purchases: Number(c.purchases || 0),
            purchaseValue: Number(c.purchaseValue || 0),
            results: Number(c.results || 0),
            costPerResult: Number(c.costPerResult || 0),
            cpm: Number(c.cpm || 0),
            cpc: Number(c.cpc || 0),
            ctr: Number(c.ctr || 0),
            linkCtr: Number(c.linkCtr || 0),
            roas: Number(c.roas || 0),
            video3sViews: Number(c.video3sViews || 0),
            videoThruPlays: Number(c.videoThruPlays || 0),
            hookRate: Number(c.hookRate || 0),
            holdRate: Number(c.holdRate || 0),
            startDate: c.startDate || '',
            endDate: c.endDate || '',
            dailySeries: Array.isArray(c.dailySeries) ? c.dailySeries.slice(-60) : [],
          }))
        ).slice(0, 60);
        activeCampaignCount = sharedCampaigns.filter((c) => c.status === 'Active').length;
      }
    } catch {
      // Fallback to stored account snapshot if Meta API is temporarily unreachable
    }
  }

  // Fallback for Khuzama Media or manual campaigns stored in Firestore
  if (sharedCampaigns.length === 0 && a.metaAccountId) {
    try {
      const cmpQ = query(collection(db, 'campaigns'), where('adAccountId', '==', a.metaAccountId));
      const cmpSnap = await getDocs(cmpQ);
      sharedCampaigns = sortCampaignsByPriority(
        cmpSnap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            campaignName: v.campaignName,
            thumbnailUrl: sanitizeThumbnailUrl(v.thumbnailUrl) || '',
            pageName: v.pageName || '',
            status: resolveEffectiveCampaignStatus({
              status: (v.status as CampaignStatus) || 'Active',
              endDate: v.endDate || '',
            }),
            objective: v.objective || 'Engagement',
            destinationType: v.destinationType || '',
            optimizationGoal: v.optimizationGoal || '',
            budget: Number(v.budget || 0),
            budgetType: (v.budgetType === 'lifetime' ? 'lifetime' : 'daily') as 'daily' | 'lifetime',
            amountSpent: Number(v.amountSpent || 0),
            impressions: Number(v.impressions || 0),
            reach: Number(v.reach || 0),
            clicks: Number(v.clicks || 0),
            linkClicks: Number(v.linkClicks || 0),
            outboundClicks: Number(v.outboundClicks || 0),
            messagingConversations: Number(v.messagingConversations || 0),
            leads: Number(v.leads || 0),
            purchases: Number(v.purchases || 0),
            purchaseValue: Number(v.purchaseValue || 0),
            results: Number(v.results || 0),
            costPerResult: Number(v.costPerResult || 0),
            cpm: Number(v.cpm || 0),
            cpc: Number(v.cpc || 0),
            ctr: Number(v.ctr || 0),
            linkCtr: Number(v.linkCtr || 0),
            roas: Number(v.roas || 0),
            video3sViews: Number(v.video3sViews || 0),
            videoThruPlays: Number(v.videoThruPlays || 0),
            hookRate: Number(v.hookRate || 0),
            holdRate: Number(v.holdRate || 0),
            startDate: v.startDate || '',
            endDate: v.endDate || '',
            dailySeries: Array.isArray(v.dailySeries) ? v.dailySeries.slice(-60) : [],
          };
        })
      ).slice(0, 60);
      activeCampaignCount = sharedCampaigns.filter((c) => c.status === 'Active').length;
    } catch {
      // Non-fatal
    }
  }

  // Build clean chart bars from recent history + current status
  const chartPoints = histList
    .slice(0, 6)
    .reverse()
    .map((h) => ({
      label: new Date(h.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      spent: Number((spent * 0.85).toFixed(2)),
      limit: h.newLimit,
    }));

  if (chartPoints.length === 0) {
    chartPoints.push({
      label: 'Current',
      spent,
      limit,
    });
  } else {
    chartPoints[chartPoints.length - 1] = {
      label: 'Current',
      spent,
      limit,
    };
  }

  const payload: AdAccountSharePayload = {
    clientName: a.clientName || '',
    accountName: a.accountName || '',
    metaAccountId: a.metaAccountId || '',
    status,
    currency: a.currency || 'USD',
    spendingLimit: limit,
    amountSpent: spent,
    remainingLimit: Number((limit - spent).toFixed(2)),
    spentToday,
    spentThisMonth,
    activeCampaignCount,
    lastSyncedAt,
    recentActivity: histList.slice(0, 12),
    spendingChart: chartPoints,
    campaigns: sharedCampaigns,
  };
  return fitSharedPayloadSize(payload);
}

const MAX_SHARED_SNAPSHOT_BYTES = 820_000;

function fitSharedPayloadSize<T extends { campaigns?: SharedCampaignItem[]; pageGroups?: SharedPageGroup[] }>(
  payload: T
): T {
  const estimateSize = (obj: unknown) => {
    try {
      return JSON.stringify(obj).length;
    } catch {
      return 0;
    }
  };
  if (estimateSize(payload) <= MAX_SHARED_SNAPSHOT_BYTES) return payload;
  const trimTiers = [30, 14, 7, 0];
  let current: T = payload;
  for (const keepDays of trimTiers) {
    const trimCmp = (c: SharedCampaignItem): SharedCampaignItem => ({
      ...c,
      dailySeries: keepDays > 0 && Array.isArray(c.dailySeries) ? c.dailySeries.slice(-keepDays) : [],
    });
    current = {
      ...current,
      ...(Array.isArray(current.campaigns) ? { campaigns: current.campaigns.map(trimCmp) } : {}),
      ...(Array.isArray(current.pageGroups)
        ? {
            pageGroups: current.pageGroups.map((g) => ({
              ...g,
              campaigns: g.campaigns.map(trimCmp),
            })),
          }
        : {}),
    };
    if (estimateSize(current) <= MAX_SHARED_SNAPSHOT_BYTES) return current;
  }
  return current;
}

async function buildCampaignReportPayload(
  pageId: string,
  mergedPageIds?: string[],
  clientNameOverride?: string,
  groupLimit?: { spendingLimit?: number | null; spendingLimitNotes?: string }
): Promise<CampaignReportSharePayload | null> {
  const orderedIds = Array.from(
    new Set((mergedPageIds && mergedPageIds.length > 0 ? mergedPageIds : [pageId]).filter(Boolean))
  );
  if (orderedIds.length === 0) return null;

  const perGroupLimit = orderedIds.length > 1 ? Math.max(25, Math.floor(100 / orderedIds.length)) : 80;
  const pageGroups: SharedPageGroup[] = [];
  const adAccountIdSet = new Set<string>();
  let primaryAdAccountId = '';
  let latestSyncIso: string | null = null;
  let resolvedClientName = clientNameOverride || '';
  let singlePageLimitNotes = '';

  // Discover all designated campaign ad accounts and sibling page docs once so ads for the
  // same Facebook Page running from another ad account are included automatically.
  const allPagesDocs: Array<{ id: string; data: Record<string, any> }> = [];
  try {
    const allPagesSnap = await getDocs(collection(db, 'facebook_pages'));
    for (const d of allPagesSnap.docs) {
      allPagesDocs.push({ id: d.id, data: d.data() });
    }
  } catch {
    // Fallback to direct doc lookup below
  }
  try {
    const accQ = query(collection(db, 'ad_accounts'), where('isDesignatedCampaignAccount', '==', true));
    const accSnap = await getDocs(accQ);
    for (const d of accSnap.docs) {
      const mId = typeof d.data()?.metaAccountId === 'string' ? d.data().metaAccountId.trim() : '';
      if (mId) adAccountIdSet.add(mId.startsWith('act_') ? mId : `act_${mId}`);
    }
  } catch {
    // Non-fatal if caller lacks ad_accounts list permission
  }
  adAccountIdSet.add(KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID);

  for (const pid of orderedIds) {
    const pageSnap = await getDoc(doc(db, 'facebook_pages', pid));
    if (!pageSnap.exists()) continue;
    const p = pageSnap.data();

    let groupAdAccountId = typeof p.designatedAccountId === 'string' ? p.designatedAccountId.trim() : '';
    if (groupAdAccountId) adAccountIdSet.add(groupAdAccountId);
    if (!primaryAdAccountId && groupAdAccountId) primaryAdAccountId = groupAdAccountId;
    if (!resolvedClientName && p.clientName) resolvedClientName = p.clientName;
    if (p.lastSyncedAt) {
      const iso = toDate(p.lastSyncedAt).toISOString();
      if (!latestSyncIso || iso > latestSyncIso) latestSyncIso = iso;
    }

    const targetMetaPageId = typeof p.metaPageId === 'string' ? p.metaPageId.trim() : '';
    const normPageName = typeof p.pageName === 'string' ? p.pageName.trim().toLowerCase() : '';
    const matchingPageIds = new Set<string>([pid]);
    for (const other of allPagesDocs) {
      if (other.id === pid) continue;
      const oMetaId = typeof other.data.metaPageId === 'string' ? other.data.metaPageId.trim() : '';
      const oName = typeof other.data.pageName === 'string' ? other.data.pageName.trim().toLowerCase() : '';
      if (
        (targetMetaPageId && oMetaId && targetMetaPageId === oMetaId) ||
        (normPageName && oName && normPageName === oName)
      ) {
        matchingPageIds.add(other.id);
        const oAcc =
          typeof other.data.designatedAccountId === 'string' ? other.data.designatedAccountId.trim() : '';
        if (oAcc) adAccountIdSet.add(oAcc.startsWith('act_') ? oAcc : `act_${oAcc}`);
      }
    }

    const cmpDocsById = new Map<string, Record<string, any>>();
    for (const mpid of matchingPageIds) {
      const cmpQ = query(collection(db, 'campaigns'), where('pageId', '==', mpid));
      const cmpSnap = await getDocs(cmpQ);
      for (const d of cmpSnap.docs) {
        const v = d.data();
        const dedupKey = (typeof v.metaCampaignId === 'string' && v.metaCampaignId.trim()) || v.id || d.id;
        if (!cmpDocsById.has(dedupKey)) {
          cmpDocsById.set(dedupKey, { ...v, _docId: d.id });
        }
      }
    }

    const rawList: SharedCampaignItem[] = Array.from(cmpDocsById.values()).map((v) => {
      if (typeof v.adAccountId === 'string' && v.adAccountId.trim()) {
        const cmpAccId = v.adAccountId.trim();
        adAccountIdSet.add(cmpAccId.startsWith('act_') ? cmpAccId : `act_${cmpAccId}`);
        if (!groupAdAccountId) groupAdAccountId = cmpAccId;
        if (!primaryAdAccountId) primaryAdAccountId = cmpAccId;
      }
      return {
        id: v.id || v._docId,
        campaignName: v.campaignName,
        thumbnailUrl: sanitizeThumbnailUrl(v.thumbnailUrl) || '',
        pageName: v.pageName || p.pageName || '',
        status: resolveEffectiveCampaignStatus({
          status: (v.status as CampaignStatus) || 'Active',
          endDate: v.endDate || '',
        }),
        objective: v.objective || 'Engagement',
        destinationType: v.destinationType || '',
        optimizationGoal: v.optimizationGoal || '',
        budget: Number(v.budget || 0),
        budgetType: (v.budgetType === 'lifetime' ? 'lifetime' : 'daily') as 'daily' | 'lifetime',
        amountSpent: Number(v.amountSpent || 0),
        impressions: Number(v.impressions || 0),
        reach: Number(v.reach || 0),
        clicks: Number(v.clicks || 0),
        linkClicks: Number(v.linkClicks || 0),
        outboundClicks: Number(v.outboundClicks || 0),
        messagingConversations: Number(v.messagingConversations || 0),
        leads: Number(v.leads || 0),
        purchases: Number(v.purchases || 0),
        purchaseValue: Number(v.purchaseValue || 0),
        results: Number(v.results || 0),
        costPerResult: Number(v.costPerResult || 0),
        cpm: Number(v.cpm || 0),
        cpc: Number(v.cpc || 0),
        ctr: Number(v.ctr || 0),
        linkCtr: Number(v.linkCtr || 0),
        roas: Number(v.roas || 0),
        video3sViews: Number(v.video3sViews || 0),
        videoThruPlays: Number(v.videoThruPlays || 0),
        hookRate: Number(v.hookRate || 0),
        holdRate: Number(v.holdRate || 0),
        startDate: v.startDate || '',
        endDate: v.endDate || '',
        dailySeries: Array.isArray(v.dailySeries) ? v.dailySeries.slice(-60) : [],
      };
    });

    const sortedGroupCampaigns = sortCampaignsByPriority(rawList).slice(0, perGroupLimit);

    const rawPageLimit =
      p.spendingLimit !== undefined && p.spendingLimit !== null && Number.isFinite(Number(p.spendingLimit))
        ? Math.max(0, Number(p.spendingLimit))
        : null;
    if (pageGroups.length === 0 && typeof p.spendingLimitNotes === 'string' && p.spendingLimitNotes.trim()) {
      singlePageLimitNotes = p.spendingLimitNotes.trim().slice(0, 500);
    }

    pageGroups.push({
      pageId: pid,
      metaPageId: targetMetaPageId,
      adAccountId: groupAdAccountId || primaryAdAccountId || KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
      pageName: p.pageName || '',
      profileImageUrl: p.profileImageUrl || '',
      ...(rawPageLimit !== null && rawPageLimit > 0 ? { spendingLimit: rawPageLimit } : {}),
      campaigns: sortedGroupCampaigns,
    });
  }

  if (pageGroups.length === 0) return null;
  const first = pageGroups[0];
  const isMerged = pageGroups.length > 1;
  const joinedNames = pageGroups.map((g) => g.pageName).join(' + ');
  const resolvedPrimaryAccount = primaryAdAccountId || KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID;
  if (adAccountIdSet.size === 0) adAccountIdSet.add(resolvedPrimaryAccount);

  const mergedGroupLimit =
    groupLimit?.spendingLimit !== undefined &&
    groupLimit?.spendingLimit !== null &&
    Number.isFinite(Number(groupLimit.spendingLimit)) &&
    Number(groupLimit.spendingLimit) > 0
      ? Number(Number(groupLimit.spendingLimit).toFixed(2))
      : null;
  const mergedGroupNotes =
    typeof groupLimit?.spendingLimitNotes === 'string' ? groupLimit.spendingLimitNotes.trim().slice(0, 500) : '';

  const payload: CampaignReportSharePayload = {
    pageName: isMerged ? joinedNames.slice(0, 160) : first.pageName,
    metaPageId: first.metaPageId || '',
    adAccountId: resolvedPrimaryAccount,
    adAccountIds: Array.from(adAccountIdSet).slice(0, 10),
    profileImageUrl: first.profileImageUrl || '',
    clientName: resolvedClientName || first.pageName,
    ...(isMerged
      ? mergedGroupLimit
        ? {
            spendingLimit: mergedGroupLimit,
            ...(mergedGroupNotes ? { spendingLimitNotes: mergedGroupNotes } : {}),
          }
        : {}
      : first.spendingLimit
        ? {
            spendingLimit: first.spendingLimit,
            ...(singlePageLimitNotes ? { spendingLimitNotes: singlePageLimitNotes } : {}),
          }
        : {}),
    lastSyncedAt: latestSyncIso,
    // For merged reports, pageGroups is the canonical source for dailySeries; avoid duplicating it in root campaigns.
    campaigns: isMerged
      ? sortCampaignsByPriority(pageGroups.flatMap((g) => g.campaigns))
          .slice(0, 150)
          .map((c) => ({ ...c, dailySeries: [] }))
      : first.campaigns,
    isMerged,
    pageGroups,
  };
  return fitSharedPayloadSize(payload);
}

export async function syncSnapshotsForTarget(linkType: ShareLinkType, targetId: string) {
  try {
    const qPrimary = query(
      collection(db, 'shared_links'),
      where('linkType', '==', linkType),
      where('targetId', '==', targetId)
    );
    const docsMap = new Map<string, any>();
    const primarySnap = await getDocs(qPrimary);
    primarySnap.docs.forEach((d) => docsMap.set(d.id, d.data()));

    if (linkType === 'campaign_report') {
      const qMerged = query(
        collection(db, 'shared_links'),
        where('linkType', '==', 'campaign_report'),
        where('mergedPageIds', 'array-contains', targetId)
      );
      const mergedSnap = await getDocs(qMerged);
      mergedSnap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    }

    if (docsMap.size === 0) return;

    await Promise.all(
      Array.from(docsMap.values()).map(async (l) => {
        const mergedIds =
          linkType === 'campaign_report' && Array.isArray(l.mergedPageIds) && l.mergedPageIds.length > 0
            ? l.mergedPageIds
            : undefined;
        const payload =
          linkType === 'ad_account'
            ? await buildAccountSnapshotPayload(l.targetId)
            : await buildCampaignReportPayload(l.targetId, mergedIds, l.clientName || undefined, {
                spendingLimit: l.spendingLimit ?? null,
                spendingLimitNotes: typeof l.spendingLimitNotes === 'string' ? l.spendingLimitNotes : '',
              });
        if (!payload) return;

        return setDoc(doc(db, 'shared_snapshots', l.token), {
          token: l.token,
          linkType,
          targetId: l.targetId,
          isActive: Boolean(l.isActive),
          expiresAt: l.expiresAt || null,
          payload,
          updatedAt: serverTimestamp(),
        });
      })
    );
  } catch (err) {
    if (isFirestoreQuotaError(err)) throw err;
    console.error('Failed to sync share snapshots:', err);
  }
}

async function syncSnapshotsForPagesOnce(pageIds: Iterable<string>) {
  const uniquePageIds = Array.from(new Set(pageIds)).filter(Boolean);
  if (uniquePageIds.length === 0) return;

  try {
    const linksByToken = new Map<string, any>();
    const allReportLinksSnap = await getDocs(
      query(collection(db, 'shared_links'), where('linkType', '==', 'campaign_report'))
    );
    const pageIdSet = new Set(uniquePageIds);
    for (const d of allReportLinksSnap.docs) {
      const l = d.data();
      if (!l?.token || l.isActive === false) continue;
      const matchesPrimary = pageIdSet.has(l.targetId);
      const matchesMerged =
        Array.isArray(l.mergedPageIds) && l.mergedPageIds.some((pid: unknown) => typeof pid === 'string' && pageIdSet.has(pid));
      if (matchesPrimary || matchesMerged) {
        linksByToken.set(l.token, l);
      }
    }

    if (linksByToken.size === 0) return;

    await Promise.allSettled(
      Array.from(linksByToken.values()).map(async (l) => {
        const mergedIds =
          Array.isArray(l.mergedPageIds) && l.mergedPageIds.length > 0 ? l.mergedPageIds : undefined;
        const payload = await buildCampaignReportPayload(l.targetId, mergedIds, l.clientName || undefined, {
          spendingLimit: l.spendingLimit ?? null,
          spendingLimitNotes: typeof l.spendingLimitNotes === 'string' ? l.spendingLimitNotes : '',
        });
        if (!payload) return;
        await setDoc(doc(db, 'shared_snapshots', l.token), {
          token: l.token,
          linkType: 'campaign_report',
          targetId: l.targetId,
          isActive: Boolean(l.isActive),
          expiresAt: l.expiresAt || null,
          payload,
          updatedAt: serverTimestamp(),
        });
      })
    );
  } catch (err) {
    if (isFirestoreQuotaError(err)) throw err;
    console.error('Failed to batch-sync campaign report snapshots:', err);
  }
}

export async function generateShareLink(input: {
  linkType: ShareLinkType;
  targetId: string;
  mergedPageIds?: string[];
  targetName: string;
  clientName?: string;
  spendingLimit?: number | null;
  spendingLimitNotes?: string;
  expiresAt?: Date | null;
}): Promise<SharedLink> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin authentication required');

  const id = makeId('lnk');
  const token = generateSecureToken();
  const expiresTimestamp = input.expiresAt ? Timestamp.fromDate(input.expiresAt) : null;
  const mergedPageIds =
    input.linkType === 'campaign_report' && Array.isArray(input.mergedPageIds) && input.mergedPageIds.length > 0
      ? input.mergedPageIds.slice(0, 20)
      : input.linkType === 'campaign_report'
        ? [input.targetId]
        : [];
  const cleanLimit =
    input.linkType === 'campaign_report' &&
    mergedPageIds.length > 1 &&
    input.spendingLimit !== undefined &&
    input.spendingLimit !== null &&
    Number.isFinite(Number(input.spendingLimit)) &&
    Number(input.spendingLimit) > 0
      ? Number(Number(input.spendingLimit).toFixed(2))
      : null;
  const cleanLimitNotes =
    cleanLimit !== null && typeof input.spendingLimitNotes === 'string'
      ? input.spendingLimitNotes.trim().slice(0, 500) || null
      : null;

  const primaryTargetId =
    input.linkType === 'campaign_report' && mergedPageIds.length > 0 ? mergedPageIds[0] : input.targetId;

  const payload =
    input.linkType === 'ad_account'
      ? await buildAccountSnapshotPayload(primaryTargetId)
      : await buildCampaignReportPayload(primaryTargetId, mergedPageIds, input.clientName, {
          spendingLimit: cleanLimit,
          spendingLimitNotes: cleanLimitNotes || '',
        });

  if (!payload) {
    throw new Error('Target resource could not be found.');
  }

  try {
    await setDoc(doc(db, 'shared_links', id), {
      id,
      token,
      linkType: input.linkType,
      targetId: primaryTargetId,
      mergedPageIds,
      targetName: input.targetName.slice(0, 160),
      clientName: (input.clientName || '').slice(0, 140) || null,
      spendingLimit: cleanLimit,
      spendingLimitNotes: cleanLimitNotes,
      isActive: true,
      expiresAt: expiresTimestamp,
      createdByEmail: user.email || 'admin@adpulse.app',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'shared_snapshots', token), {
      token,
      linkType: input.linkType,
      targetId: primaryTargetId,
      isActive: true,
      expiresAt: expiresTimestamp,
      payload,
      updatedAt: serverTimestamp(),
    });

    await recordActivityLog({
      action: 'Client Share Link Generated',
      targetType: input.linkType,
      targetId: primaryTargetId,
      targetName: input.targetName,
      details: `Generated private ${input.linkType === 'ad_account' ? 'Ad Account' : mergedPageIds.length > 1 ? `Merged (${mergedPageIds.length} Pages) Campaign Report` : 'Campaign Report'} link${cleanLimit ? ` with $${cleanLimit.toFixed(2)} spending limit` : ''}`,
    });

    return {
      id,
      token,
      linkType: input.linkType,
      targetId: primaryTargetId,
      mergedPageIds,
      targetName: input.targetName,
      clientName: input.clientName,
      spendingLimit: cleanLimit,
      spendingLimitNotes: cleanLimitNotes || '',
      isActive: true,
      expiresAt: input.expiresAt || null,
      createdByEmail: user.email || 'admin@adpulse.app',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shared_links/${id}`);
  }
}

export async function updateMergedLinkSpendingLimit(input: {
  link: SharedLink;
  spendingLimit: number | null;
  notes?: string;
}) {
  const { link, spendingLimit, notes } = input;
  const previousLimit = link.spendingLimit ?? null;
  const cleanLimit =
    spendingLimit === null || !Number.isFinite(Number(spendingLimit)) || Number(spendingLimit) <= 0
      ? null
      : Number(Number(spendingLimit).toFixed(2));
  const cleanNotes =
    cleanLimit === null
      ? null
      : notes !== undefined
        ? notes.trim().slice(0, 500) || null
        : link.spendingLimitNotes?.trim().slice(0, 500) || null;

  try {
    await updateDoc(doc(db, 'shared_links', link.id), {
      spendingLimit: cleanLimit,
      spendingLimitNotes: cleanNotes,
      updatedAt: serverTimestamp(),
    });

    const payload = await buildCampaignReportPayload(
      link.targetId,
      link.mergedPageIds && link.mergedPageIds.length > 0 ? link.mergedPageIds : undefined,
      link.clientName || undefined,
      { spendingLimit: cleanLimit, spendingLimitNotes: cleanNotes || '' }
    );
    if (payload) {
      await setDoc(doc(db, 'shared_snapshots', link.token), {
        token: link.token,
        linkType: 'campaign_report',
        targetId: link.targetId,
        isActive: Boolean(link.isActive),
        expiresAt: link.expiresAt ? Timestamp.fromDate(link.expiresAt) : null,
        payload,
        updatedAt: serverTimestamp(),
      });
    }

    await recordActivityLog({
      action:
        cleanLimit === null
          ? 'Merged Page Spending Limit Removed'
          : 'Merged Page Spending Limit Updated',
      targetType: 'campaign_report',
      targetId: link.targetId,
      targetName: link.clientName || link.targetName,
      details:
        cleanLimit === null
          ? `Removed combined spending limit from merged report "${link.clientName || link.targetName}" (was ${previousLimit !== null ? `$${previousLimit.toFixed(2)}` : 'none'})`
          : `Updated merged report "${link.clientName || link.targetName}" spending limit: ${previousLimit !== null ? `$${previousLimit.toFixed(2)}` : 'none'} -> $${cleanLimit.toFixed(2)}${cleanNotes ? ` (${cleanNotes})` : ''}`,
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shared_links/${link.id}`);
  }
}

export async function toggleShareLink(link: SharedLink, isActive: boolean) {
  try {
    await Promise.all([
      updateDoc(doc(db, 'shared_links', link.id), {
        isActive,
        updatedAt: serverTimestamp(),
      }),
      updateDoc(doc(db, 'shared_snapshots', link.token), {
        isActive,
        updatedAt: serverTimestamp(),
      }),
      recordActivityLog({
        action: isActive ? 'Share Link Enabled' : 'Share Link Disabled',
        targetType: link.linkType,
        targetId: link.targetId,
        targetName: link.targetName,
        details: `${isActive ? 'Re-activated' : 'Disabled'} client share link`,
      }),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shared_links/${link.id}`);
  }
}

export async function updateShareLinkExpiration(link: SharedLink, expiresAt: Date | null) {
  const expiresTimestamp = expiresAt ? Timestamp.fromDate(expiresAt) : null;
  try {
    await Promise.all([
      updateDoc(doc(db, 'shared_links', link.id), {
        expiresAt: expiresTimestamp,
        updatedAt: serverTimestamp(),
      }),
      updateDoc(doc(db, 'shared_snapshots', link.token), {
        expiresAt: expiresTimestamp,
        updatedAt: serverTimestamp(),
      }),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shared_links/${link.id}`);
  }
}

export async function regenerateShareLink(link: SharedLink): Promise<string> {
  const newToken = generateSecureToken();
  const payload =
    link.linkType === 'ad_account'
      ? await buildAccountSnapshotPayload(link.targetId)
      : await buildCampaignReportPayload(link.targetId, link.mergedPageIds, link.clientName, {
          spendingLimit: link.spendingLimit ?? null,
          spendingLimitNotes: link.spendingLimitNotes || '',
        });

  if (!payload) throw new Error('Target resource not found.');

  const expiresTimestamp = link.expiresAt ? Timestamp.fromDate(link.expiresAt) : null;

  try {
    await deleteDoc(doc(db, 'shared_snapshots', link.token));
    await setDoc(doc(db, 'shared_snapshots', newToken), {
      token: newToken,
      linkType: link.linkType,
      targetId: link.targetId,
      isActive: true,
      expiresAt: expiresTimestamp,
      payload,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'shared_links', link.id), {
      token: newToken,
      isActive: true,
      updatedAt: serverTimestamp(),
    });
    await recordActivityLog({
      action: 'Share Link Regenerated',
      targetType: link.linkType,
      targetId: link.targetId,
      targetName: link.targetName,
      details: `Revoked old token and generated new private link`,
    });
    return newToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shared_links/${link.id}`);
  }
}

export async function deleteShareLink(link: SharedLink) {
  try {
    await Promise.all([
      deleteDoc(doc(db, 'shared_links', link.id)),
      deleteDoc(doc(db, 'shared_snapshots', link.token)),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `shared_links/${link.id}`);
  }
}

export async function fetchPublicShareSnapshot(token: string): Promise<SharedSnapshot | null> {
  if (!token || token.length < 24) return null;
  try {
    const snap = await getDoc(doc(db, 'shared_snapshots', token));
    if (!snap.exists()) return null;
    const v = snap.data();
    return {
      token: v.token,
      linkType: v.linkType as ShareLinkType,
      targetId: v.targetId,
      isActive: Boolean(v.isActive),
      expiresAt: toOptionalDate(v.expiresAt),
      payload: v.payload,
      updatedAt: toDate(v.updatedAt),
    };
  } catch (err) {
    console.error('Public share snapshot lookup blocked or unavailable:', err);
    return null;
  }
}

// --- Server-Side Meta Marketing API Proxy Calls ---

const PRODUCTION_RENDER_API_URL = 'https://khuzama-media-1.onrender.com';

const FIREBASE_HOSTING_HOSTNAMES = new Set([
  'khuzamamedia.xyz',
  'www.khuzamamedia.xyz',
  'khuzama-media-portal.web.app',
  'khuzama-media-portal.firebaseapp.com',
  'gen-lang-client-0641116755.web.app',
  'gen-lang-client-0641116755.firebaseapp.com',
]);

function resolveApiBaseUrl(): string {
  const configured = ((import.meta as any).env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;

  if (typeof window !== 'undefined') {
    const host = (window.location?.hostname || '').toLowerCase();
    if (FIREBASE_HOSTING_HOSTNAMES.has(host) || host.endsWith('.web.app') || host.endsWith('.firebaseapp.com')) {
      return PRODUCTION_RENDER_API_URL;
    }
  }
  return '';
}

function buildApiUrl(endpointPath: string): string {
  if (/^https?:\/\//i.test(endpointPath)) return endpointPath;
  const baseUrl = resolveApiBaseUrl();
  if (!baseUrl) return endpointPath;
  return `${baseUrl}${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`;
}

function parseJsonResponseSafely<T>(rawText: string, contentType: string, status: number): T {
  const trimmed = rawText.trim();
  const looksLikeHtml =
    contentType.toLowerCase().includes('text/html') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html');

  if (looksLikeHtml) {
    throw new Error(
      `Backend API returned HTML instead of JSON (HTTP ${status}). Verify the Render server (${PRODUCTION_RENDER_API_URL}) is awake and VITE_API_BASE_URL points to it.`
    );
  }

  if (!trimmed) {
    throw new Error(`Backend API returned an empty response (HTTP ${status}).`);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Backend API returned invalid JSON (HTTP ${status}).`);
  }
}

async function apiFetch<T>(url: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  const user = auth.currentUser;
  const token = user ? await user.getIdToken() : null;
  if (!token) throw new Error('Authentication required');

  const targetUrl = buildApiUrl(url);
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(targetUrl, {
        ...init,
        signal: init.signal || controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init.headers || {}),
        },
      });
    } catch (err: any) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        throw new Error('Meta API request timed out (server took too long to respond). Please wait a moment and try again.');
      }
      const isTransientNetworkError = err instanceof TypeError || /failed to fetch|network/i.test(String(err?.message || ''));
      if (attempt < maxAttempts && isTransientNetworkError && !init.signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts && !init.signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 3500));
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    const rawText = await res.text().catch(() => '');

    if (!res.ok) {
      try {
        const errData = parseJsonResponseSafely<{ error?: string }>(rawText, contentType, res.status);
        throw new Error(errData?.error || `Request failed (${res.status})`);
      } catch (parseErr: any) {
        if (parseErr?.message?.includes('HTML instead of JSON')) {
          throw parseErr;
        }
        throw new Error(`Request failed (${res.status})`);
      }
    }

    return parseJsonResponseSafely<T>(rawText, contentType, res.status);
  }

  throw new Error('Meta API request failed after retry.');
}

export function fetchMetaStatus(): Promise<MetaApiStatus> {
  return apiFetch<MetaApiStatus>('/api/meta/status');
}

export function importMetaAccountApi(adAccountId: string) {
  return apiFetch<{
    ok: boolean;
    account: {
      metaAccountId: string;
      accountName: string;
      status: AccountStatus;
      currency: string;
      metaActualSpendCap: number;
      spendingLimit: number;
      amountSpent: number;
      outstandingBalance: number;
      activeCampaignCount: number;
      spentToday: number;
      spentThisMonth: number;
      monthlySpend: Record<string, number>;
      timezoneName: string;
    };
  }>('/api/meta/import-account', {
    method: 'POST',
    body: JSON.stringify({ adAccountId }),
  });
}

export function discoverMetaAccountsApi() {
  return apiFetch<{
    ok: boolean;
    accounts: Array<{
      metaAccountId: string;
      accountName: string;
      status: AccountStatus;
      currency: string;
      metaActualSpendCap: number;
      spendingLimit: number;
      amountSpent: number;
      outstandingBalance: number;
      activeCampaignCount: number;
      spentToday: number;
      spentThisMonth: number;
      monthlySpend: Record<string, number>;
      timezoneName: string;
    }>;
  }>('/api/meta/discover-accounts', {
    method: 'POST',
  });
}

export async function pruneNonTargetAdAccounts(existingAccounts: AdAccount[]): Promise<number> {
  const extras = findExtraNonTargetAccounts(existingAccounts);
  if (extras.length === 0) return 0;

  let removedCount = 0;
  for (const extra of extras) {
    try {
      await deleteDoc(doc(db, 'ad_accounts', extra.id));
      removedCount++;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `ad_accounts/${extra.id}`);
    }
  }

  if (removedCount > 0) {
    await recordActivityLog({
      action: 'Removed Unselected Ad Accounts',
      targetType: 'ad_account',
      targetName: `${removedCount} Ad Account(s)`,
      details: `Removed ${removedCount} duplicate Ad Account record(s).`,
    });
  }
  return removedCount;
}

export async function syncAllMetaAccountsFromToken(existingAccounts: AdAccount[]): Promise<{
  totalFound: number;
  importedCount: number;
  updatedCount: number;
  removedCount: number;
  discoveredIds: string[];
}> {
  const res = await discoverMetaAccountsApi();
  if (!Array.isArray(res?.accounts)) {
    throw new Error('Backend returned an invalid ad accounts list.');
  }
  let importedCount = 0;
  let updatedCount = 0;
  const discoveredIds: string[] = [];

  const byMetaId = new Map<string, AdAccount>();
  for (const acc of existingAccounts) {
    const key = normalizeMetaAccountId(acc.metaAccountId);
    if (key && !byMetaId.has(key)) byMetaId.set(key, acc);
  }

  const areMonthlyMapsEqual = (
    a?: Record<string, number> | null,
    b?: Record<string, number> | null
  ): boolean => {
    const mapA = a || {};
    const mapB = b || {};
    const keysA = Object.keys(mapA);
    const keysB = Object.keys(mapB);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Number(mapA[k] || 0) === Number(mapB[k] || 0));
  };

  for (const remote of res.accounts) {
    if (!remote?.metaAccountId) continue;
    discoveredIds.push(remote.metaAccountId);
    const key = normalizeMetaAccountId(remote.metaAccountId);
    const existing = byMetaId.get(key);
    if (existing) {
      const nextLimit = remote.metaActualSpendCap > 0 ? remote.metaActualSpendCap : existing.spendingLimit;
      const unchanged =
        existing.accountName === remote.accountName &&
        existing.status === remote.status &&
        Number(existing.amountSpent || 0) === Number(remote.amountSpent || 0) &&
        Number(existing.outstandingBalance || 0) === Number(remote.outstandingBalance || 0) &&
        Number(existing.activeCampaignCount || 0) === Number(remote.activeCampaignCount || 0) &&
        Number(existing.spentToday || 0) === Number(remote.spentToday || 0) &&
        Number(existing.spentThisMonth || 0) === Number(remote.spentThisMonth || 0) &&
        Number(existing.metaActualSpendCap || 0) === Number(remote.metaActualSpendCap || 0) &&
        Number(existing.spendingLimit || 0) === Number(nextLimit || 0) &&
        areMonthlyMapsEqual(existing.monthlySpend, remote.monthlySpend);

      if (unchanged) continue;

      await withFirestoreWriteTimeout(
        updateAdAccountDetails(existing, {
          accountName: remote.accountName,
          status: remote.status,
          amountSpent: remote.amountSpent,
          outstandingBalance: remote.outstandingBalance,
          activeCampaignCount: remote.activeCampaignCount,
          spentToday: remote.spentToday,
          spentThisMonth: remote.spentThisMonth,
          monthlySpend: remote.monthlySpend,
          metaActualSpendCap: remote.metaActualSpendCap,
          ...(remote.metaActualSpendCap > 0 ? { spendingLimit: remote.metaActualSpendCap } : {}),
          sourceType: 'meta_api',
          syncTimestamp: true,
        })
      );
      updatedCount++;
    } else {
      await withFirestoreWriteTimeout(
        createAdAccount({
          clientName: remote.accountName,
          accountName: remote.accountName,
          metaAccountId: remote.metaAccountId,
          spendingLimit: remote.spendingLimit,
          amountSpent: remote.amountSpent,
          outstandingBalance: remote.outstandingBalance,
          activeCampaignCount: remote.activeCampaignCount,
          spentToday: remote.spentToday,
          spentThisMonth: remote.spentThisMonth,
          monthlySpend: remote.monthlySpend,
          status: remote.status,
          currency: remote.currency,
          metaActualSpendCap: remote.metaActualSpendCap,
          timezoneName: remote.timezoneName,
          sourceType: 'meta_api',
        })
      );
      importedCount++;
    }
  }

  // Also refresh any additional Meta Ad Accounts the admin manually imported via Ad Account ID Import
  const discoveredKeys = new Set(discoveredIds.map((id) => normalizeMetaAccountId(id)));
  const extraImportedMeta = Array.from(byMetaId.entries()).filter(
    ([key, acc]) =>
      !discoveredKeys.has(key) &&
      (acc.sourceType === 'meta_api' || /^\d+$/.test(key))
  );
  for (const [, existing] of extraImportedMeta) {
    try {
      const single = await importMetaAccountApi(existing.metaAccountId);
      const remote = single?.account;
      if (!remote) continue;
      discoveredIds.push(remote.metaAccountId);
      const nextLimit = remote.metaActualSpendCap > 0 ? remote.metaActualSpendCap : existing.spendingLimit;
      const unchanged =
        existing.accountName === remote.accountName &&
        existing.status === remote.status &&
        Number(existing.amountSpent || 0) === Number(remote.amountSpent || 0) &&
        Number(existing.outstandingBalance || 0) === Number(remote.outstandingBalance || 0) &&
        Number(existing.activeCampaignCount || 0) === Number(remote.activeCampaignCount || 0) &&
        Number(existing.spentToday || 0) === Number(remote.spentToday || 0) &&
        Number(existing.spentThisMonth || 0) === Number(remote.spentThisMonth || 0) &&
        Number(existing.metaActualSpendCap || 0) === Number(remote.metaActualSpendCap || 0) &&
        Number(existing.spendingLimit || 0) === Number(nextLimit || 0) &&
        areMonthlyMapsEqual(existing.monthlySpend, remote.monthlySpend);
      if (unchanged) continue;

      await withFirestoreWriteTimeout(
        updateAdAccountDetails(existing, {
          accountName: remote.accountName,
          status: remote.status,
          amountSpent: remote.amountSpent,
          outstandingBalance: remote.outstandingBalance,
          activeCampaignCount: remote.activeCampaignCount,
          spentToday: remote.spentToday,
          spentThisMonth: remote.spentThisMonth,
          monthlySpend: remote.monthlySpend,
          metaActualSpendCap: remote.metaActualSpendCap,
          ...(remote.metaActualSpendCap > 0 ? { spendingLimit: remote.metaActualSpendCap } : {}),
          sourceType: 'meta_api',
          syncTimestamp: true,
        })
      );
      updatedCount++;
    } catch (err) {
      if (isFirestoreQuotaError(err)) throw err;
      // Non-fatal if a manually added account ID is temporarily inaccessible
    }
  }

  const removedCount = await withFirestoreWriteTimeout(pruneNonTargetAdAccounts(existingAccounts));

  return {
    totalFound: discoveredIds.length,
    importedCount,
    updatedCount,
    removedCount,
    discoveredIds,
  };
}

export function updateMetaSpendCapApi(adAccountId: string, spendCapUsd: number, currency = 'USD') {
  return apiFetch<{
    ok: boolean;
    metaSynced: boolean;
    mode: SyncMode;
    confirmedSpendCap?: number;
    metaError?: string;
  }>('/api/meta/update-spend-cap', {
    method: 'POST',
    body: JSON.stringify({ adAccountId, spendCapUsd, currency }),
  });
}

export interface MetaAccountBillingSummary {
  metaAccountId: string;
  accountName: string;
  status: AccountStatus;
  currency: string;
  spendingLimit: number;
  amountSpent: number;
  outstandingBalance: number;
}

export function fetchMetaAccountSummaryApi(adAccountId: string) {
  return apiFetch<{ ok: boolean; account: MetaAccountBillingSummary }>('/api/meta/account-summary', {
    method: 'POST',
    body: JSON.stringify({ adAccountId }),
  });
}

export function syncMetaCampaignsApi(params: {
  adAccountId: string;
  datePreset?: string;
  since?: string;
  until?: string;
  targetMetaPageId?: string;
  targetPageName?: string;
}) {
  return apiFetch<{
    ok: boolean;
    adAccountId: string;
    accountSummary?: MetaAccountBillingSummary | null;
    pages: Array<{ metaPageId: string; pageName: string; profileImageUrl: string }>;
    campaigns: Array<{
      metaCampaignId: string;
      adAccountId: string;
      metaPageId: string;
      pageName: string;
      pageProfileImageUrl: string;
      campaignName: string;
      thumbnailUrl?: string;
      status: CampaignStatus;
      objective: string;
      destinationType?: string;
      optimizationGoal?: string;
      budget: number;
      budgetType: 'daily' | 'lifetime';
      amountSpent: number;
      impressions: number;
      reach: number;
      clicks: number;
      linkClicks: number;
      outboundClicks?: number;
      messagingConversations: number;
      leads: number;
      purchases: number;
      purchaseValue: number;
      results: number;
      costPerResult: number;
      cpm: number;
      cpc: number;
      ctr: number;
      linkCtr?: number;
      roas: number;
      video3sViews?: number;
      videoThruPlays?: number;
      hookRate?: number;
      holdRate?: number;
      startDate: string;
      endDate: string;
      dailySeries: DailyPoint[];
    }>;
  }>(
    '/api/meta/sync-campaigns',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    120_000
  );
}

export function fetchMetaCampaignInsightsApi(params: {
  campaignId: string;
  datePreset?: string;
  since?: string;
  until?: string;
}) {
  return apiFetch<{ ok: boolean; dailySeries: DailyPoint[] }>('/api/meta/campaign-insights', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export interface LiveRangeInsightRow {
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
}

export interface LiveRangeInsightsResponse {
  ok: boolean;
  since: string;
  until: string;
  fetchedAt: string;
  rows: LiveRangeInsightRow[];
  dailyByCampaign: Record<string, DailyPoint[]>;
}

export function fetchMetaRangeInsightsApi(params: {
  adAccountIds: string[];
  since: string;
  until: string;
  includeDaily?: boolean;
}) {
  return apiFetch<LiveRangeInsightsResponse>(
    '/api/meta/range-insights',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    90_000
  );
}

export async function fetchShareRangeInsightsApi(params: {
  token: string;
  since: string;
  until: string;
}): Promise<LiveRangeInsightsResponse> {
  const targetUrl = buildApiUrl('/api/share/range-insights');
  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text().catch(() => '');
  const data = parseJsonResponseSafely<LiveRangeInsightsResponse & { error?: string }>(
    rawText,
    contentType,
    res.status
  );
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `Failed to load live range report (HTTP ${res.status}).`);
  }
  return data;
}

export function fetchShareAccountDataApi(adAccountId: string, datePreset = 'maximum') {
  return apiFetch<{
    ok: boolean;
    configured: boolean;
    datePreset?: string;
    account: {
      metaAccountId: string;
      accountName: string;
      status: AccountStatus;
      currency: string;
      metaActualSpendCap: number;
      spendingLimit: number;
      amountSpent: number;
      outstandingBalance?: number;
      activeCampaignCount?: number;
      spentToday: number;
      spentThisMonth: number;
      timezoneName: string;
    } | null;
    campaigns: Array<SharedCampaignItem & { metaCampaignId: string; adAccountId: string; metaPageId: string }>;
  }>(
    '/api/meta/share-account-data',
    {
      method: 'POST',
      body: JSON.stringify({ adAccountId, datePreset }),
    },
    120_000
  );
}

function areAccountMonthlyMapsEqual(
  a?: Record<string, number> | null,
  b?: Record<string, number> | null
): boolean {
  const mapA = a || {};
  const mapB = b || {};
  const keysA = Object.keys(mapA);
  const keysB = Object.keys(mapB);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Number(mapA[k] || 0) === Number(mapB[k] || 0));
}

export async function syncSequentialMetaAdAccounts(
  accounts: AdAccount[],
  options: {
    skipUnchanged?: boolean;
    onProgress?: (done: number, total: number) => void;
  } = {}
): Promise<{
  total: number;
  updated: number;
  unchanged: number;
  failed: string[];
}> {
  const metaAccounts = accounts.filter(
    (a) => a.sourceType === 'meta_api' || /^\d+$/.test((a.metaAccountId || '').replace(/^act_/, ''))
  );
  const total = metaAccounts.length;
  let updated = 0;
  let unchanged = 0;
  const failed: string[] = [];

  for (let idx = 0; idx < metaAccounts.length; idx++) {
    const acc = metaAccounts[idx];
    options.onProgress?.(idx + 1, total);
    try {
      const res = await importMetaAccountApi(acc.metaAccountId);
      const remote = res?.account;
      if (!remote) {
        throw new Error('Backend returned an empty ad account payload.');
      }
      const nextLimit = remote.metaActualSpendCap > 0 ? remote.metaActualSpendCap : acc.spendingLimit;
      const isUnchanged =
        acc.sourceType === 'meta_api' &&
        acc.accountName === remote.accountName &&
        acc.status === remote.status &&
        Number(acc.amountSpent || 0) === Number(remote.amountSpent || 0) &&
        Number(acc.outstandingBalance || 0) === Number(remote.outstandingBalance || 0) &&
        Number(acc.activeCampaignCount || 0) === Number(remote.activeCampaignCount || 0) &&
        Number(acc.spentToday || 0) === Number(remote.spentToday || 0) &&
        Number(acc.spentThisMonth || 0) === Number(remote.spentThisMonth || 0) &&
        Number(acc.metaActualSpendCap || 0) === Number(remote.metaActualSpendCap || 0) &&
        Number(acc.spendingLimit || 0) === Number(nextLimit || 0) &&
        areAccountMonthlyMapsEqual(acc.monthlySpend, remote.monthlySpend);

      if (options.skipUnchanged && isUnchanged) {
        unchanged++;
        continue;
      }

      await withFirestoreWriteTimeout(
        updateAdAccountDetails(acc, {
          accountName: remote.accountName,
          status: remote.status,
          amountSpent: remote.amountSpent,
          outstandingBalance: remote.outstandingBalance,
          activeCampaignCount: remote.activeCampaignCount,
          spentToday: remote.spentToday,
          spentThisMonth: remote.spentThisMonth,
          monthlySpend: remote.monthlySpend,
          metaActualSpendCap: remote.metaActualSpendCap,
          ...(remote.metaActualSpendCap > 0 ? { spendingLimit: remote.metaActualSpendCap } : {}),
          sourceType: 'meta_api',
          syncTimestamp: true,
        })
      );
      updated++;
    } catch (err: any) {
      failed.push(`${acc.accountName}: ${formatFirestoreActionError(err, 'sync failed')}`);
      if (isFirestoreQuotaError(err)) break;
    }
  }

  return { total, updated, unchanged, failed };
}

export async function syncPublicShareSnapshotApi(token: string, force = false): Promise<{
  ok: boolean;
  configured: boolean;
  campaignsSynced?: boolean;
  campaignsError?: string;
  linkType?: ShareLinkType;
  syncedAt?: string;
  message?: string;
  error?: string;
  account?: Partial<AdAccountSharePayload>;
  campaigns?: SharedCampaignItem[];
  pageGroups?: SharedPageGroup[];
  spendingLimit?: number;
  spendingLimitNotes?: string;
} | null> {
  if (!token || token.length < 24) return null;
  const targetUrl = buildApiUrl('/api/share/sync');
  const retryDelays = [2500, 4500];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 120_000)
        : null;
    try {
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, force }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt - 1] || 3500));
        continue;
      }
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text().catch(() => '');
      if (!res.ok) {
        try {
          const parsedErr = parseJsonResponseSafely<{ error?: string; message?: string }>(
            rawText,
            contentType,
            res.status
          );
          return {
            ok: false,
            configured: true,
            message: parsedErr?.error || parsedErr?.message || `Live sync failed (HTTP ${res.status}).`,
          };
        } catch {
          return {
            ok: false,
            configured: true,
            message: `Live sync failed (HTTP ${res.status}).`,
          };
        }
      }
      return parseJsonResponseSafely(rawText, contentType, res.status);
    } catch {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt - 1] || 3000));
        continue;
      }
      return null;
    } finally {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    }
  }
  return null;
}

export async function pruneNonKhuzamaCampaignData(
  campaigns: Campaign[],
  pages: FacebookPage[],
  allowedAccountIds: string[] = [KHUZAMA_CAMPAIGN_ACCOUNT_ID]
): Promise<{ removedCampaigns: number; removedPages: number }> {
  const extraCampaigns = findNonKhuzamaCampaigns(campaigns, pages, allowedAccountIds);
  const keptCampaigns = filterCampaignsForDesignatedAccounts(campaigns, pages, allowedAccountIds);
  const extraPages = findNonKhuzamaPages(pages, keptCampaigns, allowedAccountIds);

  let removedCampaigns = 0;
  for (const cmp of extraCampaigns) {
    try {
      await deleteDoc(doc(db, 'campaigns', cmp.id));
      removedCampaigns++;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `campaigns/${cmp.id}`);
    }
  }

  let removedPages = 0;
  for (const pg of extraPages) {
    try {
      await deleteDoc(doc(db, 'facebook_pages', pg.id));
      removedPages++;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `facebook_pages/${pg.id}`);
    }
  }

  if (removedCampaigns > 0 || removedPages > 0) {
    await recordActivityLog({
      action: 'Cleaned Extra Campaign Data',
      targetType: 'campaign',
      targetName: `${removedCampaigns} campaign(s), ${removedPages} page(s)`,
      details: `Kept only designated Campaign Account(s) (${allowedAccountIds.join(', ')}); removed ${removedCampaigns} campaign(s) and ${removedPages} page(s).`,
    });
  }

  return { removedCampaigns, removedPages };
}

const campaignSyncInFlight = new Map<
  string,
  Promise<{
    campaignsCount: number;
    pagesCount: number;
    adAccountId: string;
    accountSummary?: MetaAccountBillingSummary | null;
    updatedCount: number;
    createdCount: number;
    failedCount: number;
    firstError?: string;
  }>
>();

export async function syncAccountCampaignsToFirestore(params: {
  adAccountId: string;
  existingPages: FacebookPage[];
  existingCampaigns: Campaign[];
  accounts?: AdAccount[];
  pricing?: WorkspacePricing | null;
  datePreset?: string;
  targetPage?: { id: string; metaPageId?: string; pageName: string };
  forceRefreshSnapshots?: boolean;
}): Promise<{
  campaignsCount: number;
  pagesCount: number;
  adAccountId: string;
  accountSummary?: MetaAccountBillingSummary | null;
  updatedCount: number;
  createdCount: number;
  failedCount: number;
  firstError?: string;
}> {
  const scopeKey = params.targetPage?.id || 'ALL';
  const lockKey = `${normalizeMetaAccountId(params.adAccountId) || params.adAccountId}::${scopeKey}`;
  const activePromise = campaignSyncInFlight.get(lockKey);
  if (activePromise) return activePromise;

  const task = (async () => {
    const targetMetaPageId = params.targetPage?.metaPageId?.trim() || '';
    const targetPageName = params.targetPage?.pageName?.trim() || '';
    const res = await syncMetaCampaignsApi({
      adAccountId: params.adAccountId,
      datePreset: params.datePreset || 'maximum',
      ...(targetMetaPageId ? { targetMetaPageId } : {}),
      ...(targetPageName ? { targetPageName } : {}),
    });

    const targetNormName = targetPageName.toLowerCase();
    const matchesTargetPage = (mpId?: string, pgName?: string): boolean => {
      if (!params.targetPage) return true;
      const cleanMpId = (mpId || '').trim();
      const cleanPgName = (pgName || '').trim().toLowerCase();
      if (targetMetaPageId && cleanMpId) {
        return cleanMpId === targetMetaPageId;
      }
      return Boolean(targetNormName && cleanPgName && cleanPgName === targetNormName);
    };

    if (!Array.isArray(res?.pages) || !Array.isArray(res?.campaigns)) {
      throw new Error('Backend returned an invalid campaign sync payload.');
    }

    const scopedResPages = params.targetPage
      ? res.pages.filter((mp) => matchesTargetPage(mp.metaPageId, mp.pageName))
      : res.pages;
    const scopedResCampaigns = params.targetPage
      ? res.campaigns.filter((mc) => matchesTargetPage(mc.metaPageId, mc.pageName))
      : res.campaigns;

    // Campaign dollar pricing is strictly independent from Ad Account dollar pricing.
    const resolvedDefaultRates = resolveCampaignRates(
      { dollarBuyingRate: null, dollarSellingRate: null, adAccountId: res.adAccountId },
      params.pricing || null
    );

    let currentPages = params.existingPages;
    let currentCampaigns = params.existingCampaigns;
    const rawPageDiagById = new Map<
      string,
      {
        hasId: boolean;
        hasValidCreatedAt: boolean;
        hasInvalidImageUrl: boolean;
        unknownKeys: string[];
      }
    >();
    const rawCampaignDiagById = new Map<
      string,
      {
        hasId: boolean;
        hasValidCreatedAt: boolean;
        hasInvalidThumb: boolean;
        hasInvalidAdAccountId: boolean;
        hasInvalidMetaId: boolean;
        unknownKeys: string[];
      }
    >();
    try {
      const [pagesSnap, cmpsSnap] = await Promise.all([
        getDocs(collection(db, 'facebook_pages')),
        getDocs(collection(db, 'campaigns')),
      ]);
      currentPages = pagesSnap.docs.map((d) => {
        const v = d.data();
        const docId = d.id;
        const rawImg = v.profileImageUrl;
        rawPageDiagById.set(docId, {
          hasId: v.id === docId,
          hasValidCreatedAt: v.createdAt instanceof Timestamp || typeof v.createdAt?.toDate === 'function',
          hasInvalidImageUrl:
            rawImg !== undefined &&
            rawImg !== null &&
            (typeof rawImg !== 'string' ||
              rawImg.length > 500 ||
              (rawImg !== '' && !/^https?:\/\/\S+$/i.test(rawImg))),
          unknownKeys: Object.keys(v).filter((k) => !FACEBOOK_PAGE_ALLOWED_KEYS.has(k)),
        });
        return {
          id: v.id || d.id,
          metaPageId: v.metaPageId || '',
          pageName: v.pageName || '',
          profileImageUrl: v.profileImageUrl || '',
          clientId: v.clientId || '',
          clientName: v.clientName || '',
          designatedAccountId: v.designatedAccountId || '',
          spendingLimit:
            v.spendingLimit !== undefined && v.spendingLimit !== null ? Number(v.spendingLimit) : null,
          spendingLimitNotes: typeof v.spendingLimitNotes === 'string' ? v.spendingLimitNotes : '',
          notes: v.notes || '',
          lastSyncedAt: toOptionalDate(v.lastSyncedAt),
          createdAt: toDate(v.createdAt),
          updatedAt: toDate(v.updatedAt),
        };
      });
      currentCampaigns = cmpsSnap.docs.map((d) => {
        const v = d.data();
        const docId = d.id;
        const rawThumb = v.thumbnailUrl;
        rawCampaignDiagById.set(docId, {
          hasId: v.id === docId,
          hasValidCreatedAt: v.createdAt instanceof Timestamp || typeof v.createdAt?.toDate === 'function',
          hasInvalidThumb:
            rawThumb !== undefined &&
            rawThumb !== null &&
            (typeof rawThumb !== 'string' ||
              rawThumb.length > 2000 ||
              (rawThumb !== '' && !/^https?:\/\/\S+$/i.test(rawThumb))),
          hasInvalidAdAccountId:
            v.adAccountId !== undefined && v.adAccountId !== null && (typeof v.adAccountId !== 'string' || v.adAccountId.length > 128),
          hasInvalidMetaId:
            v.metaCampaignId !== undefined && v.metaCampaignId !== null && (typeof v.metaCampaignId !== 'string' || v.metaCampaignId.length > 80),
          unknownKeys: Object.keys(v).filter((k) => !CAMPAIGN_ALLOWED_KEYS.has(k)),
        });
        return {
          id: v.id || d.id,
          pageId: v.pageId,
          pageName: v.pageName,
          adAccountId: typeof v.adAccountId === 'string' ? v.adAccountId : String(v.adAccountId || ''),
          metaCampaignId: typeof v.metaCampaignId === 'string' ? v.metaCampaignId : String(v.metaCampaignId || ''),
          campaignName: v.campaignName,
          thumbnailUrl: typeof v.thumbnailUrl === 'string' ? v.thumbnailUrl : '',
          status: (v.status as CampaignStatus) || 'Active',
          objective: v.objective || 'Engagement',
          destinationType: typeof v.destinationType === 'string' ? v.destinationType : '',
          optimizationGoal: typeof v.optimizationGoal === 'string' ? v.optimizationGoal : '',
          budget: Number(v.budget || 0),
          budgetType: v.budgetType === 'lifetime' ? 'lifetime' : 'daily',
          amountSpent: Number(v.amountSpent || 0),
          impressions: Number(v.impressions || 0),
          reach: Number(v.reach || 0),
          clicks: Number(v.clicks || 0),
          linkClicks: Number(v.linkClicks || 0),
          outboundClicks: Number(v.outboundClicks || 0),
          messagingConversations: Number(v.messagingConversations || 0),
          leads: Number(v.leads || 0),
          purchases: Number(v.purchases || 0),
          purchaseValue: Number(v.purchaseValue || 0),
          results: Number(v.results || 0),
          costPerResult: Number(v.costPerResult || 0),
          cpm: Number(v.cpm || 0),
          cpc: Number(v.cpc || 0),
          ctr: Number(v.ctr || 0),
          linkCtr: Number(v.linkCtr || 0),
          roas: Number(v.roas || 0),
          video3sViews: Number(v.video3sViews || 0),
          videoThruPlays: Number(v.videoThruPlays || 0),
          hookRate: Number(v.hookRate || 0),
          holdRate: Number(v.holdRate || 0),
          startDate: v.startDate || '',
          endDate: v.endDate || '',
          dailySeries: Array.isArray(v.dailySeries) ? v.dailySeries : [],
          dollarBuyingRate:
            v.dollarBuyingRate !== undefined && v.dollarBuyingRate !== null ? Number(v.dollarBuyingRate) : null,
          dollarSellingRate:
            v.dollarSellingRate !== undefined && v.dollarSellingRate !== null ? Number(v.dollarSellingRate) : null,
          sourceType: v.sourceType === 'meta_api' ? 'meta_api' : 'manual',
          lastSyncedAt: toOptionalDate(v.lastSyncedAt),
          createdAt: toDate(v.createdAt),
          updatedAt: toDate(v.updatedAt),
        };
      });
    } catch {
      // Fallback to caller-provided state
    }

    const pageByMetaPageId = new Map<string, FacebookPage>();
    const pageByNormName = new Map<string, FacebookPage>();
    const pageIdByMetaPageId = new Map<string, string>();
    const pageNameById = new Map<string, string>();
    for (const existing of currentPages) {
      pageNameById.set(existing.id, existing.pageName);
      if (existing.metaPageId) {
        pageByMetaPageId.set(existing.metaPageId, existing);
        pageIdByMetaPageId.set(existing.metaPageId, existing.id);
      }
      const normName = existing.pageName.trim().toLowerCase();
      if (normName && !pageByNormName.has(normName)) {
        pageByNormName.set(normName, existing);
      }
    }

    const dirtyPageIds = new Set<string>();

    const areDailySeriesEqual = (a?: DailyPoint[], b?: DailyPoint[], includeSalesFields = false): boolean => {
      const listA = Array.isArray(a) ? a.slice(-90) : [];
      const listB = Array.isArray(b) ? b.slice(-90) : [];
      if (listA.length !== listB.length) return false;
      for (let i = 0; i < listA.length; i++) {
        const pa = listA[i];
        const pb = listB[i];
        if (
          pa.date !== pb.date ||
          Number(pa.spend || 0) !== Number(pb.spend || 0) ||
          Number(pa.impressions || 0) !== Number(pb.impressions || 0) ||
          Number(pa.reach || 0) !== Number(pb.reach || 0) ||
          Number(pa.clicks || 0) !== Number(pb.clicks || 0) ||
          Number(pa.results || 0) !== Number(pb.results || 0) ||
          Number(pa.purchases ?? -1) !== Number(pb.purchases ?? -1) ||
          Number(pa.messagingConversations ?? -1) !== Number(pb.messagingConversations ?? -1) ||
          Number(pa.leads ?? -1) !== Number(pb.leads ?? -1)
        ) {
          return false;
        }
        if (
          includeSalesFields &&
          (Number(pa.linkClicks || 0) !== Number(pb.linkClicks || 0) ||
            Number(pa.outboundClicks || 0) !== Number(pb.outboundClicks || 0) ||
            Number(pa.purchaseValue || 0) !== Number(pb.purchaseValue || 0) ||
            Number(pa.video3sViews || 0) !== Number(pb.video3sViews || 0) ||
            Number(pa.videoThruPlays || 0) !== Number(pb.videoThruPlays || 0))
        ) {
          return false;
        }
      }
      return true;
    };

    let touchedTargetPageTimestamp = false;
    const replacedPageIdMap = new Map<string, string>();
    for (const mp of scopedResPages) {
      const existingPg =
        pageByMetaPageId.get(mp.metaPageId) ||
        pageByNormName.get(mp.pageName.trim().toLowerCase());
      if (!existingPg) {
        const createdId = await withFirestoreWriteTimeout(
          createFacebookPage({
            metaPageId: mp.metaPageId,
            pageName: mp.pageName,
            profileImageUrl: mp.profileImageUrl,
            clientName: mp.pageName,
            designatedAccountId: res.adAccountId,
            skipAuditLogs: true,
          })
        );
        pageIdByMetaPageId.set(mp.metaPageId, createdId);
        pageNameById.set(createdId, mp.pageName);
        dirtyPageIds.add(createdId);
      } else {
        pageIdByMetaPageId.set(mp.metaPageId, existingPg.id);
        const pgDiag = rawPageDiagById.get(existingPg.id);
        const needsPageRepair = Boolean(
          pgDiag && (!pgDiag.hasId || !pgDiag.hasValidCreatedAt || pgDiag.hasInvalidImageUrl)
        );
        const needsDesignation = !existingPg.designatedAccountId || !existingPg.designatedAccountId.trim();
        const cleanRemoteImg = sanitizePageImageUrl(mp.profileImageUrl) || '';
        const needsImageUpdate = Boolean(cleanRemoteImg) && cleanRemoteImg !== (existingPg.profileImageUrl || '');
        const needsNameUpdate = Boolean(mp.pageName) && !mp.pageName.startsWith('Facebook Page ') && mp.pageName !== existingPg.pageName;
        const isExplicitTargetPage = Boolean(params.targetPage && existingPg.id === params.targetPage.id);
        if (needsNameUpdate) pageNameById.set(existingPg.id, mp.pageName);
        if (needsDesignation || needsImageUpdate || needsNameUpdate || isExplicitTargetPage || needsPageRepair) {
          try {
            await withFirestoreWriteTimeout(
              updateFacebookPage(
                existingPg.id,
                {
                  ...(pgDiag && !pgDiag.hasId ? { id: existingPg.id } : {}),
                  ...(needsDesignation ? { designatedAccountId: res.adAccountId } : {}),
                  ...(needsImageUpdate || pgDiag?.hasInvalidImageUrl ? { profileImageUrl: cleanRemoteImg } : {}),
                  ...(needsNameUpdate ? { pageName: mp.pageName } : {}),
                  syncTimestamp: true,
                },
                {
                  skipSnapshotSync: true,
                  repairMissingCreatedAt: pgDiag ? !pgDiag.hasValidCreatedAt : false,
                  suppressPermissionErrorLog: true,
                }
              )
            );
            if (isExplicitTargetPage) touchedTargetPageTimestamp = true;
            dirtyPageIds.add(existingPg.id);
          } catch (pgUpdateErr: any) {
            const pgCode = String(pgUpdateErr?.code || '');
            const pgMsg = String(pgUpdateErr?.message || '');
            const isPgPermErr = pgCode === 'permission-denied' || /Missing or insufficient permissions/i.test(pgMsg);
            if (!isPgPermErr) throw pgUpdateErr;

            // Replace legacy facebook_pages doc whose existing fields fail rules validation
            const replacementPageId = await withFirestoreWriteTimeout(
              createFacebookPage({
                metaPageId: mp.metaPageId || existingPg.metaPageId,
                pageName: needsNameUpdate ? mp.pageName : existingPg.pageName || mp.pageName,
                profileImageUrl: cleanRemoteImg || existingPg.profileImageUrl,
                clientId: existingPg.clientId || undefined,
                clientName: existingPg.clientName || mp.pageName,
                designatedAccountId: res.adAccountId,
                notes: existingPg.notes || undefined,
                skipAuditLogs: true,
              })
            );
            replacedPageIdMap.set(existingPg.id, replacementPageId);
            pageIdByMetaPageId.set(mp.metaPageId, replacementPageId);
            pageNameById.set(replacementPageId, needsNameUpdate ? mp.pageName : existingPg.pageName || mp.pageName);
            dirtyPageIds.add(replacementPageId);
            if (isExplicitTargetPage) touchedTargetPageTimestamp = true;
            await withFirestoreWriteTimeout(deleteDoc(doc(db, 'facebook_pages', existingPg.id))).catch(() => {});
          }
        }
      }
    }

    if (params.targetPage && !touchedTargetPageTimestamp && !replacedPageIdMap.has(params.targetPage.id)) {
      await withFirestoreWriteTimeout(
        updateFacebookPage(
          params.targetPage.id,
          { syncTimestamp: true },
          { skipSnapshotSync: true, suppressPermissionErrorLog: true }
        )
      ).catch(() => {});
    }

    const existingCmpByMetaId = new Map<string, Campaign>();
    for (const c of currentCampaigns) {
      const mId = (c.metaCampaignId || '').trim();
      if (mId) existingCmpByMetaId.set(mId, c);
    }

    const brandNewCount = scopedResCampaigns.filter((mc) => !existingCmpByMetaId.has((mc.metaCampaignId || '').trim())).length;
    const bulkSkipAuditLogs = brandNewCount > 3;

    let updatedCount = 0;
    let createdCount = 0;
    let failedCount = 0;
    let firstError = '';

    for (const mc of scopedResCampaigns) {
      try {
        const targetPageReplacement = params.targetPage ? replacedPageIdMap.get(params.targetPage.id) || params.targetPage.id : undefined;
        let localPageId =
          targetPageReplacement ||
          pageIdByMetaPageId.get(mc.metaPageId) ||
          (() => {
            const matchedPg = pageByNormName.get(mc.pageName.trim().toLowerCase());
            return matchedPg ? replacedPageIdMap.get(matchedPg.id) || matchedPg.id : undefined;
          })();
        if (!localPageId || !/^[a-zA-Z0-9_-]{1,128}$/.test(localPageId)) {
          localPageId = await withFirestoreWriteTimeout(
            createFacebookPage({
              metaPageId: mc.metaPageId,
              pageName: mc.pageName,
              profileImageUrl: mc.pageProfileImageUrl,
              clientName: mc.pageName,
              designatedAccountId: res.adAccountId,
              skipAuditLogs: true,
            })
          );
          pageIdByMetaPageId.set(mc.metaPageId, localPageId);
          pageNameById.set(localPageId, mc.pageName);
          dirtyPageIds.add(localPageId);
        }

        const resolvedPageName = (pageNameById.get(localPageId) || mc.pageName || '').trim().slice(0, 160);
        const metricResolved = resolveCampaignResultMetric(mc);
        const exactResults = metricResolved.resultCount;
        const exactCostPerResult =
          exactResults > 0 && mc.amountSpent > 0 ? Number((mc.amountSpent / exactResults).toFixed(2)) : 0;

        const existingCmp = existingCmpByMetaId.get((mc.metaCampaignId || '').trim());
        if (existingCmp) {
          const nextBuyRate =
            existingCmp.dollarBuyingRate !== undefined && existingCmp.dollarBuyingRate !== null
              ? existingCmp.dollarBuyingRate
              : resolvedDefaultRates.buyingRate;
          const nextSellRate =
            existingCmp.dollarSellingRate !== undefined && existingCmp.dollarSellingRate !== null
              ? existingCmp.dollarSellingRate
              : resolvedDefaultRates.sellingRate;
          const nextThumb = sanitizeThumbnailUrl(mc.thumbnailUrl) || sanitizeThumbnailUrl(existingCmp.thumbnailUrl) || '';
          const prevThumb = existingCmp.thumbnailUrl || '';
          const nextStart = (mc.startDate || '').slice(0, 40);
          const nextEnd = (mc.endDate || '').slice(0, 40);
          const nextDest = (mc.destinationType || '').slice(0, 60);
          const nextOpt = (mc.optimizationGoal || '').slice(0, 60);
          const nextSeries =
            Array.isArray(mc.dailySeries) && mc.dailySeries.length > 0
              ? mergeDailySeriesByDate(existingCmp.dailySeries, mc.dailySeries)
              : existingCmp.dailySeries;

          // Keep daily split fields (purchases, messagingConversations, leads) across all campaigns for accurate period filtering
          const isSalesCampaign = metricResolved.mode === 'order';
          const compactSeries = (list: DailyPoint[]): DailyPoint[] =>
            isSalesCampaign
              ? list
              : list.map((d) => ({
                  date: d.date,
                  spend: d.spend,
                  impressions: d.impressions,
                  reach: d.reach,
                  clicks: d.clicks,
                  results: d.results,
                  ...(d.purchases !== undefined ? { purchases: d.purchases } : {}),
                  ...(d.messagingConversations !== undefined
                    ? { messagingConversations: d.messagingConversations }
                    : {}),
                  ...(d.leads !== undefined ? { leads: d.leads } : {}),
                }));
          const normalizedNextSeries = compactSeries(nextSeries);
          const salesFieldsMatch =
            !isSalesCampaign ||
            (Number(existingCmp.ctr || 0) === Number(mc.ctr || 0) &&
              Number(existingCmp.linkCtr || 0) === Number(mc.linkCtr || 0) &&
              Number(existingCmp.outboundClicks || 0) === Number(mc.outboundClicks || 0) &&
              Number(existingCmp.roas || 0) === Number(mc.roas || 0) &&
              Number(existingCmp.video3sViews || 0) === Number(mc.video3sViews || 0) &&
              Number(existingCmp.videoThruPlays || 0) === Number(mc.videoThruPlays || 0) &&
              Number(existingCmp.hookRate || 0) === Number(mc.hookRate || 0) &&
              Number(existingCmp.holdRate || 0) === Number(mc.holdRate || 0));

          const cleanNextCampaignName = mc.campaignName.trim().slice(0, 200);
          const isUnchanged =
            existingCmp.pageId === localPageId &&
            existingCmp.pageName === resolvedPageName &&
            existingCmp.campaignName === cleanNextCampaignName &&
            prevThumb === nextThumb &&
            existingCmp.status === mc.status &&
            existingCmp.objective === mc.objective &&
            (existingCmp.destinationType || '') === nextDest &&
            (existingCmp.optimizationGoal || '') === nextOpt &&
            Number(existingCmp.budget || 0) === Number(mc.budget || 0) &&
            existingCmp.budgetType === mc.budgetType &&
            Number(existingCmp.amountSpent || 0) === Number(mc.amountSpent || 0) &&
            Number(existingCmp.impressions || 0) === Number(mc.impressions || 0) &&
            Number(existingCmp.reach || 0) === Number(mc.reach || 0) &&
            Number(existingCmp.clicks || 0) === Number(mc.clicks || 0) &&
            Number(existingCmp.linkClicks || 0) === Number(mc.linkClicks || 0) &&
            Number(existingCmp.messagingConversations || 0) === Number(mc.messagingConversations || 0) &&
            Number(existingCmp.leads || 0) === Number(mc.leads || 0) &&
            Number(existingCmp.purchases || 0) === Number(mc.purchases || 0) &&
            Number(existingCmp.purchaseValue || 0) === Number(mc.purchaseValue || 0) &&
            Number(existingCmp.results || 0) === exactResults &&
            Number(existingCmp.costPerResult || 0) === exactCostPerResult &&
            salesFieldsMatch &&
            (existingCmp.startDate || '') === nextStart &&
            (existingCmp.endDate || '') === nextEnd &&
            Number(existingCmp.dollarBuyingRate ?? -1) === Number(nextBuyRate ?? -1) &&
            Number(existingCmp.dollarSellingRate ?? -1) === Number(nextSellRate ?? -1) &&
            areDailySeriesEqual(existingCmp.dailySeries, normalizedNextSeries, isSalesCampaign);

          const rawDiag = rawCampaignDiagById.get(existingCmp.id);
          const needsRepair = Boolean(
            rawDiag &&
              (!rawDiag.hasId ||
                !rawDiag.hasValidCreatedAt ||
                rawDiag.hasInvalidThumb ||
                rawDiag.hasInvalidAdAccountId ||
                rawDiag.hasInvalidMetaId)
          );

          if (isUnchanged && !needsRepair) continue;

          try {
            await withFirestoreWriteTimeout(
              updateCampaignMetrics(
                existingCmp,
                {
                  ...(rawDiag && !rawDiag.hasId ? { id: existingCmp.id } : {}),
                  pageId: localPageId,
                  pageName: resolvedPageName,
                  ...(rawDiag?.hasInvalidAdAccountId || mc.adAccountId !== existingCmp.adAccountId
                    ? { adAccountId: mc.adAccountId || existingCmp.adAccountId || null }
                    : {}),
                  ...(rawDiag?.hasInvalidMetaId || mc.metaCampaignId !== existingCmp.metaCampaignId
                    ? { metaCampaignId: mc.metaCampaignId || existingCmp.metaCampaignId || null }
                    : {}),
                  campaignName: cleanNextCampaignName,
                  ...(nextThumb !== prevThumb || rawDiag?.hasInvalidThumb ? { thumbnailUrl: nextThumb } : {}),
                  status: mc.status,
                  objective: mc.objective,
                  destinationType: nextDest,
                  optimizationGoal: nextOpt,
                  budget: mc.budget,
                  budgetType: mc.budgetType,
                  amountSpent: mc.amountSpent,
                  impressions: mc.impressions,
                  reach: mc.reach,
                  clicks: mc.clicks,
                  linkClicks: mc.linkClicks,
                  outboundClicks: Math.max(0, Number(mc.outboundClicks || 0)),
                  messagingConversations: mc.messagingConversations,
                  leads: mc.leads,
                  purchases: mc.purchases,
                  purchaseValue: mc.purchaseValue,
                  results: exactResults,
                  costPerResult: exactCostPerResult,
                  cpm: mc.cpm,
                  cpc: mc.cpc,
                  ctr: mc.ctr,
                  linkCtr: Math.max(0, Number(mc.linkCtr || 0)),
                  roas: mc.roas,
                  video3sViews: Math.max(0, Number(mc.video3sViews || 0)),
                  videoThruPlays: Math.max(0, Number(mc.videoThruPlays || 0)),
                  hookRate: Math.max(0, Number(mc.hookRate || 0)),
                  holdRate: Math.max(0, Number(mc.holdRate || 0)),
                  startDate: nextStart,
                  endDate: nextEnd,
                  dailySeries: normalizedNextSeries,
                  dollarBuyingRate: nextBuyRate,
                  dollarSellingRate: nextSellRate,
                  sourceType: 'meta_api',
                },
                {
                  skipSnapshotSync: true,
                  repairMissingCreatedAt: rawDiag ? !rawDiag.hasValidCreatedAt : false,
                  suppressPermissionErrorLog: true,
                }
              )
            );
          } catch (updateErr: any) {
            const code = String(updateErr?.code || '');
            const msg = String(updateErr?.message || '');
            const isPermErr = code === 'permission-denied' || /Missing or insufficient permissions/i.test(msg);
            if (!isPermErr) throw updateErr;

            // Legacy document with incompatible extra/corrupt fields: replace cleanly with valid schema doc
            await withFirestoreWriteTimeout(
              createCampaign({
                pageId: localPageId,
                pageName: resolvedPageName || mc.pageName,
                adAccountId: mc.adAccountId || existingCmp.adAccountId,
                metaCampaignId: mc.metaCampaignId || existingCmp.metaCampaignId,
                campaignName: mc.campaignName,
                thumbnailUrl: nextThumb,
                status: mc.status,
                objective: mc.objective,
                destinationType: nextDest,
                optimizationGoal: nextOpt,
                budget: mc.budget,
                budgetType: mc.budgetType,
                amountSpent: mc.amountSpent,
                impressions: mc.impressions,
                reach: mc.reach,
                clicks: mc.clicks,
                linkClicks: mc.linkClicks,
                outboundClicks: Math.max(0, Number(mc.outboundClicks || 0)),
                messagingConversations: mc.messagingConversations,
                leads: mc.leads,
                purchases: mc.purchases,
                purchaseValue: mc.purchaseValue,
                results: exactResults,
                ctr: mc.ctr,
                linkCtr: Math.max(0, Number(mc.linkCtr || 0)),
                roas: mc.roas,
                video3sViews: Math.max(0, Number(mc.video3sViews || 0)),
                videoThruPlays: Math.max(0, Number(mc.videoThruPlays || 0)),
                hookRate: Math.max(0, Number(mc.hookRate || 0)),
                holdRate: Math.max(0, Number(mc.holdRate || 0)),
                startDate: nextStart,
                endDate: nextEnd,
                dailySeries: normalizedNextSeries,
                dollarBuyingRate: sanitizeOptionalRate(nextBuyRate),
                dollarSellingRate: sanitizeOptionalRate(nextSellRate),
                sourceType: 'meta_api',
                skipSnapshotSync: true,
                skipAuditLogs: true,
                diagnosticContext: {
                  sourceBranch: 'update_fallback',
                  replacedDocId: existingCmp.id,
                  updateErrCode: code || 'unknown',
                  existingUnknownKeys: rawDiag?.unknownKeys || [],
                  existingHasId: rawDiag?.hasId ?? null,
                  existingHasValidCreatedAt: rawDiag?.hasValidCreatedAt ?? null,
                },
              })
            );
            await withFirestoreWriteTimeout(deleteDoc(doc(db, 'campaigns', existingCmp.id)));
          }
          updatedCount++;
          dirtyPageIds.add(existingCmp.pageId);
          dirtyPageIds.add(localPageId);
        } else {
          const isSalesNew = metricResolved.mode === 'order';
          const initialSeries = isSalesNew
            ? mc.dailySeries
            : (mc.dailySeries || []).map((d) => ({
                date: d.date,
                spend: d.spend,
                impressions: d.impressions,
                reach: d.reach,
                clicks: d.clicks,
                results: d.results,
                ...(d.purchases !== undefined ? { purchases: d.purchases } : {}),
                ...(d.messagingConversations !== undefined
                  ? { messagingConversations: d.messagingConversations }
                  : {}),
                ...(d.leads !== undefined ? { leads: d.leads } : {}),
              }));
          await withFirestoreWriteTimeout(
            createCampaign({
              pageId: localPageId,
              pageName: resolvedPageName || mc.pageName,
              adAccountId: mc.adAccountId,
              metaCampaignId: mc.metaCampaignId,
              campaignName: mc.campaignName,
              thumbnailUrl: mc.thumbnailUrl || '',
              status: mc.status,
              objective: mc.objective,
              destinationType: mc.destinationType || '',
              optimizationGoal: mc.optimizationGoal || '',
              budget: mc.budget,
              budgetType: mc.budgetType,
              amountSpent: mc.amountSpent,
              impressions: mc.impressions,
              reach: mc.reach,
              clicks: mc.clicks,
              linkClicks: mc.linkClicks,
              outboundClicks: Math.max(0, Number(mc.outboundClicks || 0)),
              messagingConversations: mc.messagingConversations,
              leads: mc.leads,
              purchases: mc.purchases,
              purchaseValue: mc.purchaseValue,
              results: exactResults,
              ctr: mc.ctr,
              linkCtr: Math.max(0, Number(mc.linkCtr || 0)),
              roas: mc.roas,
              video3sViews: Math.max(0, Number(mc.video3sViews || 0)),
              videoThruPlays: Math.max(0, Number(mc.videoThruPlays || 0)),
              hookRate: Math.max(0, Number(mc.hookRate || 0)),
              holdRate: Math.max(0, Number(mc.holdRate || 0)),
              startDate: mc.startDate,
              endDate: mc.endDate,
              dailySeries: initialSeries,
              dollarBuyingRate: resolvedDefaultRates.buyingRate,
              dollarSellingRate: resolvedDefaultRates.sellingRate,
              sourceType: 'meta_api',
              skipSnapshotSync: true,
              skipAuditLogs: bulkSkipAuditLogs,
              diagnosticContext: {
                sourceBranch: 'create_new',
                existingCampaignsLoaded: currentCampaigns.length,
              },
            })
          );
          createdCount++;
          dirtyPageIds.add(localPageId);
        }
      } catch (err: any) {
        if (isFirestoreQuotaError(err)) throw err;
        failedCount++;
        if (!firstError) {
          firstError = formatFirestoreActionError(err, `Failed on ${mc.campaignName}`);
        }
      }
    }

    // Batch-refresh affected active share snapshots ONCE (or all synced pages on manual sync)
    if (params.forceRefreshSnapshots) {
      if (params.targetPage?.id) {
        dirtyPageIds.add(replacedPageIdMap.get(params.targetPage.id) || params.targetPage.id);
      } else {
        for (const pId of pageIdByMetaPageId.values()) {
          if (pId) dirtyPageIds.add(pId);
        }
      }
    }
    if (dirtyPageIds.size > 0) {
      await withFirestoreWriteTimeout(syncSnapshotsForPagesOnce(dirtyPageIds), 35_000).catch(() => {});
    }

    if (failedCount > 0 && updatedCount === 0 && createdCount === 0 && scopedResCampaigns.length > 0) {
      throw new Error(firstError || `Failed to save synced campaigns (${failedCount} error(s)).`);
    }

    return {
      campaignsCount: scopedResCampaigns.length,
      pagesCount: params.targetPage ? 1 : scopedResPages.length,
      adAccountId: res.adAccountId,
      accountSummary: res.accountSummary ?? null,
      updatedCount,
      createdCount,
      failedCount,
      firstError: firstError || undefined,
    };
  })();

  campaignSyncInFlight.set(lockKey, task);
  try {
    return await task;
  } finally {
    campaignSyncInFlight.delete(lockKey);
  }
}

// --- Team Users & RBAC Permissions CRUD ---

export function subscribeTeamUsers(onData: (items: TeamUser[]) => void) {
  const q = query(collection(db, 'team_users'), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          const role = (v.role as TeamRole) || 'viewer';
          return {
            id: v.id || d.id,
            email: v.email || d.id,
            displayName: v.displayName || v.email || d.id,
            role,
            status: (v.status as TeamUserStatus) || 'Active',
            permissions: normalizePermissions(v.permissions, role),
            notes: v.notes || '',
            uid: v.uid || null,
            lastLoginAt: toOptionalDate(v.lastLoginAt),
            createdByEmail: v.createdByEmail || '',
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'team_users')
  );
}

export async function createTeamUser(input: {
  email: string;
  displayName: string;
  role: TeamRole;
  status: TeamUserStatus;
  permissions: UserPermissions;
  notes?: string;
}): Promise<string> {
  const emailLower = input.email.trim().toLowerCase();
  if (!/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(emailLower)) {
    throw new Error('Please enter a valid email address (e.g. name@gmail.com).');
  }

  const ref = doc(db, 'team_users', emailLower);
  const existingSnap = await getDoc(ref);
  if (existingSnap.exists()) {
    throw new Error(`A user with email "${emailLower}" already exists.`);
  }

  const currentUser = auth.currentUser;
  const normalizedPerms = normalizePermissions(input.permissions, input.role);

  try {
    await setDoc(ref, {
      id: emailLower,
      email: emailLower,
      displayName: input.displayName.trim().slice(0, 120),
      role: input.role,
      status: input.status,
      permissions: normalizedPerms,
      notes: (input.notes || '').trim().slice(0, 500) || null,
      uid: null,
      lastLoginAt: null,
      createdByEmail: (currentUser?.email || 'hridoy.az789@gmail.com').slice(0, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await recordActivityLog({
      action: 'User Created',
      targetType: 'team_user',
      targetId: emailLower,
      targetName: `${input.displayName.trim()} (${emailLower})`,
      details: `Created ${input.role} user (${input.status})`,
    });

    return emailLower;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `team_users/${emailLower}`);
  }
}

export async function updateTeamUser(
  emailId: string,
  input: {
    displayName: string;
    role: TeamRole;
    status: TeamUserStatus;
    permissions: UserPermissions;
    notes?: string;
  }
) {
  const normalizedPerms = normalizePermissions(input.permissions, input.role);
  try {
    await updateDoc(doc(db, 'team_users', emailId), {
      displayName: input.displayName.trim().slice(0, 120),
      role: input.role,
      status: input.status,
      permissions: normalizedPerms,
      notes: (input.notes || '').trim().slice(0, 500) || null,
      updatedAt: serverTimestamp(),
    });

    await recordActivityLog({
      action: 'User Permissions Updated',
      targetType: 'team_user',
      targetId: emailId,
      targetName: `${input.displayName.trim()} (${emailId})`,
      details: `Updated role to ${input.role}, status to ${input.status}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `team_users/${emailId}`);
  }
}

export async function deleteTeamUser(userRecord: TeamUser) {
  try {
    await deleteDoc(doc(db, 'team_users', userRecord.id));
    await recordActivityLog({
      action: 'User Removed',
      targetType: 'team_user',
      targetId: userRecord.id,
      targetName: `${userRecord.displayName} (${userRecord.email})`,
      details: `Removed team access for ${userRecord.email}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `team_users/${userRecord.id}`);
  }
}

// --- Client Requests (Campaign Requests & Ad Account Top-Up Requests) ---

const PROOF_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function generateSafeRequestId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function subscribeClientRequests(
  onData: (items: ClientRequest[]) => void,
  onError?: (err: unknown) => void
) {
  const q = query(
    collection(db, 'client_requests'),
    orderBy('createdAt', 'desc'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          const v = d.data();
          return {
            id: v.id || d.id,
            requestType: v.requestType as ClientRequestType,
            shareToken: String(v.shareToken || ''),
            targetId: String(v.targetId || ''),
            targetName: String(v.targetName || ''),
            clientName: v.clientName ? String(v.clientName) : undefined,
            metaAccountId: v.metaAccountId ? String(v.metaAccountId) : undefined,
            selectedPageName: v.selectedPageName ? String(v.selectedPageName) : undefined,
            note: v.note ? String(v.note) : undefined,
            requestedAmount: typeof v.requestedAmount === 'number' ? v.requestedAmount : null,
            amountCurrency:
              v.amountCurrency === 'USD' || v.amountCurrency === 'BDT'
                ? (v.amountCurrency as RequestCurrency)
                : null,
            paymentMethod: v.paymentMethod ? String(v.paymentMethod) : undefined,
            transactionRef: v.transactionRef ? String(v.transactionRef) : undefined,
            hasPaymentProof: Boolean(v.hasPaymentProof),
            proofFileName: v.proofFileName ? String(v.proofFileName) : undefined,
            proofMimeType: v.proofMimeType ? String(v.proofMimeType) : undefined,
            proofSizeBytes: typeof v.proofSizeBytes === 'number' ? v.proofSizeBytes : null,
            status: (v.status as ClientRequestStatus) || 'Pending',
            adminNote: v.adminNote ? String(v.adminNote) : undefined,
            reviewedByEmail: v.reviewedByEmail ? String(v.reviewedByEmail) : undefined,
            reviewedAt: v.reviewedAt ? toDate(v.reviewedAt) : null,
            createdAt: toDate(v.createdAt),
            updatedAt: toDate(v.updatedAt),
          };
        })
      );
    },
    (err) => {
      if (onError) {
        onError(err);
      } else {
        console.warn('subscribeClientRequests warning:', err);
      }
    }
  );
}

export interface SubmitClientShareRequestInput {
  requestType: ClientRequestType;
  shareToken: string;
  targetId: string;
  targetName: string;
  clientName?: string;
  metaAccountId?: string;
  selectedPageName?: string;
  note?: string;
  requestedAmount?: number | null;
  amountCurrency?: RequestCurrency | null;
  paymentMethod?: string;
  transactionRef?: string;
  proof?: {
    imageDataUrl: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    fileName?: string;
    sizeBytes?: number;
  } | null;
}

export async function submitClientShareRequest(
  input: SubmitClientShareRequestInput
): Promise<{ id: string }> {
  const token = input.shareToken.trim();
  const targetId = input.targetId.trim();
  const targetName = input.targetName.trim().slice(0, 160);
  const cleanNote = (input.note || '').trim().slice(0, 3000);

  if (!token || token.length < 24 || token.length > 128) {
    throw new Error('অবৈধ শেয়ার লিংক। পেজটি রিলোড করে আবার চেষ্টা করুন।');
  }
  if (!targetId || !targetName) {
    throw new Error('রিপোর্ট তথ্য পাওয়া যায়নি। পেজটি রিলোড করুন।');
  }

  if (input.requestType === 'campaign_request' && cleanNote.length < 2) {
    throw new Error('অনুগ্রহ করে নোট বক্সে ক্যাম্পেইনের ডিটেইলস লিখুন।');
  }

  const hasProof = Boolean(input.proof?.imageDataUrl);
  if (input.requestType === 'topup_request' && !hasProof) {
    throw new Error('টপ-আপ রিকোয়েস্ট পাঠাতে পেমেন্ট প্রুফ স্ক্রিনশট আপলোড করুন।');
  }

  if (hasProof && input.proof) {
    if (
      input.proof.imageDataUrl.length < 30 ||
      input.proof.imageDataUrl.length > 240000 ||
      !PROOF_DATA_URL_REGEX.test(input.proof.imageDataUrl)
    ) {
      throw new Error('পেমেন্ট প্রুফ ইমেজটি সঠিক নয় বা অনেক বড়। অন্য একটি স্ক্রিনশট দিন।');
    }
  }

  const requestId = generateSafeRequestId(
    input.requestType === 'topup_request' ? 'topup' : 'campreq'
  );

  const parsedAmount =
    typeof input.requestedAmount === 'number' &&
    Number.isFinite(input.requestedAmount) &&
    input.requestedAmount >= 0
      ? Number(input.requestedAmount.toFixed(2))
      : null;

  const requestDoc: Record<string, unknown> = {
    id: requestId,
    requestType: input.requestType,
    shareToken: token,
    targetId,
    targetName,
    clientName: input.clientName?.trim().slice(0, 140) || null,
    metaAccountId: input.metaAccountId?.trim().slice(0, 80) || null,
    selectedPageName: input.selectedPageName?.trim().slice(0, 160) || null,
    note: cleanNote || null,
    requestedAmount: parsedAmount,
    amountCurrency: parsedAmount !== null ? input.amountCurrency || 'BDT' : null,
    paymentMethod: input.paymentMethod?.trim().slice(0, 40) || null,
    transactionRef: input.transactionRef?.trim().slice(0, 100) || null,
    hasPaymentProof: hasProof,
    proofFileName: hasProof ? input.proof?.fileName?.trim().slice(0, 160) || 'payment-proof.jpg' : null,
    proofMimeType: hasProof ? input.proof?.mimeType || 'image/jpeg' : null,
    proofSizeBytes: hasProof
      ? Math.min(240000, Math.max(0, input.proof?.sizeBytes ?? input.proof?.imageDataUrl.length ?? 0))
      : null,
    status: 'Pending',
    adminNote: null,
    reviewedByEmail: null,
    reviewedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'client_requests', requestId), requestDoc);

    if (hasProof && input.proof) {
      batch.set(doc(db, 'client_request_proofs', requestId), {
        id: requestId,
        requestId,
        shareToken: token,
        imageDataUrl: input.proof.imageDataUrl,
        fileName: input.proof.fileName?.trim().slice(0, 160) || 'payment-proof.jpg',
        mimeType: input.proof.mimeType,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return { id: requestId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `client_requests/${requestId}`);
  }
}

export async function fetchClientRequestProof(
  requestId: string
): Promise<ClientRequestProof | null> {
  try {
    const snap = await getDoc(doc(db, 'client_request_proofs', requestId));
    if (!snap.exists()) return null;
    const v = snap.data();
    return {
      id: v.id || snap.id,
      requestId: String(v.requestId || snap.id),
      shareToken: String(v.shareToken || ''),
      imageDataUrl: String(v.imageDataUrl || ''),
      fileName: v.fileName ? String(v.fileName) : undefined,
      mimeType: (v.mimeType as 'image/jpeg' | 'image/png' | 'image/webp') || 'image/jpeg',
      createdAt: toDate(v.createdAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `client_request_proofs/${requestId}`);
  }
}

export async function updateClientRequestStatus(
  req: ClientRequest,
  patch: { status: ClientRequestStatus; adminNote?: string }
): Promise<void> {
  const actorEmail = (auth.currentUser?.email || 'admin').trim().slice(0, 200);
  const cleanAdminNote = (patch.adminNote ?? req.adminNote ?? '').trim().slice(0, 1000) || null;
  try {
    await updateDoc(doc(db, 'client_requests', req.id), {
      status: patch.status,
      adminNote: cleanAdminNote,
      reviewedByEmail: actorEmail,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await recordActivityLog({
      action:
        req.requestType === 'topup_request'
          ? `Top-Up Request ${patch.status}`
          : `Campaign Request ${patch.status}`,
      targetType: 'client_request',
      targetId: req.id,
      targetName: req.targetName,
      details: `${req.requestType === 'topup_request' ? 'Top-up' : 'Campaign'} request marked ${patch.status}${cleanAdminNote ? ` — ${cleanAdminNote}` : ''}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `client_requests/${req.id}`);
  }
}

export async function deleteClientRequest(req: ClientRequest): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'client_requests', req.id));
    if (req.hasPaymentProof) {
      batch.delete(doc(db, 'client_request_proofs', req.id));
    }
    await batch.commit();

    await recordActivityLog({
      action:
        req.requestType === 'topup_request'
          ? 'Top-Up Request Deleted'
          : 'Campaign Request Deleted',
      targetType: 'client_request',
      targetId: req.id,
      targetName: req.targetName,
      details: `Removed ${req.requestType === 'topup_request' ? 'top-up' : 'campaign'} request (${req.status})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `client_requests/${req.id}`);
  }
}



