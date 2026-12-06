import React from 'react';
import { ArrowRight, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import { formatInrClient, formatTimeShort } from '../lib/format.ts';
import type { Lang } from '../lib/i18n.ts';
import type { EodDto } from './EodAndLabPanel.tsx';

interface DashboardPanelProps {
  lang: Lang;
  eod: EodDto | null;
  shopName?: string;
  ownerName?: string;
  homeGstState: string;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenRetailer: (retailerId: string) => void;
  onOpenApprovals: () => void;
  onOpenKhaata: () => void;
  onAddRetailer: () => void;
}

function formatEntryKind(kind: string, lang: Lang): string {
  switch (kind) {
    case 'INVOICE':
      return lang === 'hi' ? 'Bill' : 'Invoice';
    case 'PAYMENT':
      return lang === 'hi' ? 'Payment' : 'Payment';
    case 'CREDIT_NOTE':
      return lang === 'hi' ? 'Damage Credit' : 'Credit Note';
    case 'REVERSAL':
      return lang === 'hi' ? 'Wapas (Undo)' : 'Reversal';
    default:
      return kind;
  }
}

export const DashboardPanel: React.FC<DashboardPanelProps> = ({
  lang,
  eod,
  shopName,
  ownerName,
  homeGstState,
  refreshing,
  onRefresh,
  onOpenRetailer,
  onOpenApprovals,
  onOpenKhaata,
  onAddRetailer,
}) => {
  const d = eod?.data;
  const todayLabel = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());

  const recentEntries = d?.recentEntries ?? [];
  const retailers = d?.retailers ?? [];
  const totalTaxPaise = d?.totalTaxPaise ?? 0;

  return (
    <div className="space-y-6">
      {/* Top Day Header */}
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-slate-500">
            {shopName && (
              <>
                <span className="font-semibold text-slate-700">{shopName}</span>
                <span aria-hidden="true" className="mx-1.5">·</span>
              </>
            )}
            <span>{todayLabel}</span>
            {ownerName && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span>{ownerName}</span>
              </>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight mt-1 text-balance">
            {lang === 'hi' ? 'Aaj ka Hisaab' : "Today's Summary"}
          </h1>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{lang === 'hi' ? 'Refresh Karein' : 'Refresh'}</span>
        </button>
      </section>

      {/* Pending Approvals Alert Strip (only shown when action is needed) */}
      {d && d.pendingApprovalCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-800 shrink-0" />
            <div>
              <div className="text-sm font-bold text-amber-950">
                {lang === 'hi'
                  ? `${d.pendingApprovalCount} entry supervisor manzoori ke liye ruki hai`
                  : `${d.pendingApprovalCount} item${d.pendingApprovalCount > 1 ? 's' : ''} waiting for supervisor approval`}
              </div>
              <div className="text-xs text-amber-900">
                {lang === 'hi'
                  ? 'Credit limit ya damage claim verify karne ke liye Approvals kholein.'
                  : 'Review credit limit overrides or damage claims before they post to the ledger.'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenApprovals}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-amber-900 text-white text-sm font-semibold hover:bg-amber-950 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{lang === 'hi' ? 'Manzoori Dekhein' : 'Review Now'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary 4-KPI Summary Strip */}
      {!d ? (
        <div
          data-tour="dashboard-summary"
          className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        >
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white border border-slate-200 rounded-xl p-5 h-[112px] animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-32 bg-slate-200 rounded mt-3" />
              <div className="h-3 w-20 bg-slate-100 rounded mt-2.5" />
            </div>
          ))}
        </div>
      ) : (
        <section
          aria-label="Daily totals"
          data-tour="dashboard-summary"
          className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
        >
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'Aaj ki Bikri (Sales)' : "Today's Sales"}
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
              {formatInrClient(d.totalInvoicedPaise)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
              <span>
                {d.deliveryCount} {d.deliveryCount === 1 ? 'bill' : 'bills'}
              </span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>GST {formatInrClient(totalTaxPaise)}</span>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'Aaj ki Vasooli (Payments)' : 'Payments Received'}
            </div>
            <div className="font-mono text-2xl font-bold text-emerald-800 tabular-nums mt-1.5">
              {formatInrClient(d.totalPaymentsPaise)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
              {d.paymentCount} {lang === 'hi' ? 'UPI payment aaye' : `UPI receipt${d.paymentCount === 1 ? '' : 's'}`}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'Nuksaan / Credit Note' : 'Damage & Returns'}
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
              {formatInrClient(d.totalCreditNotesPaise)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
              {d.creditNoteCount} {lang === 'hi' ? 'credit note pass hue' : `credit note${d.creditNoteCount === 1 ? '' : 's'}`}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'hi' ? 'Kul Baaki (Total Dues)' : 'Total Pending Dues'}
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1.5">
              {formatInrClient(d.totalReceivablesPaise)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
              {retailers.length} {lang === 'hi' ? 'dukaandaron par baaki' : 'active retailers'}
            </div>
          </div>
        </section>
      )}

      {/* Spoken Daily Summary Line */}
      {eod?.speak && (
        <p className="text-sm text-slate-700 leading-relaxed px-1">
          {eod.speak}
        </p>
      )}

      {/* Main 2-Column Overview: Retailer Balances + Today's Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Retailer Balances Table */}
        <section className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {lang === 'hi' ? 'Dukaandaron ka Baaki' : 'Retailer Balances'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'hi'
                  ? 'Kisi bhi dukaandar par click karke unka khaata kholein'
                  : 'Select any retailer to open their full khaata'}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onAddRetailer}
                className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-blue-800 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Naya Dukaandar' : 'Add Retailer'}</span>
              </button>
              <button
                type="button"
                onClick={onOpenKhaata}
                className="text-xs font-semibold text-slate-700 hover:text-slate-950 whitespace-nowrap cursor-pointer"
              >
                {lang === 'hi' ? 'Poora Khaata' : 'Open Khaata'}
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {retailers.map((r) => {
              const pct = Math.min(
                100,
                Math.max(0, Math.round((r.balancePaise / r.creditLimitPaise) * 100)),
              );
              const overLimit = r.balancePaise > r.creditLimitPaise;
              const highUtil = !overLimit && pct >= 85;
              const taxLabel = r.stateCode === homeGstState ? 'CGST+SGST' : 'IGST';

              return (
                <button
                  key={r.retailerId}
                  type="button"
                  onClick={() => onOpenRetailer(r.retailerId)}
                  className="w-full text-left px-5 py-4 hover:bg-slate-50 transition-colors cursor-pointer block"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {r.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        <span>{taxLabel}</span>
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        <span>
                          {lang === 'hi' ? 'Limit' : 'Limit'} {formatInrClient(r.creditLimitPaise)}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                        {formatInrClient(r.balancePaise)}
                      </div>
                      <div
                        className={`text-xs font-medium mt-0.5 ${
                          overLimit
                            ? 'text-red-700'
                            : highUtil
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {overLimit
                          ? lang === 'hi'
                            ? 'Limit se upar'
                            : 'Over limit'
                          : highUtil
                            ? `${pct}% used · Near limit`
                            : `${pct}% of limit`}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${
                        overLimit
                          ? 'bg-red-600'
                          : highUtil
                            ? 'bg-amber-600'
                            : 'bg-[#1D4ED8]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}

            {retailers.length === 0 && (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                {lang === 'hi' ? 'Koi dukaandar nahi mila.' : 'No retailers loaded yet.'}
              </div>
            )}
          </div>
        </section>

        {/* Today's Activity Feed */}
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'hi' ? 'Aaj ki Entries' : "Today's Activity"}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {lang === 'hi'
                ? 'Bills, payments aur credit notes'
                : 'Latest bills, payments, and credit notes'}
            </p>
          </div>

          {recentEntries.length === 0 ? (
            <div className="px-5 py-10 text-center space-y-3">
              <p className="text-sm font-medium text-slate-800">
                {lang === 'hi'
                  ? 'Aaj abhi tak koi entry nahi hui hai.'
                  : 'No transactions recorded yet today.'}
              </p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                {lang === 'hi'
                  ? 'Niche gray Speak button dabakar delivery ya payment bolein, ya Khaata kholein.'
                  : 'Tap the gray Speak button below to log a delivery, damage claim, or payment.'}
              </p>
              <button
                type="button"
                onClick={onOpenKhaata}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <span>{lang === 'hi' ? 'Khaata Kholein' : 'Go to Khaata'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {recentEntries.map((entry) => (
                <button
                  key={entry.entryId}
                  type="button"
                  onClick={() => onOpenRetailer(entry.retailerId)}
                  className="w-full text-left px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {entry.retailerName}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5 truncate">
                      <span>{formatEntryKind(entry.kind, lang)}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono">{entry.ref}</span>
                      {entry.reversed && (
                        <span className="ml-1.5 text-amber-700">(reversed)</span>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        entry.amountPaise < 0 ? 'text-emerald-800' : 'text-slate-900'
                      }`}
                    >
                      {entry.amountPaise > 0 ? '+' : ''}
                      {formatInrClient(entry.amountPaise)}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums mt-0.5">
                      {formatTimeShort(entry.createdAt)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
