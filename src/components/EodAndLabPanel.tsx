import React, { useState } from 'react';
import { CheckCircle2, Loader2, Play } from 'lucide-react';
import { formatInrClient } from '../lib/format.ts';
import { t, type Lang } from '../lib/i18n.ts';

export interface EodRecentEntryDto {
  entryId: string;
  retailerId: string;
  retailerName: string;
  kind: 'INVOICE' | 'CREDIT_NOTE' | 'PAYMENT' | 'REVERSAL';
  ref: string;
  note: string;
  amountPaise: number;
  createdAt: string;
  reversed: boolean;
}

export interface EodDto {
  speak: string;
  data?: {
    deliveryCount: number;
    totalInvoicedPaise: number;
    totalTaxPaise?: number;
    creditNoteCount: number;
    totalCreditNotesPaise: number;
    netSalesPaise?: number;
    paymentCount: number;
    totalPaymentsPaise: number;
    pendingApprovalCount: number;
    totalReceivablesPaise: number;
    recentEntries?: EodRecentEntryDto[];
    retailers: Array<{
      retailerId: string;
      name: string;
      stateCode: string;
      balancePaise: number;
      creditLimitPaise: number;
    }>;
  };
}

export interface CatalogSkuDto {
  skuId: string;
  name: string;
  hsn: string;
  gstRatePct: number;
  baseUnit: string;
  pricePaise: number;
  packTable: Record<string, number>;
  defaultUnit: string;
  typicalMax: number;
}

interface SimReportDto {
  seed: number;
  totalRuns: number;
  counts: {
    CORRECT_CLEAN: number;
    CORRECT_FLAGGED: number;
    CLARIFY: number;
    WRONG_BUT_FLAGGED: number;
    SILENT_ERROR: number;
  };
  silentErrorRate: number;
  safeRate: number;
  exampleFlagged: Array<{
    clean: string;
    perturbed: string;
    mutation: string;
    flags: string[];
    resolvedQtyBase?: number;
  }>;
  exampleClarify: Array<{
    clean: string;
    perturbed: string;
    mutation: string;
    clarifyCode?: string;
  }>;
  note: string;
}

interface EodAndLabPanelProps {
  lang: Lang;
  eod: EodDto | null;
  catalog: CatalogSkuDto[];
}

