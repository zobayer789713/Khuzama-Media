import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  Calculator,
  CreditCard,
  Inbox,
  Layers,
  LayoutGrid,
  Megaphone,
  Menu,
  Search,
  Settings,
  ShieldAlert,
  TrendingUp,
  UserCheck,
  Users,
  UserX,
  Wallet,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './lib/authContext';
import { ThemeProvider, ThemeToggleButton } from './lib/themeContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminDashboard, AdminSection } from './components/AdminDashboard';
import { AdAccountsView } from './components/AdAccountsView';
import { PersonalClientsView } from './components/PersonalClientsView';
import { AdCampaignsView } from './components/AdCampaignsView';
import { ClientRequestsView } from './components/ClientRequestsView';
import { ClientsView } from './components/ClientsView';
import { EmployeesPaymentView } from './components/EmployeesPaymentView';
import { ProfitRatesView } from './components/ProfitRatesView';
import { UsersView } from './components/UsersView';
import { ActivityLogView } from './components/ActivityLogView';
import { ClientSharePortal } from './components/ClientSharePortal';
import { SettingsModal } from './components/SettingsModal';
import { EmailVerificationGate, LoginScreen } from './components/LoginScreen';
import { OfflineIndicator, PWAInstallBanner, SidebarPWAInstallCard } from './components/PWAComponents';
import {
  clearInstalledShareToken,
  getInstalledShareToken,
  isStandaloneMode,
} from './lib/pwa';
import {
  type BrowserNotificationState,
  getNotificationPermissionState,
  getViewedRequestIds,
  isRequestReminderEnabled,
  isRequestSoundEnabled,
  markRequestsViewed,
  playRequestAlertSound,
  REQUEST_REMINDER_INTERVAL_MS,
  setRequestReminderEnabled,
  setRequestSoundEnabled,
  showNativeRequestNotification,
  wireAudioUnlock,
} from './lib/requestAlerts';
import {
  filterAndDeduplicateTargetAccounts,
  filterCampaignsForDesignatedAccounts,
  filterPagesForDesignatedAccounts,
  getDesignatedCampaignAccountIds,
  KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
  sortCampaignsByPriority,
} from './lib/accountFilters';
import {
  AUTO_SYNC_SETTINGS_CHANGED_EVENT,
  getAdAccountAutoSyncMinutes,
  getCampaignStaggerStepMs,
  getLastAdAccountAutoPullAt,
  getLastCampaignStaggerPullAt,
  isCampaignStaggerAutoPullEnabled,
  pickNextStaggeredPage,
  setLastAdAccountAutoPullAt,
  setLastCampaignStaggerPullAt,
  setPageLastAutoPullAt,
} from './lib/autoSync';
import { formatCurrency } from './lib/format';
import {
  subscribeActivityLogs,
  subscribeAdAccounts,
  subscribeCampaigns,
  subscribeClientRequests,
  subscribeClients,
  subscribeDollarPurchases,
  subscribeEmployeesPaymentConfig,
  subscribeFacebookPages,
  subscribeNotifications,
  subscribeSharedLinks,
  subscribeSpendingHistory,
  subscribeTeamUsers,
  subscribeWorkspacePricing,
  syncAccountCampaignsToFirestore,
  syncSequentialMetaAdAccounts,
} from './services/firestoreService';
import type {
  ActivityLog,
  AdAccount,
  AppNotification,
  Campaign,
  Client,
  ClientRequest,
  DollarPurchase,
  FacebookPage,
  SharedLink,
  SpendingHistory,
  TeamUser,
  WorkspacePricing,
} from './types';

type NavItem = {
  id: AdminSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  count?: number;
};

