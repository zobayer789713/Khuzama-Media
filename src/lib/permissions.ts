import type { PermissionKey, TeamRole, UserPermissions } from '../types';

export const EMPTY_PERMISSIONS: UserPermissions = {
  viewDashboard: false,
  viewAdAccounts: false,
  manageAdAccounts: false,
  viewCampaigns: false,
  manageCampaigns: false,
  manageClients: false,
  manageShareLinks: false,
  viewActivityLogs: false,
  manageUsers: false,
};

export const FULL_PERMISSIONS: UserPermissions = {
  viewDashboard: true,
  viewAdAccounts: true,
  manageAdAccounts: true,
  viewCampaigns: true,
  manageCampaigns: true,
  manageClients: true,
  manageShareLinks: true,
  viewActivityLogs: true,
  manageUsers: true,
};

export const ROLE_PRESETS: Record<Exclude<TeamRole, 'custom'>, UserPermissions> = {
  admin: { ...FULL_PERMISSIONS },
  manager: {
    viewDashboard: true,
    viewAdAccounts: true,
    manageAdAccounts: true,
    viewCampaigns: true,
    manageCampaigns: true,
    manageClients: true,
    manageShareLinks: true,
    viewActivityLogs: true,
    manageUsers: false,
  },
  analyst: {
    viewDashboard: true,
    viewAdAccounts: true,
    manageAdAccounts: false,
    viewCampaigns: true,
    manageCampaigns: true,
    manageClients: false,
    manageShareLinks: true,
    viewActivityLogs: false,
    manageUsers: false,
  },
  viewer: {
    viewDashboard: true,
    viewAdAccounts: true,
    manageAdAccounts: false,
    viewCampaigns: true,
    manageCampaigns: false,
    manageClients: false,
    manageShareLinks: false,
    viewActivityLogs: false,
    manageUsers: false,
  },
};

export const ROLE_LABELS: Record<TeamRole, string> = {
  admin: 'Admin (Full Access)',
  manager: 'Account & Campaign Manager',
  analyst: 'Campaign Analyst',
  viewer: 'Read-Only Viewer',
  custom: 'Custom Permissions',
};

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: 'Workspace' | 'Ad Accounts' | 'Campaigns & Clients' | 'Administration';
}

export const PERMISSION_DEFINITIONS: PermissionMeta[] = [
  {
    key: 'viewDashboard',
    label: 'View Dashboard Overview',
    description: 'Access executive KPIs, spending charts, and financial summaries.',
    group: 'Workspace',
  },
  {
    key: 'viewAdAccounts',
    label: 'View Ad Accounts & History',
    description: 'Inspect Meta Ad Accounts, remaining limits, and spending audit history.',
    group: 'Ad Accounts',
  },
  {
    key: 'manageAdAccounts',
    label: 'Manage Ad Accounts & Limits',
    description: 'Increase/decrease/pull back limits, add accounts, and import/sync via Meta API.',
    group: 'Ad Accounts',
  },
  {
    key: 'viewCampaigns',
    label: 'View Campaigns & Reports',
    description: 'View Facebook Page campaign metrics, insights, and performance charts.',
    group: 'Campaigns & Clients',
  },
  {
    key: 'manageCampaigns',
    label: 'Manage Campaigns & Pages',
    description: 'Add Facebook Pages/campaigns, sync Meta Campaigns, and update status.',
    group: 'Campaigns & Clients',
  },
  {
    key: 'manageClients',
    label: 'Manage Clients & Assets',
    description: 'Create or edit client profiles and assign Ad Accounts or Facebook Pages.',
    group: 'Campaigns & Clients',
  },
  {
    key: 'manageShareLinks',
    label: 'Generate & Manage Share Links',
    description: 'Create, revoke, regenerate, and copy private client portal links.',
    group: 'Workspace',
  },
  {
    key: 'viewActivityLogs',
    label: 'View Notifications & Audit Logs',
    description: 'View real-time alerts and admin activity logs.',
    group: 'Administration',
  },
  {
    key: 'manageUsers',
    label: 'Manage Users & Permissions',
    description: 'Create team members, assign roles, toggle permissions, and suspend accounts.',
    group: 'Administration',
  },
];

export function normalizePermissions(raw?: Partial<UserPermissions> | null, role?: TeamRole): UserPermissions {
  if (role === 'admin') return { ...FULL_PERMISSIONS };
  return {
    viewDashboard: Boolean(raw?.viewDashboard),
    viewAdAccounts: Boolean(raw?.viewAdAccounts || raw?.manageAdAccounts),
    manageAdAccounts: Boolean(raw?.manageAdAccounts),
    viewCampaigns: Boolean(raw?.viewCampaigns || raw?.manageCampaigns),
    manageCampaigns: Boolean(raw?.manageCampaigns),
    manageClients: Boolean(raw?.manageClients),
    manageShareLinks: Boolean(raw?.manageShareLinks),
    viewActivityLogs: Boolean(raw?.viewActivityLogs),
    manageUsers: Boolean(raw?.manageUsers),
  };
}

export function countEnabledPermissions(perms: UserPermissions): number {
  return Object.values(perms).filter(Boolean).length;
}
