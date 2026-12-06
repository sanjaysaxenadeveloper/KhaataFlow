import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  BookOpen,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { ApprovalsPanel, type ApprovalDto } from './components/ApprovalsPanel.tsx';
import { AuthPage } from './components/AuthPage.tsx';
import { CoachmarksTour, type TourStep } from './components/CoachmarksTour.tsx';
import { DashboardPanel } from './components/DashboardPanel.tsx';
import {
  EodAndLabPanel,
  type CatalogSkuDto,
  type EodDto,
} from './components/EodAndLabPanel.tsx';
import { FloatingVoiceBar, type VoiceUiAction } from './components/FloatingVoiceBar.tsx';
import {
  LedgerPanel,
  type ExternalExportRequest,
  type RetailerSummaryDto,
} from './components/LedgerPanel.tsx';
import {
  NotificationBell,
  NotificationCenter,
  type AppAlert,
  type AppAlertKind,
  type NotificationItem,
  type NotificationTargetTab,
} from './components/NotificationCenter.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls.tsx';
import { TracePanel, type TraceEventDto } from './components/TracePanel.tsx';
import {
  auth,
  clearGmailAccessToken,
  fetchUserShopAccount,
  updateUserPreferredLanguage,
  type UserShopAccount,
} from './lib/firebase.ts';
import { formatInrClient } from './lib/format.ts';
import type { Lang } from './lib/i18n.ts';

type MainTab = 'dashboard' | 'ledger' | 'approvals' | 'details';
type DetailsSubTab = 'trace' | 'eod';

interface BootstrapState {
  demoNotice: string;
  homeGstState: string;
  catalog: CatalogSkuDto[];
  retailers: RetailerSummaryDto[];
  supervisorAuth: {
    mode: 'env_secret' | 'claimed' | 'needs_setup';
    requiresSetup: boolean;
  };
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'dashboard-summary',
    targetSelector: '[data-tour="dashboard-summary"]',
    requiredTab: 'dashboard',
    titleEn: "Today's Summary at a Glance",
    titleHi: 'Aaj ka Poora Hisaab',
    bodyEn:
      'Track today’s total sales, UPI payments received, damage credit notes, and total pending dues right when you sign in.',
    bodyHi:
      'Login karte hi aaj ki bikri, UPI vasooli, damage credit note aur kul baaki ek nazar mein dekhein.',
  },
  {
    id: 'nav-khaata',
    targetSelector: '[data-tour="nav-khaata"]',
    requiredTab: 'dashboard',
    titleEn: 'Open Khaata & Manage Retailers',
    titleHi: 'Khaata aur Dukaandar Manage Karein',
    bodyEn:
      'Open Khaata to add, edit, or remove retailers, generate UPI payment links, and inspect every append-only entry.',
    bodyHi:
      'Khaata kholkar naya dukaandar jodein, update ya remove karein, aur UPI payment link bhejein.',
  },
  {
    id: 'export-invoice',
    targetSelector: '[data-tour="export-invoice"]',
    requiredTab: 'ledger',
    titleEn: 'Export GST Invoices & Statements',
    titleHi: 'GST Bill aur Statement Export Karein',
    bodyEn:
      'Download GST tax invoices or full Khaata statements as CSV, printable HTML bill, or Print / Save PDF anytime.',
    bodyHi:
      'Kisi bhi dukaandar ka GST bill ya poora Khaata CSV, HTML bill, ya PDF print karke turant download karein.',
  },
  {
    id: 'voice-bar',
    targetSelector: '[data-tour="voice-bar"]',
    requiredTab: 'ledger',
    titleEn: 'Voice & Hinglish Bar on Every Page',
    titleHi: 'Har Page par Voice Button',
    bodyEn:
      'Tap the gray Speak button from any page to log deliveries, damage claims, or balance checks hands-free — or tap the keyboard to type.',
    bodyHi:
      'Kisi bhi page se niche gray Bolein button dabakar delivery, damage ya baaki bolkar record karein.',
  },
  {
    id: 'notification-bell',
    targetSelector: '[data-tour="notification-bell"]',
    requiredTab: 'dashboard',
    titleEn: 'Credit Limit & Alert Notifications',
    titleHi: 'Credit Limit aur Zaroori Alerts',
    bodyEn:
      'Tap the bell icon anytime to view alerts whenever a retailer nears, touches, or exceeds their credit limit.',
    bodyHi:
      'Ghanti (Bell) icon dabakar kabhi bhi dekhein jab kisi dukaandar ki credit limit touch ya paar ho.',
  },
  {
    id: 'tour-trigger',
    targetSelector: '[data-tour="tour-trigger"]',
    requiredTab: 'dashboard',
    titleEn: 'Replay This Guide Anytime',
    titleHi: 'Guide Dobara Kabhi Bhi Dekhein',
    bodyEn:
      'Tap this Tour icon in the top bar whenever you want to walk through these steps again.',
    bodyHi:
      'Upar diye gaye Tour icon ko kabhi bhi dabakar yeh guide dobara dekh sakte hain.',
  },
];

