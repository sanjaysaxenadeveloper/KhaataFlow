/**
 * Append-only ledger and transactional repository store (Section 8).
 * Enforces:
 * - Integer paise everywhere; balance = SUM(amount_paise)
 * - Append-only ledger (no deletes; undo appends a REVERSAL row)
 * - Unique reversal invariant: any entry_id can be reversed at most once
 * - Idempotent payment webhook refs (txn_ref)
 * - Pending claims count toward prior claimed quantities (prevents double-submit)
 */

import { RETAILERS, type Retailer } from './catalog.ts';
import type { CreditNoteLine, DeliveryRecord, PriorSkuClaim, SoftFailureCode } from './damage.ts';
import type { Paise } from './money.ts';

export type LedgerEntryKind = 'OPENING' | 'INVOICE' | 'CREDIT_NOTE' | 'PAYMENT' | 'REVERSAL';

export interface LedgerEntry {
  entryId: string;
  retailerId: string;
  kind: LedgerEntryKind;
  amountPaise: Paise; // positive increases dues (OPENING, INVOICE); negative reduces dues (CREDIT_NOTE, PAYMENT)
  ref: string; // invoiceNo, creditNoteNo, txnRef, or reversal ref
  reverses?: string; // entryId being reversed (unique constraint enforced)
  actor: string;
  note: string;
  createdAt: Date;
}

export type ClaimStatus = 'PENDING' | 'COMMITTED' | 'REJECTED' | 'REVERSED';

export interface ClaimRecord {
  claimId: string;
  creditNoteNo?: string;
  deliveryId: string;
  invoiceNo: string;
  retailerId: string;
  status: ClaimStatus;
  lines: CreditNoteLine[];
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalTaxPaise: Paise;
  totalPaise: Paise;
  softReasons: SoftFailureCode[];
  photoAttached: boolean;
  photoUrl?: string;
  ledgerEntryId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ProposalKind = 'DELIVERY' | 'DAMAGE' | 'ADD_RETAILER';
export type ProposalStatus = 'AWAITING_CONFIRMATION' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';

export interface ProposalRecord {
  proposalId: string;
  kind: ProposalKind;
  retailerId: string;
  status: ProposalStatus;
  flags: string[];
  payload: unknown;
  speak: string;
  actor: string;
  createdAt: Date;
  expiresAt: Date;
  confirmResult?: Record<string, unknown>;
}

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ApprovalRecord {
  approvalId: string;
  kind: 'CREDIT_BREACH' | 'DAMAGE_DISPUTE';
  proposalId: string;
  retailerId: string;
  retailerName: string;
  claimId?: string;
  status: ApprovalStatus;
  reasons: string[];
  summary: string;
  amountPaise: Paise;
  photoUrl?: string;
  requestedBy: string;
  decidedBy?: string;
  decidedAt?: Date;
  decisionNote?: string;
  createdAt: Date;
}

export interface TraceEvent {
  eventId: string;
  tool: string;
  actor: string;
  args: Record<string, unknown>;
  status: string;
  flags: string[];
  speak: string;
  timestamp: Date;
  metadata?: Record<string, unknown>;
}

export class KhaataStore {
  readonly retailers: Map<string, Retailer> = new Map();
  readonly deliveries: DeliveryRecord[] = [];
  readonly ledger: LedgerEntry[] = [];
  readonly claims: ClaimRecord[] = [];
  readonly proposals: Map<string, ProposalRecord> = new Map();
  readonly approvals: Map<string, ApprovalRecord> = new Map();
  readonly events: TraceEvent[] = [];

  // Unique constraints mirroring Postgres partial/unique indexes
  private readonly reversedEntryIds = new Set<string>();
  private readonly paymentTxnRefs = new Map<string, LedgerEntry>();

  // Preserve names of removed retailers so historical audit/activity entries keep readable labels
  readonly removedRetailerNames = new Map<string, string>();

  private seqRetailer = 0;
  private seqInvoice = 0;
  private seqCreditNote = 0;
  private seqEntry = 0;
  private seqProposal = 0;
  private seqApproval = 0;
  private seqClaim = 0;
  private seqEvent = 0;

  constructor(seedTime: Date = new Date()) {
    this.seed(seedTime);
  }

  seed(seedTime: Date = new Date()): void {
    this.retailers.clear();
    this.deliveries.length = 0;
    this.ledger.length = 0;
    this.claims.length = 0;
    this.proposals.clear();
    this.approvals.clear();
    this.events.length = 0;
    this.reversedEntryIds.clear();
    this.paymentTxnRefs.clear();
    this.removedRetailerNames.clear();

    this.seqRetailer = RETAILERS.length;
    this.seqInvoice = 0;
    this.seqCreditNote = 0;
    this.seqEntry = 0;
    this.seqProposal = 0;
    this.seqApproval = 0;
    this.seqClaim = 0;
    this.seqEvent = 0;

    for (const r of RETAILERS) {
      this.retailers.set(r.retailerId, r);
      if (r.openingBalancePaise !== 0) {
        this.appendLedger({
          retailerId: r.retailerId,
          kind: 'OPENING',
          amountPaise: r.openingBalancePaise,
          ref: `OPEN-${r.retailerId}`,
          actor: 'system',
          note: 'Opening balance (DEMO DATA)',
          createdAt: seedTime,
        });
      }
    }
  }