export const EodAndLabPanel: React.FC<EodAndLabPanelProps> = ({ lang, eod, catalog }) => {
  const [runs, setRuns] = useState(5000);
  const [seed, setSeed] = useState(42);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<SimReportDto | null>(null);

  const runSim = async () => {
    setRunning(true);
    try {
      const res = await fetch('/api/eval/noise-sim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runs, seed }),
      });
      if (res.ok) {
        setReport((await res.json()) as SimReportDto);
      }
    } finally {
      setRunning(false);
    }
  };

  const d = eod?.data;

  return (
    <div className="space-y-6">
      {/* End-of-Day Digest */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-lg font-bold text-slate-900">{t(lang, 'eodTitle')}</h2>
        {eod?.speak && <p className="text-sm text-slate-700 mt-1.5 leading-relaxed">{eod.speak}</p>}

        {d && (
          <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Deliveries ({d.deliveryCount})</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
                {formatInrClient(d.totalInvoicedPaise)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Credit Notes ({d.creditNoteCount})</div>
              <div className="font-mono text-xl font-bold text-emerald-800 tabular-nums mt-1">
                {formatInrClient(d.totalCreditNotesPaise)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">UPI Payments ({d.paymentCount})</div>
              <div className="font-mono text-xl font-bold text-emerald-800 tabular-nums mt-1">
                {formatInrClient(d.totalPaymentsPaise)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">
                Total Receivables · {d.pendingApprovalCount} Pending
              </div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
                {formatInrClient(d.totalReceivablesPaise)}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Proof Point C: Interactive Noisy Hinglish Parser Benchmark */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t(lang, 'labTitle')}</h2>
            <p className="text-xs text-slate-600 mt-0.5 max-w-2xl">
              Live server-side perturbation test (dropped/swapped/duplicated letters, fillers, stutters, junk tokens, imperative tails, homophones, truncation). Measures transcript-level parser safety — NOT acoustic ASR robustness.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={runs}
              onChange={(e) => setRuns(Number(e.target.value))}
              aria-label="Number of perturbations"
              className="min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-xs font-semibold text-slate-900"
            >
              <option value={2000}>2,000 runs</option>
              <option value={5000}>5,000 runs</option>
              <option value={10000}>10,000 runs</option>
              <option value={25000}>25,000 runs</option>
            </select>
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              aria-label="Random seed"
              className="w-24 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs text-slate-900"
            />
            <button
              type="button"
              disabled={running}
              onClick={() => void runSim()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {running ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {t(lang, 'runBenchmark')}
            </button>
          </div>
        </div>

        {report && (
          <div className="mt-5 space-y-5 pt-4 border-t border-slate-200">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <div>
                <div className="text-xs text-slate-500">Silent Errors</div>
                <div
                  className={`font-mono text-2xl font-bold tabular-nums mt-1 flex items-center gap-1.5 ${
                    report.counts.SILENT_ERROR === 0 ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
                  {report.counts.SILENT_ERROR === 0 && <CheckCircle2 className="w-5 h-5" />}
                  {report.counts.SILENT_ERROR}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {(report.silentErrorRate * 100).toFixed(3)}% of {report.totalRuns.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Correct Clean</div>
                <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-1">
                  {report.counts.CORRECT_CLEAN.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Correct Flagged</div>
                <div className="font-mono text-xl font-bold text-blue-800 tabular-nums mt-1">
                  {report.counts.CORRECT_FLAGGED.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Clarify Asked</div>
                <div className="font-mono text-xl font-bold text-amber-800 tabular-nums mt-1">
                  {report.counts.CLARIFY.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Wrong but Flagged</div>
                <div className="font-mono text-xl font-bold text-amber-800 tabular-nums mt-1">
                  {report.counts.WRONG_BUT_FLAGGED.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <h4 className="text-xs font-bold text-slate-700 mb-2">
                  Sample Flagged Perturbations (forced strong read-back)
                </h4>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                  {report.exampleFlagged.slice(0, 5).map((ex, idx) => (
                    <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-slate-900">&ldquo;{ex.perturbed}&rdquo;</span>
                        <span className="text-slate-500 ml-2">({ex.mutation})</span>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-amber-900 shrink-0">
                        {ex.flags.join(', ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-700 mb-2">
                  Sample Clarifications (blocked silent misread)
                </h4>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg text-xs">
                  {report.exampleClarify.slice(0, 5).map((ex, idx) => (
                    <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-slate-900">&ldquo;{ex.perturbed}&rdquo;</span>
                        <span className="text-slate-500 ml-2">({ex.mutation})</span>
                      </div>
                      <span className="font-mono text-[11px] font-semibold text-amber-900 shrink-0">
                        {ex.clarifyCode}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Seed SKU Catalog Reference (explicitly labelled DEMO DATA) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-base font-bold text-slate-900">
            Wholesale SKU &amp; Trade-Unit Pack Table (DEMO DATA)
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Demonstration prices and GST rates. Base units are strictly integer; fractional base units are rejected with a spoken question.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Item</th>
                <th className="py-3 px-4">HSN</th>
                <th className="py-3 px-4 text-right">GST</th>
                <th className="py-3 px-4 text-right">Base Price</th>
                <th className="py-3 px-4">Pack Conversions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {catalog.map((sku) => (
                <tr key={sku.skuId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono font-semibold text-slate-900">{sku.skuId}</td>
                  <td className="py-3 px-4 text-slate-900 font-medium">{sku.name}</td>
                  <td className="py-3 px-4 font-mono text-slate-600">{sku.hsn}</td>
                  <td className="py-3 px-4 font-mono text-right text-slate-800 tabular-nums">
                    {sku.gstRatePct}%
                  </td>
                  <td className="py-3 px-4 font-mono text-right text-slate-900 tabular-nums">
                    {formatInrClient(sku.pricePaise)} / {sku.baseUnit}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-700">
                    {Object.entries(sku.packTable)
                      .map(([u, n]) => `${u}=${n}`)
                      .join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
