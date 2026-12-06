/**
 * Deterministic GST calculation engine (Section 6).
 * Uses integer paise and ROUND_HALF_UP only. Zero floating-point money.
 *
 * Intra-state (placeOfSupply === HOME_GST_STATE):
 *   half = q2(taxable * rate / 200)
 *   CGST = half, SGST = half (symmetric)
 * Inter-state:
 *   IGST = q2(taxable * rate / 100)
 * Credit notes reuse the original invoice line's rate and clamp cumulative
 * reversed tax per SKU so total reversed tax never exceeds originally charged tax.
 */

import { HOME_GST_STATE } from './catalog.ts';
import { mulDivPaise, type Paise } from './money.ts';

export type SupplyType = 'INTRA_STATE' | 'INTER_STATE';

export interface GstBreakdown {
  supplyType: SupplyType;
  taxablePaise: Paise;
  gstRatePct: number;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
}

export function computeGst(
  taxablePaise: Paise,
  gstRatePct: number,
  retailerStateCode: string,
  homeStateCode: string = HOME_GST_STATE,
): GstBreakdown {
  const supplyType: SupplyType =
    retailerStateCode === homeStateCode ? 'INTRA_STATE' : 'INTER_STATE';

  if (gstRatePct === 0 || taxablePaise === 0) {
    return {
      supplyType,
      taxablePaise,
      gstRatePct,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalTaxPaise: 0,
      totalPaise: taxablePaise,
    };
  }

  if (supplyType === 'INTRA_STATE') {
    const half = mulDivPaise(taxablePaise, gstRatePct, 200);
    const totalTaxPaise = half * 2;
    return {
      supplyType,
      taxablePaise,
      gstRatePct,
      cgstPaise: half,
      sgstPaise: half,
      igstPaise: 0,
      totalTaxPaise,
      totalPaise: taxablePaise + totalTaxPaise,
    };
  }

  const igstPaise = mulDivPaise(taxablePaise, gstRatePct, 100);
  return {
    supplyType,
    taxablePaise,
    gstRatePct,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise,
    totalTaxPaise: igstPaise,
    totalPaise: taxablePaise + igstPaise,
  };
}

/**
 * Compute credit-note GST for a single SKU line, clamping reversed tax so that
 * priorReversedTax + thisTax <= originalInvoiceLineTax.
 */
export function computeClampedCreditGst(params: {
  claimTaxablePaise: Paise;
  invoiceGstRatePct: number;
  retailerStateCode: string;
  invoiceLineCgstPaise: Paise;
  invoiceLineSgstPaise: Paise;
  invoiceLineIgstPaise: Paise;
  priorClaimedCgstPaise: Paise;
  priorClaimedSgstPaise: Paise;
  priorClaimedIgstPaise: Paise;
  homeStateCode?: string;
}): GstBreakdown {
  const raw = computeGst(
    params.claimTaxablePaise,
    params.invoiceGstRatePct,
    params.retailerStateCode,
    params.homeStateCode ?? HOME_GST_STATE,
  );

  if (raw.supplyType === 'INTRA_STATE') {
    const maxCgst = Math.max(0, params.invoiceLineCgstPaise - params.priorClaimedCgstPaise);
    const maxSgst = Math.max(0, params.invoiceLineSgstPaise - params.priorClaimedSgstPaise);
    // Keep CGST and SGST symmetric while clamped to remaining invoice tax
    const halfCap = Math.min(maxCgst, maxSgst);
    const cgstPaise = Math.min(raw.cgstPaise, halfCap);
    const sgstPaise = Math.min(raw.sgstPaise, halfCap);
    const totalTaxPaise = cgstPaise + sgstPaise;
    return {
      supplyType: 'INTRA_STATE',
      taxablePaise: params.claimTaxablePaise,
      gstRatePct: params.invoiceGstRatePct,
      cgstPaise,
      sgstPaise,
      igstPaise: 0,
      totalTaxPaise,
      totalPaise: params.claimTaxablePaise + totalTaxPaise,
    };
  }

  const maxIgst = Math.max(0, params.invoiceLineIgstPaise - params.priorClaimedIgstPaise);
  const igstPaise = Math.min(raw.igstPaise, maxIgst);
  return {
    supplyType: 'INTER_STATE',
    taxablePaise: params.claimTaxablePaise,
    gstRatePct: params.invoiceGstRatePct,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise,
    totalTaxPaise: igstPaise,
    totalPaise: params.claimTaxablePaise + igstPaise,
  };
}
