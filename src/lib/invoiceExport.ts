import { formatInrClient } from './format.ts';

export interface InvoiceLineExportDto {
  skuId: string;
  skuName: string;
  baseUnit: string;
  qtyBase: number;
  unitPricePaise: number;
  gstRatePct: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  totalPaise: number;
  spokenSummary: string;
}

export interface DeliveryExportDto {
  deliveryId: string;
  invoiceNo: string;
  retailerId: string;
  retailerStateCode: string;
  supplyType: 'INTRA' | 'INTER' | 'INTRA_STATE' | 'INTER_STATE';
  createdAt: string;
  lines: InvoiceLineExportDto[];
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  totalPaise: number;
  undone: boolean;
}

export function isIntraStateSupply(supplyType: string): boolean {
  return supplyType === 'INTRA' || supplyType === 'INTRA_STATE';
}

export interface StatementEntryExportDto {
  entryId: string;
  kind: string;
  ref: string;
  note: string;
  createdAt: string;
  amountPaise: number;
  reversed: boolean;
}

export interface SellerExportInfo {
  shopName: string;
  ownerName: string;
  stateCode: string;
  email?: string;
  phone?: string;
}

export interface BuyerExportInfo {
  retailerId: string;
  name: string;
  stateCode: string;
  balancePaise: number;
  creditLimitPaise: number;
  email?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(value: string | number): string {
  let str = String(value);
  // Neutralize spreadsheet formula injection when opened in Excel/Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function paiseToDecimal(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}${rupees}.${rem}`;
}

export function safeFileSlug(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'export';
}

export function buildInvoiceCsv(
  delivery: DeliveryExportDto,
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
): string {
  const rows: Array<Array<string | number>> = [
    ['GST TAX INVOICE', delivery.invoiceNo],
    ['Seller', seller.shopName, 'Seller GST State', seller.stateCode],
    ['Buyer', buyer.name, 'Buyer GST State', buyer.stateCode],
    ['Supply Type', isIntraStateSupply(delivery.supplyType) ? 'Intra-State (CGST+SGST)' : 'Inter-State (IGST)'],
    ['Date', new Date(delivery.createdAt).toLocaleString('en-IN')],
    [],
    [
      'SKU',
      'Item',
      'Qty',
      'Unit',
      'Rate (INR)',
      'Taxable (INR)',
      'GST %',
      'CGST (INR)',
      'SGST (INR)',
      'IGST (INR)',
      'Total (INR)',
    ],
  ];

  for (const line of delivery.lines) {
    rows.push([
      line.skuId,
      line.skuName,
      line.qtyBase,
      line.baseUnit,
      paiseToDecimal(line.unitPricePaise),
      paiseToDecimal(line.taxablePaise),
      line.gstRatePct,
      paiseToDecimal(line.cgstPaise),
      paiseToDecimal(line.sgstPaise),
      paiseToDecimal(line.igstPaise),
      paiseToDecimal(line.totalPaise),
    ]);
  }

  rows.push([]);
  rows.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    paiseToDecimal(delivery.taxablePaise),
    '',
    paiseToDecimal(delivery.cgstPaise),
    paiseToDecimal(delivery.sgstPaise),
    paiseToDecimal(delivery.igstPaise),
    paiseToDecimal(delivery.totalPaise),
  ]);

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
}

