import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { formatTimeShort } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';

export interface TraceEventDto {
  eventId: string;
  tool: string;
  actor: string;
  args: Record<string, unknown>;
  status: string;
  flags: string[];
  speak: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

interface TracePanelProps {
  events: TraceEventDto[];
  lang: Lang;
  compact?: boolean;
}

function getStatusMeta(status: string): {
  label: string;
  colorClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (status) {
    case 'COMMITTED':
    case 'OK':
      return { label: status, colorClass: 'text-emerald-800', Icon: CheckCircle2 };
    case 'AWAITING_CONFIRMATION':
      return { label: 'Awaiting Confirm', colorClass: 'text-blue-800', Icon: Clock };
    case 'PENDING_SUPERVISOR':
      return { label: 'Pending Supervisor', colorClass: 'text-amber-800', Icon: ShieldAlert };
    case 'NEEDS_CLARIFICATION':
      return { label: 'Needs Clarification', colorClass: 'text-amber-800', Icon: HelpCircle };
    case 'REJECTED_BY_POLICY':
      return { label: 'Rejected by Policy', colorClass: 'text-red-800', Icon: XCircle };
    case 'UNDONE':
      return { label: 'Undone (Reversal)', colorClass: 'text-slate-700', Icon: RotateCcw };
    case 'CANCELLED':
      return { label: 'Cancelled', colorClass: 'text-slate-600', Icon: XCircle };
    default:
      return { label: status, colorClass: 'text-red-800', Icon: AlertTriangle };
  }
}

export const TracePanel: React.FC<TracePanelProps> = ({ events, lang, compact }) => {
  return (
    <section className="flex flex-col h-full bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t(lang, 'traceTitle')}</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Every number, trade unit, GST calculation, and policy flag validated in deterministic code.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
          {events.length} {events.length === 1 ? 'event' : 'events'}
        </span>
      </div>

      <div
        className={`flex-1 overflow-y-auto divide-y divide-slate-200 ${
          compact ? 'max-h-[580px]' : ''
        }`}
      >
        {events.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600 max-w-sm mx-auto leading-relaxed">
              {t(lang, 'traceEmpty')}
            </p>
          </div>
        ) : (
          events.map((ev) => {
            const { label, colorClass, Icon } = getStatusMeta(ev.status);
            const softReasons = Array.isArray(ev.metadata?.softReasons)
              ? (ev.metadata.softReasons as string[])
              : [];
            const hardFailure =
              typeof ev.metadata?.hardFailure === 'string' ? ev.metadata.hardFailure : null;
            const clarifyCode =
              typeof ev.metadata?.clarifyCode === 'string' ? ev.metadata.clarifyCode : null;

            return (
              <article key={ev.eventId} className="px-5 py-4 hover:bg-slate-50/70 transition-colors">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-semibold text-slate-900">
                      {ev.tool}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${colorClass}`}>
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>{ev.eventId}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatTimeShort(ev.timestamp)}</span>
                  </div>
                </div>

                {/* Raw spoken arguments passed into deterministic tool */}
                {Object.keys(ev.args ?? {}).length > 0 && (
                  <div className="mt-2 font-mono text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 overflow-x-auto">
                    {JSON.stringify(ev.args)}
                  </div>
                )}

                {/* Validation Flag Chips (explicit proof of noisy Hinglish / policy catching) */}
                {(ev.flags.length > 0 || hardFailure || clarifyCode || softReasons.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {ev.flags.map((flag) => (
                      <span
                        key={flag}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-300 font-mono text-[11px] font-semibold text-amber-900"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {flag}
                      </span>
                    ))}
                    {clarifyCode && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-300 font-mono text-[11px] font-semibold text-amber-900">
                        <HelpCircle className="w-3 h-3 shrink-0" />
                        {clarifyCode}
                      </span>
                    )}
                    {hardFailure && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 border border-red-300 font-mono text-[11px] font-semibold text-red-900">
                        <XCircle className="w-3 h-3 shrink-0" />
                        {hardFailure}
                      </span>
                    )}
                    {softReasons.map((reason) => (
                      <span
                        key={reason}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-300 font-mono text-[11px] font-semibold text-blue-900"
                      >
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                        {reason}
                      </span>
                    ))}
                  </div>
                )}

                {/* Exact verbatim Hinglish speak read-back */}
                <p className="mt-2.5 text-sm text-slate-900 leading-relaxed">
                  <span className="text-xs font-semibold text-slate-500 mr-1.5">Read-back:</span>
                  {ev.speak}
                </p>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
};
