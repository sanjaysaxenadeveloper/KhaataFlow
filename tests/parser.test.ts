import { describe, expect, it } from 'vitest';
import corpus from './data/noisy_hinglish.json' with { type: 'json' };
import { ClarifyError } from '../src/core/parser.ts';
import { resolveDamageItem, resolveDeliveryItem } from '../src/core/resolve.ts';

describe('Noisy Hinglish parser corpus (Section 12)', () => {
  for (const item of corpus.delivery) {
    it(`delivery: "${item.phrase}" -> ${item.sku} ${item.qty}`, () => {
      const res = resolveDeliveryItem(item.phrase);
      expect(res.sku.skuId).toBe(item.sku);
      expect(res.qtyBase).toBe(item.qty);
      for (const reqFlag of item.flags) {
        expect(res.flags).toContain(reqFlag);
      }
      // Read-back summary must always include base-unit count
      expect(res.spokenSummary).toContain(`${item.qty} ${res.sku.baseUnit}`);
    });
  }

  for (const item of corpus.clarify) {
    it(`clarify: "${item.phrase}" -> ${item.code}`, () => {
      let caught: ClarifyError | null = null;
      try {
        resolveDeliveryItem(item.phrase);
      } catch (err) {
        if (err instanceof ClarifyError) caught = err;
        else throw err;
      }
      expect(caught).not.toBeNull();
      expect(caught!.code).toBe(item.code);
      if (item.phrase === 'do bori maggi') {
        expect(caught!.speak.toLowerCase()).toContain('peti');
      }
    });
  }

  for (const item of corpus.damage) {
    it(`damage: "${item.phrase}" -> ${item.sku} qty=${item.qty} kind=${item.kind}`, () => {
      const res = resolveDamageItem(item.phrase);
      expect(res.sku.skuId).toBe(item.sku);
      expect(res.qtyBase).toBe(item.qty);
      expect(res.damageKind).toBe(item.kind);
      expect(res.damagePct).toBe(item.pct);
      if (item.containerBase !== undefined) {
        expect(res.containerBase).toBe(item.containerBase);
      }
      for (const reqFlag of item.flags) {
        expect(res.flags).toContain(reqFlag);
      }
    });
  }

  it('flags homophone "ten" with HOMOPHONE_RISK and flags unmatched unknown words', () => {
    const tenRes = resolveDeliveryItem('ten peti maggi');
    expect(tenRes.qtyBase).toBe(960);
    expect(tenRes.flags).toContain('HOMOPHONE_RISK');

    const droppedRes = resolveDeliveryItem('ek sau bes packet parle');
    expect(droppedRes.flags).toContain('UNMATCHED_WORD');

    const charStutter = resolveDeliveryItem('char chaar peti maggi');
    expect(charStutter.qtyBase).toBe(384);
    expect(charStutter.flags).toContain('STUTTER');

    const fillerStutter = resolveDeliveryItem('paanch umm paanch peti maggi');
    expect(fillerStutter.qtyBase).toBe(480);
    expect(fillerStutter.flags).toContain('STUTTER');

    const tinStutter = resolveDeliveryItem('tin tin tel');
    expect(tinStutter.sku.skuId).toBe('OIL15T');
    expect(tinStutter.qtyBase).toBe(1);
    expect(tinStutter.flags).toContain('STUTTER');
  });
});