const AdminWorkspace: React.FC = () => {
  const { user, loading, hasAccess, isStrictAdmin, isSuspended, needsEmailVerification, teamUser, can, signOut } = useAuth();
  const [section, setSection] = useState<AdminSection>(() => {
    if (typeof window !== 'undefined') {
      const initial = new URLSearchParams(window.location.search).get('section');
      if (initial === 'requests') return 'requests';
    }
    return 'dashboard';
  });
  const [navAccountId, setNavAccountId] = useState<string | undefined>(undefined);
  const [navPageId, setNavPageId] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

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
  const [dollarPurchases, setDollarPurchases] = useState<DollarPurchase[]>([]);
  const [employeesPaymentExcludedIds, setEmployeesPaymentExcludedIds] = useState<string[]>([]);
  const [clientRequests, setClientRequests] = useState<ClientRequest[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isRequestSoundEnabled());
  const [reminderEnabled, setReminderEnabled] = useState<boolean>(() => isRequestReminderEnabled());
  const [viewedRequestIds, setViewedRequestIds] = useState<Set<string>>(() =>
    getViewedRequestIds()
  );
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationState>(() =>
    getNotificationPermissionState()
  );
  const [liveToast, setLiveToast] = useState<{
    req: ClientRequest;
    isReminder: boolean;
    unseenCount: number;
  } | null>(null);
  const initialRequestsLoadedRef = useRef(false);
  const seenRequestIdsRef = useRef<Set<string>>(new Set());
  const lastAlertAtRef = useRef<number>(Date.now());
  const toastTimerRef = useRef<number | null>(null);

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
  const canProfit = hasAccess && isStrictAdmin;
  const canEmployeesPayment =
    hasAccess &&
    (isStrictAdmin || can('viewCampaigns') || can('manageCampaigns') || can('viewDashboard'));

  const canRequests =
    hasAccess &&
    (can('viewDashboard') ||
      can('viewAdAccounts') ||
      can('manageAdAccounts') ||
      can('viewCampaigns') ||
      can('manageCampaigns'));

  useEffect(() => {
    wireAudioUnlock();
  }, []);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.photoURL]);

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
      setDollarPurchases([]);
      setEmployeesPaymentExcludedIds([]);
      setClientRequests([]);
      initialRequestsLoadedRef.current = false;
      seenRequestIdsRef.current.clear();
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

    if (canProfit) {
      unsubs.push(subscribeWorkspacePricing(setPricing));
      unsubs.push(subscribeDollarPurchases(setDollarPurchases));
    } else {
      setPricing(null);
      setDollarPurchases([]);
    }

    if (canEmployeesPayment) {
      unsubs.push(subscribeEmployeesPaymentConfig(setEmployeesPaymentExcludedIds));
    } else {
      setEmployeesPaymentExcludedIds([]);
    }

    if (canLogs) {
      unsubs.push(subscribeNotifications(setNotifications));
      unsubs.push(subscribeActivityLogs(setActivityLogs));
    } else {
      setNotifications([]);
      setActivityLogs([]);
    }

    if (canUsers) unsubs.push(subscribeTeamUsers(setTeamUsers));
    else setTeamUsers([]);

    if (canRequests) {
      unsubs.push(subscribeClientRequests(setClientRequests));
    } else {
      setClientRequests([]);
      initialRequestsLoadedRef.current = false;
      seenRequestIdsRef.current.clear();
    }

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
    canEmployeesPayment,
    canLogs,
    canUsers,
    canRequests,
  ]);

  const visibleAccounts = useMemo(() => filterAndDeduplicateTargetAccounts(accounts), [accounts]);
  const agencyAccounts = useMemo(
    () => visibleAccounts.filter((a) => !a.isPersonalClient),
    [visibleAccounts]
  );
  const personalAccounts = useMemo(
    () => visibleAccounts.filter((a) => Boolean(a.isPersonalClient)),
    [visibleAccounts]
  );
  const designatedCampaignAccountIds = useMemo(
    () => getDesignatedCampaignAccountIds(accounts),
    [accounts]
  );
  const visibleCampaigns = useMemo(
    () =>
      sortCampaignsByPriority(
        filterCampaignsForDesignatedAccounts(campaigns, pages, designatedCampaignAccountIds)
      ),
    [campaigns, pages, designatedCampaignAccountIds]
  );
  const visiblePages = useMemo(
    () => filterPagesForDesignatedAccounts(pages, visibleCampaigns, designatedCampaignAccountIds),
    [pages, visibleCampaigns, designatedCampaignAccountIds]
  );

  const visibleClientRequests = useMemo(() => {
    const seeAll = can('manageUsers') || can('viewDashboard');
    const seeTopUp = seeAll || can('viewAdAccounts') || can('manageAdAccounts');
    const seeCampaign = seeAll || can('viewCampaigns') || can('manageCampaigns');
    return clientRequests.filter((r) =>
      r.requestType === 'topup_request' ? seeTopUp : seeCampaign
    );
  }, [clientRequests, can]);

  const canManageAdAccountsPerm = hasAccess && can('manageAdAccounts');
  const canManageCampaignsPerm = hasAccess && can('manageCampaigns');

  const autoSyncStateRef = useRef({
    visibleAccounts,
    pages,
    visiblePages,
    campaigns,
    visibleCampaigns,
    pricing,
  });
  autoSyncStateRef.current = {
    visibleAccounts,
    pages,
    visiblePages,
    campaigns,
    visibleCampaigns,
    pricing,
  };
  const adAccountAutoSyncLockRef = useRef(false);
  const campaignStaggerSyncLockRef = useRef(false);

  // Admin Panel: Sequential Ad Account Auto-Pull (default every 1 hour)
  useEffect(() => {
    if (!user || !canManageAdAccountsPerm) return;

    const runAccountAutoPullIfDue = async () => {
      if (adAccountAutoSyncLockRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      const intervalMins = getAdAccountAutoSyncMinutes();
      if (intervalMins <= 0) return;

      const now = Date.now();
      const lastPullAt = getLastAdAccountAutoPullAt();
      if (lastPullAt > 0 && now - lastPullAt < intervalMins * 60_000) return;

      const currentAccounts = autoSyncStateRef.current.visibleAccounts;
      if (currentAccounts.length === 0) return;

      adAccountAutoSyncLockRef.current = true;
      try {
        await syncSequentialMetaAdAccounts(currentAccounts, { skipUnchanged: true });
        setLastAdAccountAutoPullAt(Date.now());
      } catch {
        // Non-fatal background sync error; retry on next scheduled check
      } finally {
        adAccountAutoSyncLockRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runAccountAutoPullIfDue();
    }, 45_000);
    const intervalId = window.setInterval(() => {
      void runAccountAutoPullIfDue();
    }, 60_000);
    const onWakeOrChange = () => {
      void runAccountAutoPullIfDue();
    };
    document.addEventListener('visibilitychange', onWakeOrChange);
    window.addEventListener(AUTO_SYNC_SETTINGS_CHANGED_EVENT, onWakeOrChange);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onWakeOrChange);
      window.removeEventListener(AUTO_SYNC_SETTINGS_CHANGED_EVENT, onWakeOrChange);
    };
  }, [user, canManageAdAccountsPerm]);

  // Admin Panel: Staggered Campaign Auto-Pull — 1 single Facebook Page at a time every ~1 minute
  // so all pages finish loading within ~10 minutes every 1 hour (never pulls all pages at once)
  useEffect(() => {
    if (!user || !canManageCampaignsPerm) return;

    const runStaggeredPagePullIfDue = async () => {
      if (campaignStaggerSyncLockRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!isCampaignStaggerAutoPullEnabled()) return;

      const snap = autoSyncStateRef.current;
      const now = Date.now();
      const stepMs = getCampaignStaggerStepMs(snap.visiblePages.length);
      const lastStepAt = getLastCampaignStaggerPullAt();
      if (lastStepAt > 0 && now - lastStepAt < stepMs) return;

      const targetPage = pickNextStaggeredPage(snap.visiblePages, snap.visibleCampaigns, now);
      if (!targetPage) return;

      campaignStaggerSyncLockRef.current = true;
      setLastCampaignStaggerPullAt(now);
      setPageLastAutoPullAt(targetPage.id, now);
      try {
        await syncAccountCampaignsToFirestore({
          adAccountId: targetPage.designatedAccountId || KHUZAMA_CAMPAIGN_ACCOUNT_ACT_ID,
          existingPages: snap.pages,
          existingCampaigns: snap.campaigns,
          pricing: snap.pricing,
          datePreset: 'maximum',
          targetPage: {
            id: targetPage.id,
            metaPageId: targetPage.metaPageId,
            pageName: targetPage.pageName,
          },
        });
        const finishedAt = Date.now();
        setLastCampaignStaggerPullAt(finishedAt);
        setPageLastAutoPullAt(targetPage.id, finishedAt);
      } catch {
        // Non-fatal background sync error; move to next page later without blocking
      } finally {
        campaignStaggerSyncLockRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runStaggeredPagePullIfDue();
    }, 15_000);
    const intervalId = window.setInterval(() => {
      void runStaggeredPagePullIfDue();
    }, 15_000);
    const onWakeOrChange = () => {
      void runStaggeredPagePullIfDue();
    };
    document.addEventListener('visibilitychange', onWakeOrChange);
    window.addEventListener(AUTO_SYNC_SETTINGS_CHANGED_EVENT, onWakeOrChange);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onWakeOrChange);
      window.removeEventListener(AUTO_SYNC_SETTINGS_CHANGED_EVENT, onWakeOrChange);
    };
  }, [user, canManageCampaignsPerm]);

  const pendingRequestsCount = useMemo(
    () =>
      visibleClientRequests.filter((r) => r.status === 'Pending' || r.status === 'In Progress')
        .length,
    [visibleClientRequests]
  );

  const unseenPendingRequests = useMemo(
    () =>
      visibleClientRequests.filter(
        (r) => r.status === 'Pending' && !viewedRequestIds.has(r.id)
      ),
    [visibleClientRequests, viewedRequestIds]
  );

  // Mark currently pending requests as viewed ONLY when the user is actively
  // viewing the Requests page in a visible browser tab / app window.
  useEffect(() => {
    if (!canRequests || section !== 'requests' || unseenPendingRequests.length === 0) return;

    const markVisibleNow = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const ids = unseenPendingRequests.map((r) => r.id);
      const updated = markRequestsViewed(ids);
      setViewedRequestIds(updated);
      setLiveToast(null);
    };

    // Short delay so if a brand-new request drops in while already on the page,
    // its initial chime fires cleanly before clearing the 5-minute reminder.
    const timer = window.setTimeout(markVisibleNow, 1500);
    window.addEventListener('focus', markVisibleNow);
    document.addEventListener('visibilitychange', markVisibleNow);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', markVisibleNow);
      document.removeEventListener('visibilitychange', markVisibleNow);
    };
  }, [canRequests, section, unseenPendingRequests]);

  // Real-time notification sound, vibration, OS alert & live toast when a NEW request arrives
  useEffect(() => {
    if (!canRequests) return;
    if (!initialRequestsLoadedRef.current) {
      visibleClientRequests.forEach((r) => seenRequestIdsRef.current.add(r.id));
      if (clientRequests.length > 0) {
        initialRequestsLoadedRef.current = true;
        lastAlertAtRef.current = Date.now();
      } else {
        const timer = window.setTimeout(() => {
          initialRequestsLoadedRef.current = true;
          lastAlertAtRef.current = Date.now();
        }, 1200);
        return () => window.clearTimeout(timer);
      }
      return;
    }

    const newlyArrived = visibleClientRequests.filter(
      (r) => !seenRequestIdsRef.current.has(r.id)
    );
    visibleClientRequests.forEach((r) => seenRequestIdsRef.current.add(r.id));

    const freshPending = newlyArrived.filter((r) => r.status === 'Pending');
    if (freshPending.length === 0) return;

    const latest = freshPending[0];
    const isTopUp = latest.requestType === 'topup_request';
    const title = isTopUp
      ? `নতুন Top-Up Request — ${latest.targetName}`
      : `নতুন Campaign Request — ${latest.targetName}`;
    const amountPiece =
      typeof latest.requestedAmount === 'number'
        ? `${latest.amountCurrency === 'USD' ? '$' : '৳'}${latest.requestedAmount.toLocaleString()} · `
        : '';
    const body = isTopUp
      ? `${amountPiece}${latest.hasPaymentProof ? 'পেমেন্ট প্রুফ সংযুক্ত আছে' : 'বিস্তারিত দেখুন'}`
      : `${amountPiece}${(latest.note || 'নতুন ক্যাম্পেইন রিকোয়েস্ট এসেছে').slice(0, 120)}`;

    lastAlertAtRef.current = Date.now();
    void playRequestAlertSound();
    void showNativeRequestNotification({
      title,
      body,
      tag: `khuzama-req-${latest.id}`,
      onClick: () => setSection('requests'),
    });

    const unseenTotal = visibleClientRequests.filter(
      (r) => r.status === 'Pending' && !viewedRequestIds.has(r.id)
    ).length;
    setLiveToast({ req: latest, isReminder: false, unseenCount: Math.max(1, unseenTotal) });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setLiveToast(null);
    }, 15000);
  }, [visibleClientRequests, clientRequests.length, canRequests, viewedRequestIds]);

  // Repeat alert every 5 minutes if one or more Pending requests have NOT been seen yet
  useEffect(() => {
    if (!canRequests || !reminderEnabled || unseenPendingRequests.length === 0) return;

    const triggerIfDue = () => {
      if (
        section === 'requests' &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastAlertAtRef.current < REQUEST_REMINDER_INTERVAL_MS) return;

      lastAlertAtRef.current = now;
      const latest = unseenPendingRequests[0];
      const count = unseenPendingRequests.length;
      const isTopUp = latest.requestType === 'topup_request';
      const title =
        count > 1
          ? `রিমাইন্ডার: ${count}টি নতুন রিকোয়েস্ট এখনো দেখা হয়নি!`
          : isTopUp
            ? `রিমাইন্ডার: Top-Up Request — ${latest.targetName}`
            : `রিমাইন্ডার: Campaign Request — ${latest.targetName}`;
      const body =
        count > 1
          ? `সর্বশেষ: ${latest.targetName} (${isTopUp ? 'Top-Up' : 'Campaign Request'})। দেখতে অ্যাপে ক্লিক করুন।`
          : isTopUp
            ? 'পেমেন্ট প্রুফ এখনো দেখা হয়নি। দেখতে ক্লিক করুন।'
            : (latest.note || 'ক্যাম্পেইন রিকোয়েস্টটি এখনো দেখা হয়নি।').slice(0, 120);

      void playRequestAlertSound();
      void showNativeRequestNotification({
        title,
        body,
        tag: 'khuzama-req-reminder',
        onClick: () => setSection('requests'),
      });

      setLiveToast({ req: latest, isReminder: true, unseenCount: count });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setLiveToast(null);
      }, 18000);
    };

    // Check every 25s using wall-clock timestamp so background tab throttling or
    // brief device sleep never delays the 5-minute reminder indefinitely.
    const intervalId = window.setInterval(triggerIfDue, 25_000);
    const onWake = () => triggerIfDue();
    document.addEventListener('visibilitychange', onWake);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [canRequests, reminderEnabled, unseenPendingRequests, section]);

  // Show unseen pending request count in the browser tab title so it's noticeable from other tabs
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const baseTitle = 'Khuzama Media — Meta Ads Account & Campaign Management';
    if (unseenPendingRequests.length > 0) {
      document.title = `(${unseenPendingRequests.length}) নতুন রিকোয়েস্ট! — Khuzama Media`;
    } else {
      document.title = baseTitle;
    }
    return () => {
      document.title = baseTitle;
    };
  }, [unseenPendingRequests.length]);

  const handleToggleRequestSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      setRequestSoundEnabled(next);
      return next;
    });
  };

  const handleToggleRequestReminder = () => {
    setReminderEnabled((prev) => {
      const next = !prev;
      setRequestReminderEnabled(next);
      return next;
    });
  };

  const handleMarkUnseenAsSeen = () => {
    const ids = unseenPendingRequests.map((r) => r.id);
    if (ids.length > 0) {
      setViewedRequestIds(markRequestsViewed(ids));
    }
    setLiveToast(null);
  };

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const totalBellBadge = unreadNotifications + pendingRequestsCount;

  const totalRemainingBudget = useMemo(
    () => agencyAccounts.reduce((sum, a) => sum + Math.max(0, a.remainingLimit), 0),
    [agencyAccounts]
  );

  const navItems = useMemo(() => {
    const items: NavItem[] = [];
    if (can('viewDashboard')) {
      items.push({ id: 'dashboard', label: 'Overview', icon: LayoutGrid });
    }
    if (can('viewAdAccounts') || can('manageAdAccounts')) {
      items.push({
        id: 'accounts',
        label: 'Ad accounts',
        icon: Layers,
        count: agencyAccounts.length,
      });
      items.push({
        id: 'personal',
        label: 'Personal client',
        icon: UserCheck,
        count: personalAccounts.length > 0 ? personalAccounts.length : undefined,
      });
    }
    if (can('viewCampaigns') || can('manageCampaigns')) {
      items.push({ id: 'campaigns', label: 'Campaigns', icon: BarChart3 });
    }
    if (canRequests) {
      items.push({
        id: 'requests',
        label: 'Requests',
        icon: Inbox,
        count: pendingRequestsCount > 0 ? pendingRequestsCount : undefined,
      });
    }
    if (canProfit) {
      items.push({ id: 'profit', label: 'Profit & rates', icon: TrendingUp });
    }
    if (canEmployeesPayment) {
      items.push({ id: 'employees_payment', label: 'Employees Payment', icon: Calculator });
    }
    if (can('manageClients')) {
      items.push({ id: 'clients', label: 'Clients', icon: Building2 });
    }
    if (can('viewActivityLogs')) {
      items.push({
        id: 'activity',
        label: 'Activity',
        icon: Bell,
        count: unreadNotifications > 0 ? unreadNotifications : undefined,
      });
    }
    if (can('manageUsers')) {
      items.push({ id: 'users', label: 'Users', icon: Users });
    }
    return items;
  }, [
    can,
    canProfit,
    canEmployeesPayment,
    canRequests,
    agencyAccounts.length,
    personalAccounts.length,
    pendingRequestsCount,
    unreadNotifications,
  ]);

  const canAccessSection = (target: AdminSection): boolean => {
    if (!hasAccess) return false;
    if (target === 'dashboard') return can('viewDashboard');
    if (target === 'accounts' || target === 'personal') return can('viewAdAccounts') || can('manageAdAccounts');
    if (target === 'campaigns') return can('viewCampaigns') || can('manageCampaigns');
    if (target === 'employees_payment') return canEmployeesPayment;
    if (target === 'requests') return canRequests;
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

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  if (loading) {
    return (
      <div className="min-h-screen app-canvas flex items-center justify-center p-6">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-blue-200 dark:border-slate-800 border-t-[#1668C4]" />
          <p className="mt-4 text-sm font-medium text-slate-600 dark:text-slate-300">
            Loading Khuzama Media workspace…
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  if (needsEmailVerification) {
    return <EmailVerificationGate />;
  }

  if (!hasAccess) {
    return (
      <div className="min-h-screen app-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-8 text-center surface-card">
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
                Your account <strong className="text-slate-900 dark:text-white">{user.email}</strong> has
                been suspended by the workspace administrator.
              </>
            ) : (
              <>
                Signed in as <strong className="text-slate-900 dark:text-white">{user.email}</strong>.
                Ask your Khuzama Media administrator to create your user account and assign permissions
                in <strong>Users</strong>.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={signOut}
            className="mt-5 rounded-xl bg-slate-900 dark:bg-[#1668C4] px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-[#1256a3]"
          >
            Sign Out &amp; Switch Account
          </button>
        </div>
      </div>
    );
  }

  const isOwnerAccount = user.email?.trim().toLowerCase() === 'hridoy.az789@gmail.com';
  const displayName = isOwnerAccount
    ? 'Al Zobayer Hridoy'
    : teamUser?.displayName?.trim() ||
      user.displayName?.trim() ||
      (user.email ? user.email.split('@')[0] : 'Admin');
  const userEmail = user.email || '';
  const avatarInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'KM';
  const avatarSrc = isOwnerAccount
    ? '/assets/aistudio/image_30990ba0.png'
    : user.photoURL || '/assets/aistudio/image_30990ba0.png';

  const handleNavigate = (next: AdminSection, opts?: { accountId?: string; pageId?: string }) => {
    if (!canAccessSection(next)) return;
    setNavAccountId(opts?.accountId);
    setNavPageId(opts?.pageId);
    setSection(next);
    setMobileMenuOpen(false);
  };

  const activeNavLabel =
    navItems.find((i) => i.id === section)?.label ||
    (section === 'activity' ? 'Activity' : 'Overview');

  const hasAnySection = navItems.length > 0 || can('viewActivityLogs');

  const renderAvatar = (sizeClass: string) =>
    !avatarFailed ? (
      <span
        className={`${sizeClass} relative rounded-full overflow-hidden shrink-0 ring-2 ring-white dark:ring-slate-800 bg-slate-200 dark:bg-slate-700 inline-flex`}
      >
        <img
          src={avatarSrc}
          alt={displayName}
          referrerPolicy="no-referrer"
          onError={() => setAvatarFailed(true)}
          className="h-full w-full object-cover object-[54%_16%] scale-125"
        />
      </span>
    ) : (
      <span
        aria-hidden="true"
        className={`${sizeClass} rounded-full bg-[#1668C4] text-white text-xs font-bold flex items-center justify-center shrink-0`}
      >
        {avatarInitials}
      </span>
    );

  const renderSidebarInner = (isMobile = false) => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6 min-h-0 flex-1 flex flex-col">
        {/* Brand */}
        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <button
            type="button"
            onClick={() => {
              if (navItems.length > 0) handleNavigate(navItems[0].id);
            }}
            className="flex items-center gap-2.5 text-left whitespace-nowrap group min-w-0"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#1b5cd6] to-[#12409a] text-white shadow-xs shrink-0 group-hover:scale-[1.03] transition-transform">
              <svg viewBox="0 0 36 36" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.8">
                <path
                  d="M8 21c0-4 2.8-7.5 6.4-7.5 2.2 0 3.7 1.2 5.1 3.3 1.4-2.1 2.9-3.3 5.1-3.3C28.2 13.5 31 17 31 21c0 2.9-1.8 4.7-4.2 4.7-2 0-3.3-1.1-4.6-2.9L19.5 19l-2.7 3.8c-1.3 1.8-2.6 2.9-4.6 2.9-2.4 0-4.2-1.8-4.2-4.7z"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <span className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-white truncate font-display">
              Khuzama Media
            </span>
          </button>

          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-400"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto space-y-1 pr-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 text-sm transition-all duration-150 ${
                  active
                    ? 'bg-[#E5F0FB] dark:bg-blue-500/15 text-[#0C5CA8] dark:text-blue-300 font-semibold border border-[#C9E0F7] dark:border-blue-500/25'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white font-medium border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-lg shrink-0 transition-colors ${
                      active
                        ? 'bg-[#1668C4] text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`text-xs tabular-nums shrink-0 pr-1 ${
                      active
                        ? 'text-[#0C5CA8] dark:text-blue-300 font-semibold'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.id === 'activity' && item.count > 9 ? '9+' : item.count}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setSettingsOpen(true);
              }}
              className="w-full flex items-center gap-3 rounded-xl px-2.5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 shrink-0">
                <Settings className="h-4 w-4" />
              </span>
              <span className="truncate">Settings</span>
            </button>
          </div>
        </nav>
      </div>

      {/* Bottom Zone: PWA Install + User Profile Card with Name next to Picture */}
      <div className="pt-4 space-y-2.5 shrink-0">
        <SidebarPWAInstallCard onBeforeInstall={clearInstalledShareToken} />

        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            setSettingsOpen(true);
          }}
          title={`${displayName} (${userEmail}) — Open Settings`}
          className="w-full flex items-center gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/45 p-2.5 text-left hover:bg-slate-100/90 dark:hover:bg-slate-800 transition-colors"
        >
          {renderAvatar('h-9 w-9')}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate leading-tight">
              {displayName}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate leading-tight">
              {userEmail}
            </p>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen overflow-x-hidden app-canvas transition-colors">
      <div className="mx-auto flex min-h-screen w-full max-w-[1680px] gap-4 lg:gap-5 p-2.5 sm:p-4">
        {/* Desktop Floating Left Sidebar */}
        <aside className="hidden lg:flex w-[248px] xl:w-[262px] shrink-0 sticky top-4 h-[calc(100vh-2rem)] flex-col rounded-3xl border border-slate-200/75 dark:border-slate-800 bg-white/95 dark:bg-[#111a2e]/95 backdrop-blur-md surface-card overflow-hidden">
          {renderSidebarInner(false)}
        </aside>

        {/* Mobile / Tablet Slide-out Sidebar Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <button
              type="button"
              aria-label="Close menu backdrop"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            />
            <aside className="relative z-10 flex w-[280px] max-w-[85vw] h-full flex-col bg-white dark:bg-[#111a2e] border-r border-slate-200 dark:border-slate-800 shadow-2xl">
              {renderSidebarInner(true)}
            </aside>
          </div>
        )}

        {/* Right Main Column: Floating Top Utility Bar + Content */}
        <div className="flex-1 min-w-0 flex flex-col gap-5">
          {/* Compact Single-Row Floating Top Bar */}
          <header className="sticky top-2.5 sm:top-4 z-30 flex h-14 items-center justify-between gap-3 rounded-2xl border border-slate-200/75 dark:border-slate-800 bg-white/95 dark:bg-[#111a2e]/95 backdrop-blur-md px-3 sm:px-4 surface-card">
            {/* Left: Mobile Menu Button + Breadcrumb */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 shrink-0"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap min-w-0">
                <span className="font-medium text-slate-500 dark:text-slate-400">Workspace</span>
                <span aria-hidden="true">/</span>
                <span className="font-semibold text-slate-900 dark:text-white truncate">
                  {activeNavLabel}
                </span>
              </div>
              <span className="sm:hidden text-sm font-bold text-slate-900 dark:text-white truncate">
                {activeNavLabel}
              </span>
            </div>

            {/* Right: Search + Balance Quick-Link + Theme + Notifications + User Avatar & Name */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative hidden md:block w-52 xl:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search accounts, pages…"
                  className="w-full rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/80 pl-8 pr-3 py-1.5 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:border-[#1668C4] dark:focus:border-blue-400 focus:outline-none transition-colors"
                />
              </div>

              {(can('viewAdAccounts') || can('manageAdAccounts')) && (
                <button
                  type="button"
                  onClick={() => handleNavigate('accounts')}
                  title="Remaining spending limit across agency ad accounts"
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/90 dark:bg-slate-800/70 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-blue-300 dark:hover:border-blue-600 transition-colors tabular-nums whitespace-nowrap"
                >
                  <CreditCard className="h-3.5 w-3.5 text-[#1668C4] dark:text-blue-400" />
                  <span className="font-mono">{formatCurrency(totalRemainingBudget)}</span>
                </button>
              )}

              <ThemeToggleButton />

              {(can('viewActivityLogs') || canRequests) && (
                <button
                  type="button"
                  onClick={() =>
                    handleNavigate(
                      pendingRequestsCount > 0 && canRequests
                        ? 'requests'
                        : can('viewActivityLogs')
                          ? 'activity'
                          : 'requests'
                    )
                  }
                  title={
                    pendingRequestsCount > 0
                      ? `${pendingRequestsCount} pending client request(s) · ${unreadNotifications} unread alerts`
                      : 'Notifications & Activity Log'
                  }
                  aria-label="Notifications and Client Requests"
                  className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                    section === 'activity' || section === 'requests'
                      ? 'border-[#1668C4] dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-[#0C5CA8] dark:text-blue-400'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  <Bell className="h-4 w-4" />
                  {totalBellBadge > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white tabular-nums">
                      {totalBellBadge > 9 ? '9+' : totalBellBadge}
                    </span>
                  )}
                </button>
              )}

              {/* User Avatar + Name right next to picture */}
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="User profile and settings"
                title={`${displayName} — Open profile & settings`}
                className="flex items-center gap-2 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 py-1 pl-1.5 pr-2.5 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors max-w-[190px]"
              >
                {renderAvatar('h-7 w-7')}
                <span className="hidden sm:inline text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {displayName}
                </span>
              </button>
            </div>
          </header>

          {/* Main Workspace Canvas */}
          <main className="w-full flex-1 pb-8 px-0.5 sm:px-2 lg:px-3">
            {/* Mobile quick search */}
            <div className="mb-4 md:hidden">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search accounts, pages, users…"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2e] pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#1668C4] focus:outline-none surface-card"
                />
              </div>
            </div>

            {/* Prominent App Install Banner (auto-hides once installed) */}
            <PWAInstallBanner
              scopeKey="workspace"
              className="mb-5"
              title="Khuzama Media অ্যাপ আপনার ফোন বা পিসিতে ইনস্টল করুন!"
              subtitle={
                isOwnerAccount || can('manageUsers')
                  ? 'টিম ইউজাররা ইনস্টল করলে তাদের পারমিশন অনুযায়ী ড্যাশবোর্ড, অ্যাড অ্যাকাউন্ট বা ক্যাম্পেইন রিপোর্ট দেখতে পারবেন।'
                  : navItems.length > 0
                    ? `আপনার পারমিশন অনুযায়ী অ্যাক্সেস: ${navItems.map((item) => item.label).join(', ')}`
                    : 'লগইন করা ইউজার তার পারমিশন অনুযায়ী অনুমোদিত সেকশনগুলোই দেখতে পারবেন।'
              }
              scopeNote={
                navItems.length > 0 && !isOwnerAccount && !can('manageUsers')
                  ? `ইনস্টল করার পর আপনার অ্যাকাউন্টে শুধু অনুমোদিত সেকশনগুলোই (${navItems.map((item) => item.label).join(', ')}) দেখা যাবে।`
                  : 'ইনস্টল করার পর প্রত্যেক ইউজার শুধু তার অনুমোদিত পারমিশন অনুযায়ী ড্যাশবোর্ড, অ্যাড অ্যাকাউন্ট বা ক্যাম্পেইন রিপোর্টই দেখতে পারবেন।'
              }
              onBeforeInstall={clearInstalledShareToken}
            />

            {!hasAnySection ? (
              <div className="mx-auto max-w-lg rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111a2e] p-8 text-center surface-card">
                <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" />
                <h2 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
                  No Permissions Assigned Yet
                </h2>
                <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                  Your account ({user.email}) is active, but no workspace modules are enabled yet. Ask an
                  administrator to grant permissions for your role.
                </p>
              </div>
            ) : (
              <>
                {section === 'dashboard' && canAccessSection('dashboard') && (
                  <AdminDashboard
                    accounts={agencyAccounts}
                    allAccounts={accounts}
                    campaigns={visibleCampaigns}
                    clients={clients}
                    pages={visiblePages}
                    history={history}
                    pricing={pricing}
                    dollarPurchases={dollarPurchases}
                    clientRequests={visibleClientRequests}
                    searchQuery={searchQuery}
                    onNavigate={handleNavigate}
                  />
                )}

                {section === 'accounts' && canAccessSection('accounts') && (
                  <AdAccountsView
                    accounts={agencyAccounts}
                    allAccounts={accounts}
                    clients={clients}
                    history={history}
                    sharedLinks={sharedLinks}
                    pricing={pricing}
                    searchQuery={searchQuery}
                    initialAccountId={navAccountId}
                  />
                )}

                {section === 'personal' && canAccessSection('personal') && (
                  <PersonalClientsView
                    accounts={personalAccounts}
                    allAccounts={accounts}
                    sharedLinks={sharedLinks}
                    searchQuery={searchQuery}
                  />
                )}

                {section === 'campaigns' && canAccessSection('campaigns') && (
                  <AdCampaignsView
                    accounts={agencyAccounts}
                    allAccounts={accounts}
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

                {section === 'employees_payment' && canAccessSection('employees_payment') && (
                  <EmployeesPaymentView
                    pages={visiblePages}
                    campaigns={visibleCampaigns}
                    excludedPageIds={employeesPaymentExcludedIds}
                    searchQuery={searchQuery}
                  />
                )}

                {section === 'requests' && canAccessSection('requests') && (
                  <ClientRequestsView
                    requests={visibleClientRequests}
                    searchQuery={searchQuery}
                    soundEnabled={soundEnabled}
                    onToggleSound={handleToggleRequestSound}
                    reminderEnabled={reminderEnabled}
                    onToggleReminder={handleToggleRequestReminder}
                    notifPermission={notifPermission}
                    onNotifPermissionChange={setNotifPermission}
                    onNavigate={handleNavigate}
                  />
                )}

                {section === 'profit' && canAccessSection('profit') && (
                  <ProfitRatesView
                    accounts={agencyAccounts}
                    campaigns={visibleCampaigns}
                    pages={visiblePages}
                    clients={clients}
                    dollarPurchases={dollarPurchases}
                    searchQuery={searchQuery}
                  />
                )}

                {section === 'clients' && canAccessSection('clients') && (
                  <ClientsView
                    clients={clients}
                    accounts={agencyAccounts}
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
        </div>
      </div>

      {/* Live Incoming / 5-Min Reminder Client Request Toast Popup */}
      {liveToast && (
        <div
          role="status"
          aria-live="assertive"
          className={`fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:top-20 sm:bottom-auto z-50 sm:w-96 rounded-2xl border bg-white dark:bg-[#0f1c33] p-4 shadow-2xl ${
            liveToast.isReminder
              ? 'border-amber-400/70 dark:border-amber-400/50'
              : 'border-[#1668C4]/40 dark:border-sky-400/40'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                liveToast.isReminder
                  ? 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : liveToast.req.requestType === 'topup_request'
                    ? 'bg-[#E6F1FC] dark:bg-sky-500/20 text-[#1668C4] dark:text-sky-300'
                    : 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
              }`}
            >
              {liveToast.req.requestType === 'topup_request' ? (
                <Wallet className="h-5 w-5" />
              ) : (
                <Megaphone className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <p
                  className={`text-xs font-bold uppercase tracking-wider ${
                    liveToast.isReminder
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-[#1668C4] dark:text-sky-300'
                  }`}
                >
                  {liveToast.isReminder
                    ? `রিমাইন্ডার (${liveToast.unseenCount}টি দেখা হয়নি)`
                    : liveToast.req.requestType === 'topup_request'
                      ? 'নতুন Top-Up Request!'
                      : 'নতুন Campaign Request!'}
                </p>
                <button
                  type="button"
                  onClick={() => setLiveToast(null)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  aria-label="Dismiss notification"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white truncate">
                {liveToast.req.targetName}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {typeof liveToast.req.requestedAmount === 'number'
                  ? `${liveToast.req.amountCurrency === 'USD' ? '$' : '৳'}${liveToast.req.requestedAmount.toLocaleString()} · `
                  : ''}
                {liveToast.req.note ||
                  (liveToast.req.hasPaymentProof
                    ? 'পেমেন্ট প্রুফ স্ক্রিনশট পাঠানো হয়েছে।'
                    : 'বিস্তারিত দেখতে ক্লিক করুন।')}
              </p>
              {reminderEnabled && (
                <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-400">
                  না দেখা পর্যন্ত প্রতি ৫ মিনিট পর পর নোটিফিকেশন বাজবে
                </p>
              )}
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLiveToast(null);
                    handleNavigate('requests');
                  }}
                  className="rounded-lg bg-[#1668C4] hover:bg-[#1256a3] px-3 py-1.5 text-xs font-bold text-white transition-colors cursor-pointer"
                >
                  Open Request
                </button>
                <button
                  type="button"
                  onClick={handleMarkUnseenAsSeen}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer"
                >
                  Mark Seen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  const [resolvedShare] = useState<{ token: string; restoredFromInstall: boolean }>(() => {
    if (typeof window === 'undefined') return { token: '', restoredFromInstall: false };
    const params = new URLSearchParams(window.location.search);
    const urlShare = params.get('share')?.trim() || '';
    if (urlShare) {
      return { token: urlShare, restoredFromInstall: false };
    }
    const forceStaff = params.get('mode') === 'staff';
    if (!forceStaff && isStandaloneMode()) {
      const saved = getInstalledShareToken();
      if (saved?.token) {
        return { token: saved.token, restoredFromInstall: true };
      }
    }
    return { token: '', restoredFromInstall: false };
  });

  const [exitToStaff, setExitToStaff] = useState(false);

  const activeShareToken = exitToStaff ? '' : resolvedShare.token;

  const handleExitRestoredShare = () => {
    clearInstalledShareToken();
    setExitToStaff(true);
  };

  return (
    <ErrorBoundary>
      <ThemeProvider>
        {activeShareToken ? (
          <ClientSharePortal
            token={activeShareToken}
            restoredFromInstall={resolvedShare.restoredFromInstall}
            onSwitchToStaffLogin={
              resolvedShare.restoredFromInstall ? handleExitRestoredShare : undefined
            }
          />
        ) : (
          <AuthProvider>
            <AdminWorkspace />
          </AuthProvider>
        )}
      </ThemeProvider>
    </ErrorBoundary>
  );
}
