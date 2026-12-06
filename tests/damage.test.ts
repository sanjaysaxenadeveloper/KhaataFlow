import { describe, expect, it } from 'vitest';
import { assessDamage, type DeliveryRecord } from '../src/core/damage.ts';
import { computeGst } from '../src/core/gst.ts';

function makeMaggiDelivery(qtyBase: number, stateCode = '27', createdAt = new Date('2026-05-01T10:00:00Z')): DeliveryRecord {
  const unitPricePaise = 1250; // ₹12.50
  const taxable = qtyBase * unitPricePaise;
  const gst = computeGst(taxable, 12, stateCode, '27');
  return {
    deliveryId: 'DEL-INV-00001',
    invoiceNo: 'INV-00001',
    retailerId: stateCode === '27' ? 'R001' : 'R003',
    retailerStateCode: stateCode,
    supplyType: gst.supplyType,
    createdAt,
    lines: [
      {
        skuId: 'MAGGI',
        skuName: 'Maggi Masala 70g',
        baseUnit: 'packet',
        qtyBase,
        unitPricePaise,
        gstRatePct: 12,
        taxablePaise: gst.taxablePaise,
        cgstPaise: gst.cgstPaise,
        sgstPaise: gst.sgstPaise,
        igstPaise: gst.igstPaise,
        totalTaxPaise: gst.totalTaxPaise,
        totalPaise: gst.totalPaise,
        spokenSummary: `${qtyBase} packet`,
      },
    ],
    taxablePaise: gst.taxablePaise,
    cgstPaise: gst.cgstPaise,
    sgstPaise: gst.sgstPaise,
    igstPaise: gst.igstPaise,
    totalTaxPaise: gst.totalTaxPaise,
    totalPaise: gst.totalPaise,
    undone: false,
  };
}

