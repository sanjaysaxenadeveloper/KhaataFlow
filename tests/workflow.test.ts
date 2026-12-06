import { describe, expect, it } from 'vitest';
import { KhaataService } from '../src/core/service.ts';

describe('KhaataFlow end-to-end workflows (Section 12)', () => {
  it('Sharma delivery: do peti maggi + ek bori chini = ₹4,945.50, nothing written before confirm, idempotent second confirm', () => {
    const svc = new KhaataService({ now: () => new Date('2026-05-01T10:00:00Z') });
    const initialBal = svc.store.getBalancePaise('R001');
    expect(initialBal).toBe(3800000);

    const prop = svc.proposeDelivery('sharma ji', ['do peti maggi', 'ek bori chini']);
    expect(prop.status).toBe('AWAITING_CONFIRMATION');
    expect(prop.speak).toContain('192 packet');
    expect(prop.speak).toContain('₹4,945.50');
    // Nothing written before confirm
    expect(svc.store.getBalancePaise('R001')).toBe(3800000);
    expect(svc.store.deliveries.length).toBe(0);

    const c1 = svc.confirmAction(prop.proposalId!);
    expect(c1.status).toBe('COMMITTED');
    expect(c1.invoiceNo).toBe('INV-00001');
    expect(svc.store.getBalancePaise('R001')).toBe(4294550);

    // Idempotent second confirm replays result with only one ledger row
    const c2 = svc.confirmAction(prop.proposalId!);
    expect(c2.status).toBe('COMMITTED');
    expect(c2.replayed).toBe(true);
    expect(c2.invoiceNo).toBe('INV-00001');
    const invEntries = svc.store.getLedgerEntries('R001').filter((e) => e.kind === 'INVOICE');
    expect(invEntries.length).toBe(1);
  });

  it('Raj Traders (state 24) uses IGST', () => {
    const svc = new KhaataService();
    const prop = svc.proposeDelivery('Raj Traders', ['do peti maggi']);
    expect(prop.status).toBe('AWAITING_CONFIRMATION');
    expect(prop.speak).toContain('IGST');
    expect((prop.data as Record<string, unknown>).igstPaise).toBe(28800);
    expect((prop.data as Record<string, unknown>).cgstPaise).toBe(0);
  });

  it('Credit breach (Gupta) -> PENDING_SUPERVISOR, approve commits, reject leaves untouched and cannot be flipped', () => {
    const svc = new KhaataService();
    // Gupta owes 5,000, limit 20,000. das peti tel = 120 pouches * 128 * 1.05 = 16,128 -> projected 21,128 > 20,000
    const prop = svc.proposeDelivery('gupta ji', ['das peti tel']);
    expect(prop.status).toBe('AWAITING_CONFIRMATION');
    expect((prop.data as Record<string, unknown>).totalPaise).toBe(1612800);
    expect((prop.data as Record<string, unknown>).creditBreach).toBe(true);

    const conf = svc.confirmAction(prop.proposalId!);
    expect(conf.status).toBe('PENDING_SUPERVISOR');
    expect(svc.store.getBalancePaise('R002')).toBe(500000);

    const approved = svc.decideApproval(conf.approvalId!, 'APPROVE', 'supervisor-1');
    expect(approved.httpStatus).toBe(200);
    expect(approved.response.status).toBe('COMMITTED');
    expect(svc.store.getBalancePaise('R002')).toBe(2112800);

    // Repeat decision returns 409 and cannot flip
    const flip = svc.decideApproval(conf.approvalId!, 'REJECT', 'supervisor-1');
    expect(flip.httpStatus).toBe(409);

    // Test reject path separately
    const svc2 = new KhaataService();
    const p2 = svc2.proposeDelivery('gupta ji', ['das peti tel']);
    const c2 = svc2.confirmAction(p2.proposalId!);
    const rej = svc2.decideApproval(c2.approvalId!, 'REJECT', 'supervisor-1');
    expect(rej.httpStatus).toBe(200);
    expect(svc2.store.getBalancePaise('R002')).toBe(500000);
    const flip2 = svc2.decideApproval(c2.approvalId!, 'APPROVE', 'supervisor-1');
    expect(flip2.httpStatus).toBe(409);
  });

  it('Verma commit-time credit re-check: two 40 packet maggi (₹560 each), second escalates at commit time', () => {
    const svc = new KhaataService();
    // Verma: limit 30,000, opening 29,000 (headroom ₹1,000)
    const p1 = svc.proposeDelivery('verma ji', ['40 packet maggi']);
    const p2 = svc.proposeDelivery('verma ji', ['40 packet maggi']);
    expect((p1.data as Record<string, unknown>).totalPaise).toBe(56000);
    expect((p1.data as Record<string, unknown>).creditBreach).toBe(false);
    expect((p2.data as Record<string, unknown>).creditBreach).toBe(false);

    const c1 = svc.confirmAction(p1.proposalId!);
    expect(c1.status).toBe('COMMITTED');
    expect(svc.store.getBalancePaise('R004')).toBe(2956000);

    const c2 = svc.confirmAction(p2.proposalId!);
    expect(c2.status).toBe('PENDING_SUPERVISOR');
    expect(svc.store.getBalancePaise('R004')).toBe(2956000);
  });

  it('Undo appends REVERSAL, expires after 10 min; proposals expire after 15 min', () => {
    let clock = new Date('2026-05-01T10:00:00Z');
    const svc = new KhaataService({ now: () => clock });

    const p1 = svc.proposeDelivery('sharma', ['do peti maggi']);
    svc.confirmAction(p1.proposalId!);
    expect(svc.store.getBalancePaise('R001')).toBe(3800000 + 268800);

    const undo = svc.undoLast();
    expect(undo.status).toBe('UNDONE');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000);
    const kinds = svc.store.getLedgerEntries('R001').map((e) => e.kind);
    expect(kinds).toEqual(['OPENING', 'INVOICE', 'REVERSAL']);

    // Expired undo (> 10 min)
    const p2 = svc.proposeDelivery('sharma', ['do peti maggi']);
    svc.confirmAction(p2.proposalId!);
    clock = new Date('2026-05-01T10:11:00Z');
    const lateUndo = svc.undoLast();
    expect(lateUndo.status).toBe('REJECTED_BY_POLICY');

    // Expired proposal (> 15 min)
    const p3 = svc.proposeDelivery('sharma', ['do peti maggi']);
    clock = new Date('2026-05-01T10:27:00Z');
    const lateConfirm = svc.confirmAction(p3.proposalId!);
    expect(lateConfirm.status).toBe('ERROR');
  });

  it('Sharma delivery + partitive damage AUTO_APPROVE (₹70, CN-00001) + undo ordering', () => {
    const svc = new KhaataService({ now: () => new Date('2026-05-01T10:00:00Z') });
    const dProp = svc.proposeDelivery('sharma', ['do peti maggi']);
    svc.confirmAction(dProp.proposalId!);

    const dmgProp = svc.proposeDamage('sharma', ['ek peti mein se paanch packet phate hue maggi']);
    expect(dmgProp.status).toBe('AWAITING_CONFIRMATION');
    const dmgConf = svc.confirmAction(dmgProp.proposalId!);
    expect(dmgConf.status).toBe('COMMITTED');
    expect(dmgConf.creditNoteNo).toBe('CN-00001');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000 + 268800 - 7000);

    // Undo claim first, then undo delivery works cleanly
    const u1 = svc.undoLast();
    expect(u1.status).toBe('UNDONE');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000 + 268800);

    const u2 = svc.undoLast();
    expect(u2.status).toBe('UNDONE');
    expect(svc.store.getBalancePaise('R001')).toBe(3800000);
  });

  it('5 peti maggi delivery + 1 peti damage -> NEEDS_SUPERVISOR, blocks duplicate claim while pending, approve drops balance by ₹1,344', () => {
    const svc = new KhaataService();
    const dProp = svc.proposeDelivery('sharma', ['paanch peti maggi']);
    svc.confirmAction(dProp.proposalId!);
    const balAfterDelivery = svc.store.getBalancePaise('R001');

    const dmg = svc.proposeDamage('sharma', ['ek peti maggi kharab']);
    expect(dmg.status).toBe('AWAITING_CONFIRMATION');
    const conf = svc.confirmAction(dmg.proposalId!);
    expect(conf.status).toBe('PENDING_SUPERVISOR');
    expect(conf.softReasons).toContain('RATIO_ABOVE_AUTO_LIMIT');
    // Balance unchanged until approved
    expect(svc.store.getBalancePaise('R001')).toBe(balAfterDelivery);

    // Pending claim blocks a second claim that exceeds remaining 4 peti (384 packets)
    const dup = svc.proposeDamage('sharma', ['paanch peti maggi kharab']);
    expect(dup.status).toBe('REJECTED_BY_POLICY');
    expect(dup.hardFailure).toBe('OVER_CLAIM');

    // Supervisor approves -> balance falls by ₹1,344.00 (134400 paise)
    const apr = svc.decideApproval(conf.approvalId!, 'APPROVE', 'sup-1');
    expect(apr.httpStatus).toBe(200);
    expect(svc.store.getBalancePaise('R001')).toBe(balAfterDelivery - 134400);
  });

  it('Clarifications for invalid unit ("do bori maggi") and ambiguous SKU ("tel")', () => {
    const svc = new KhaataService();
    const r1 = svc.proposeDelivery('sharma', ['do bori maggi']);
    expect(r1.status).toBe('NEEDS_CLARIFICATION');
    expect(r1.clarifyCode).toBe('UNIT_NOT_VALID_FOR_SKU');
    expect(r1.speak.toLowerCase()).toContain('peti');

    const r2 = svc.proposeDelivery('sharma', ['tel']);
    expect(r2.status).toBe('NEEDS_CLARIFICATION');
    expect(r2.clarifyCode).toBe('AMBIGUOUS_SKU');
  });

  it('UPI deep link format and idempotent payment webhook on txn_ref', () => {
    const svc = new KhaataService();
    const link = svc.paymentLink('sharma', 1000);
    const upiUrl = (link.data as Record<string, unknown>).upiUrl as string;
    expect(upiUrl.startsWith('upi://pay?')).toBe(true);
    expect(upiUrl).toContain('am=1000.00');

    const w1 = svc.recordPayment({ retailerId: 'R001', amountPaise: 100000, txnRef: 'UTR-998877' });
    expect(w1.status).toBe('COMMITTED');
    expect(w1.replayed).toBe(false);
    expect(svc.store.getBalancePaise('R001')).toBe(3700000);

    const w2 = svc.recordPayment({ retailerId: 'R001', amountPaise: 100000, txnRef: 'UTR-998877' });
    expect(w2.status).toBe('COMMITTED');
    expect(w2.replayed).toBe(true);
    expect(svc.store.getBalancePaise('R001')).toBe(3700000);
  });
});
