/**
 * KhaataFlow deterministic workflow service (Section 8).
 * Every mutating action follows two-step commit:
 *   propose -> spoken Hinglish read-back -> explicit user confirm -> policy check -> commit.
 * All arithmetic uses integer paise and exact GST rules; clock is injectable for tests.
 */

import { CATALOG_BY_ID, DEMO_DATA_NOTICE, HOME_GST_STATE, RETAILERS, type Retailer } from './catalog.ts';
import {
  DEFAULT_DAMAGE_POLICY,
  assessDamage,
  type DamageAssessment,
  type DamageClaimInput,
  type DamagePolicy,
  type DeliveryRecord,
  type InvoiceLine,
} from './damage.ts';
import { computeGst, type SupplyType } from './gst.ts';
import { formatInr, formatPlainInr, q2, type Paise } from './money.ts';
import { ClarifyError } from './parser.ts';
import {
  buildStrongConfirmPrompt,
  resolveDamageItem,
  resolveDeliveryItem,
  resolveRetailer,
} from './resolve.ts';
import {
  KhaataStore,
  type ApprovalRecord,
  type ClaimRecord,
  type LedgerEntry,
  type TraceEvent,
} from './store.ts';

export type ActionStatus =
  | 'OK'
  | 'NEEDS_CLARIFICATION'
  | 'AWAITING_CONFIRMATION'
  | 'COMMITTED'
  | 'PENDING_SUPERVISOR'
  | 'REJECTED_BY_POLICY'
  | 'CANCELLED'
  | 'UNDONE'
  | 'ERROR';

export interface ServiceResponse {
  status: ActionStatus;
  speak: string;
  flags?: string[];
  proposalId?: string;
  approvalId?: string;
  invoiceNo?: string;
  creditNoteNo?: string;
  claimId?: string;
  clarifyCode?: string;
  hardFailure?: string;
  softReasons?: string[];
  replayed?: boolean;
  data?: Record<string, unknown>;
}

interface DeliveryProposalPayload {
  retailerId: string;
  retailerName: string;
  retailerStateCode: string;
  supplyType: SupplyType;
  lines: InvoiceLine[];
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
  creditBreachAtProposal: boolean;
}

interface DamageProposalPayload {
  retailerId: string;
  retailerName: string;
  deliveryId: string;
  invoiceNo: string;
  claims: DamageClaimInput[];
  assessment: DamageAssessment;
  photoAttached: boolean;
}

const PROPOSAL_TTL_MS = 15 * 60 * 1000; // 15 minutes
const UNDO_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

export class KhaataService {
  readonly store: KhaataStore;
  private nowFn: () => Date;
  private damagePolicy: DamagePolicy;

  constructor(options?: {
    store?: KhaataStore;
    now?: () => Date;
    damagePolicy?: DamagePolicy;
  }) {
    this.nowFn = options?.now ?? (() => new Date());
    this.store = options?.store ?? new KhaataStore(this.nowFn());
    this.damagePolicy = options?.damagePolicy ?? DEFAULT_DAMAGE_POLICY;
  }

  setClock(nowFn: () => Date): void {
    this.nowFn = nowFn;
  }

  now(): Date {
    return this.nowFn();
  }

  private logTrace(
    tool: string,
    actor: string,
    args: Record<string, unknown>,
    resp: ServiceResponse,
  ): ServiceResponse {
    this.store.recordEvent({
      tool,
      actor,
      args,
      status: resp.status,
      flags: resp.flags ?? [],
      speak: resp.speak,
      timestamp: this.now(),
      metadata: {
        proposalId: resp.proposalId,
        approvalId: resp.approvalId,
        invoiceNo: resp.invoiceNo,
        creditNoteNo: resp.creditNoteNo,
        clarifyCode: resp.clarifyCode,
        hardFailure: resp.hardFailure,
        softReasons: resp.softReasons,
      },
    });
    return resp;
  }

  lookupRetailer(retailerName: string, actor = 'agent'): ServiceResponse {
    try {
      const { retailer, flags } = resolveRetailer(retailerName);
      const balance = this.store.getBalancePaise(retailer.retailerId);
      const available = retailer.creditLimitPaise - balance;
      const taxMode =
        retailer.stateCode === HOME_GST_STATE ? 'intra-state (CGST+SGST)' : 'inter-state (IGST)';

      const speak = `${retailer.name} (${taxMode}): baaki rashi ${formatInr(balance)}, credit limit ${formatInr(retailer.creditLimitPaise)}, bachi hui credit ${formatInr(Math.max(0, available))}.`;

      return this.logTrace('lookup_retailer', actor, { retailerName }, {
        status: 'OK',
        speak,
        flags,
        data: {
          retailerId: retailer.retailerId,
          retailerName: retailer.name,
          stateCode: retailer.stateCode,
          balancePaise: balance,
          creditLimitPaise: retailer.creditLimitPaise,
          availableCreditPaise: available,
          isDemoData: true,
        },
      });
    } catch (err) {
      if (err instanceof ClarifyError) {
        return this.logTrace('lookup_retailer', actor, { retailerName }, {
          status: 'NEEDS_CLARIFICATION',
          speak: err.speak,
          clarifyCode: err.code,
        });
      }
      throw err;
    }
  }

