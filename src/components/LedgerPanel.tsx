import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileDown,
  Link2,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { formatInrClient, formatTimeShort } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';
import type { DeliveryExportDto, SellerExportInfo } from '../lib/invoiceExport.ts';
import { InvoiceExportModal } from './InvoiceExportModal.tsx';
import type { AppAlertKind } from './NotificationCenter.tsx';
import { RetailerFormModal } from './RetailerFormModal.tsx';

export interface RetailerSummaryDto {
  retailerId: string;
  name: string;
  aliases?: string[];
  stateCode: string;
  creditLimitPaise: number;
  openingBalancePaise: number;
  balancePaise: number;
  availableCreditPaise: number;
  upiVpa: string;
  email?: string;
}

export interface ExternalExportRequest {
  nonce: number;
  retailerId: string;
  invoiceNo: string | null;
  mode: 'export' | 'email';
  recipientEmail?: string;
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
  deliveries?: DeliveryExportDto[];
}

interface LedgerPanelProps {
  lang: Lang;
  retailers: RetailerSummaryDto[];
  homeGstState: string;
  seller: SellerExportInfo;
  refreshTick: number;
  initialRetailerId?: string | null;
  openAddTrigger?: number;
  externalExportRequest?: ExternalExportRequest | null;
  onMutated: () => void;
  onNotify?: (kind: AppAlertKind, title: string, message?: string) => void;
}

