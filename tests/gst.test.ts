import { describe, expect, it } from 'vitest';
import { computeClampedCreditGst, computeGst } from '../src/core/gst.ts';
import { formatInr, q2 } from '../src/core/money.ts';

describe('Money & GST deterministic calculations', () => {
  it('rounds HALF_UP to 2 decimals cleanly', () => {
    expect(q2('0.125')).toBe(13); // 0.13
    expect(q2('0.135')).toBe(14); // 0.14
    expect(formatInr(123456750)).toBe('₹12,34,567.50');
    expect(formatInr(494550)).toBe('₹4,945.50');
  });

  it('computes 1000 @18% intra-state CGST 90.00 + SGST 90.00', () => {
    const res = computeGst(100000, 18, '27', '27');
    expect(res.supplyType).toBe('INTRA_STATE');
    expect(res.cgstPaise).toBe(9000);
    expect(res.sgstPaise).toBe(9000);
    expect(res.igstPaise).toBe(0);
    expect(res.totalTaxPaise).toBe(18000);
    expect(res.totalPaise).toBe(118000);
  });

  it('computes 1000 @18% inter-state IGST 180.00', () => {
    const res = computeGst(100000, 18, '24', '27');
    expect(res.supplyType).toBe('INTER_STATE');
    expect(res.cgstPaise).toBe(0);
    expect(res.sgstPaise).toBe(0);
    expect(res.igstPaise).toBe(18000);
    expect(res.totalPaise).toBe(118000);
  });

  it('computes 0% GST as zero tax', () => {
    const res = computeGst(38500, 0, '27', '27');
    expect(res.totalTaxPaise).toBe(0);
    expect(res.totalPaise).toBe(38500);
  });

  it('property test: 300 random valid claim sequences never exceed invoice tax (intra & inter, 0/5/12/18%)', () => {
    const rates = [0, 5, 12, 18];
    let s = 987654321;
    const rand = () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };

    for (let run = 0; run < 300; run++) {
      const rate = rates[run % rates.length];
      const state = run % 2 === 0 ? '27' : '24';
      const qtyDelivered = 10 + Math.floor(rand() * 200);
      const unitPricePaise = 100 + Math.floor(rand() * 50000);
      const invoiceTaxable = qtyDelivered * unitPricePaise;
      const invGst = computeGst(invoiceTaxable, rate, state, '27');

      let remaining = qtyDelivered;
      let priorCgst = 0;
      let priorSgst = 0;
      let priorIgst = 0;

      const steps = 1 + Math.floor(rand() * 12);
      for (let step = 0; step < steps && remaining > 0; step++) {
        const claimQty =
          step === steps - 1
            ? remaining
            : Math.max(1, Math.floor(rand() * Math.min(remaining, 25)) + 1);
        const clampedQty = Math.min(claimQty, remaining);
        const pct = 1 + Math.floor(rand() * 100);
        const claimTaxable = Math.round((clampedQty * unitPricePaise * pct) / 100);

        const cnGst = computeClampedCreditGst({
          claimTaxablePaise: claimTaxable,
          invoiceGstRatePct: rate,
          retailerStateCode: state,
          invoiceLineCgstPaise: invGst.cgstPaise,
          invoiceLineSgstPaise: invGst.sgstPaise,
          invoiceLineIgstPaise: invGst.igstPaise,
          priorClaimedCgstPaise: priorCgst,
          priorClaimedSgstPaise: priorSgst,
          priorClaimedIgstPaise: priorIgst,
        });

        priorCgst += cnGst.cgstPaise;
        priorSgst += cnGst.sgstPaise;
        priorIgst += cnGst.igstPaise;
        remaining -= clampedQty;

        // Symmetry invariant for intra-state
        expect(cnGst.cgstPaise).toBe(cnGst.sgstPaise);
      }

      const cumulativeTax = priorCgst + priorSgst + priorIgst;
      expect(cumulativeTax).toBeLessThanOrEqual(invGst.totalTaxPaise);
    }
  });
});