  proposeDelivery(
    retailerName: string,
    items: string[],
    actor = 'agent',
  ): ServiceResponse {
    try {
      if (!items || items.length === 0) {
        throw new ClarifyError('NO_QTY', 'Koi item nahi bataya — item aur quantity bolo.');
      }

      const { retailer, flags: rFlags } = resolveRetailer(retailerName);
      const allFlags = new Set<string>(rFlags);
      const mergedBySku = new Map<
        string,
        { skuId: string; qtyBase: number; spokenParts: string[] }
      >();

      for (const rawItem of items) {
        const resolved = resolveDeliveryItem(rawItem);
        for (const f of resolved.flags) allFlags.add(f);
        const existing = mergedBySku.get(resolved.sku.skuId);
        if (existing) {
          existing.qtyBase += resolved.qtyBase;
          existing.spokenParts.push(resolved.spokenSummary);
        } else {
          mergedBySku.set(resolved.sku.skuId, {
            skuId: resolved.sku.skuId,
            qtyBase: resolved.qtyBase,
            spokenParts: [resolved.spokenSummary],
          });
        }
      }

      const lines: InvoiceLine[] = [];
      let totalTaxable = 0;
      let totalCgst = 0;
      let totalSgst = 0;
      let totalIgst = 0;

      for (const entry of mergedBySku.values()) {
        const sku = CATALOG_BY_ID[entry.skuId];
        const taxablePaise = entry.qtyBase * sku.pricePaise;
        const gst = computeGst(taxablePaise, sku.gstRatePct, retailer.stateCode, HOME_GST_STATE);
        totalTaxable += gst.taxablePaise;
        totalCgst += gst.cgstPaise;
        totalSgst += gst.sgstPaise;
        totalIgst += gst.igstPaise;

        // Recompute clean spoken summary if merged duplicates
        const spokenSummary =
          entry.spokenParts.length === 1
            ? entry.spokenParts[0]
            : `${entry.spokenParts.join(' + ')} (kul ${entry.qtyBase} ${sku.baseUnit})`;

        lines.push({
          skuId: sku.skuId,
          skuName: sku.name,
          baseUnit: sku.baseUnit,
          qtyBase: entry.qtyBase,
          unitPricePaise: sku.pricePaise,
          gstRatePct: sku.gstRatePct,
          taxablePaise: gst.taxablePaise,
          cgstPaise: gst.cgstPaise,
          sgstPaise: gst.sgstPaise,
          igstPaise: gst.igstPaise,
          totalTaxPaise: gst.totalTaxPaise,
          totalPaise: gst.totalPaise,
          spokenSummary,
        });
      }

      const totalTax = totalCgst + totalSgst + totalIgst;
      const totalPaise = totalTaxable + totalTax;
      const supplyType: SupplyType =
        retailer.stateCode === HOME_GST_STATE ? 'INTRA_STATE' : 'INTER_STATE';

      const currentBalance = this.store.getBalancePaise(retailer.retailerId);
      const projectedBalance = currentBalance + totalPaise;
      const creditBreach = projectedBalance > retailer.creditLimitPaise;

      const flagList = Array.from(allFlags);
      const { strongConfirmPrompt } = buildStrongConfirmPrompt(flagList);

      const itemsSummary = lines
        .map((l) => `${l.spokenSummary} ${l.skuName}`)
        .join(', ');
      const taxStr =
        supplyType === 'INTRA_STATE'
          ? `CGST+SGST ${formatInr(totalTax)}`
          : `IGST ${formatInr(totalTax)}`;
      const creditWarning = creditBreach
        ? ` Dhyan dein: yeh bill credit limit (${formatInr(retailer.creditLimitPaise)}) se upar jaa raha hai (naya balance ${formatInr(projectedBalance)}) — confirm karne par supervisor approval ke liye jayega.`
        : '';
      const strongWarning = strongConfirmPrompt ? ` ${strongConfirmPrompt}` : '';

      const speak = `${retailer.name} ko: ${itemsSummary}. Taxable ${formatInr(totalTaxable)}, ${taxStr}, total ${formatInr(totalPaise)}.${creditWarning}${strongWarning} Sab sahi hai? Haan ya nahi bolo.`;

      const now = this.now();
      const proposalId = this.store.nextProposalId();
      const payload: DeliveryProposalPayload = {
        retailerId: retailer.retailerId,
        retailerName: retailer.name,
        retailerStateCode: retailer.stateCode,
        supplyType,
        lines,
        taxablePaise: totalTaxable,
        cgstPaise: totalCgst,
        sgstPaise: totalSgst,
        igstPaise: totalIgst,
        totalTaxPaise: totalTax,
        totalPaise,
        creditBreachAtProposal: creditBreach,
      };

      this.store.proposals.set(proposalId, {
        proposalId,
        kind: 'DELIVERY',
        retailerId: retailer.retailerId,
        status: 'AWAITING_CONFIRMATION',
        flags: flagList,
        payload,
        speak,
        actor,
        createdAt: now,
        expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
      });

      return this.logTrace('record_delivery', actor, { retailerName, items }, {
        status: 'AWAITING_CONFIRMATION',
        proposalId,
        flags: flagList,
        speak,
        data: {
          retailerId: retailer.retailerId,
          retailerName: retailer.name,
          supplyType,
          lines,
          taxablePaise: totalTaxable,
          cgstPaise: totalCgst,
          sgstPaise: totalSgst,
          igstPaise: totalIgst,
          totalTaxPaise: totalTax,
          totalPaise,
          creditBreach,
          projectedBalancePaise: projectedBalance,
        },
      });
    } catch (err) {
      if (err instanceof ClarifyError) {
        return this.logTrace('record_delivery', actor, { retailerName, items }, {
          status: 'NEEDS_CLARIFICATION',
          speak: err.speak,
          clarifyCode: err.code,
        });
      }
      throw err;
    }
  }

