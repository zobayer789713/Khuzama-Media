import React, { useEffect, useMemo, useState } from 'react';
import { Bell, LogIn, Search, Settings, ShieldAlert, UserX } from 'lucide-react';
import { AuthProvider, useAuth } from './lib/authContext';
import { ThemeProvider, ThemeToggleButton } from './lib/themeContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminDashboard, AdminSection } from './components/AdminDashboard';
import { AdAccountsView } from './components/AdAccountsView';
import { AdCampaignsView } from './components/AdCampaignsView';
import { ClientsView } from './components/ClientsView';
import { ProfitRatesView } from './components/ProfitRatesView';
import { UsersView } from './components/UsersView';
import { ActivityLogView } from './components/ActivityLogView';
import { ClientSharePortal } from './components/ClientSharePortal';
import { SettingsModal } from './components/SettingsModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAComponents';
import {
  filterAndDeduplicateTargetAccounts,
  filterCampaignsForKhuzama,
  filterPagesForKhuzama,
  sortCampaignsByPriority,
} from './lib/accountFilters';
import {
  subscribeActivityLogs,
  subscribeAdAccounts,
  subscribeCampaigns,
  subscribeClients,
  subscribeFacebookPages,
  subscribeNotifications,
  subscribeSharedLinks,
  subscribeSpendingHistory,
  subscribeTeamUsers,
  subscribeWorkspacePricing,
} from './services/firestoreService';
import type {
  ActivityLog,
  AdAccount,
  AppNotification,
  Campaign,
  Client,
  FacebookPage,
  SharedLink,
  SpendingHistory,
  TeamUser,
  WorkspacePricing,
} from './types';

