/**
 * Pure deterministic partial-damage & short-delivery dispute validation (Section 7).
 * No I/O, no side effects, no LLM arithmetic.
 */

import { CATALOG_BY_ID } from './catalog.ts';
import { computeClampedCreditGst, type SupplyType } from './gst.ts';
import type { DamageKind } from './lexicon.ts';
import { formatInr, mulDivPaise, type Paise } from './money.ts';

export type HardFailureCode =
  | 'SKU_NOT_ON_INVOICE'
  | 'OVER_CLAIM'
  | 'PARTITIVE_EXCEEDS_PACK'
  | 'CONTAINER_EXCEEDS_DELIVERY'
  | 'BAD_DAMAGE_PCT'
  | 'NOTHING_CLAIMABLE';

export type SoftFailureCode =
  | 'VALUE_ABOVE_AUTO_LIMIT'
  | 'RATIO_ABOVE_AUTO_LIMIT'
  | 'WINDOW_EXPIRED'
  | 'FREQUENT_CLAIMANT'
  | 'PHOTO_REQUIRED';

export interface InvoiceLine {
  skuId: string;
  skuName: string;
  baseUnit: string;
  qtyBase: number;
  unitPricePaise: Paise; // original invoice price per base unit
  gstRatePct: number;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
  spokenSummary: string;
}

export interface DeliveryRecord {
  deliveryId: string;
  invoiceNo: string;
  retailerId: string;
  retailerStateCode: string;
  supplyType: SupplyType;
  createdAt: Date;
  lines: InvoiceLine[];
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
  undone: boolean;
}

export interface DamageClaimInput {
  skuId: string;
  qtyBase: number;
  pct: number; // 1..100
  kind: DamageKind;
  containerBase?: number;
  rawPhrase?: string;
}

export interface PriorSkuClaim {
  qtyBase: number;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
}

export interface DamagePolicy {
  autoMaxCreditPaise: Paise; // ₹1,000.00 => 100000 paise
  autoMaxRatioPct: number; // 5% of invoice taxable
  maxWindowHours: number; // 72h
  maxRecentClaims7d: number; // >= 3 escalates
  photoRequiredAbovePaise: Paise; // > ₹1,000.00
}

export const DEFAULT_DAMAGE_POLICY: DamagePolicy = {
  autoMaxCreditPaise: 100000, // ₹1,000.00
  autoMaxRatioPct: 5,
  maxWindowHours: 72,
  maxRecentClaims7d: 3,
  photoRequiredAbovePaise: 100000, // ₹1,000.00
};

export interface CreditNoteLine {
  skuId: string;
  skuName: string;
  baseUnit: string;
  qtyBase: number;
  damagePct: number;
  damageKind: DamageKind;
  invoiceUnitPricePaise: Paise;
  gstRatePct: number;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
}

export interface DamageAssessment {
  decision: 'REJECT' | 'NEEDS_SUPERVISOR' | 'AUTO_APPROVE';
  hardFailure?: HardFailureCode;
  softReasons: SoftFailureCode[];
  speak: string;
  lines: CreditNoteLine[];
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
}

export interface AssessDamageParams {
  delivery: DeliveryRecord;
  claims: DamageClaimInput[];
  priorBySku: Record<string, PriorSkuClaim>;
  recentClaimCount7d: number;
  now: Date;
  policy?: DamagePolicy;
  photoAttached: boolean;
}