  proposeDamage(
    retailerName: string,
    damagedItems: string[],
    invoiceNo = '',
    photoAttached = false,
    actor = 'agent',
  ): ServiceResponse {
    try {
      if (!damagedItems || damagedItems.length === 0) {
        throw new ClarifyError('NO_QTY', 'Kaunsa item aur kitna damage hua hai? Bolo.');
      }

      const { retailer, flags: rFlags } = resolveRetailer(retailerName);
      const delivery = invoiceNo.trim()
        ? this.store.getDeliveryByInvoice(retailer.retailerId, invoiceNo)
        : this.store.getLatestActiveDelivery(retailer.retailerId);

      if (!delivery) {
        const msg = invoiceNo.trim()
          ? `${retailer.name} ke liye invoice ${invoiceNo} nahi mila.`
          : `${retailer.name} ke liye koi active delivery nahi mili jis par damage claim ho sake.`;
        return this.logTrace(
          'report_damage',
          actor,
          { retailerName, damagedItems, invoiceNo, photoAttached },
          {
            status: 'REJECTED_BY_POLICY',
            hardFailure: 'SKU_NOT_ON_INVOICE',
            speak: msg,
          },
        );
      }

      const allFlags = new Set<string>(rFlags);
      const claimInputs: DamageClaimInput[] = [];
      const spokenDescriptions: string[] = [];

      for (const rawItem of damagedItems) {
        const resolved = resolveDamageItem(rawItem);
        for (const f of resolved.flags) allFlags.add(f);
        claimInputs.push({
          skuId: resolved.sku.skuId,
          qtyBase: resolved.qtyBase,
          pct: resolved.damagePct,
          kind: resolved.damageKind,
          containerBase: resolved.containerBase,
          rawPhrase: rawItem,
        });
        const pctTag = resolved.damagePct < 100 ? ` (${resolved.damagePct}% damage)` : '';
        spokenDescriptions.push(`${resolved.spokenSummary} ${resolved.sku.name}${pctTag}`);
      }

      const priorBySku = this.store.getPriorClaimsForDelivery(delivery.deliveryId);
      const recentCount = this.store.getRecentClaimCount7d(retailer.retailerId, this.now());
      const assessment = assessDamage({
        delivery,
        claims: claimInputs,
        priorBySku,
        recentClaimCount7d: recentCount,
        now: this.now(),
        policy: this.damagePolicy,
        photoAttached,
      });

      const flagList = Array.from(allFlags);

      if (assessment.decision === 'REJECT') {
        return this.logTrace(
          'report_damage',
          actor,
          { retailerName, damagedItems, invoiceNo: delivery.invoiceNo, photoAttached },
          {
            status: 'REJECTED_BY_POLICY',
            hardFailure: assessment.hardFailure,
            flags: flagList,
            speak: assessment.speak,
          },
        );
      }

      const { strongConfirmPrompt } = buildStrongConfirmPrompt(flagList);
      const strongWarning = strongConfirmPrompt ? ` ${strongConfirmPrompt}` : '';
      const speak = `${retailer.name} (invoice ${delivery.invoiceNo}) damage claim: ${spokenDescriptions.join(', ')}. ${assessment.speak}${strongWarning} Kya yeh claim darj karun? Haan ya nahi bolo.`;

      const now = this.now();
      const proposalId = this.store.nextProposalId();
      const payload: DamageProposalPayload = {
        retailerId: retailer.retailerId,
        retailerName: retailer.name,
        deliveryId: delivery.deliveryId,
        invoiceNo: delivery.invoiceNo,
        claims: claimInputs,
        assessment,
        photoAttached,
      };

      this.store.proposals.set(proposalId, {
        proposalId,
        kind: 'DAMAGE',
        retailerId: retailer.retailerId,
        status: 'AWAITING_CONFIRMATION',
        flags: flagList,
        payload,
        speak,
        actor,
        createdAt: now,
        expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
      });

      return this.logTrace(
        'report_damage',
        actor,
        { retailerName, damagedItems, invoiceNo: delivery.invoiceNo, photoAttached },
        {
          status: 'AWAITING_CONFIRMATION',
          proposalId,
          flags: flagList,
          softReasons: assessment.softReasons,
          speak,
          data: {
            retailerId: retailer.retailerId,
            invoiceNo: delivery.invoiceNo,
            decision: assessment.decision,
            softReasons: assessment.softReasons,
            lines: assessment.lines,
            taxablePaise: assessment.taxablePaise,
            totalTaxPaise: assessment.totalTaxPaise,
            totalPaise: assessment.totalPaise,
          },
        },
      );
    } catch (err) {
      if (err instanceof ClarifyError) {
        return this.logTrace(
          'report_damage',
          actor,
          { retailerName, damagedItems, invoiceNo, photoAttached },
          {
            status: 'NEEDS_CLARIFICATION',
            speak: err.speak,
            clarifyCode: err.code,
          },
        );
      }
      throw err;
    }
  }