function getTourStorageKey(uid: string): string {
  return `khaataflow_tour_seen_${uid}`;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [account, setAccount] = useState<UserShopAccount | null>(null);
  const [loadingAccount, setLoadingAccount] = useState(false);

  const [tab, setTab] = useState<MainTab>('dashboard');
  const [selectedRetailerId, setSelectedRetailerId] = useState<string | null>(null);
  const [openAddRetailerTrigger, setOpenAddRetailerTrigger] = useState(0);
  const [voiceExportRequest, setVoiceExportRequest] = useState<ExternalExportRequest | null>(null);
  const [detailsSubTab, setDetailsSubTab] = useState<DetailsSubTab>('trace');
  const [lang, setLang] = useState<Lang>('en');

  // Supervisor Bearer token held strictly in React memory (never localStorage)
  const [supervisorToken, setSupervisorToken] = useState<string | null>(null);
  const [supervisorActor, setSupervisorActor] = useState<string | null>(null);

  const [state, setState] = useState<BootstrapState | null>(null);
  const [traceEvents, setTraceEvents] = useState<TraceEventDto[]>([]);
  const [approvals, setApprovals] = useState<ApprovalDto[]>([]);
  const [eod, setEod] = useState<EodDto | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [resetting, setResetting] = useState(false);

  // In-app alert notifications & persistent bell inbox
  const [alerts, setAlerts] = useState<AppAlert[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const alertTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const welcomedUidRef = useRef<string | null>(null);
  const lastPendingCountRef = useRef<number | null>(null);
  const creditAlertStateRef = useRef<Map<string, string>>(new Map());
  const creditBreachApprovalIdsRef = useRef<Set<string>>(new Set());

  // Guided coachmarks tour
  const [tourOpen, setTourOpen] = useState(false);

  const dismissAlert = useCallback((id: string) => {
    const timer = alertTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      alertTimersRef.current.delete(id);
    }
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const pushAlert = useCallback(
    (
      kind: AppAlertKind,
      title: string,
      message?: string,
      options?: {
        retailerId?: string;
        actionTab?: NotificationTargetTab;
        actionLabel?: string;
      },
    ) => {
      const id = `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const entry: AppAlert = {
        id,
        kind,
        title,
        message,
        retailerId: options?.retailerId,
        actionTab: options?.actionTab,
        actionLabel: options?.actionLabel,
      };
      setAlerts((prev) => [...prev.slice(-2), entry]);
      setNotifications((prev) => [
        { ...entry, createdAt: new Date().toISOString(), read: false },
        ...prev.slice(0, 39),
      ]);
      const timer = setTimeout(() => {
        alertTimersRef.current.delete(id);
        setAlerts((prev) => prev.filter((a) => a.id !== id));
      }, 6000);
      alertTimersRef.current.set(id, timer);
    },
    [],
  );

  const handleMarkNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const handleMarkAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
  }, []);

  const handleClearAllNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const handleSelectNotification = useCallback((item: AppAlert) => {
    if (item.retailerId) {
      setSelectedRetailerId(item.retailerId);
      setTab(item.actionTab ?? 'ledger');
    } else if (item.actionTab) {
      setTab(item.actionTab);
    }
  }, []);

  useEffect(() => {
    const timers = alertTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      if (!user) {
        setAccount(null);
        setLoadingAccount(false);
        setAuthReady(true);
        return;
      }

      setLoadingAccount(true);
      try {
        const profile = await fetchUserShopAccount(user.uid);
        if (!active) return;
        setAccount(profile);
        if (profile?.language) {
          setLang(profile.language);
        }
      } catch {
        if (active) {
          setAccount(null);
          pushAlert(
            'error',
            'Could not load shop profile',
            'Please check your connection and refresh to retry.',
          );
        }
      } finally {
        if (active) {
          setLoadingAccount(false);
          setAuthReady(true);
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const fetchAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [sRes, tRes, aRes, eRes] = await Promise.all([
        fetch('/api/state'),
        fetch('/api/trace'),
        fetch('/api/approvals'),
        fetch('/api/eod'),
      ]);
      if (sRes.ok) setState((await sRes.json()) as BootstrapState);
      if (tRes.ok) {
        const td = (await tRes.json()) as { events: TraceEventDto[] };
        setTraceEvents(td.events ?? []);
      }
      if (aRes.ok) {
        const ad = (await aRes.json()) as { approvals: ApprovalDto[] };
        setApprovals(ad.approvals ?? []);
      }
      if (eRes.ok) {
        setEod((await eRes.json()) as EodDto);
      }
      setRefreshTick((n) => n + 1);
    } catch {
      // Offline mode handled by OfflineIndicator
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (authReady && firebaseUser && account) {
      void fetchAll();
    }
  }, [authReady, firebaseUser, account, fetchAll]);

  // Welcome alert & first-time login coachmarks trigger
  useEffect(() => {
    if (!authReady || !firebaseUser || !account) return;
    if (welcomedUidRef.current === firebaseUser.uid) return;
    welcomedUidRef.current = firebaseUser.uid;

    pushAlert(
      'info',
      account.language === 'hi'
        ? `Namaste, ${account.ownerName}!`
        : `Welcome, ${account.ownerName}!`,
      account.language === 'hi'
        ? `${account.shopName} ka Aaj ka Hisaab taiyaar hai.`
        : `${account.shopName} is ready. Tap Speak below or open Khaata to manage bills.`,
    );

    try {
      const seen = window.localStorage.getItem(getTourStorageKey(firebaseUser.uid));
      if (!seen) {
        const timer = setTimeout(() => setTourOpen(true), 450);
        return () => clearTimeout(timer);
      }
    } catch {
      // Ignore storage access errors in strict sandboxes
    }
  }, [authReady, firebaseUser, account, pushAlert]);

  // Pending approvals in-app warning notification
  useEffect(() => {
    if (!authReady || !firebaseUser || !account) return;
    const pendingCount = approvals.filter((a) => a.status === 'PENDING').length;
    const prev = lastPendingCountRef.current;
    lastPendingCountRef.current = pendingCount;
    if (pendingCount > 0 && (prev === null || pendingCount > prev)) {
      pushAlert(
        'warning',
        lang === 'hi'
          ? `${pendingCount} Manzoori Baaki Hai`
          : `${pendingCount} Pending Approval${pendingCount > 1 ? 's' : ''}`,
        lang === 'hi'
          ? 'Credit limit ya damage claim check karne ke liye Approvals tab kholein.'
          : 'Open the Approvals tab to review credit limit or damage claims.',
        {
          actionTab: 'approvals',
          actionLabel: lang === 'hi' ? 'Approvals Kholein' : 'Open Approvals',
        },
      );
    }
  }, [approvals, authReady, firebaseUser, account, lang, pushAlert]);

  // Retailer credit-limit watcher: alerts whenever a retailer touches, nears (>=90%), or exceeds their limit
  useEffect(() => {
    if (!authReady || !firebaseUser || !account || !state) return;

    const activeIds = new Set<string>();
    for (const r of state.retailers) {
      activeIds.add(r.retailerId);
      if (r.creditLimitPaise <= 0) {
        creditAlertStateRef.current.delete(r.retailerId);
        continue;
      }

      const ratio = r.balancePaise / r.creditLimitPaise;
      const pct = Math.round(ratio * 100);

      if (r.balancePaise > r.creditLimitPaise) {
        const sig = `exceeded:${r.balancePaise}:${r.creditLimitPaise}`;
        if (creditAlertStateRef.current.get(r.retailerId) !== sig) {
          creditAlertStateRef.current.set(r.retailerId, sig);
          pushAlert(
            'error',
            lang === 'hi'
              ? `Credit Limit Paar: ${r.name}`
              : `Credit Limit Exceeded: ${r.name}`,
            lang === 'hi'
              ? `Baaki ${formatInrClient(r.balancePaise)} / Limit ${formatInrClient(r.creditLimitPaise)} (${pct}%). Payment link bhejein ya limit badhayein.`
              : `Balance ${formatInrClient(r.balancePaise)} / Limit ${formatInrClient(r.creditLimitPaise)} (${pct}% used).`,
            {
              retailerId: r.retailerId,
              actionTab: 'ledger',
              actionLabel: lang === 'hi' ? 'Khaata Kholein' : 'View Khaata',
            },
          );
        }
      } else if (r.balancePaise === r.creditLimitPaise) {
        const sig = `reached:${r.balancePaise}:${r.creditLimitPaise}`;
        if (creditAlertStateRef.current.get(r.retailerId) !== sig) {
          creditAlertStateRef.current.set(r.retailerId, sig);
          pushAlert(
            'warning',
            lang === 'hi'
              ? `Credit Limit Touch Ho Gayi: ${r.name}`
              : `Credit Limit Reached: ${r.name}`,
            lang === 'hi'
              ? `Baaki ${formatInrClient(r.balancePaise)} poori limit (${formatInrClient(r.creditLimitPaise)}) tak pahunch gayi hai.`
              : `Balance ${formatInrClient(r.balancePaise)} has reached 100% of their ${formatInrClient(r.creditLimitPaise)} credit limit.`,
            {
              retailerId: r.retailerId,
              actionTab: 'ledger',
              actionLabel: lang === 'hi' ? 'Khaata Kholein' : 'View Khaata',
            },
          );
        }
      } else if (ratio >= 0.9) {
        const sig = `near:${r.balancePaise}:${r.creditLimitPaise}`;
        if (creditAlertStateRef.current.get(r.retailerId) !== sig) {
          creditAlertStateRef.current.set(r.retailerId, sig);
          const remaining = r.creditLimitPaise - r.balancePaise;
          pushAlert(
            'warning',
            lang === 'hi'
              ? `Credit Limit ke Kareeb: ${r.name}`
              : `Near Credit Limit: ${r.name}`,
            lang === 'hi'
              ? `Baaki ${formatInrClient(r.balancePaise)} / ${formatInrClient(r.creditLimitPaise)} (${pct}%). Sirf ${formatInrClient(remaining)} baaki hai.`
              : `Balance ${formatInrClient(r.balancePaise)} of ${formatInrClient(r.creditLimitPaise)} (${pct}%). Only ${formatInrClient(remaining)} headroom left.`,
            {
              retailerId: r.retailerId,
              actionTab: 'ledger',
              actionLabel: lang === 'hi' ? 'Khaata Kholein' : 'View Khaata',
            },
          );
        }
      } else {
        creditAlertStateRef.current.delete(r.retailerId);
      }
    }

    for (const key of Array.from(creditAlertStateRef.current.keys())) {
      if (!activeIds.has(key)) {
        creditAlertStateRef.current.delete(key);
      }
    }

    // Also alert when a new delivery touches/crosses a retailer's credit limit and escalates to supervisor approval
    for (const a of approvals) {
      if (a.kind === 'CREDIT_BREACH' && a.status === 'PENDING') {
        if (!creditBreachApprovalIdsRef.current.has(a.approvalId)) {
          creditBreachApprovalIdsRef.current.add(a.approvalId);
          pushAlert(
            'error',
            lang === 'hi'
              ? `Credit Limit Touch: ${a.retailerName}`
              : `Credit Limit Hit: ${a.retailerName}`,
            lang === 'hi'
              ? `${formatInrClient(a.amountPaise)} ka order credit limit se zyada hai — supervisor manzoori zaroori hai.`
              : `Order of ${formatInrClient(a.amountPaise)} exceeds credit limit and needs supervisor approval.`,
            {
              actionTab: 'approvals',
              actionLabel: lang === 'hi' ? 'Manzoori Dekhein' : 'Review Approval',
            },
          );
        }
      }
    }
  }, [state, approvals, authReady, firebaseUser, account, lang, pushAlert]);

  const handleFinishTour = useCallback(() => {
    setTourOpen(false);
    if (firebaseUser) {
      try {
        window.localStorage.setItem(getTourStorageKey(firebaseUser.uid), '1');
      } catch {
        // Ignore storage errors
      }
    }
  }, [firebaseUser]);

  const handleStartTour = useCallback(() => {
    setTab('dashboard');
    setTourOpen(true);
  }, []);

  const handleToggleLang = () => {
    const next: Lang = lang === 'en' ? 'hi' : 'en';
    setLang(next);
    if (firebaseUser && account) {
      void updateUserPreferredLanguage(firebaseUser.uid, next).catch(() => {
        // Non-fatal preference sync error
      });
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await fetch('/api/reset', { method: 'POST' });
      creditAlertStateRef.current.clear();
      creditBreachApprovalIdsRef.current.clear();
      await fetchAll();
      pushAlert(
        'info',
        lang === 'hi' ? 'Demo Data Reset Ho Gaya' : 'Demo State Reset',
        lang === 'hi'
          ? 'Sabhi dukaandaron ka demo khaata shuru se set ho gaya.'
          : 'Sample retailers, invoices, and ledger entries have been restored.',
      );
    } finally {
      setResetting(false);
    }
  };

  const handleSupervisorLogout = async () => {
    if (supervisorToken) {
      await fetch('/api/supervisor/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${supervisorToken}` },
      });
    }
    setSupervisorToken(null);
    setSupervisorActor(null);
  };

  const handleAppLogout = async () => {
    await handleSupervisorLogout();
    clearGmailAccessToken();
    await signOut(auth);
    welcomedUidRef.current = null;
    lastPendingCountRef.current = null;
    creditAlertStateRef.current.clear();
    creditBreachApprovalIdsRef.current.clear();
    setNotifications([]);
    setTourOpen(false);
    setAccount(null);
    setTab('dashboard');
  };

  const handleVoiceUiAction = useCallback((action: VoiceUiAction) => {
    if (action.type === 'SELECT_RETAILER') {
      setSelectedRetailerId(action.retailerId);
      setTab('ledger');
    } else if (action.type === 'OPEN_INVOICE_EXPORT') {
      setSelectedRetailerId(action.retailerId);
      setTab('ledger');
      setVoiceExportRequest({
        nonce: Date.now(),
        retailerId: action.retailerId,
        invoiceNo: action.invoiceNo,
        mode: action.mode,
        recipientEmail: action.recipientEmail,
      });
    }
  }, []);

  if (!authReady || loadingAccount) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-slate-700">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#1D4ED8]" />
          <span>Loading KhaataFlow...</span>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !account) {
    return (
      <AuthPage
        lang={lang}
        onChangeLang={setLang}
        signedInUser={firebaseUser}
        onAccountReady={(readyAccount) => {
          setAccount(readyAccount);
          setLang(readyAccount.language);
        }}
      />
    );
  }

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'PENDING').length;

  const navItems: Array<{
    key: MainTab;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badgeCount?: number;
  }> = [
    {
      key: 'dashboard',
      label: lang === 'hi' ? 'Aaj' : 'Today',
      Icon: LayoutDashboard,
    },
    { key: 'ledger', label: lang === 'hi' ? 'Khaata' : 'Khaata', Icon: BookOpen },
    {
      key: 'approvals',
      label: lang === 'hi' ? 'Manzoori' : 'Approvals',
      Icon: ShieldCheck,
      badgeCount: pendingApprovalsCount,
    },
    {
      key: 'details',
      label: lang === 'hi' ? 'Details' : 'Details',
      Icon: SlidersHorizontal,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Clean 3-Zone Top Bar: Brand | 4 Single-Line Tabs | Account Logout & Language */}
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => setTab('dashboard')}
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          KhaataFlow
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map(({ key, label, badgeCount }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                data-tour={key === 'ledger' ? 'nav-khaata' : undefined}
                onClick={() => setTab(key)}
                className={`relative py-4 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'text-slate-900 font-semibold' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>{label}</span>
                {typeof badgeCount === 'number' && badgeCount > 0 && (
                  <span className="ml-1.5 font-mono text-xs text-amber-700 tabular-nums">
                    ({badgeCount})
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#1D4ED8]" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <NotificationBell
            lang={lang}
            notifications={notifications}
            onMarkRead={handleMarkNotificationRead}
            onMarkAllRead={handleMarkAllNotificationsRead}
            onClearAll={handleClearAllNotifications}
            onSelectNotification={handleSelectNotification}
          />
          <button
            type="button"
            data-tour="tour-trigger"
            onClick={handleStartTour}
            aria-label={lang === 'hi' ? 'App guide dekhein' : 'Start guided tour'}
            title={lang === 'hi' ? 'App Guide / Tour' : 'App Guide / Tour'}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HelpCircle className="w-4 h-4 text-[#1D4ED8]" />
            <span className="hidden sm:inline">{lang === 'hi' ? 'Tour' : 'Tour'}</span>
          </button>
          <button
            type="button"
            onClick={handleToggleLang}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {lang === 'en' ? 'Hinglish' : 'English'}
          </button>
          <button
            type="button"
            onClick={() => void handleAppLogout()}
            aria-label="Log out"
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{lang === 'hi' ? 'Logout' : 'Log Out'}</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 lg:px-8 py-6 pb-36 md:pb-28">
        {tab === 'dashboard' && (
          <DashboardPanel
            lang={lang}
            eod={eod}
            shopName={account.shopName}
            ownerName={account.ownerName}
            homeGstState={state?.homeGstState ?? '27'}
            refreshing={refreshing}
            onRefresh={() => void fetchAll()}
            onOpenRetailer={(retailerId) => {
              setSelectedRetailerId(retailerId);
              setTab('ledger');
            }}
            onOpenApprovals={() => setTab('approvals')}
            onOpenKhaata={() => setTab('ledger')}
            onAddRetailer={() => {
              setTab('ledger');
              setOpenAddRetailerTrigger((n) => n + 1);
            }}
          />
        )}

        {tab === 'ledger' && (
          <LedgerPanel
            lang={lang}
            retailers={state?.retailers ?? []}
            homeGstState={state?.homeGstState ?? '27'}
            seller={{
              shopName: account.shopName,
              ownerName: account.ownerName,
              stateCode: account.stateCode,
              email: account.email,
              phone: account.phone,
            }}
            refreshTick={refreshTick}
            initialRetailerId={selectedRetailerId}
            openAddTrigger={openAddRetailerTrigger}
            externalExportRequest={voiceExportRequest}
            onMutated={() => void fetchAll()}
            onNotify={pushAlert}
          />
        )}

        {tab === 'approvals' && (
          <ApprovalsPanel
            lang={lang}
            approvals={approvals}
            supervisorAuthMode={state?.supervisorAuth.mode ?? 'needs_setup'}
            supervisorToken={supervisorToken}
            supervisorActor={supervisorActor}
            onAuthenticated={(token, actor) => {
              setSupervisorToken(token);
              setSupervisorActor(actor);
            }}
            onLogout={() => void handleSupervisorLogout()}
            onMutated={() => void fetchAll()}
          />
        )}

        {tab === 'details' && (
          <div className="space-y-6">
            {/* Signed-in Account Summary Strip */}
            <section className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">
                  <span>{account.ownerName}</span>
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  <span>{account.email}</span>
                  {account.phone && (
                    <>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono">{account.phone}</span>
                    </>
                  )}
                </div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {account.shopName} · GST State {account.stateCode}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleAppLogout()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Account se Logout' : 'Sign Out'}</span>
              </button>
            </section>

            {/* Sub-tab switcher for technical views (Trace vs EOD / Noise Lab / Catalog) + Reset */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDetailsSubTab('trace')}
                  className={`min-h-[38px] px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    detailsSubTab === 'trace'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Agent Trace ({traceEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDetailsSubTab('eod')}
                  className={`min-h-[38px] px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    detailsSubTab === 'eod'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  EOD, Noise Lab &amp; Catalog
                </button>
              </div>

              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleResetDemo()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
                <span>{lang === 'hi' ? 'Demo Reset Karein' : 'Reset Demo State'}</span>
              </button>
            </div>

            {detailsSubTab === 'trace' ? (
              <TracePanel events={traceEvents} lang={lang} />
            ) : (
              <EodAndLabPanel
                lang={lang}
                eod={eod}
                catalog={state?.catalog ?? []}
              />
            )}
          </div>
        )}
      </main>

      {/* Always-available Voice Support on every page with clear gray background */}
      <FloatingVoiceBar
        lang={lang}
        onDataMutated={() => void fetchAll()}
        onNotify={pushAlert}
        onVoiceUiAction={handleVoiceUiAction}
      />

      {/* Quiet Honest Demo Notice Footer (Desktop) */}
      <footer className="hidden md:block py-3 px-8 border-t border-slate-200 bg-white text-center text-xs text-slate-500">
        DEMO DATA · Seed wholesale prices, pack tables, and GST rates are for prototype demonstration.
      </footer>

      {/* Mobile Bottom Tab Navigation (4 clean tabs, height = 64px <= 15% sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-4 h-16 items-center">
          {navItems.map(({ key, label, Icon, badgeCount }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                data-tour={key === 'ledger' ? 'nav-khaata' : undefined}
                onClick={() => setTab(key)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#1D4ED8]' : 'text-slate-600'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {typeof badgeCount === 'number' && badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 px-1 rounded bg-amber-600 text-[10px] font-mono text-white">
                      {badgeCount}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-[76px]">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* In-App Alert Notifications */}
      <NotificationCenter
        alerts={alerts}
        onDismiss={dismissAlert}
        onSelectNotification={handleSelectNotification}
      />

      {/* First-Time Login & Replayable Guided Coachmarks Tour */}
      <CoachmarksTour
        open={tourOpen}
        lang={lang}
        steps={TOUR_STEPS}
        onSwitchTab={setTab}
        onFinish={handleFinishTour}
      />

      <OfflineIndicator />
    </div>
  );
}