export function assessDamage(params: AssessDamageParams): DamageAssessment {
  const policy = params.policy ?? DEFAULT_DAMAGE_POLICY;
  const { delivery, claims, priorBySku, recentClaimCount7d, now, photoAttached } = params;

  if (claims.length === 0) {
    return {
      decision: 'REJECT',
      hardFailure: 'NOTHING_CLAIMABLE',
      softReasons: [],
      speak: 'Koi damage item nahi bataya gaya, claim create nahi hua.',
      lines: [],
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalTaxPaise: 0,
      totalPaise: 0,
    };
  }

  const invoiceLineBySku = new Map(delivery.lines.map((l) => [l.skuId, l]));

  // Track cumulative qty within this claim batch as well (in case same SKU appears twice)
  const batchQtyBySku = new Map<string, number>();
  const batchTaxBySku = new Map<string, { cgst: Paise; sgst: Paise; igst: Paise }>();

  const creditLines: CreditNoteLine[] = [];

  for (const claim of claims) {
    if (!Number.isInteger(claim.pct) || claim.pct < 1 || claim.pct > 100) {
      return reject(
        'BAD_DAMAGE_PCT',
        `Damage percentage ${claim.pct}% galat hai — 1 se 100 ke beech hona chahiye.`,
      );
    }

    if (!Number.isInteger(claim.qtyBase) || claim.qtyBase <= 0) {
      return reject(
        'NOTHING_CLAIMABLE',
        'Claim quantity zero se zyada honi chahiye.',
      );
    }

    const invLine = invoiceLineBySku.get(claim.skuId);
    if (!invLine) {
      const skuName = CATALOG_BY_ID[claim.skuId]?.name ?? claim.skuId;
      return reject(
        'SKU_NOT_ON_INVOICE',
        `${skuName} invoice ${delivery.invoiceNo} par nahi hai, isliye damage claim reject hua.`,
      );
    }

    // Partitive validation
    if (claim.containerBase !== undefined) {
      if (claim.qtyBase > claim.containerBase) {
        return reject(
          'PARTITIVE_EXCEEDS_PACK',
          `${invLine.skuName}: ${claim.containerBase} ${invLine.baseUnit} ke pack mein se ${claim.qtyBase} ${invLine.baseUnit} damage nahi ho sakte.`,
        );
      }
      if (claim.containerBase > invLine.qtyBase) {
        return reject(
          'CONTAINER_EXCEEDS_DELIVERY',
          `${invLine.skuName}: invoice ${delivery.invoiceNo} par sirf ${invLine.qtyBase} ${invLine.baseUnit} deliver hue the, ${claim.containerBase} ${invLine.baseUnit} nahi.`,
        );
      }
    }

    const prior = priorBySku[claim.skuId] ?? { qtyBase: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    const alreadyInBatch = batchQtyBySku.get(claim.skuId) ?? 0;
    const totalPriorQty = prior.qtyBase + alreadyInBatch;
    const remaining = Math.max(0, invLine.qtyBase - totalPriorQty);

    if (totalPriorQty + claim.qtyBase > invLine.qtyBase) {
      return reject(
        'OVER_CLAIM',
        `${invLine.skuName} ka over-claim reject hua: deliver hue ${invLine.qtyBase} ${invLine.baseUnit}, pehle claim ${totalPriorQty}, bache sirf ${remaining} ${invLine.baseUnit}, aur aapne ${claim.qtyBase} claim kiye.`,
      );
    }

    // Valuation at ORIGINAL INVOICE price (never today's price)
    // taxable = q2(qty * invoicePrice * pct / 100)
    const grossPaise = claim.qtyBase * invLine.unitPricePaise;
    const taxablePaise = mulDivPaise(grossPaise, claim.pct, 100);

    const priorBatchTax = batchTaxBySku.get(claim.skuId) ?? { cgst: 0, sgst: 0, igst: 0 };
    const gst = computeClampedCreditGst({
      claimTaxablePaise: taxablePaise,
      invoiceGstRatePct: invLine.gstRatePct,
      retailerStateCode: delivery.retailerStateCode,
      invoiceLineCgstPaise: invLine.cgstPaise,
      invoiceLineSgstPaise: invLine.sgstPaise,
      invoiceLineIgstPaise: invLine.igstPaise,
      priorClaimedCgstPaise: prior.cgstPaise + priorBatchTax.cgst,
      priorClaimedSgstPaise: prior.sgstPaise + priorBatchTax.sgst,
      priorClaimedIgstPaise: prior.igstPaise + priorBatchTax.igst,
    });

    batchQtyBySku.set(claim.skuId, alreadyInBatch + claim.qtyBase);
    batchTaxBySku.set(claim.skuId, {
      cgst: priorBatchTax.cgst + gst.cgstPaise,
      sgst: priorBatchTax.sgst + gst.sgstPaise,
      igst: priorBatchTax.igst + gst.igstPaise,
    });

    creditLines.push({
      skuId: invLine.skuId,
      skuName: invLine.skuName,
      baseUnit: invLine.baseUnit,
      qtyBase: claim.qtyBase,
      damagePct: claim.pct,
      damageKind: claim.kind,
      invoiceUnitPricePaise: invLine.unitPricePaise,
      gstRatePct: invLine.gstRatePct,
      taxablePaise: gst.taxablePaise,
      cgstPaise: gst.cgstPaise,
      sgstPaise: gst.sgstPaise,
      igstPaise: gst.igstPaise,
      totalTaxPaise: gst.totalTaxPaise,
      totalPaise: gst.totalPaise,
    });
  }

  const totalTaxable = creditLines.reduce((s, l) => s + l.taxablePaise, 0);
  const totalCgst = creditLines.reduce((s, l) => s + l.cgstPaise, 0);
  const totalSgst = creditLines.reduce((s, l) => s + l.sgstPaise, 0);
  const totalIgst = creditLines.reduce((s, l) => s + l.igstPaise, 0);
  const totalTax = totalCgst + totalSgst + totalIgst;
  const totalCredit = totalTaxable + totalTax;

  if (totalCredit <= 0) {
    return reject('NOTHING_CLAIMABLE', 'Claim ki rashi zero hai.');
  }

  // Evaluate soft policy checks (escalation to supervisor)
  const softReasons: SoftFailureCode[] = [];

  if (totalCredit > policy.autoMaxCreditPaise) {
    softReasons.push('VALUE_ABOVE_AUTO_LIMIT');
  }

  // credit taxable / invoice taxable > 5% (using exact integer cross-multiplication)
  // totalTaxable / delivery.taxablePaise > autoMaxRatioPct / 100
  if (
    delivery.taxablePaise > 0 &&
    BigInt(totalTaxable) * 100n > BigInt(delivery.taxablePaise) * BigInt(policy.autoMaxRatioPct)
  ) {
    softReasons.push('RATIO_ABOVE_AUTO_LIMIT');
  }

  const ageMs = now.getTime() - delivery.createdAt.getTime();
  const ageHours = ageMs / (1000 * 60 * 60);
  if (ageHours > policy.maxWindowHours) {
    softReasons.push('WINDOW_EXPIRED');
  }

  if (recentClaimCount7d >= policy.maxRecentClaims7d) {
    softReasons.push('FREQUENT_CLAIMANT');
  }

  if (totalCredit > policy.photoRequiredAbovePaise && !photoAttached) {
    softReasons.push('PHOTO_REQUIRED');
  }

  const decision = softReasons.length > 0 ? 'NEEDS_SUPERVISOR' : 'AUTO_APPROVE';

  const taxLabel =
    delivery.supplyType === 'INTRA_STATE'
      ? `CGST+SGST ${formatInr(totalTax)}`
      : `IGST ${formatInr(totalTax)}`;

  const reasonSummary =
    softReasons.length > 0
      ? ` Supervisor approval zaroori hai (${softReasons.join(', ')}).`
      : ' Auto-approve ke liye eligible hai.';

  return {
    decision,
    softReasons,
    speak: `Credit note: taxable ${formatInr(totalTaxable)}, ${taxLabel}, total ${formatInr(totalCredit)}.${reasonSummary}`,
    lines: creditLines,
    taxablePaise: totalTaxable,
    cgstPaise: totalCgst,
    sgstPaise: totalSgst,
    igstPaise: totalIgst,
    totalTaxPaise: totalTax,
    totalPaise: totalCredit,
  };
}

function reject(hardFailure: HardFailureCode, speak: string): DamageAssessment {
  return {
    decision: 'REJECT',
    hardFailure,
    softReasons: [],
    speak,
    lines: [],
    taxablePaise: 0,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    totalTaxPaise: 0,
    totalPaise: 0,
  };
}