  confirmAction(proposalId: string, actor = 'agent'): ServiceResponse {
    const prop = this.store.proposals.get(proposalId);
    if (!prop) {
      return this.logTrace('confirm_pending_action', actor, { proposalId }, {
        status: 'ERROR',
        speak: `Proposal ${proposalId} nahi mila.`,
      });
    }

    // Idempotent replay if already confirmed
    if (prop.status === 'CONFIRMED' && prop.confirmResult) {
      return this.logTrace('confirm_pending_action', actor, { proposalId }, {
        ...(prop.confirmResult as unknown as ServiceResponse),
        replayed: true,
      });
    }

    if (prop.status === 'CANCELLED') {
      return this.logTrace('confirm_pending_action', actor, { proposalId }, {
        status: 'CANCELLED',
        proposalId,
        speak: `Proposal ${proposalId} pehle hi cancel ho chuka hai.`,
      });
    }

    if (this.now().getTime() > prop.expiresAt.getTime()) {
      prop.status = 'EXPIRED';
      return this.logTrace('confirm_pending_action', actor, { proposalId }, {
        status: 'ERROR',
        proposalId,
        speak: `Proposal ${proposalId} ka 15 minute ka samay khatam ho gaya hai. Kripya dobara boliye.`,
      });
    }

    if (prop.kind === 'DELIVERY') {
      return this.confirmDeliveryProposal(prop, actor);
    }
    return this.confirmDamageProposal(prop, actor);
  }

  private confirmDeliveryProposal(
    prop: {
      proposalId: string;
      status: string;
      payload: unknown;
      flags: string[];
      confirmResult?: Record<string, unknown>;
    },
    actor: string,
  ): ServiceResponse {
    const payload = prop.payload as DeliveryProposalPayload;
    const retailer = this.store.retailers.get(payload.retailerId)!;

    // Re-check credit limit AT COMMIT TIME (prevents race across concurrent proposals)
    const currentBalance = this.store.getBalancePaise(retailer.retailerId);
    const projected = currentBalance + payload.totalPaise;

    if (projected > retailer.creditLimitPaise) {
      const approvalId = this.store.nextApprovalId();
      const approval: ApprovalRecord = {
        approvalId,
        kind: 'CREDIT_BREACH',
        proposalId: prop.proposalId,
        retailerId: retailer.retailerId,
        retailerName: retailer.name,
        status: 'PENDING',
        reasons: ['CREDIT_LIMIT_EXCEEDED'],
        summary: `Delivery ${formatInr(payload.totalPaise)} (${payload.lines.map((l) => `${l.qtyBase} ${l.baseUnit} ${l.skuId}`).join(', ')}). Balance ${formatInr(currentBalance)} -> ${formatInr(projected)} > limit ${formatInr(retailer.creditLimitPaise)}.`,
        amountPaise: payload.totalPaise,
        requestedBy: actor,
        createdAt: this.now(),
      };
      this.store.approvals.set(approvalId, approval);
      prop.status = 'CONFIRMED';

      const resp: ServiceResponse = {
        status: 'PENDING_SUPERVISOR',
        proposalId: prop.proposalId,
        approvalId,
        flags: prop.flags,
        softReasons: ['CREDIT_LIMIT_EXCEEDED'],
        speak: `${retailer.name} ka balance ${formatInr(projected)} credit limit ${formatInr(retailer.creditLimitPaise)} se zyada ho raha hai. Delivery supervisor approval (${approvalId}) ke liye bhej di gayi hai — abhi khaate mein kuch nahi likha gaya.`,
        data: {
          approvalId,
          balancePaise: currentBalance,
          projectedBalancePaise: projected,
          creditLimitPaise: retailer.creditLimitPaise,
        },
      };
      prop.confirmResult = resp as unknown as Record<string, unknown>;
      return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, resp);
    }

