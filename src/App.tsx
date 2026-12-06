import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Mic,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { ApprovalsPanel, type ApprovalDto } from './components/ApprovalsPanel.tsx';
import {
  EodAndLabPanel,
  type CatalogSkuDto,
  type EodDto,
} from './components/EodAndLabPanel.tsx';
import { LedgerPanel, type RetailerSummaryDto } from './components/LedgerPanel.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls.tsx';
import { TracePanel, type TraceEventDto } from './components/TracePanel.tsx';
import { VoiceConsole } from './components/VoiceConsole.tsx';
import { t, type Lang } from './lib/i18n.ts';

type TabKey = 'voice' | 'trace' | 'approvals' | 'ledger' | 'eod';
type RoleMode = 'agent' | 'supervisor';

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

export default function App() {
  const [tab, setTab] = useState<TabKey>('voice');
  const [role, setRole] = useState<RoleMode>('supervisor');
  const [lang, setLang] = useState<Lang>('en');

  // Supervisor Bearer token held strictly in React memory (never localStorage)
  const [supervisorToken, setSupervisorToken] = useState<string | null>(null);
  const [supervisorActor, setSupervisorActor] = useState<string | null>(null);

  const [state, setState] = useState<BootstrapState | null>(null);
  const [traceEvents, setTraceEvents] = useState<TraceEventDto[]>([]);
  const [approvals, setApprovals] = useState<ApprovalDto[]>([]);
  const [eod, setEod] = useState<EodDto | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [resetting, setResetting] = useState(false);

  const fetchAll = useCallback(async () => {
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
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // If user switches to agent role while on Approvals tab, move cleanly to Voice
  useEffect(() => {
    if (role === 'agent' && tab === 'approvals') {
      setTab('voice');
    }
  }, [role, tab]);

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await fetch('/api/reset', { method: 'POST' });
      await fetchAll();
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

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'PENDING').length;

  const navItems: Array<{
    key: TabKey;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }> = [
    { key: 'voice', label: t(lang, 'navVoice'), Icon: Mic },
    { key: 'trace', label: t(lang, 'navTrace'), Icon: Activity, count: traceEvents.length },
    ...(role === 'supervisor'
      ? [
          {
            key: 'approvals' as TabKey,
            label: t(lang, 'navApprovals'),
            Icon: ShieldCheck,
            count: pendingApprovalsCount,
          },
        ]
      : []),
    { key: 'ledger', label: t(lang, 'navLedger'), Icon: BookOpen },
    { key: 'eod', label: t(lang, 'navEod'), Icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Top Bar (strict single-row 3-zone contract) */}
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            KhaataFlow
          </span>
          <span className="hidden md:inline text-slate-300" aria-hidden="true">
            /
          </span>
          <span className="hidden md:inline text-xs font-medium text-slate-600 truncate">
            {t(lang, 'demoBadge')}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            disabled={resetting}
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t(lang, 'resetDemo')}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Canvas: Left Sidebar (Desktop) + Main Viewport */}
      <div className="flex-1 flex min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white border-r border-slate-200 p-4 justify-between">
          <div className="space-y-6">
            <nav className="space-y-1" aria-label="Primary navigation">
              {navItems.map(({ key, label, Icon, count }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-lg flex items-center justify-between text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#0F172A] text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </span>
                    {typeof count === 'number' && count > 0 && (
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          active ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Workspace Role & Language Controls (placed cleanly in sidebar, not top bar) */}
            <div className="pt-4 border-t border-slate-200 space-y-4">
              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1.5">Console Role</div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRole('agent')}
                    className={`min-h-[36px] px-2 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      role === 'agent'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t(lang, 'roleAgent')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('supervisor')}
                    className={`min-h-[36px] px-2 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      role === 'supervisor'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t(lang, 'roleSupervisor')}
                  </button>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-500 mb-1.5">Labels Language</div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`min-h-[36px] px-2 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      lang === 'en'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('hi')}
                    className={`min-h-[36px] px-2 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      lang === 'hi'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Hinglish
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-900">DEMO DATA Notice</div>
            <p className="leading-relaxed">
              Wholesale prices, GST rates &amp; UPI links are demonstration data. All arithmetic runs deterministically in integer paise.
            </p>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 p-4 lg:p-6 pb-24 lg:pb-8 max-w-[1440px]">
          {/* Mobile / Tablet Role + Language + Demo Bar */}
          <div className="lg:hidden mb-4 flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <span className="text-[11px] font-semibold text-amber-900">
              DEMO DATA · Integer Paise Ledger
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRole(role === 'agent' ? 'supervisor' : 'agent')}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 whitespace-nowrap"
              >
                Role: {role === 'supervisor' ? 'Supervisor' : 'Agent'}
              </button>
              <button
                type="button"
                onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
                className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 whitespace-nowrap"
              >
                {lang === 'en' ? 'Hinglish' : 'English'}
              </button>
            </div>
          </div>

          {tab === 'voice' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
              <div className="xl:col-span-7">
                <VoiceConsole lang={lang} onDataMutated={() => void fetchAll()} />
              </div>
              <div className="xl:col-span-5">
                <TracePanel events={traceEvents} lang={lang} compact />
              </div>
            </div>
          )}

          {tab === 'trace' && <TracePanel events={traceEvents} lang={lang} />}

          {tab === 'approvals' && role === 'supervisor' && (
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

          {tab === 'ledger' && (
            <LedgerPanel
              lang={lang}
              retailers={state?.retailers ?? []}
              homeGstState={state?.homeGstState ?? '27'}
              refreshTick={refreshTick}
              onMutated={() => void fetchAll()}
            />
          )}

          {tab === 'eod' && (
            <EodAndLabPanel
              lang={lang}
              eod={eod}
              catalog={state?.catalog ?? []}
            />
          )}
        </main>
      </div>

      {/* Mobile / Tablet Bottom Thumb-Zone Navigation (height <= 64px, fits <= 15% sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div
          className="grid h-16 items-center"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map(({ key, label, Icon, count }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#1D4ED8]' : 'text-slate-600'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {typeof count === 'number' && count > 0 && key === 'approvals' && (
                    <span className="absolute -top-1.5 -right-2.5 px-1 rounded bg-amber-600 text-[10px] font-mono text-white">
                      {count}
                    </span>
                  )}
                </div>
                <span className="truncate max-w-[76px]">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
