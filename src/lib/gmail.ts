/**
 * Client-side Gmail API email sender for GST Tax Invoices and Khaata Statements.
 * Uses the in-memory Google OAuth access token (scope: gmail.send) obtained via
 * Firebase Auth GoogleAuthProvider. Never sends without explicit user confirmation.
 */

import { clearGmailAccessToken } from './firebase.ts';
import { formatInrClient } from './format.ts';
import {
  buildInvoiceHtml,
  buildStatementHtml,
  isIntraStateSupply,
  type BuyerExportInfo,
  type DeliveryExportDto,
  type SellerExportInfo,
  type StatementEntryExportDto,
} from './invoiceExport.ts';

const EMAIL_RE = /^[^\s@<>",;\\]{1,64}@[^\s@<>",;\\]{1,255}\.[^\s@<>",;\\]{2,}$/;

export class GmailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GmailAuthError';
  }
}

export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim();
  return clean.length > 0 && clean.length <= 120 && !/[\r\n]/.test(clean) && EMAIL_RE.test(clean);
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeUtf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeRfc2047Utf8Header(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

function buildInvoicePlainText(
  delivery: DeliveryExportDto,
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
  note?: string,
): string {
  const lines = [
    `GST TAX INVOICE — ${delivery.invoiceNo}`,
    `From: ${seller.shopName} (${seller.ownerName}, GST State ${seller.stateCode})`,
    `To: ${buyer.name} (${buyer.retailerId}, GST State ${buyer.stateCode})`,
    `Date: ${new Date(delivery.createdAt).toLocaleString('en-IN')}`,
    '',
    'Items:',
    ...delivery.lines.map(
      (l) =>
        `- ${l.skuName}: ${l.qtyBase} ${l.baseUnit} x ${formatInrClient(l.unitPricePaise)} | GST ${l.gstRatePct}% | Total ${formatInrClient(l.totalPaise)}`,
    ),
    '',
    `Taxable Value: ${formatInrClient(delivery.taxablePaise)}`,
    ...(isIntraStateSupply(delivery.supplyType)
      ? [
          `CGST: ${formatInrClient(delivery.cgstPaise)}`,
          `SGST: ${formatInrClient(delivery.sgstPaise)}`,
        ]
      : [`IGST: ${formatInrClient(delivery.igstPaise)}`]),
    `Grand Total: ${formatInrClient(delivery.totalPaise)}`,
    `Current Account Balance: ${formatInrClient(buyer.balancePaise)}`,
  ];
  if (note?.trim()) {
    lines.push('', `Note: ${note.trim()}`);
  }
  return lines.join('\n');
}

function buildStatementPlainText(
  entries: StatementEntryExportDto[],
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
  note?: string,
): string {
  const lines = [
    `KHAATA STATEMENT — ${buyer.name}`,
    `From: ${seller.shopName} (${seller.ownerName})`,
    `Outstanding Balance: ${formatInrClient(buyer.balancePaise)}`,
    `Credit Limit: ${formatInrClient(buyer.creditLimitPaise)}`,
    '',
    'Entries:',
    ...entries.map(
      (e) =>
        `- ${e.entryId} | ${e.kind} | ${e.ref} | ${e.amountPaise > 0 ? '+' : ''}${formatInrClient(e.amountPaise)}`,
    ),
  ];
  if (note?.trim()) {
    lines.push('', `Note: ${note.trim()}`);
  }
  return lines.join('\n');
}

function buildMultipartMime(params: {
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
}): string {
  const boundary = `khaataflow_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safeTo = sanitizeHeaderValue(params.to);
  const safeSubject = encodeRfc2047Utf8Header(params.subject);

  return [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.textBody,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    params.htmlBody,
    '',
    `--${boundary}--`,
  ].join('\r\n');
}

export async function sendDocumentViaGmail(params: {
  accessToken: string;
  to: string;
  subject: string;
  note?: string;
  seller: SellerExportInfo;
  buyer: BuyerExportInfo;
  docType: 'invoice' | 'statement';
  delivery?: DeliveryExportDto | null;
  entries: StatementEntryExportDto[];
}): Promise<{ id: string }> {
  const cleanTo = params.to.trim();
  if (!isValidEmailAddress(cleanTo)) {
    throw new Error('Please enter a valid recipient email address.');
  }

  let textBody: string;
  let htmlBody: string;

  if (params.docType === 'invoice' && params.delivery) {
    textBody = buildInvoicePlainText(params.delivery, params.seller, params.buyer, params.note);
    htmlBody = buildInvoiceHtml(params.delivery, params.seller, params.buyer);
  } else {
    textBody = buildStatementPlainText(params.entries, params.seller, params.buyer, params.note);
    htmlBody = buildStatementHtml(params.entries, params.seller, params.buyer);
  }

  const noteText = params.note?.trim();
  if (noteText) {
    const escapedNote = noteText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    htmlBody = htmlBody.replace(
      '</body>',
      () =>
        `<p style="margin-top:16px;padding:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;"><strong>Note:</strong> ${escapedNote}</p></body>`,
    );
  }

  const mime = buildMultipartMime({
    to: cleanTo,
    subject: params.subject,
    textBody,
    htmlBody,
  });

  const raw = encodeUtf8ToBase64Url(mime);
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (res.status === 401 || res.status === 403) {
    clearGmailAccessToken();
    throw new GmailAuthError(
      'Your Gmail session expired or lacks send permission. Please sign in with Google again to connect Gmail.',
    );
  }

  if (!res.ok) {
    let errDetail = `Gmail API error (${res.status})`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body?.error?.message) errDetail = body.error.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errDetail);
  }

  const sent = (await res.json()) as { id?: string };
  return { id: sent.id ?? 'sent' };
}