    const resp = this.commitDelivery(payload, actor, prop.proposalId, prop.flags);
    prop.status = 'CONFIRMED';
    prop.confirmResult = resp as unknown as Record<string, unknown>;
    return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, resp);
  }

  private commitDelivery(
    payload: DeliveryProposalPayload,
    actor: string,
    proposalId: string,
    flags: string[],
    overrideNote?: string,
  ): ServiceResponse {
    const invoiceNo = this.store.nextInvoiceNo();
    const now = this.now();
    const delivery: DeliveryRecord = {
      deliveryId: `DEL-${invoiceNo}`,
      invoiceNo,
      retailerId: payload.retailerId,
      retailerStateCode: payload.retailerStateCode,
      supplyType: payload.supplyType,
      createdAt: now,
      lines: payload.lines,
      taxablePaise: payload.taxablePaise,
      cgstPaise: payload.cgstPaise,
      sgstPaise: payload.sgstPaise,
      igstPaise: payload.igstPaise,
      totalTaxPaise: payload.totalTaxPaise,
      totalPaise: payload.totalPaise,
      undone: false,
    };
    this.store.deliveries.push(delivery);

    this.store.appendLedger({
      retailerId: payload.retailerId,
      kind: 'INVOICE',
      amountPaise: payload.totalPaise,
      ref: invoiceNo,
      actor,
      note: overrideNote
        ? `Delivery ${invoiceNo} (${overrideNote})`
        : `Delivery ${invoiceNo}: ${payload.lines.map((l) => `${l.qtyBase} ${l.baseUnit} ${l.skuId}`).join(', ')}`,
      createdAt: now,
    });

    const newBalance = this.store.getBalancePaise(payload.retailerId);

    return {
      status: 'COMMITTED',
      proposalId,
      invoiceNo,
      flags,
      speak: `Delivery confirm ho gayi. Invoice ${invoiceNo} darj hua, total ${formatInr(payload.totalPaise)}. ${payload.retailerName} ka naya balance ${formatInr(newBalance)} hai.`,
      data: {
        invoiceNo,
        deliveryId: delivery.deliveryId,
        totalPaise: payload.totalPaise,
        newBalancePaise: newBalance,
      },
    };
  }

  private confirmDamageProposal(
    prop: {
      proposalId: string;
      status: string;
      payload: unknown;
      flags: string[];
      confirmResult?: Record<string, unknown>;
    },
    actor: string,
  ): ServiceResponse {
    const payload = prop.payload as DamageProposalPayload;
    const delivery = this.store.deliveries.find(
      (d) => d.deliveryId === payload.deliveryId && !d.undone,
    );
    if (!delivery) {
      return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, {
        status: 'REJECTED_BY_POLICY',
        speak: `Invoice ${payload.invoiceNo} ab active nahi hai, claim cancel ho gaya.`,
      });
    }

    // Re-run damage assessment AT COMMIT TIME to prevent concurrent over-claims
    const priorBySku = this.store.getPriorClaimsForDelivery(delivery.deliveryId);
    const recentCount = this.store.getRecentClaimCount7d(payload.retailerId, this.now());
    const assessment = assessDamage({
      delivery,
      claims: payload.claims,
      priorBySku,
      recentClaimCount7d: recentCount,
      now: this.now(),
      policy: this.damagePolicy,
      photoAttached: payload.photoAttached,
    });

    if (assessment.decision === 'REJECT') {
      prop.status = 'CONFIRMED';
      const resp: ServiceResponse = {
        status: 'REJECTED_BY_POLICY',
        proposalId: prop.proposalId,
        hardFailure: assessment.hardFailure,
        speak: assessment.speak,
      };
      prop.confirmResult = resp as unknown as Record<string, unknown>;
      return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, resp);
    }

    const now = this.now();
    const claimId = this.store.nextClaimId();

    if (assessment.decision === 'NEEDS_SUPERVISOR') {
      // Save claim as PENDING so pending claims block duplicate claims on the same units!
      const claim: ClaimRecord = {
        claimId,
        deliveryId: delivery.deliveryId,
        invoiceNo: delivery.invoiceNo,
        retailerId: payload.retailerId,
        status: 'PENDING',
        lines: assessment.lines,
        taxablePaise: assessment.taxablePaise,
        cgstPaise: assessment.cgstPaise,
        sgstPaise: assessment.sgstPaise,
        igstPaise: assessment.igstPaise,
        totalTaxPaise: assessment.totalTaxPaise,
        totalPaise: assessment.totalPaise,
        softReasons: assessment.softReasons,
        photoAttached: payload.photoAttached,
        createdAt: now,
        updatedAt: now,
      };
      this.store.claims.push(claim);

      const approvalId = this.store.nextApprovalId();
      const approval: ApprovalRecord = {
        approvalId,
        kind: 'DAMAGE_DISPUTE',
        proposalId: prop.proposalId,
        retailerId: payload.retailerId,
        retailerName: payload.retailerName,
        claimId,
        status: 'PENDING',
        reasons: assessment.softReasons,
        summary: `Damage claim on ${delivery.invoiceNo}: ${assessment.lines.map((l) => `${l.qtyBase} ${l.baseUnit} ${l.skuId} (${l.damagePct}% ${l.damageKind})`).join(', ')}. Credit note ${formatInr(assessment.totalPaise)}.`,
        amountPaise: assessment.totalPaise,
        requestedBy: actor,
        createdAt: now,
      };
      this.store.approvals.set(approvalId, approval);
      prop.status = 'CONFIRMED';

      const resp: ServiceResponse = {
        status: 'PENDING_SUPERVISOR',
        proposalId: prop.proposalId,
        approvalId,
        claimId,
        flags: prop.flags,
        softReasons: assessment.softReasons,
        speak: `Damage claim ${claimId} (${formatInr(assessment.totalPaise)}) supervisor approval (${approvalId}) ke liye bhej diya gaya hai (${assessment.softReasons.join(', ')}). Approval ke baad hi khaate mein adjust hoga.`,
        data: {
          approvalId,
          claimId,
          softReasons: assessment.softReasons,
          totalPaise: assessment.totalPaise,
        },
      };
      prop.confirmResult = resp as unknown as Record<string, unknown>;
      return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, resp);
    }

    // AUTO_APPROVE: commit credit note immediately
    const creditNoteNo = this.store.nextCreditNoteNo();
    const ledgerEntry = this.store.appendLedger({
      retailerId: payload.retailerId,
      kind: 'CREDIT_NOTE',
      amountPaise: -assessment.totalPaise,
      ref: creditNoteNo,
      actor,
      note: `Damage credit note ${creditNoteNo} on ${delivery.invoiceNo}`,
      createdAt: now,
    });

    const claim: ClaimRecord = {
      claimId,
      creditNoteNo,
      deliveryId: delivery.deliveryId,
      invoiceNo: delivery.invoiceNo,
      retailerId: payload.retailerId,
      status: 'COMMITTED',
      lines: assessment.lines,
      taxablePaise: assessment.taxablePaise,
      cgstPaise: assessment.cgstPaise,
      sgstPaise: assessment.sgstPaise,
      igstPaise: assessment.igstPaise,
      totalTaxPaise: assessment.totalTaxPaise,
      totalPaise: assessment.totalPaise,
      softReasons: [],
      photoAttached: payload.photoAttached,
      ledgerEntryId: ledgerEntry.entryId,
      createdAt: now,
      updatedAt: now,
    };
    this.store.claims.push(claim);

    const newBalance = this.store.getBalancePaise(payload.retailerId);
    prop.status = 'CONFIRMED';

    const resp: ServiceResponse = {
      status: 'COMMITTED',
      proposalId: prop.proposalId,
      claimId,
      creditNoteNo,
      flags: prop.flags,
      speak: `Damage claim auto-approve ho gaya. Credit note ${creditNoteNo} ban gaya hai, rashi ${formatInr(assessment.totalPaise)}. ${payload.retailerName} ka naya balance ${formatInr(newBalance)} hai.`,
      data: {
        claimId,
        creditNoteNo,
        totalPaise: assessment.totalPaise,
        newBalancePaise: newBalance,
      },
    };
    prop.confirmResult = resp as unknown as Record<string, unknown>;
    return this.logTrace('confirm_pending_action', actor, { proposalId: prop.proposalId }, resp);
  }

  cancelAction(proposalId: string, actor = 'agent'): ServiceResponse {
    const prop = this.store.proposals.get(proposalId);
    if (!prop) {
      return this.logTrace('cancel_pending_action', actor, { proposalId }, {
        status: 'ERROR',
        speak: `Proposal ${proposalId} nahi mila.`,
      });
    }
    if (prop.status === 'CONFIRMED') {
      return this.logTrace('cancel_pending_action', actor, { proposalId }, {
        status: 'ERROR',
        proposalId,
        speak: `Proposal ${proposalId} pehle hi confirm ho chuka hai; undo karne ke liye 'wapas karo' bolo.`,
      });
    }
    prop.status = 'CANCELLED';
    return this.logTrace('cancel_pending_action', actor, { proposalId }, {
      status: 'CANCELLED',
      proposalId,
      speak: `Theek hai, proposal ${proposalId} cancel kar diya gaya hai. Khaate mein koi badlav nahi hua.`,
    });
  }

  /**
   * Append a compensating REVERSAL entry for the most recent reversible ledger entry
   * within a 10-minute window. Cannot undo a delivery that still has a live claim.
   */
  undoLast(actor = 'agent'): ServiceResponse {
    const now = this.now();
    // Find latest reversible INVOICE or CREDIT_NOTE entry that has not been reversed
    let target: LedgerEntry | undefined;
    for (let i = this.store.ledger.length - 1; i >= 0; i--) {
      const e = this.store.ledger[i];
      if ((e.kind === 'INVOICE' || e.kind === 'CREDIT_NOTE') && !this.store.isReversed(e.entryId)) {
        target = e;
        break;
      }
    }

    if (!target) {
      return this.logTrace('undo_last_action', actor, {}, {
        status: 'ERROR',
        speak: 'Undo karne ke liye koi haal ki entry nahi mili.',
      });
    }

    if (now.getTime() - target.createdAt.getTime() > UNDO_WINDOW_MS) {
      return this.logTrace('undo_last_action', actor, {}, {
        status: 'REJECTED_BY_POLICY',
        speak: `Entry ${target.ref} ko 10 minute se zyada ho gaye hain, ab undo nahi ho sakta.`,
      });
    }

    if (target.kind === 'INVOICE') {
      const delivery = this.store.deliveries.find((d) => d.invoiceNo === target!.ref);
      if (delivery && this.store.hasLiveClaimForDelivery(delivery.deliveryId)) {
        return this.logTrace('undo_last_action', actor, {}, {
          status: 'REJECTED_BY_POLICY',
          speak: `Invoice ${target.ref} par active damage claim hai — pehle claim undo karo, phir delivery undo hogi.`,
        });
      }
      if (delivery) {
        delivery.undone = true;
      }
    } else if (target.kind === 'CREDIT_NOTE') {
      const claim = this.store.claims.find((c) => c.creditNoteNo === target!.ref);
      if (claim) {
        claim.status = 'REVERSED';
        claim.updatedAt = now;
      }
    }

    const revEntry = this.store.appendLedger({
      retailerId: target.retailerId,
      kind: 'REVERSAL',
      amountPaise: -target.amountPaise,
      ref: `REV-${target.ref}`,
      reverses: target.entryId,
      actor,
      note: `Reversal of ${target.kind} ${target.ref}`,
      createdAt: now,
    });

    const newBalance = this.store.getBalancePaise(target.retailerId);
    const retailer = this.store.retailers.get(target.retailerId)!;

    return this.logTrace('undo_last_action', actor, {}, {
      status: 'UNDONE',
      speak: `${target.ref} ko undo kar diya gaya hai (reversal ${revEntry.ref}). ${retailer.name} ka balance ab ${formatInr(newBalance)} hai.`,
      data: {
        reversedEntryId: target.entryId,
        reversalEntryId: revEntry.entryId,
        ref: target.ref,
        newBalancePaise: newBalance,
      },
    });
  }

  /**
   * Supervisor-only decision endpoint (NEVER exposed as an agent tool).
   * Returns conflict error if already decided (cannot be flipped).
   */
  decideApproval(
    approvalId: string,
    decision: 'APPROVE' | 'REJECT',
    supervisorActor: string,
    note = '',
  ): { ok: boolean; httpStatus: number; response: ServiceResponse } {
    const apr = this.store.approvals.get(approvalId);
    if (!apr) {
      return {
        ok: false,
        httpStatus: 404,
        response: { status: 'ERROR', speak: `Approval ${approvalId} nahi mila.` },
      };
    }

    if (apr.status !== 'PENDING') {
      return {
        ok: false,
        httpStatus: 409,
        response: {
          status: 'ERROR',
          approvalId,
          speak: `Approval ${approvalId} par pehle hi faisla (${apr.status}) ho chuka hai; badla nahi ja sakta.`,
        },
      };
    }

    const now = this.now();
    const prop = this.store.proposals.get(apr.proposalId);

    if (decision === 'REJECT') {
      apr.status = 'REJECTED';
      apr.decidedBy = supervisorActor;
      apr.decidedAt = now;
      apr.decisionNote = note || 'Rejected by supervisor';

      if (apr.claimId) {
        const claim = this.store.claims.find((c) => c.claimId === apr.claimId);
        if (claim) {
          claim.status = 'REJECTED';
          claim.updatedAt = now;
        }
      }

      const resp = this.logTrace(
        'supervisor_decide_approval',
        supervisorActor,
        { approvalId, decision, note },
        {
          status: 'REJECTED_BY_POLICY',
          approvalId,
          speak: `Supervisor ne ${approvalId} reject kar diya. Khaate mein koi badlav nahi hua.`,
        },
      );
      return { ok: true, httpStatus: 200, response: resp };
    }

    // APPROVE
    apr.status = 'APPROVED';
    apr.decidedBy = supervisorActor;
    apr.decidedAt = now;
    apr.decisionNote = note || 'Approved by supervisor override';

    if (apr.kind === 'CREDIT_BREACH') {
      const payload = prop!.payload as DeliveryProposalPayload;
      const committed = this.commitDelivery(
        payload,
        supervisorActor,
        apr.proposalId,
        prop!.flags,
        `Supervisor override ${approvalId}`,
      );
      const resp = this.logTrace(
        'supervisor_decide_approval',
        supervisorActor,
        { approvalId, decision, note },
        {
          ...committed,
          approvalId,
          speak: `Supervisor approval ${approvalId} manzoor hua. ${committed.speak}`,
        },
      );
      return { ok: true, httpStatus: 200, response: resp };
    }

    // DAMAGE_DISPUTE approval
    const claim = this.store.claims.find((c) => c.claimId === apr.claimId)!;
    const creditNoteNo = this.store.nextCreditNoteNo();
    const ledgerEntry = this.store.appendLedger({
      retailerId: claim.retailerId,
      kind: 'CREDIT_NOTE',
      amountPaise: -claim.totalPaise,
      ref: creditNoteNo,
      actor: supervisorActor,
      note: `Supervisor-approved credit note ${creditNoteNo} on ${claim.invoiceNo} (${approvalId})`,
      createdAt: now,
    });
    claim.status = 'COMMITTED';
    claim.creditNoteNo = creditNoteNo;
    claim.ledgerEntryId = ledgerEntry.entryId;
    claim.updatedAt = now;

    const newBalance = this.store.getBalancePaise(claim.retailerId);
    const resp = this.logTrace(
      'supervisor_decide_approval',
      supervisorActor,
      { approvalId, decision, note },
      {
        status: 'COMMITTED',
        approvalId,
        claimId: claim.claimId,
        creditNoteNo,
        speak: `Supervisor ne damage claim ${claim.claimId} approve kar diya. Credit note ${creditNoteNo} (${formatInr(claim.totalPaise)}) khaate mein jud gaya. Naya balance ${formatInr(newBalance)} hai.`,
        data: {
          claimId: claim.claimId,
          creditNoteNo,
          totalPaise: claim.totalPaise,
          newBalancePaise: newBalance,
        },
      },
    );
    return { ok: true, httpStatus: 200, response: resp };
  }

  attachClaimPhoto(claimId: string, photoUrl: string): ClaimRecord | null {
    const claim = this.store.claims.find((c) => c.claimId === claimId);
    if (!claim) return null;
    claim.photoAttached = true;
    claim.photoUrl = photoUrl;
    claim.updatedAt = this.now();
    // Also attach thumbnail to any linked pending approval
    for (const apr of this.store.approvals.values()) {
      if (apr.claimId === claimId) {
        apr.photoUrl = photoUrl;
      }
    }
    return claim;
  }

  /**
   * Generate a UPI deep link only (not a live payment gateway integration).
   * amount === 0 means full outstanding dues.
   */
  paymentLink(retailerName: string, amountRupees = 0, actor = 'agent'): ServiceResponse {
    try {
      const { retailer, flags } = resolveRetailer(retailerName);
      const balance = this.store.getBalancePaise(retailer.retailerId);
      const amountPaise = amountRupees > 0 ? q2(amountRupees) : Math.max(0, balance);

      if (amountPaise <= 0) {
        return this.logTrace('send_payment_link', actor, { retailerName, amountRupees }, {
          status: 'OK',
          flags,
          speak: `${retailer.name} ka koi baaki balance nahi hai, payment link ki zaroorat nahi.`,
        });
      }

      const am = formatPlainInr(amountPaise);
      const params = new URLSearchParams({
        pa: retailer.upiVpa,
        pn: retailer.name,
        am,
        cu: 'INR',
        tn: `KhaataFlow dues ${retailer.retailerId}`,
      });
      const upiUrl = `upi://pay?${params.toString()}`;

      return this.logTrace('send_payment_link', actor, { retailerName, amountRupees }, {
        status: 'OK',
        flags,
        speak: `${retailer.name} ke liye ${formatInr(amountPaise)} ka UPI deep link taiyaar hai (demo link, live gateway nahi).`,
        data: {
          retailerId: retailer.retailerId,
          retailerName: retailer.name,
          amountPaise,
          upiUrl,
          note: 'UPI deep link only (not a live payment gateway).',
        },
      });
    } catch (err) {
      if (err instanceof ClarifyError) {
        return this.logTrace('send_payment_link', actor, { retailerName, amountRupees }, {
          status: 'NEEDS_CLARIFICATION',
          speak: err.speak,
          clarifyCode: err.code,
        });
      }
      throw err;
    }
  }

  /**
   * Idempotent UPI payment settlement webhook on txnRef.
   */
  recordPayment(params: {
    retailerId: string;
    amountPaise: Paise;
    txnRef: string;
    actor?: string;
  }): ServiceResponse {
    const actor = params.actor ?? 'upi-webhook';
    const existing = this.store.getPaymentByTxnRef(params.txnRef);
    if (existing) {
      const balance = this.store.getBalancePaise(existing.retailerId);
      return this.logTrace('upi_webhook', actor, params, {
        status: 'COMMITTED',
        replayed: true,
        speak: `Payment ${params.txnRef} pehle hi darj ho chuka hai (idempotent replay). Balance ${formatInr(balance)}.`,
        data: {
          entryId: existing.entryId,
          txnRef: params.txnRef,
          balancePaise: balance,
        },
      });
    }

    const retailer = this.store.retailers.get(params.retailerId);
    if (!retailer) {
      return {
        status: 'ERROR',
        speak: `Retailer ${params.retailerId} nahi mila.`,
      };
    }

    if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
      return {
        status: 'ERROR',
        speak: 'Payment amount positive integer paise hona chahiye.',
      };
    }

    const entry = this.store.appendLedger({
      retailerId: retailer.retailerId,
      kind: 'PAYMENT',
      amountPaise: -params.amountPaise,
      ref: params.txnRef,
      actor,
      note: `UPI payment received (${params.txnRef})`,
      createdAt: this.now(),
    });

    const newBalance = this.store.getBalancePaise(retailer.retailerId);
    return this.logTrace('upi_webhook', actor, params, {
      status: 'COMMITTED',
      replayed: false,
      speak: `${retailer.name} se ${formatInr(params.amountPaise)} payment (${params.txnRef}) mil gaya. Naya balance ${formatInr(newBalance)} hai.`,
      data: {
        entryId: entry.entryId,
        txnRef: params.txnRef,
        balancePaise: newBalance,
      },
    });
  }

  ledgerView(retailerId: string): {
    retailer: Retailer;
    balancePaise: Paise;
    availableCreditPaise: Paise;
    entries: Array<LedgerEntry & { reversed: boolean }>;
    deliveries: DeliveryRecord[];
    claims: ClaimRecord[];
    demoNotice: string;
  } | null {
    const retailer = this.store.retailers.get(retailerId);
    if (!retailer) return null;
    const balancePaise = this.store.getBalancePaise(retailerId);
    const entries = this.store.getLedgerEntries(retailerId).map((e) => ({
      ...e,
      reversed: this.store.isReversed(e.entryId),
    }));
    const deliveries = this.store.deliveries.filter((d) => d.retailerId === retailerId);
    const claims = this.store.claims.filter((c) => c.retailerId === retailerId);
    return {
      retailer,
      balancePaise,
      availableCreditPaise: retailer.creditLimitPaise - balancePaise,
      entries,
      deliveries,
      claims,
      demoNotice: DEMO_DATA_NOTICE,
    };
  }

  eodDigest(actor = 'agent'): ServiceResponse {
    const activeDeliveries = this.store.deliveries.filter((d) => !d.undone);
    const totalInvoicedPaise = activeDeliveries.reduce((s, d) => s + d.totalPaise, 0);
    const committedClaims = this.store.claims.filter((c) => c.status === 'COMMITTED');
    const totalCreditNotesPaise = committedClaims.reduce((s, c) => s + c.totalPaise, 0);
    const payments = this.store.ledger.filter((e) => e.kind === 'PAYMENT');
    const totalPaymentsPaise = payments.reduce((s, e) => s + Math.abs(e.amountPaise), 0);
    const pendingApprovals = Array.from(this.store.approvals.values()).filter(
      (a) => a.status === 'PENDING',
    );
    const totalReceivablesPaise = RETAILERS.reduce(
      (s, r) => s + this.store.getBalancePaise(r.retailerId),
      0,
    );

    const speak = `Aaj ka hisaab: ${activeDeliveries.length} delivery (kul ${formatInr(totalInvoicedPaise)}), ${committedClaims.length} credit note (${formatInr(totalCreditNotesPaise)}), ${payments.length} payment (${formatInr(totalPaymentsPaise)}), aur ${pendingApprovals.length} supervisor approval pending hain. Kul baaki receivables ${formatInr(totalReceivablesPaise)}.`;

    return this.logTrace('end_of_day_summary', actor, {}, {
      status: 'OK',
      speak,
      data: {
        deliveryCount: activeDeliveries.length,
        totalInvoicedPaise,
        creditNoteCount: committedClaims.length,
        totalCreditNotesPaise,
        paymentCount: payments.length,
        totalPaymentsPaise,
        pendingApprovalCount: pendingApprovals.length,
        totalReceivablesPaise,
        retailers: RETAILERS.map((r) => ({
          retailerId: r.retailerId,
          name: r.name,
          stateCode: r.stateCode,
          balancePaise: this.store.getBalancePaise(r.retailerId),
          creditLimitPaise: r.creditLimitPaise,
        })),
        demoNotice: DEMO_DATA_NOTICE,
      },
    });
  }

  getApprovals(): ApprovalRecord[] {
    return Array.from(this.store.approvals.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  getTrace(): TraceEvent[] {
    return [...this.store.events].reverse();
  }
}