describe('Partial-damage dispute validation (Section 7 & 12)', () => {
  const now = new Date('2026-05-01T12:00:00Z');

  it('5 packets from a 96-pack peti (on 192 delivery) -> taxable 62.50, tax 7.50, total 70.00, AUTO_APPROVE', () => {
    const del = makeMaggiDelivery(192);
    const res = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 5, pct: 100, kind: 'TORN', containerBase: 96 }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(res.decision).toBe('AUTO_APPROVE');
    expect(res.taxablePaise).toBe(6250);
    expect(res.totalTaxPaise).toBe(750);
    expect(res.totalPaise).toBe(7000);
  });

  it('100 packets from a 96 peti -> PARTITIVE_EXCEEDS_PACK', () => {
    const del = makeMaggiDelivery(192);
    const res = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 100, pct: 100, kind: 'TORN', containerBase: 96 }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(res.decision).toBe('REJECT');
    expect(res.hardFailure).toBe('PARTITIVE_EXCEEDS_PACK');
  });

  it('container 288 on a delivery of 96 -> CONTAINER_EXCEEDS_DELIVERY', () => {
    const del = makeMaggiDelivery(96);
    const res = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 5, pct: 100, kind: 'TORN', containerBase: 288 }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(res.decision).toBe('REJECT');
    expect(res.hardFailure).toBe('CONTAINER_EXCEEDS_DELIVERY');
  });

  it('SKU not on invoice -> REJECT SKU_NOT_ON_INVOICE', () => {
    const del = makeMaggiDelivery(96);
    const res = assessDamage({
      delivery: del,
      claims: [{ skuId: 'PARLEG', qtyBase: 5, pct: 100, kind: 'BROKEN' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(res.decision).toBe('REJECT');
    expect(res.hardFailure).toBe('SKU_NOT_ON_INVOICE');
  });

  it('over-claim 97 vs 96 and partial prior claim 70 + 30 mentions remaining 26', () => {
    const del = makeMaggiDelivery(96);
    const r1 = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 97, pct: 100, kind: 'BROKEN' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(r1.decision).toBe('REJECT');
    expect(r1.hardFailure).toBe('OVER_CLAIM');

    const r2 = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 30, pct: 100, kind: 'BROKEN' }],
      priorBySku: { MAGGI: { qtyBase: 70, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 } },
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(r2.decision).toBe('REJECT');
    expect(r2.hardFailure).toBe('OVER_CLAIM');
    expect(r2.speak).toContain('26');
  });

  it('10 packets at 40% intra-state -> taxable 50.00, CGST=SGST=3.00; inter-state 10 packets 100% -> IGST 15.00', () => {
    const delIntra = makeMaggiDelivery(400, '27');
    const r1 = assessDamage({
      delivery: delIntra,
      claims: [{ skuId: 'MAGGI', qtyBase: 10, pct: 40, kind: 'OTHER' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(r1.taxablePaise).toBe(5000);
    expect(r1.cgstPaise).toBe(300);
    expect(r1.sgstPaise).toBe(300);
    expect(r1.totalPaise).toBe(5600);

    const delInter = makeMaggiDelivery(400, '24');
    const r2 = assessDamage({
      delivery: delInter,
      claims: [{ skuId: 'MAGGI', qtyBase: 10, pct: 100, kind: 'OTHER' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(r2.igstPaise).toBe(1500);
    expect(r2.cgstPaise).toBe(0);
    expect(r2.sgstPaise).toBe(0);
  });

  it('rejects bad damage pct 0, 101, -5', () => {
    const del = makeMaggiDelivery(96);
    for (const pct of [0, 101, -5]) {
      const r = assessDamage({
        delivery: del,
        claims: [{ skuId: 'MAGGI', qtyBase: 1, pct, kind: 'OTHER' }],
        priorBySku: {},
        recentClaimCount7d: 0,
        now,
        photoAttached: false,
      });
      expect(r.decision).toBe('REJECT');
      expect(r.hardFailure).toBe('BAD_DAMAGE_PCT');
    }
  });

  it('96 packets on 2880 delivery -> VALUE_ABOVE_AUTO_LIMIT + PHOTO_REQUIRED (photo clears only PHOTO_REQUIRED)', () => {
    const del = makeMaggiDelivery(2880);
    const noPhoto = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 96, pct: 100, kind: 'LEAK' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(noPhoto.decision).toBe('NEEDS_SUPERVISOR');
    expect(noPhoto.softReasons).toContain('VALUE_ABOVE_AUTO_LIMIT');
    expect(noPhoto.softReasons).toContain('PHOTO_REQUIRED');

    const withPhoto = assessDamage({
      delivery: del,
      claims: [{ skuId: 'MAGGI', qtyBase: 96, pct: 100, kind: 'LEAK' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: true,
    });
    expect(withPhoto.decision).toBe('NEEDS_SUPERVISOR');
    expect(withPhoto.softReasons).toContain('VALUE_ABOVE_AUTO_LIMIT');
    expect(withPhoto.softReasons).not.toContain('PHOTO_REQUIRED');
  });

  it('soft failures: RATIO_ABOVE_AUTO_LIMIT (5 of 20), WINDOW_EXPIRED (100h), FREQUENT_CLAIMANT (3 recent)', () => {
    const del20 = makeMaggiDelivery(20);
    const ratioRes = assessDamage({
      delivery: del20,
      claims: [{ skuId: 'MAGGI', qtyBase: 5, pct: 100, kind: 'TORN' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(ratioRes.decision).toBe('NEEDS_SUPERVISOR');
    expect(ratioRes.softReasons).toContain('RATIO_ABOVE_AUTO_LIMIT');

    const oldDel = makeMaggiDelivery(200, '27', new Date(now.getTime() - 100 * 3600 * 1000));
    const winRes = assessDamage({
      delivery: oldDel,
      claims: [{ skuId: 'MAGGI', qtyBase: 2, pct: 100, kind: 'TORN' }],
      priorBySku: {},
      recentClaimCount7d: 0,
      now,
      photoAttached: false,
    });
    expect(winRes.decision).toBe('NEEDS_SUPERVISOR');
    expect(winRes.softReasons).toContain('WINDOW_EXPIRED');

    const del200 = makeMaggiDelivery(200);
    const freqRes = assessDamage({
      delivery: del200,
      claims: [{ skuId: 'MAGGI', qtyBase: 2, pct: 100, kind: 'TORN' }],
      priorBySku: {},
      recentClaimCount7d: 3,
      now,
      photoAttached: false,
    });
    expect(freqRes.decision).toBe('NEEDS_SUPERVISOR');
    expect(freqRes.softReasons).toContain('FREQUENT_CLAIMANT');
  });
});
