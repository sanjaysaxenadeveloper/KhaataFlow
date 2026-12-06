import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Mail,
  Printer,
  Send,
  X,
} from 'lucide-react';
import {
  connectGmailWithGoogle,
  getGmailAccessToken,
  subscribeGmailTokenState,
} from '../lib/firebase.ts';
import { formatInrClient, formatTimeShort } from '../lib/format.ts';
import {
  GmailAuthError,
  isValidEmailAddress,
  sendDocumentViaGmail,
} from '../lib/gmail.ts';
import type { Lang } from '../lib/i18n.ts';
import {
  buildInvoiceCsv,
  buildInvoiceHtml,
  buildStatementCsv,
  buildStatementHtml,
  isIntraStateSupply,
  safeFileSlug,
  triggerBlobDownload,
  type BuyerExportInfo,
  type DeliveryExportDto,
  type SellerExportInfo,
  type StatementEntryExportDto,
} from '../lib/invoiceExport.ts';

interface InvoiceExportModalProps {
  open: boolean;
  lang: Lang;
  seller: SellerExportInfo;
  buyer: BuyerExportInfo;
  deliveries: DeliveryExportDto[];
  entries: StatementEntryExportDto[];
  initialInvoiceNo?: string | null;
  initialMode?: 'export' | 'email';
  initialRecipientEmail?: string;
  onClose: () => void;
  onExported: (title: string, message: string) => void;
}