export function buildStatementCsv(
  entries: StatementEntryExportDto[],
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
): string {
  const rows: Array<Array<string | number>> = [
    ['KHAATA LEDGER STATEMENT'],
    ['Seller', seller.shopName, 'Seller GST State', seller.stateCode],
    ['Retailer', buyer.name, 'Retailer ID', buyer.retailerId],
    ['Current Balance (INR)', paiseToDecimal(buyer.balancePaise), 'Credit Limit (INR)', paiseToDecimal(buyer.creditLimitPaise)],
    ['Generated On', new Date().toLocaleString('en-IN')],
    [],
    ['Entry ID', 'Kind', 'Reference', 'Note', 'Date', 'Reversed', 'Amount (INR)'],
  ];

  for (const e of entries) {
    rows.push([
      e.entryId,
      e.kind,
      e.ref,
      e.note,
      new Date(e.createdAt).toLocaleString('en-IN'),
      e.reversed ? 'Yes' : 'No',
      paiseToDecimal(e.amountPaise),
    ]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
}

export function buildInvoiceHtml(
  delivery: DeliveryExportDto,
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
): string {
  const lineRows = delivery.lines
    .map(
      (line) => `
      <tr>
        <td><strong>${escapeHtml(line.skuName)}</strong><br/><span class="muted">${escapeHtml(line.skuId)}</span></td>
        <td class="num">${line.qtyBase} ${escapeHtml(line.baseUnit)}</td>
        <td class="num">${escapeHtml(formatInrClient(line.unitPricePaise))}</td>
        <td class="num">${escapeHtml(formatInrClient(line.taxablePaise))}</td>
        <td class="num">${line.gstRatePct}%</td>
        <td class="num">${escapeHtml(formatInrClient(line.cgstPaise))}</td>
        <td class="num">${escapeHtml(formatInrClient(line.sgstPaise))}</td>
        <td class="num">${escapeHtml(formatInrClient(line.igstPaise))}</td>
        <td class="num"><strong>${escapeHtml(formatInrClient(line.totalPaise))}</strong></td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>GST Invoice ${escapeHtml(delivery.invoiceNo)} - ${escapeHtml(buyer.name)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; background: #fff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 22px; }
    .muted { color: #64748b; font-size: 12px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; }
    .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 9px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; color: #475569; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals { margin-top: 20px; margin-left: auto; width: 320px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; }
    .totals-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; }
    .grand { border-top: 1px solid #0f172a; margin-top: 8px; padding-top: 8px; font-size: 16px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>GST Tax Invoice</h1>
      <div class="muted">${escapeHtml(seller.shopName)} · State Code ${escapeHtml(seller.stateCode)}</div>
      ${seller.ownerName ? `<div class="muted">Owner: ${escapeHtml(seller.ownerName)}</div>` : ''}
      ${seller.phone ? `<div class="muted">Phone: ${escapeHtml(seller.phone)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div><strong>Invoice #${escapeHtml(delivery.invoiceNo)}</strong></div>
      <div class="muted">Date: ${escapeHtml(new Date(delivery.createdAt).toLocaleString('en-IN'))}</div>
      <div class="muted">${isIntraStateSupply(delivery.supplyType) ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}</div>
    </div>
  </div>

  <div class="grid">
    <div class="box">
      <div class="muted">Billed To</div>
      <div><strong>${escapeHtml(buyer.name)}</strong></div>
      <div class="muted">Retailer ID: ${escapeHtml(buyer.retailerId)} · GST State: ${escapeHtml(buyer.stateCode)}</div>
    </div>
    <div class="box">
      <div class="muted">Account Summary</div>
      <div>Current Outstanding: <strong>${escapeHtml(formatInrClient(buyer.balancePaise))}</strong></div>
      <div class="muted">Credit Limit: ${escapeHtml(formatInrClient(buyer.creditLimitPaise))}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Qty</th>
        <th class="num">Rate</th>
        <th class="num">Taxable</th>
        <th class="num">GST</th>
        <th class="num">CGST</th>
        <th class="num">SGST</th>
        <th class="num">IGST</th>
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>
      ${lineRows}
    </tbody>
  </table>

  <div class="totals">
    <div class="totals-row"><span>Taxable Value</span><span class="num">${escapeHtml(formatInrClient(delivery.taxablePaise))}</span></div>
    <div class="totals-row"><span>CGST</span><span class="num">${escapeHtml(formatInrClient(delivery.cgstPaise))}</span></div>
    <div class="totals-row"><span>SGST</span><span class="num">${escapeHtml(formatInrClient(delivery.sgstPaise))}</span></div>
    <div class="totals-row"><span>IGST</span><span class="num">${escapeHtml(formatInrClient(delivery.igstPaise))}</span></div>
    <div class="totals-row grand"><span>Grand Total</span><span class="num">${escapeHtml(formatInrClient(delivery.totalPaise))}</span></div>
  </div>
</body>
</html>`;
}

export function buildStatementHtml(
  entries: StatementEntryExportDto[],
  seller: SellerExportInfo,
  buyer: BuyerExportInfo,
): string {
  const rows = entries
    .map(
      (e) => `
      <tr>
        <td>${escapeHtml(e.entryId)}</td>
        <td>${escapeHtml(e.kind)}${e.reversed ? ' (reversed)' : ''}</td>
        <td>${escapeHtml(e.ref)}</td>
        <td>${escapeHtml(e.note)}</td>
        <td>${escapeHtml(new Date(e.createdAt).toLocaleString('en-IN'))}</td>
        <td class="num">${e.amountPaise > 0 ? '+' : ''}${escapeHtml(formatInrClient(e.amountPaise))}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Khaata Statement - ${escapeHtml(buyer.name)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; background: #fff; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    h1 { margin: 0; font-size: 22px; }
    .muted { color: #64748b; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 9px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; color: #475569; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Khaata Ledger Statement</h1>
      <div class="muted">${escapeHtml(seller.shopName)} · State ${escapeHtml(seller.stateCode)}</div>
    </div>
    <div style="text-align:right">
      <div><strong>${escapeHtml(buyer.name)}</strong> (${escapeHtml(buyer.retailerId)})</div>
      <div class="muted">Outstanding Balance: ${escapeHtml(formatInrClient(buyer.balancePaise))}</div>
      <div class="muted">Generated: ${escapeHtml(new Date().toLocaleString('en-IN'))}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Entry</th>
        <th>Kind</th>
        <th>Reference</th>
        <th>Note</th>
        <th>Date</th>
        <th class="num">Amount (INR)</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
}

export function triggerBlobDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
