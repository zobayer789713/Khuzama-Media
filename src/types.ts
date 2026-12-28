export type AccountStatus = 'Active' | 'Disabled' | 'In Review';
export type CampaignStatus = 'Active' | 'Paused' | 'Completed';
export type UpdateType = 'Initial' | 'Increase' | 'Decrease' | 'Pull Back' | 'Meta Sync';
export type SyncMode = 'meta_api' | 'internal_allocation';
export type ShareLinkType = 'ad_account' | 'campaign_report';
export type NotificationType =
  | 'limit_updated'
  | 'account_added'
  | 'status_changed'
  | 'campaign_detected'
  | 'campaign_paused'
  | 'campaign_completed'
  | 'sync_failed';

export type TeamRole = 'admin' | 'manager' | 'analyst' | 'viewer' | 'custom';
export type TeamUserStatus = 'Active' | 'Suspended';

export type PermissionKey =
  | 'viewDashboard'
  | 'viewAdAccounts'
  | 'manageAdAccounts'
  | 'viewCampaigns'
  | 'manageCampaigns'
  | 'manageClients'
  | 'manageShareLinks'
  | 'viewActivityLogs'
  | 'manageUsers';

export type UserPermissions = Record<PermissionKey, boolean>;

export interface TeamUser {
  id: string; // normalized lowercase email
  email: string;
  displayName: string;
  role: TeamRole;
  status: TeamUserStatus;
  permissions: UserPermissions;
  notes?: string;
  uid?: string | null;
  lastLoginAt?: Date | null;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface DailyPoint {
  date: string;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  results: number;
  linkClicks?: number;
  outboundClicks?: number;
  purchases?: number;
  messagingConversations?: number;
  leads?: number;
  purchaseValue?: number;
  video3sViews?: number;
  videoThruPlays?: number;
}

export type ClientType = 'ad_account' | 'campaign_page';

export interface Client {
  id: string;
  name: string;
  clientType?: ClientType;
  sellingRateBdt?: number | null;
  mergedPageIds?: string[];
  phone?: string;
  email?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdAccount {
  id: string;
  clientId?: string;
  clientName: string;
  accountName: string;
  metaAccountId: string;
  status: AccountStatus;
  currency: string;
  spendingLimit: number;
  amountSpent: number;
  remainingLimit: number;
  spentToday: number;
  spentThisMonth: number;
  monthlySpend?: Record<string, number>;
  budgetEditsCount: number;
  sourceType: 'meta_api' | 'manual';
  metaActualSpendCap?: number | null;
  outstandingBalance?: number;
  activeCampaignCount?: number;
  isDesignatedCampaignAccount?: boolean;
  isPersonalClient?: boolean;
  dollarBuyingRate?: number | null;
  dollarSellingRate?: number | null;
  notes?: string;
  timezoneName?: string;
  lastSyncedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SpendingHistory {
  id: string;
  accountId: string;
  accountName: string;
  clientName: string;
  previousLimit: number;
  newLimit: number;
  deltaAmount: number;
  updateType: UpdateType;
  syncMode: SyncMode;
  adminEmail: string;
  adminUid: string;
  notes?: string;
  createdAt: Date;
}

export interface FacebookPage {
  id: string;
  metaPageId?: string;
  pageName: string;
  profileImageUrl?: string;
  clientId?: string;
  clientName: string;
  designatedAccountId?: string;
  spendingLimit?: number | null;
  spendingLimitNotes?: string;
  notes?: string;
  lastSyncedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Campaign {
  id: string;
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
  startDate?: string;
  endDate?: string;
  dailySeries: DailyPoint[];
  dollarBuyingRate?: number | null;
  dollarSellingRate?: number | null;
  sourceType: 'meta_api' | 'manual';
  lastSyncedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DollarPurchase {
  id: string;
  purchaseDate: string;
  monthKey: string;
  usdAmount: number;
  buyingRateBdt: number;
  totalCostBdt: number;
  notes?: string;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspacePricing {
  id: 'pricing';
  defaultBuyingRate: number;
  defaultSellingRate: number;
  campaignBuyingRate: number;
  campaignSellingRate: number;
  currencyCode: string;
  updatedByEmail?: string;
  updatedAt: Date;
}

export interface EmployeesPaymentConfig {
  id: 'employees_payment';
  excludedPageIds: string[];
  updatedByEmail?: string;
  updatedAt: Date;
}

export interface SharedLink {
  id: string;
  token: string;
  linkType: ShareLinkType;
  targetId: string;
  mergedPageIds?: string[];
  targetName: string;
  clientName?: string;
  spendingLimit?: number | null;
  spendingLimitNotes?: string;
  isActive: boolean;
  expiresAt?: Date | null;
  createdByEmail: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SharedCampaignItem {
  id: string;
  campaignName: string;
  thumbnailUrl?: string;
  pageName?: string;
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
}

export interface AdAccountSharePayload {
  clientName: string;
  accountName: string;
  metaAccountId: string;
  status: AccountStatus;
  currency: string;
  spendingLimit: number;
  amountSpent: number;
  remainingLimit: number;
  spentToday: number;
  spentThisMonth: number;
  activeCampaignCount: number;
  lastSyncedAt: string | null;
  recentActivity: Array<{
    date: string;
    previousLimit: number;
    newLimit: number;
    deltaAmount: number;
    updateType: string;
  }>;
  spendingChart: Array<{
    label: string;
    spent: number;
    limit: number;
  }>;
  campaigns?: SharedCampaignItem[];
}

export interface SharedPageGroup {
  pageId: string;
  metaPageId?: string;
  adAccountId?: string;
  pageName: string;
  profileImageUrl: string;
  spendingLimit?: number | null;
  campaigns: SharedCampaignItem[];
}

export interface CampaignReportSharePayload {
  pageName: string;
  metaPageId?: string;
  adAccountId?: string;
  adAccountIds?: string[];
  profileImageUrl: string;
  clientName: string;
  spendingLimit?: number | null;
  spendingLimitNotes?: string;
  lastSyncedAt: string | null;
  campaigns: SharedCampaignItem[];
  isMerged?: boolean;
  pageGroups?: SharedPageGroup[];
}

export interface SharedSnapshot {
  token: string;
  linkType: ShareLinkType;
  targetId: string;
  isActive: boolean;
  expiresAt?: Date | null;
  payload: AdAccountSharePayload | CampaignReportSharePayload;
  updatedAt: Date;
}

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  targetType?: string;
  targetId?: string;
  isRead: boolean;
  createdAt: Date;
}

export interface ActivityLog {
  id: string;
  action: string;
  actorEmail: string;
  actorUid: string;
  targetType: string;
  targetId?: string;
  targetName: string;
  details: string;
  createdAt: Date;
}

export interface MetaApiStatus {
  configured: boolean;
  valid: boolean;
  accountOwnerName?: string;
  defaultAccountId?: string;
  message?: string;
}

export type ClientRequestType = 'campaign_request' | 'topup_request';

export type ClientRequestStatus =
  | 'Pending'
  | 'In Progress'
  | 'Approved'
  | 'Completed'
  | 'Rejected';

export type RequestCurrency = 'BDT' | 'USD';

export interface ClientRequest {
  id: string;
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
  hasPaymentProof: boolean;
  proofFileName?: string;
  proofMimeType?: string;
  proofSizeBytes?: number | null;
  status: ClientRequestStatus;
  adminNote?: string;
  reviewedByEmail?: string;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClientRequestProof {
  id: string;
  requestId: string;
  shareToken: string;
  imageDataUrl: string;
  fileName?: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  createdAt: Date;
}

