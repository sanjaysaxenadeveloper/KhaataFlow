import React, { useEffect, useState } from 'react';
import { Check, Copy, Link2, RotateCcw, Wallet } from 'lucide-react';
import { formatInrClient, formatTimeShort } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';

export interface RetailerSummaryDto {
  retailerId: string;
  name: string;
  stateCode: string;
  creditLimitPaise: number;
  openingBalancePaise: number;
  balancePaise: number;
  availableCreditPaise: number;
  upiVpa: string;
}

interface LedgerEntryDto {
  entryId: string;
  retailerId: string;
  kind: 'OPENING' | 'INVOICE' | 'CREDIT_NOTE' | 'PAYMENT' | 'REVERSAL';
  amountPaise: number;
  ref: string;
  reverses?: string;
  actor: string;
  note: string;
  createdAt: string;
  reversed: boolean;
}

interface LedgerViewDto {
  retailer: RetailerSummaryDto;
  balancePaise: number;
  availableCreditPaise: number;
  entries: LedgerEntryDto[];
}

interface LedgerPanelProps {
  lang: Lang;
  retailers: RetailerSummaryDto[];
  homeGstState: string;
  refreshTick: number;
  onMutated: () => void;
}

export const LedgerPanel: React.FC<LedgerPanelProps> = ({
  lang,
  retailers,
  homeGstState,
  refreshTick,
  onMutated,
}) => {
  const [selectedId, setSelectedId] = useState<string>(retailers[0]?.retailerId ?? 'R001');
  const [ledger, setLedger] = useState<LedgerViewDto | null>(null);
  const [loading, setLoading] = useState(false);

  const [upiAmount, setUpiAmount] = useState('');
  const [upiLink, setUpiLink] = useState<string | null>(null);
  const [upiSpeak, setUpiSpeak] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && retailers[0]) {
      setSelectedId(retailers[0].retailerId);
    }
  }, [retailers, selectedId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/ledger/${selectedId}`);
        if (res.ok) {
          const data = (await res.json()) as LedgerViewDto;
          if (!cancelled) setLedger(data);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedId, refreshTick]);

  const handleGenerateUpi = async () => {
    if (!ledger) return;
    setActionMessage(null);
    const amt = upiAmount.trim() ? Number(upiAmount) : 0;
    const res = await fetch('/api/actions/payment-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ retailerName: ledger.retailer.name, amount: amt }),
    });
    const data = await res.json();
    setUpiSpeak(data.speak ?? null);
    setUpiLink((data.data?.upiUrl as string) ?? null);
    onMutated();
  };

  const handleSimulateWebhook = async () => {
    if (!ledger) return;
    const amtPaise = upiAmount.trim()
      ? Math.round(Number(upiAmount) * 100)
      : Math.min(100000, Math.max(0, ledger.balancePaise));
    if (amtPaise <= 0) return;

    const txnRef = `UTR-DEMO-${Date.now().toString().slice(-6)}`;
    const res = await fetch('/api/upi/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        retailer_id: ledger.retailer.retailerId,
        amount_paise: amtPaise,
        txn_ref: txnRef,
      }),
    });
    const data = await res.json();
    setActionMessage(data.speak || 'Payment recorded.');
    onMutated();
  };

  const handleUndo = async () => {
    const res = await fetch('/api/actions/undo', { method: 'POST' });
    const data = await res.json();
    setActionMessage(data.speak || 'Undo completed.');
    onMutated();
  };

  const copyUpi = async () => {
    if (!upiLink) return;
    try {
      await navigator.clipboard.writeText(upiLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  const utilPct = ledger
    ? Math.min(100, Math.max(0, Math.round((ledger.balancePaise / ledger.retailer.creditLimitPaise) * 100)))
    : 0;
  const overLimit = ledger ? ledger.balancePaise > ledger.retailer.creditLimitPaise : false;

  return (
    <div className="space-y-6">
      {/* Retailer Picker Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {retailers.map((r) => {
          const active = r.retailerId === selectedId;
          const isInter = r.stateCode !== homeGstState;
          return (
            <button
              key={r.retailerId}
              type="button"
              onClick={() => {
                setSelectedId(r.retailerId);
                setUpiLink(null);
                setUpiSpeak(null);
                setActionMessage(null);
              }}
              className={`min-h-[44px] px-4 py-2 rounded-lg text-sm font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span>{r.name}</span>
              <span
                className={`ml-2 font-mono text-xs ${
                  active ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {isInter ? 'IGST' : 'CGST+SGST'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Balance & Credit Utilization Summary */}
      {ledger && (
        <section className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs text-slate-500 font-mono">
                {ledger.retailer.retailerId} · GST State {ledger.retailer.stateCode} ·{' '}
                {ledger.retailer.stateCode === homeGstState
                  ? 'Intra-State (CGST + SGST)'
                  : 'Inter-State (IGST)'}
              </div>
              <h2 className="text-xl font-bold text-slate-900 mt-1">{ledger.retailer.name}</h2>
            </div>

            <button
              type="button"
              onClick={handleUndo}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t(lang, 'undoLast')}
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-slate-200">
            <div>
              <div className="text-xs font-medium text-slate-500">Outstanding Balance</div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1">
                {formatInrClient(ledger.balancePaise)}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Credit Limit (Demo)</div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1">
                {formatInrClient(ledger.retailer.creditLimitPaise)}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Available Credit Headroom</div>
              <div
                className={`font-mono text-2xl font-bold tabular-nums mt-1 ${
                  overLimit ? 'text-red-700' : 'text-emerald-800'
                }`}
              >
                {formatInrClient(ledger.availableCreditPaise)}
              </div>
            </div>
          </div>

          {/* Credit Limit Bar */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
              <span>Credit Utilization</span>
              <span className="font-mono font-semibold tabular-nums">
                {overLimit ? 'OVER LIMIT' : `${utilPct}%`}
              </span>
            </div>
            <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${
                  overLimit ? 'bg-red-600' : utilPct > 85 ? 'bg-amber-600' : 'bg-[#1D4ED8]'
                }`}
                style={{ width: `${utilPct}%` }}
              />
            </div>
          </div>

          {/* UPI Deep Link & Webhook Settlement */}
          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-3">
            <input
              type="number"
              min="0"
              step="1"
              value={upiAmount}
              onChange={(e) => setUpiAmount(e.target.value)}
              placeholder="Amount ₹ (blank = full dues)"
              className="w-56 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900"
            />
            <button
              type="button"
              onClick={() => void handleGenerateUpi()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              {t(lang, 'upiLinkBtn')}
            </button>
            <button
              type="button"
              onClick={() => void handleSimulateWebhook()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              <Wallet className="w-4 h-4" />
              Record Demo UPI Settlement
            </button>
          </div>

          {upiLink && (
            <div className="mt-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  UPI Deep Link (deep link only — not a live gateway)
                </span>
                <button
                  type="button"
                  onClick={() => void copyUpi()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy URI'}
                </button>
              </div>
              <div className="font-mono text-xs text-slate-800 break-all">{upiLink}</div>
              {upiSpeak && <p className="text-xs text-slate-600">{upiSpeak}</p>}
            </div>
          )}

          {actionMessage && (
            <p className="mt-3 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">
              {actionMessage}
            </p>
          )}
        </section>
      )}

      {/* Append-Only Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t(lang, 'ledgerTitle')}</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Integer paise only · Never deleted · Undo appends a compensating REVERSAL entry
            </p>
          </div>
          {loading && <span className="text-xs text-slate-500">Refreshing...</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Entry</th>
                <th className="py-3 px-4">Kind</th>
                <th className="py-3 px-4">Reference</th>
                <th className="py-3 px-4">Note</th>
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4 text-right">Amount (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {ledger?.entries.map((entry) => (
                <tr key={entry.entryId} className="hover:bg-slate-50/80">
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                    {entry.entryId}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                    <span
                      className={
                        entry.kind === 'INVOICE'
                          ? 'text-slate-900'
                          : entry.kind === 'CREDIT_NOTE' || entry.kind === 'PAYMENT'
                            ? 'text-emerald-800'
                            : entry.kind === 'REVERSAL'
                              ? 'text-amber-800'
                              : 'text-slate-600'
                      }
                    >
                      {entry.kind}
                    </span>
                    {entry.reversed && (
                      <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                        (reversed)
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-800 whitespace-nowrap">
                    {entry.ref}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700">{entry.note}</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                    {formatTimeShort(entry.createdAt)}
                  </td>
                  <td
                    className={`py-3 px-4 font-mono text-sm font-semibold text-right whitespace-nowrap tabular-nums ${
                      entry.amountPaise < 0 ? 'text-emerald-800' : 'text-slate-900'
                    }`}
                  >
                    {entry.amountPaise > 0 ? '+' : ''}
                    {formatInrClient(entry.amountPaise)}
                  </td>
                </tr>
              ))}
              {ledger && ledger.entries.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                    No ledger entries yet for this retailer.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