export const LedgerPanel: React.FC<LedgerPanelProps> = ({
  lang,
  retailers,
  homeGstState,
  seller,
  refreshTick,
  initialRetailerId,
  openAddTrigger = 0,
  externalExportRequest = null,
  onMutated,
  onNotify,
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    initialRetailerId || retailers[0]?.retailerId || '',
  );
  const [ledger, setLedger] = useState<LedgerViewDto | null>(null);
  const [loading, setLoading] = useState(false);

  const [upiAmount, setUpiAmount] = useState('');
  const [upiLink, setUpiLink] = useState<string | null>(null);
  const [upiSpeak, setUpiSpeak] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportInvoiceNo, setExportInvoiceNo] = useState<string | null>(null);
  const [exportMode, setExportMode] = useState<'export' | 'email'>('export');
  const [exportRecipientEmail, setExportRecipientEmail] = useState<string>('');

  useEffect(() => {
    if (!externalExportRequest) return;
    setSelectedId(externalExportRequest.retailerId);
    setExportInvoiceNo(externalExportRequest.invoiceNo);
    setExportMode(externalExportRequest.mode);
    setExportRecipientEmail(externalExportRequest.recipientEmail ?? '');
    setExportOpen(true);
  }, [externalExportRequest]);

  useEffect(() => {
    if (openAddTrigger > 0) {
      setModalMode('create');
      setModalOpen(true);
    }
  }, [openAddTrigger]);

  useEffect(() => {
    if (initialRetailerId && retailers.some((r) => r.retailerId === initialRetailerId)) {
      setSelectedId(initialRetailerId);
      setUpiLink(null);
      setUpiSpeak(null);
      setActionMessage(null);
      setConfirmRemove(false);
    }
  }, [initialRetailerId, retailers]);

  useEffect(() => {
    if (retailers.length === 0) {
      setSelectedId('');
      setLedger(null);
      return;
    }
    if (!selectedId || !retailers.some((r) => r.retailerId === selectedId)) {
      setSelectedId(retailers[0].retailerId);
    }
  }, [retailers, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setLedger(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/ledger/${selectedId}`);
        if (res.ok) {
          const data = (await res.json()) as LedgerViewDto;
          if (!cancelled) setLedger(data);
        } else if (!cancelled) {
          setLedger(null);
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
    onNotify?.(
      'info',
      lang === 'hi' ? 'UPI Link Ban Gaya' : 'UPI Payment Link Ready',
      data.speak || `UPI link created for ${ledger.retailer.name}.`,
    );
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
    const msg = data.speak || 'Payment recorded.';
    setActionMessage(msg);
    onNotify?.('success', lang === 'hi' ? 'Payment Jama Ho Gaya' : 'UPI Payment Recorded', msg);
    onMutated();
  };

  const handleUndo = async () => {
    const res = await fetch('/api/actions/undo', { method: 'POST' });
    const data = await res.json();
    const msg = data.speak || 'Undo completed.';
    setActionMessage(msg);
    onNotify?.(
      data.ok === false ? 'warning' : 'info',
      lang === 'hi' ? 'Pichli Entry Wapas' : 'Undo Action',
      msg,
    );
    onMutated();
  };

  const handleRemoveRetailer = async () => {
    if (!ledger) return;
    setRemoving(true);
    setActionMessage(null);
    try {
      const targetId = ledger.retailer.retailerId;
      const targetName = ledger.retailer.name;
      const res = await fetch(`/api/retailers/${targetId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data.error || 'Could not remove retailer.';
        setActionMessage(errMsg);
        onNotify?.('error', lang === 'hi' ? 'Hata Nahi Sake' : 'Could Not Remove', errMsg);
        setConfirmRemove(false);
        return;
      }
      setConfirmRemove(false);
      setUpiLink(null);
      setUpiSpeak(null);
      const next = retailers.find((r) => r.retailerId !== targetId);
      setSelectedId(next?.retailerId ?? '');
      const msg =
        lang === 'hi'
          ? `${targetName} ko list se hata diya gaya.`
          : `${targetName} was removed from active retailers.`;
      setActionMessage(msg);
      onNotify?.('warning', lang === 'hi' ? 'Dukaandar Hataya Gaya' : 'Retailer Removed', msg);
      onMutated();
    } finally {
      setRemoving(false);
    }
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

  const selectedSummary = retailers.find((r) => r.retailerId === selectedId) ?? ledger?.retailer ?? null;
  const utilPct =
    ledger && ledger.retailer.creditLimitPaise > 0
      ? Math.min(
          100,
          Math.max(0, Math.round((ledger.balancePaise / ledger.retailer.creditLimitPaise) * 100)),
        )
      : 0;
  const overLimit = ledger ? ledger.balancePaise > ledger.retailer.creditLimitPaise : false;

  return (
    <div className="space-y-6">
      {/* Retailer Picker Bar + Add New Retailer */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
                  setConfirmRemove(false);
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

        <button
          type="button"
          onClick={() => {
            setModalMode('create');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{lang === 'hi' ? 'Naya Dukaandar' : 'Add Retailer'}</span>
        </button>
      </div>

      {/* Empty State if no retailers exist */}
      {retailers.length === 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-lg font-bold text-slate-900">
            {lang === 'hi' ? 'Abhi koi dukaandar nahi hai' : 'No retailers yet'}
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            {lang === 'hi'
              ? 'Shuru karne ke liye apna pehla dukaandar jodein.'
              : 'Add your first retailer to track deliveries, GST invoices, and UPI payments.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setModalMode('create');
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'hi' ? 'Naya Dukaandar Jodein' : 'Add New Retailer'}</span>
          </button>
        </section>
      )}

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
                {ledger.retailer.email ? ` · ${ledger.retailer.email}` : ''}
              </div>
              <h2 className="text-xl font-bold text-slate-900 mt-1">{ledger.retailer.name}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-tour="export-invoice"
                onClick={() => {
                  setExportInvoiceNo(null);
                  setExportMode('export');
                  setExportRecipientEmail(ledger.retailer.email ?? '');
                  setExportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Invoice Export' : 'Export Invoice'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportInvoiceNo(null);
                  setExportMode('email');
                  setExportRecipientEmail(ledger.retailer.email ?? '');
                  setExportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-blue-300 bg-blue-50 text-xs font-semibold text-[#1D4ED8] hover:bg-blue-100 whitespace-nowrap cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Email Bill' : 'Email Invoice'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setModalMode('edit');
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Update' : 'Edit'}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmRemove((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{lang === 'hi' ? 'Hatayein' : 'Remove'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleUndo()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t(lang, 'undoLast')}</span>
              </button>
            </div>
          </div>

          {/* Inline Remove Confirmation (no window.confirm) */}
          {confirmRemove && (
            <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-red-950">
                <span className="font-bold">
                  {lang === 'hi'
                    ? `${ledger.retailer.name} ko hatana chahte hain?`
                    : `Remove ${ledger.retailer.name}?`}
                </span>{' '}
                <span>
                  {lang === 'hi'
                    ? `Current baaki ${formatInrClient(ledger.balancePaise)} hai. Purane audit records safe rahenge.`
                    : `Current balance is ${formatInrClient(ledger.balancePaise)}. Past audit history remains intact.`}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmRemove(false)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  {lang === 'hi' ? 'Radd Karein' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={removing}
                  onClick={() => void handleRemoveRetailer()}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                >
                  {removing
                    ? lang === 'hi'
                      ? 'Hata raha hai...'
                      : 'Removing...'
                    : lang === 'hi'
                      ? 'Haan, Hatayein'
                      : 'Confirm Remove'}
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-slate-200">
            <div>
              <div className="text-xs font-medium text-slate-500">Outstanding Balance</div>
              <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-1">
                {formatInrClient(ledger.balancePaise)}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Credit Limit</div>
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
      {ledger && (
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
                  <th className="py-3 px-4 text-right">Bill</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {ledger.entries.map((entry) => {
                  const hasExportableInvoice =
                    entry.kind === 'INVOICE' &&
                    !entry.reversed &&
                    (ledger.deliveries ?? []).some(
                      (d) => d.invoiceNo === entry.ref && !d.undone,
                    );
                  return (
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
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {hasExportableInvoice ? (
                          <button
                            type="button"
                            onClick={() => {
                              setExportInvoiceNo(entry.ref);
                              setExportMode('export');
                              setExportRecipientEmail(ledger.retailer.email ?? '');
                              setExportOpen(true);
                            }}
                            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                            <span>{lang === 'hi' ? 'Export / Email' : 'Export / Email'}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {ledger.entries.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                      No ledger entries yet for this retailer.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* GST Invoice & Khaata Statement Export / Gmail Modal */}
      {ledger && (
        <InvoiceExportModal
          open={exportOpen}
          lang={lang}
          seller={seller}
          buyer={{
            retailerId: ledger.retailer.retailerId,
            name: ledger.retailer.name,
            stateCode: ledger.retailer.stateCode,
            balancePaise: ledger.balancePaise,
            creditLimitPaise: ledger.retailer.creditLimitPaise,
            email: ledger.retailer.email,
          }}
          deliveries={ledger.deliveries ?? []}
          entries={ledger.entries}
          initialInvoiceNo={exportInvoiceNo}
          initialMode={exportMode}
          initialRecipientEmail={exportRecipientEmail || ledger.retailer.email || ''}
          onClose={() => setExportOpen(false)}
          onExported={(title, message) => {
            setActionMessage(message);
            onNotify?.('success', title, message);
          }}
        />
      )}

      {/* Add / Edit Retailer Modal */}
      <RetailerFormModal
        open={modalOpen}
        mode={modalMode}
        lang={lang}
        homeGstState={homeGstState}
        retailer={modalMode === 'edit' ? selectedSummary : null}
        onClose={() => setModalOpen(false)}
        onSaved={(savedId, message) => {
          setModalOpen(false);
          if (savedId) setSelectedId(savedId);
          setActionMessage(message);
          onNotify?.(
            'success',
            modalMode === 'create'
              ? lang === 'hi'
                ? 'Naya Dukaandar Jud Gaya'
                : 'Retailer Added'
              : lang === 'hi'
                ? 'Dukaandar Update Ho Gaya'
                : 'Retailer Updated',
            message,
          );
          onMutated();
        }}
      />
    </div>
  );
};