  listRetailers(): Retailer[] {
    return Array.from(this.retailers.values());
  }

  getRetailerName(retailerId: string): string {
    return (
      this.retailers.get(retailerId)?.name ??
      this.removedRetailerNames.get(retailerId) ??
      retailerId
    );
  }

  nextRetailerId(): string {
    this.seqRetailer += 1;
    let id = `R${String(this.seqRetailer).padStart(3, '0')}`;
    while (this.retailers.has(id)) {
      this.seqRetailer += 1;
      id = `R${String(this.seqRetailer).padStart(3, '0')}`;
    }
    return id;
  }

  nextInvoiceNo(): string {
    this.seqInvoice += 1;
    return `INV-${String(this.seqInvoice).padStart(5, '0')}`;
  }

  nextCreditNoteNo(): string {
    this.seqCreditNote += 1;
    return `CN-${String(this.seqCreditNote).padStart(5, '0')}`;
  }

  nextProposalId(): string {
    this.seqProposal += 1;
    return `PROP-${String(this.seqProposal).padStart(4, '0')}`;
  }

  nextApprovalId(): string {
    this.seqApproval += 1;
    return `APR-${String(this.seqApproval).padStart(4, '0')}`;
  }

  nextClaimId(): string {
    this.seqClaim += 1;
    return `CLM-${String(this.seqClaim).padStart(4, '0')}`;
  }

  appendLedger(input: Omit<LedgerEntry, 'entryId'>): LedgerEntry {
    if (!Number.isInteger(input.amountPaise)) {
      throw new Error(`Ledger amountPaise must be an integer, got ${input.amountPaise}`);
    }
    if (input.reverses) {
      if (this.reversedEntryIds.has(input.reverses)) {
        throw new Error(`Ledger entry ${input.reverses} has already been reversed`);
      }
      this.reversedEntryIds.add(input.reverses);
    }
    this.seqEntry += 1;
    const entry: LedgerEntry = {
      ...input,
      entryId: `LED-${String(this.seqEntry).padStart(5, '0')}`,
    };
    this.ledger.push(entry);
    if (entry.kind === 'PAYMENT') {
      this.paymentTxnRefs.set(entry.ref, entry);
    }
    return entry;
  }

  isReversed(entryId: string): boolean {
    return this.reversedEntryIds.has(entryId);
  }

  getPaymentByTxnRef(txnRef: string): LedgerEntry | undefined {
    return this.paymentTxnRefs.get(txnRef);
  }

  getBalancePaise(retailerId: string): Paise {
    let sum = 0;
    for (const e of this.ledger) {
      if (e.retailerId === retailerId) {
        sum += e.amountPaise;
      }
    }
    return sum;
  }

  getLedgerEntries(retailerId: string): LedgerEntry[] {
    return this.ledger.filter((e) => e.retailerId === retailerId);
  }

  getLatestActiveDelivery(retailerId: string): DeliveryRecord | undefined {
    for (let i = this.deliveries.length - 1; i >= 0; i--) {
      const d = this.deliveries[i];
      if (d.retailerId === retailerId && !d.undone) {
        return d;
      }
    }
    return undefined;
  }

  getDeliveryByInvoice(retailerId: string, invoiceNo: string): DeliveryRecord | undefined {
    const norm = invoiceNo.trim().toUpperCase();
    return this.deliveries.find(
      (d) => d.retailerId === retailerId && d.invoiceNo.toUpperCase() === norm && !d.undone,
    );
  }

  /**
   * Pending + Committed claims count as prior claims for a delivery so a retailer
   * cannot double-submit while an earlier claim awaits supervisor approval.
   */
  getPriorClaimsForDelivery(deliveryId: string): Record<string, PriorSkuClaim> {
    const result: Record<string, PriorSkuClaim> = {};
    for (const claim of this.claims) {
      if (claim.deliveryId !== deliveryId) continue;
      if (claim.status !== 'PENDING' && claim.status !== 'COMMITTED') continue;
      for (const line of claim.lines) {
        const cur = result[line.skuId] ?? {
          qtyBase: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
        };
        cur.qtyBase += line.qtyBase;
        cur.cgstPaise += line.cgstPaise;
        cur.sgstPaise += line.sgstPaise;
        cur.igstPaise += line.igstPaise;
        result[line.skuId] = cur;
      }
    }
    return result;
  }

  hasLiveClaimForDelivery(deliveryId: string): boolean {
    return this.claims.some(
      (c) => c.deliveryId === deliveryId && (c.status === 'PENDING' || c.status === 'COMMITTED'),
    );
  }

  getRecentClaimCount7d(retailerId: string, now: Date): number {
    const cutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    return this.claims.filter(
      (c) =>
        c.retailerId === retailerId &&
        (c.status === 'PENDING' || c.status === 'COMMITTED') &&
        c.createdAt.getTime() >= cutoff,
    ).length;
  }

  recordEvent(input: Omit<TraceEvent, 'eventId'>): TraceEvent {
    this.seqEvent += 1;
    const ev: TraceEvent = {
      ...input,
      eventId: `EVT-${String(this.seqEvent).padStart(5, '0')}`,
    };
    this.events.push(ev);
    return ev;
  }
}