const AdminWorkspace: React.FC = () => {
  const { user, loading, hasAccess, isSuspended, teamUser, can, authError, signIn, signOut } = useAuth();
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [navAccountId, setNavAccountId] = useState<string | undefined>(undefined);
  const [navPageId, setNavPageId] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [clients, setClients] = useState<Client[]>([]);
  const [accounts, setAccounts] = useState<AdAccount[]>([]);
  const [history, setHistory] = useState<SpendingHistory[]>([]);
  const [pages, setPages] = useState<FacebookPage[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [sharedLinks, setSharedLinks] = useState<SharedLink[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [teamUsers, setTeamUsers] = useState<TeamUser[]>([]);
  const [pricing, setPricing] = useState<WorkspacePricing | null>(null);

  const canClients =
    hasAccess &&
    (can('manageClients') ||
      can('viewDashboard') ||
      can('viewAdAccounts') ||
      can('manageAdAccounts') ||
      can('viewCampaigns') ||
      can('manageCampaigns'));
  const canAdAccounts =
    hasAccess &&
    (can('viewAdAccounts') ||
      can('manageAdAccounts') ||
      can('viewDashboard') ||
      can('viewCampaigns') ||
      can('manageCampaigns'));
  const canHistory = hasAccess && (can('viewAdAccounts') || can('manageAdAccounts') || can('viewDashboard'));
  const canPages =
    hasAccess && (can('viewCampaigns') || can('manageCampaigns') || can('viewDashboard') || can('manageClients'));
  const canCampaigns =
    hasAccess && (can('viewCampaigns') || can('manageCampaigns') || can('viewDashboard') || can('manageAdAccounts'));
  const canSharedLinks =
    hasAccess &&
    (can('manageShareLinks') ||
      can('viewAdAccounts') ||
      can('manageAdAccounts') ||
      can('viewCampaigns') ||
      can('manageCampaigns') ||
      can('manageClients'));
  const canLogs = hasAccess && (can('viewActivityLogs') || can('viewDashboard'));
  const canUsers = hasAccess && can('manageUsers');
  const canProfit = hasAccess && (can('viewDashboard') || can('viewAdAccounts') || can('manageAdAccounts') || can('viewCampaigns') || can('manageCampaigns'));

  useEffect(() => {
    if (!user || !hasAccess) {
      setClients([]);
      setAccounts([]);
      setHistory([]);
      setPages([]);
      setCampaigns([]);
      setSharedLinks([]);
      setNotifications([]);
      setActivityLogs([]);
      setTeamUsers([]);
      setPricing(null);
      return;
    }

    const unsubs: Array<() => void> = [];
    if (canClients) unsubs.push(subscribeClients(setClients));
    else setClients([]);

    if (canAdAccounts) unsubs.push(subscribeAdAccounts(setAccounts));
    else setAccounts([]);

    if (canHistory) unsubs.push(subscribeSpendingHistory(setHistory));
    else setHistory([]);

    if (canPages) unsubs.push(subscribeFacebookPages(setPages));
    else setPages([]);

    if (canCampaigns) unsubs.push(subscribeCampaigns(setCampaigns));
    else setCampaigns([]);

    if (canSharedLinks) unsubs.push(subscribeSharedLinks(setSharedLinks));
    else setSharedLinks([]);

    if (canProfit) unsubs.push(subscribeWorkspacePricing(setPricing));
    else setPricing(null);

    if (canLogs) {
      unsubs.push(subscribeNotifications(setNotifications));
      unsubs.push(subscribeActivityLogs(setActivityLogs));
    } else {
      setNotifications([]);
      setActivityLogs([]);
    }

    if (canUsers) unsubs.push(subscribeTeamUsers(setTeamUsers));
    else setTeamUsers([]);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    user,
    hasAccess,
    canClients,
    canAdAccounts,
    canHistory,
    canPages,
    canCampaigns,
    canSharedLinks,
    canProfit,
    canLogs,
    canUsers,
  ]);

  const visibleAccounts = useMemo(() => filterAndDeduplicateTargetAccounts(accounts), [accounts]);
  const visibleCampaigns = useMemo(
    () => sortCampaignsByPriority(filterCampaignsForKhuzama(campaigns, pages)),
    [campaigns, pages]
  );
  const visiblePages = useMemo(
    () => filterPagesForKhuzama(pages, visibleCampaigns),
    [pages, visibleCampaigns]
  );

  const navItems = useMemo(() => {
    const items: Array<{ id: AdminSection; label: string }> = [];
    if (can('viewDashboard')) items.push({ id: 'dashboard', label: 'Dashboard' });
    if (can('viewAdAccounts') || can('manageAdAccounts')) items.push({ id: 'accounts', label: 'Ad Accounts' });
    if (can('viewCampaigns') || can('manageCampaigns')) items.push({ id: 'campaigns', label: 'Campaigns' });
    if (canProfit) items.push({ id: 'profit', label: 'Profit & Rates' });
    if (can('manageClients')) items.push({ id: 'clients', label: 'Clients' });
    if (can('manageUsers')) items.push({ id: 'users', label: 'Users' });
    return items;
  }, [can, canProfit]);

  const canAccessSection = (target: AdminSection): boolean => {
    if (!hasAccess) return false;
    if (target === 'dashboard') return can('viewDashboard');
    if (target === 'accounts') return can('viewAdAccounts') || can('manageAdAccounts');
    if (target === 'campaigns') return can('viewCampaigns') || can('manageCampaigns');
    if (target === 'profit') return canProfit;
    if (target === 'clients') return can('manageClients');
    if (target === 'users') return can('manageUsers');
    if (target === 'activity') return can('viewActivityLogs');
    return false;
  };

  useEffect(() => {
    if (!hasAccess) return;
    if (canAccessSection(section)) return;
    if (navItems.length > 0) {
      setSection(navItems[0].id);
    } else if (can('viewActivityLogs')) {
      setSection('activity');
    }
  }, [hasAccess, section, navItems, can]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-blue-100 dark:border-slate-800 border-t-blue-600" />
          <p className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-300">Loading Khuzama Media workspace…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6 relative overflow-hidden">
        <div className="pointer-events-none absolute -top-32 -left-32 h-96 w-96 rounded-full bg-blue-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />

        <div className="relative w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 shadow-xl text-center">
          <div className="absolute right-5 top-5">
            <ThemeToggleButton />
          </div>

          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#1877F2] to-indigo-600 text-white shadow-md shadow-blue-500/20">
            <svg viewBox="0 0 36 36" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2.6">
              <path d="M8 21c0-4 2.8-7.5 6.4-7.5 2.2 0 3.7 1.2 5.1 3.3 1.4-2.1 2.9-3.3 5.1-3.3C28.2 13.5 31 17 31 21c0 2.9-1.8 4.7-4.2 4.7-2 0-3.3-1.1-4.6-2.9L19.5 19l-2.7 3.8c-1.3 1.8-2.6 2.9-4.6 2.9-2.4 0-4.2-1.8-4.2-4.7z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h1 className="mt-5 text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Khuzama Media</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Sign in with your authorized Google account to access Meta Ad Accounts, spending limits, and campaign reports.
          </p>

          {authError && (
            <div className="mt-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-700 dark:text-red-300 text-left">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={signIn}
            className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#1877F2] to-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-blue-500/20 hover:brightness-110 transition-all"
          >
            <LogIn className="h-4 w-4" />
            Sign in with Google
          </button>

          <div className="mt-4 flex justify-center">
            <PWAInstallButton />
          </div>
        </div>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-sm">
          <div
            className={`mx-auto flex h-12 w-12 items-center justify-center rounded-xl ${
              isSuspended
                ? 'bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
            }`}
          >
            {isSuspended ? <UserX className="h-6 w-6" /> : <ShieldAlert className="h-6 w-6" />}
          </div>
          <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
            {isSuspended ? 'Account Suspended' : 'Workspace Access Pending'}
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {isSuspended ? (
              <>
                Your account <strong className="text-slate-900 dark:text-white">{user.email}</strong> has been suspended by the workspace administrator.
              </>
            ) : (
              <>
                Signed in as <strong className="text-slate-900 dark:text-white">{user.email}</strong>. Ask your Khuzama Media administrator to create your user account and assign permissions in <strong>Users &amp; Permissions</strong>.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={signOut}
            className="mt-5 rounded-xl bg-slate-900 dark:bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-700"
          >
            Sign Out &amp; Switch Account
          </button>
        </div>
      </div>
    );
  }

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;

  const handleNavigate = (next: AdminSection, opts?: { accountId?: string; pageId?: string }) => {
    if (!canAccessSection(next)) return;
    setNavAccountId(opts?.accountId);
    setNavPageId(opts?.pageId);
    setSection(next);
  };

  const hasAnySection = navItems.length > 0 || can('viewActivityLogs');

  return (
    <div className="min-h-screen bg-[#F4F7FB] dark:bg-slate-950 flex flex-col transition-colors">
      {/* Clean Top Header — No Permanent Left Sidebar */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 h-16">
          {/* Brand + Nav Links */}
          <div className="flex items-center gap-6 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (navItems.length > 0) handleNavigate(navItems[0].id);
              }}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 group"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#1877F2] to-indigo-600 text-white shadow-sm shadow-blue-500/20 group-hover:scale-105 transition-transform">
                <svg viewBox="0 0 36 36" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.8">
                  <path d="M8 21c0-4 2.8-7.5 6.4-7.5 2.2 0 3.7 1.2 5.1 3.3 1.4-2.1 2.9-3.3 5.1-3.3C28.2 13.5 31 17 31 21c0 2.9-1.8 4.7-4.2 4.7-2 0-3.3-1.1-4.6-2.9L19.5 19l-2.7 3.8c-1.3 1.8-2.6 2.9-4.6 2.9-2.4 0-4.2-1.8-4.2-4.7z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">Khuzama Media</span>
            </button>

            <nav className="hidden md:flex items-center gap-5">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1.5 border-b-2 ${
                    section === item.id
                      ? 'border-blue-600 dark:border-blue-400 text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Search + Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative hidden sm:block w-52 lg:w-68">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search accounts, pages, users…"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-blue-500 dark:focus:border-blue-400 focus:outline-none transition-colors"
              />
            </div>

            <ThemeToggleButton />

            <PWAInstallButton />

            {can('viewActivityLogs') && (
              <button
                type="button"
                onClick={() => handleNavigate('activity')}
                aria-label="Notifications and Activity Log"
                className={`relative rounded-xl border p-2 transition-colors ${
                  section === 'activity'
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Bell className="h-4 w-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-bold text-white tabular-nums">
                    {unreadNotifications > 9 ? '9+' : unreadNotifications}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="User profile and settings"
              title={teamUser?.displayName || user.displayName || user.email || 'Settings'}
              className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1 pr-2.5 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              <img
                src="/assets/aistudio/image_7d43981a.png"
                alt="User"
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-lg object-cover object-top"
              />
              <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            </button>
          </div>
        </div>

        {/* Mobile Nav Strip */}
        {navItems.length > 0 && (
          <div className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-slate-100 dark:border-slate-800 px-4 py-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`text-xs font-semibold whitespace-nowrap shrink-0 py-1 ${
                  section === item.id
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-7">
        {!hasAnySection ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center shadow-xs">
            <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" />
            <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">No Permissions Assigned Yet</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Your account ({user.email}) is active, but no workspace modules are enabled yet. Ask an administrator to grant permissions for your role.
            </p>
          </div>
        ) : (
          <>
            {section === 'dashboard' && canAccessSection('dashboard') && (
              <AdminDashboard
                accounts={visibleAccounts}
                allAccounts={accounts}
                campaigns={visibleCampaigns}
                clients={clients}
                pages={visiblePages}
                history={history}
                pricing={pricing}
                searchQuery={searchQuery}
                onNavigate={handleNavigate}
              />
            )}

            {section === 'accounts' && canAccessSection('accounts') && (
              <AdAccountsView
                accounts={visibleAccounts}
                allAccounts={accounts}
                clients={clients}
                history={history}
                sharedLinks={sharedLinks}
                pricing={pricing}
                searchQuery={searchQuery}
                initialAccountId={navAccountId}
              />
            )}

            {section === 'campaigns' && canAccessSection('campaigns') && (
              <AdCampaignsView
                accounts={visibleAccounts}
                pages={visiblePages}
                allPages={pages}
                campaigns={visibleCampaigns}
                allCampaigns={campaigns}
                clients={clients}
                sharedLinks={sharedLinks}
                pricing={pricing}
                searchQuery={searchQuery}
                initialPageId={navPageId}
              />
            )}

            {section === 'profit' && canAccessSection('profit') && (
              <ProfitRatesView
                accounts={visibleAccounts}
                campaigns={visibleCampaigns}
                pricing={pricing}
                searchQuery={searchQuery}
              />
            )}

            {section === 'clients' && canAccessSection('clients') && (
              <ClientsView
                clients={clients}
                accounts={visibleAccounts}
                pages={visiblePages}
                sharedLinks={sharedLinks}
                searchQuery={searchQuery}
              />
            )}

            {section === 'users' && canAccessSection('users') && (
              <UsersView teamUsers={teamUsers} searchQuery={searchQuery} />
            )}

            {section === 'activity' && canAccessSection('activity') && (
              <ActivityLogView notifications={notifications} activityLogs={activityLogs} />
            )}
          </>
        )}
      </main>

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const shareToken = params?.get('share')?.trim() || '';

  return (
    <ErrorBoundary>
      <ThemeProvider>
        {shareToken ? (
          <ClientSharePortal token={shareToken} />
        ) : (
          <AuthProvider>
            <AdminWorkspace />
          </AuthProvider>
        )}
      </ThemeProvider>
    </ErrorBoundary>
  );
}