export const InvoiceExportModal: React.FC<InvoiceExportModalProps> = ({
  open,
  lang,
  seller,
  buyer,
  deliveries,
  entries,
  initialInvoiceNo,
  initialMode = 'export',
  initialRecipientEmail,
  onClose,
  onExported,
}) => {
  const activeDeliveries = deliveries.filter((d) => !d.undone);
  const [docType, setDocType] = useState<'invoice' | 'statement'>(
    activeDeliveries.length > 0 ? 'invoice' : 'statement',
  );
  const [selectedInvoiceNo, setSelectedInvoiceNo] = useState<string>(
    initialInvoiceNo || activeDeliveries[activeDeliveries.length - 1]?.invoiceNo || '',
  );

  // Email composer & explicit confirmation dialog state
  const [showEmailPanel, setShowEmailPanel] = useState(initialMode === 'email');
  const [recipientEmail, setRecipientEmail] = useState(
    initialRecipientEmail || buyer.email || '',
  );
  const [emailNote, setEmailNote] = useState('');
  const [hasGmailToken, setHasGmailToken] = useState(() => Boolean(getGmailAccessToken()));
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSentMsg, setEmailSentMsg] = useState<string | null>(null);

  useEffect(() => {
    setHasGmailToken(Boolean(getGmailAccessToken()));
    return subscribeGmailTokenState(setHasGmailToken);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (initialInvoiceNo && activeDeliveries.some((d) => d.invoiceNo === initialInvoiceNo)) {
      setDocType('invoice');
      setSelectedInvoiceNo(initialInvoiceNo);
    } else if (activeDeliveries.length > 0) {
      setDocType('invoice');
      setSelectedInvoiceNo(activeDeliveries[activeDeliveries.length - 1].invoiceNo);
    } else {
      setDocType('statement');
      setSelectedInvoiceNo('');
    }
    setShowEmailPanel(initialMode === 'email');
    setRecipientEmail(initialRecipientEmail || buyer.email || '');
    setEmailNote('');
    setConfirmSendOpen(false);
    setEmailError(null);
    setEmailSentMsg(null);
    setHasGmailToken(Boolean(getGmailAccessToken()));
  }, [open, initialInvoiceNo, initialMode, initialRecipientEmail, buyer.email, deliveries.length]);

  if (!open) return null;

  const selectedDelivery =
    activeDeliveries.find((d) => d.invoiceNo === selectedInvoiceNo) ??
    activeDeliveries[activeDeliveries.length - 1] ??
    null;

  const isDocReady = docType === 'statement' || Boolean(selectedDelivery);

  const computedSubject =
    docType === 'invoice' && selectedDelivery
      ? `GST Tax Invoice ${selectedDelivery.invoiceNo} (${formatInrClient(selectedDelivery.totalPaise)}) — ${seller.shopName}`
      : `Khaata Statement — ${buyer.name} (${seller.shopName})`;

  const handleDownloadCsv = () => {
    const slug = safeFileSlug(buyer.name);
    if (docType === 'invoice' && selectedDelivery) {
      const csv = buildInvoiceCsv(selectedDelivery, seller, buyer);
      const filename = `${selectedDelivery.invoiceNo}_${slug}.csv`;
      triggerBlobDownload(csv, filename, 'text/csv;charset=utf-8');
      onExported(
        lang === 'hi' ? 'Invoice CSV Export Ho Gaya' : 'Invoice CSV Exported',
        `${filename} downloaded.`,
      );
    } else {
      const csv = buildStatementCsv(entries, seller, buyer);
      const filename = `Khaata_Statement_${slug}.csv`;
      triggerBlobDownload(csv, filename, 'text/csv;charset=utf-8');
      onExported(
        lang === 'hi' ? 'Statement CSV Export Ho Gaya' : 'Khaata Statement Exported',
        `${filename} downloaded.`,
      );
    }
  };

  const handleDownloadHtml = () => {
    const slug = safeFileSlug(buyer.name);
    if (docType === 'invoice' && selectedDelivery) {
      const html = buildInvoiceHtml(selectedDelivery, seller, buyer);
      const filename = `${selectedDelivery.invoiceNo}_${slug}.html`;
      triggerBlobDownload(html, filename, 'text/html;charset=utf-8');
      onExported(
        lang === 'hi' ? 'GST Bill Download Ho Gaya' : 'GST Invoice Downloaded',
        `${filename} saved — open in any browser to print or share.`,
      );
    } else {
      const html = buildStatementHtml(entries, seller, buyer);
      const filename = `Khaata_Statement_${slug}.html`;
      triggerBlobDownload(html, filename, 'text/html;charset=utf-8');
      onExported(
        lang === 'hi' ? 'Statement Bill Download Ho Gaya' : 'Statement Downloaded',
        `${filename} saved.`,
      );
    }
  };

  const handlePrint = () => {
    window.print();
    onExported(
      lang === 'hi' ? 'Print / PDF Khul Gaya' : 'Print / Save PDF Opened',
      docType === 'invoice' && selectedDelivery
        ? `Printing ${selectedDelivery.invoiceNo} for ${buyer.name}.`
        : `Printing Khaata Statement for ${buyer.name}.`,
    );
  };

  const handleConnectGmail = async () => {
    setEmailError(null);
    setConnectingGmail(true);
    try {
      await connectGmailWithGoogle();
      setHasGmailToken(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not connect Gmail.';
      setEmailError(msg);
    } finally {
      setConnectingGmail(false);
    }
  };

  const handleRequestConfirmSend = (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    setEmailSentMsg(null);
    if (!isValidEmailAddress(recipientEmail)) {
      setEmailError(
        lang === 'hi'
          ? 'Kripya sahi email address daalein (jaise shop@example.com).'
          : 'Please enter a valid recipient email address (e.g. shop@example.com).',
      );
      return;
    }
    if (!getGmailAccessToken()) {
      setHasGmailToken(false);
      setEmailError(
        lang === 'hi'
          ? 'Pehle Google se Gmail connect karein.'
          : 'Please connect your Gmail account with Google Sign-In first.',
      );
      return;
    }
    setConfirmSendOpen(true);
  };

  const handleConfirmAndSendEmail = async () => {
    const token = getGmailAccessToken();
    if (!token) {
      setConfirmSendOpen(false);
      setHasGmailToken(false);
      setEmailError('Please sign in with Google to connect Gmail before sending.');
      return;
    }

    setSendingEmail(true);
    setEmailError(null);
    try {
      await sendDocumentViaGmail({
        accessToken: token,
        to: recipientEmail.trim(),
        subject: computedSubject,
        note: emailNote.trim() || undefined,
        seller,
        buyer,
        docType,
        delivery: selectedDelivery,
        entries,
      });

      const docLabel =
        docType === 'invoice' && selectedDelivery
          ? `Invoice ${selectedDelivery.invoiceNo}`
          : 'Khaata Statement';
      const sentMsg =
        lang === 'hi'
          ? `${docLabel} ${recipientEmail.trim()} par Gmail se bhej diya gaya.`
          : `${docLabel} was sent to ${recipientEmail.trim()} via Gmail.`;

      setConfirmSendOpen(false);
      setEmailSentMsg(sentMsg);
      onExported(
        lang === 'hi' ? 'Invoice Email Bhej Diya Gaya' : 'Invoice Emailed via Gmail',
        sentMsg,
      );
    } catch (err) {
      setConfirmSendOpen(false);
      if (err instanceof GmailAuthError) {
        setHasGmailToken(false);
      }
      setEmailError(err instanceof Error ? err.message : 'Failed to send email via Gmail.');
    } finally {
      setSendingEmail(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-export-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4 overflow-y-auto print:static print:bg-white print:p-0"
    >
      <div className="w-full max-w-3xl rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden my-auto print:border-0 print:shadow-none print:max-w-none relative">
        {/* Modal Header (hidden in print) */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div>
            <h2 id="invoice-export-title" className="text-lg font-bold text-slate-900">
              {lang === 'hi'
                ? 'Invoice Export ya Email Karein'
                : 'Export or Email GST Invoice'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {buyer.name} · {activeDeliveries.length}{' '}
              {activeDeliveries.length === 1 ? 'GST invoice' : 'GST invoices'}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Document Switcher & Invoice Selector (hidden in print) */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setDocType('invoice')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                docType === 'invoice'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'hi' ? 'GST Invoice' : 'GST Tax Invoice'} ({activeDeliveries.length})
            </button>
            <button
              type="button"
              onClick={() => setDocType('statement')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                docType === 'statement'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'hi' ? 'Khaata Statement' : 'Khaata Statement'} ({entries.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {docType === 'invoice' && activeDeliveries.length > 0 && (
              <select
                value={selectedDelivery?.invoiceNo ?? ''}
                onChange={(e) => setSelectedInvoiceNo(e.target.value)}
                aria-label="Select invoice"
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-semibold text-slate-900"
              >
                {activeDeliveries.map((d) => (
                  <option key={d.invoiceNo} value={d.invoiceNo}>
                    {d.invoiceNo} · {formatInrClient(d.totalPaise)}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={!isDocReady}
              onClick={() => {
                setShowEmailPanel((v) => !v);
                setEmailError(null);
              }}
              className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors disabled:opacity-40 whitespace-nowrap cursor-pointer ${
                showEmailPanel
                  ? 'bg-[#1D4ED8] text-white'
                  : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{lang === 'hi' ? 'Email Bhejein' : 'Send via Email'}</span>
            </button>
          </div>
        </div>

        {/* Send via Gmail Composer Panel (hidden in print) */}
        {showEmailPanel && isDocReady && (
          <div className="px-5 py-4 bg-blue-50/60 border-b border-blue-200 space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">
                {lang === 'hi'
                  ? 'Retailer ke Email par Gmail se Bill Bhejein'
                  : 'Send Invoice to Retailer Email via Gmail'}
              </div>
              {seller.email && (
                <div className="text-[11px] text-slate-600 font-mono">
                  From: {seller.email}
                </div>
              )}
            </div>

            {emailError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-900"
              >
                {emailError}
              </div>
            )}

            {emailSentMsg && (
              <div
                role="status"
                className="rounded-lg bg-emerald-50 border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-950 flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{emailSentMsg}</span>
              </div>
            )}

            {!hasGmailToken ? (
              <div className="rounded-xl bg-white border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700 max-w-md leading-relaxed">
                  {lang === 'hi'
                    ? 'Gmail se invoice bhejne ke liye ek baar Google se permission dein.'
                    : 'Sign in with Google to grant permission to send this invoice from your Gmail account.'}
                </div>
                <button
                  type="button"
                  disabled={connectingGmail}
                  onClick={() => void handleConnectGmail()}
                  className="inline-flex items-center gap-2.5 min-h-[44px] px-4 py-2 rounded-lg bg-white border border-slate-300 shadow-xs text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {connectingGmail ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                  ) : (
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                  )}
                  <span>
                    {connectingGmail ? 'Connecting...' : 'Sign in with Google'}
                  </span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleRequestConfirmSend} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="invoice-recipient-email"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      {lang === 'hi' ? 'Retailer Email ID *' : 'Recipient Email *'}
                    </label>
                    <input
                      id="invoice-recipient-email"
                      type="email"
                      required
                      maxLength={120}
                      value={recipientEmail}
                      onChange={(e) => setRecipientEmail(e.target.value)}
                      placeholder="retailer@example.com"
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="invoice-email-note"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      {lang === 'hi' ? 'Message / Note (Optional)' : 'Optional Note'}
                    </label>
                    <input
                      id="invoice-email-note"
                      type="text"
                      maxLength={240}
                      value={emailNote}
                      onChange={(e) => setEmailNote(e.target.value)}
                      placeholder={
                        lang === 'hi'
                          ? 'Jaise: Kripya 7 din mein payment karein'
                          : 'e.g. Please settle via UPI within 7 days'
                      }
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px] text-slate-600 truncate max-w-md">
                    <span className="font-semibold">Subject:</span> {computedSubject}
                  </div>
                  <button
                    type="submit"
                    disabled={sendingEmail}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-1.5 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{lang === 'hi' ? 'Review & Send Email' : 'Review & Send Email'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Printable Document Preview */}
        <div
          id="printable-invoice-sheet"
          className="p-6 max-h-[55vh] overflow-y-auto print:max-h-none print:overflow-visible print:p-0"
        >
          {docType === 'invoice' ? (
            selectedDelivery ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-300">
                  <div>
                    <div className="text-xs font-semibold text-slate-500">GST TAX INVOICE</div>
                    <h3 className="text-xl font-bold text-slate-900 mt-0.5">{seller.shopName}</h3>
                    <div className="text-xs text-slate-600 mt-0.5">
                      <span>{seller.ownerName}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span>GST State {seller.stateCode}</span>
                      {seller.phone && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono">{seller.phone}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-base font-bold text-slate-900">
                      {selectedDelivery.invoiceNo}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {new Date(selectedDelivery.createdAt).toLocaleString('en-IN')}
                    </div>
                    <div className="text-xs font-medium text-slate-700 mt-0.5">
                      {isIntraStateSupply(selectedDelivery.supplyType)
                        ? 'Intra-State (CGST + SGST)'
                        : 'Inter-State (IGST)'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg border border-slate-200 p-3.5">
                    <div className="text-slate-500 font-medium">Billed To</div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">{buyer.name}</div>
                    <div className="text-slate-600 mt-0.5 font-mono">
                      {buyer.retailerId} · GST State {buyer.stateCode}
                    </div>
                    {buyer.email && (
                      <div className="text-slate-600 mt-0.5 font-mono">{buyer.email}</div>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3.5">
                    <div className="text-slate-500 font-medium">Account Status</div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5 font-mono tabular-nums">
                      Balance: {formatInrClient(buyer.balancePaise)}
                    </div>
                    <div className="text-slate-600 mt-0.5 font-mono tabular-nums">
                      Credit Limit: {formatInrClient(buyer.creditLimitPaise)}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <th className="py-2.5 px-3">Item</th>
                        <th className="py-2.5 px-3 text-right">Qty</th>
                        <th className="py-2.5 px-3 text-right">Rate</th>
                        <th className="py-2.5 px-3 text-right">Taxable</th>
                        <th className="py-2.5 px-3 text-right">GST</th>
                        <th className="py-2.5 px-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {selectedDelivery.lines.map((line) => (
                        <tr key={line.skuId}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{line.skuName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{line.skuId}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {line.qtyBase} {line.baseUnit}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatInrClient(line.unitPricePaise)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatInrClient(line.taxablePaise)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {line.gstRatePct}%
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatInrClient(line.totalPaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="ml-auto w-full sm:w-72 rounded-lg border border-slate-200 p-4 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Taxable Value</span>
                    <span className="font-mono tabular-nums">
                      {formatInrClient(selectedDelivery.taxablePaise)}
                    </span>
                  </div>
                  {isIntraStateSupply(selectedDelivery.supplyType) ? (
                    <>
                      <div className="flex justify-between">
                        <span className="text-slate-600">CGST</span>
                        <span className="font-mono tabular-nums">
                          {formatInrClient(selectedDelivery.cgstPaise)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-600">SGST</span>
                        <span className="font-mono tabular-nums">
                          {formatInrClient(selectedDelivery.sgstPaise)}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between">
                      <span className="text-slate-600">IGST</span>
                      <span className="font-mono tabular-nums">
                        {formatInrClient(selectedDelivery.igstPaise)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-slate-300 text-sm font-bold text-slate-900">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">
                      {formatInrClient(selectedDelivery.totalPaise)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">
                  {lang === 'hi'
                    ? `${buyer.name} ka abhi koi naya GST invoice nahi bana hai.`
                    : `No GST invoices created yet for ${buyer.name}.`}
                </p>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  {lang === 'hi'
                    ? 'Niche gray Bolein button se delivery confirm karein to GST invoice yahan export aur email ke liye ready ho jayega. Tab tak aap Khaata Statement export ya email kar sakte hain.'
                    : 'Confirm a delivery by voice or text to generate a GST invoice here, or switch to Khaata Statement to export or email their current balance now.'}
                </p>
                <button
                  type="button"
                  onClick={() => setDocType('statement')}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer"
                >
                  {lang === 'hi' ? 'Khaata Statement Dekhein' : 'Switch to Khaata Statement'}
                </button>
              </div>
            )
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-slate-300">
                <div>
                  <div className="text-xs font-semibold text-slate-500">KHAATA STATEMENT</div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{seller.shopName}</h3>
                  <div className="text-xs text-slate-600">
                    {buyer.name} ({buyer.retailerId}) · GST State {buyer.stateCode}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">Outstanding Balance</div>
                  <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatInrClient(buyer.balancePaise)}
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Entry</th>
                      <th className="py-2.5 px-3">Kind</th>
                      <th className="py-2.5 px-3">Ref</th>
                      <th className="py-2.5 px-3">Time</th>
                      <th className="py-2.5 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {entries.map((e) => (
                      <tr key={e.entryId}>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{e.entryId}</td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                          {e.kind}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-800">{e.ref}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums">
                          {formatTimeShort(e.createdAt)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                          {e.amountPaise > 0 ? '+' : ''}
                          {formatInrClient(e.amountPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Export Actions Footer (hidden in print) */}
        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5 print:hidden">
          <button
            type="button"
            disabled={!isDocReady}
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{lang === 'hi' ? 'CSV Download' : 'Download CSV'}</span>
          </button>

          <button
            type="button"
            disabled={!isDocReady}
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>{lang === 'hi' ? 'Bill Download' : 'Download Bill'}</span>
          </button>

          <button
            type="button"
            disabled={!isDocReady}
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>{lang === 'hi' ? 'Print / PDF' : 'Print / Save PDF'}</span>
          </button>
        </div>

        {/* Explicit User Confirmation Dialog for Gmail Send (MANDATORY before sending email) */}
        {confirmSendOpen && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-email-title"
            className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/60 p-4 print:hidden"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4">
              <div>
                <h3 id="confirm-email-title" className="text-base font-bold text-slate-900">
                  {lang === 'hi'
                    ? 'Gmail se Email Bhejne ki Pushti Karein'
                    : 'Confirm Sending Email via Gmail'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {lang === 'hi'
                    ? 'Yeh bill aapke Gmail account se niche diye gaye email address par bheja jayega:'
                    : 'This will send an email directly from your Gmail account with the details below:'}
                </p>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">To</span>
                  <span className="font-mono font-semibold text-slate-900 break-all">
                    {recipientEmail.trim()}
                  </span>
                </div>
                {seller.email && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">From</span>
                    <span className="font-mono text-slate-800 break-all">{seller.email}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Document</span>
                  <span className="font-semibold text-slate-900">
                    {docType === 'invoice' && selectedDelivery
                      ? `${selectedDelivery.invoiceNo} (${formatInrClient(selectedDelivery.totalPaise)})`
                      : `Khaata Statement (${buyer.name})`}
                  </span>
                </div>
                <div className="pt-1 border-t border-slate-200 text-slate-700">
                  <span className="text-slate-500">Subject:</span> {computedSubject}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={sendingEmail}
                  onClick={() => setConfirmSendOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  {lang === 'hi' ? 'Radd Karein' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={sendingEmail}
                  onClick={() => void handleConfirmAndSendEmail()}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {sendingEmail ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {sendingEmail
                      ? lang === 'hi'
                        ? 'Bhej raha hai...'
                        : 'Sending...'
                      : lang === 'hi'
                        ? 'Haan, Email Bhejein'
                        : 'Confirm & Send Email'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
