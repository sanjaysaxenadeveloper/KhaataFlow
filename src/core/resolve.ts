/**
 * SKU resolution, per-SKU unit validation, base-unit Fraction calculation,
 * and retailer resolution (Algorithm 5.2 Steps 9–13).
 */

import {
  CATALOG,
  RETAILERS,
  getSkuSpokenUnits,
  type Retailer,
  type Sku,
} from './catalog.ts';
import {
  CONFIRM_FLAGS,
  FILLERS,
  UNIT_CANDIDATES,
  type DamageKind,
} from './lexicon.ts';
import { Fraction } from './money.ts';
import {
  ClarifyError,
  parseSpokenPhrase,
  sequenceRatio,
  tokenize,
  type ParsedQtyPart,
} from './parser.ts';

export interface ResolvedItem {
  raw: string;
  sku: Sku;
  qtyBase: number;
  spokenSummary: string; // e.g. "2 peti (192 packet)"
  flags: string[];
  needsStrongConfirm: boolean;
  strongConfirmPrompt: string | null;
}

export interface ResolvedDamageItem extends ResolvedItem {
  damagePct: number;
  damageKind: DamageKind;
  containerBase?: number;
}

/**
 * Resolve a single spoken unit word to a canonical unit supported by the given SKU.
 */
function resolveUnitForSku(unitWord: string, sku: Sku): string | null {
  const candidates = UNIT_CANDIDATES[unitWord];
  if (!candidates) return null;
  for (const cand of candidates) {
    if (cand === '__BASE__') {
      // piece/pcs/nag maps to SKU base unit, NOT valid when base is kg
      if (sku.baseUnit === 'kg') return null;
      return sku.baseUnit;
    }
    if (cand in sku.packTable) {
      return cand;
    }
  }
  return null;
}

function skuSupportsAllUnits(sku: Sku, unitWords: string[]): boolean {
  return unitWords.every((u) => resolveUnitForSku(u, sku) !== null);
}

interface SkuMatchScore {
  sku: Sku;
  score: number;
  matchedTokens: Set<string>;
  wasFuzzy: boolean;
}

function scoreSkuAgainstTokens(sku: Sku, skuTokens: string[]): SkuMatchScore {
  let bestScore = 0;
  let bestMatched = new Set<string>();
  let wasFuzzy = false;

  const normalizedAliases = sku.aliases.map((a) =>
    a
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
  );

  // 1. Contiguous exact token matches: score = 1.0 + 0.01 * aliasLen
  for (const aliasTokens of normalizedAliases) {
    const len = aliasTokens.length;
    if (len === 0 || len > skuTokens.length) continue;
    for (let i = 0; i <= skuTokens.length - len; i++) {
      let match = true;
      for (let j = 0; j < len; j++) {
        if (skuTokens[i + j] !== aliasTokens[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        const s = 1.0 + 0.01 * len;
        if (s > bestScore) {
          bestScore = s;
          bestMatched = new Set(aliasTokens);
          wasFuzzy = false;
        }
      }
    }
  }

  // Also check if multiple distinct aliases match tokens (collect all known tokens for this SKU)
  const allKnownSkuWords = new Set<string>([
    ...normalizedAliases.flat(),
    ...sku.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2),
  ]);

  if (bestScore > 0) {
    for (const tok of skuTokens) {
      if (allKnownSkuWords.has(tok)) {
        bestMatched.add(tok);
      }
    }
    return { sku, score: bestScore, matchedTokens: bestMatched, wasFuzzy };
  }

  // 2. Fuzzy single-token match >= 0.8 against single-word aliases (len >= 4)
  for (const tok of skuTokens) {
    if (tok.length < 4) continue;
    for (const aliasTokens of normalizedAliases) {
      for (const aTok of aliasTokens) {
        if (aTok.length < 4) continue;
        const sim = sequenceRatio(tok, aTok);
        if (sim >= 0.8 && sim > bestScore) {
          bestScore = sim;
          bestMatched = new Set([tok]);
          wasFuzzy = true;
        }
      }
    }
  }

  return { sku, score: bestScore, matchedTokens: bestMatched, wasFuzzy };
}

/**
 * Step 9: Resolve SKU from skuTokens, using spoken units to disambiguate overlaps (e.g. "do tin tel" -> OIL15T).
 */
function resolveSku(
  skuTokens: string[],
  spokenUnits: string[],
  flags: Set<string>,
): Sku {
  if (skuTokens.length === 0) {
    throw new ClarifyError(
      'NO_SKU',
      'Kaunsa item hai? Item ka naam bolo (jaise Maggi, Parle-G, Tel, Atta, Chini).',
    );
  }

  // Detect multiple distinct SKUs in a single phrase (e.g. "maggi ke saath do peti parle")
  const distinctMatchedSkus = new Set<string>();
  for (const tok of skuTokens) {
    const exactOwners = CATALOG.filter((sku) =>
      sku.aliases.some((a) =>
        a
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .split(/\s+/)
          .includes(tok),
      ),
    );
    if (exactOwners.length === 1) {
      distinctMatchedSkus.add(exactOwners[0].skuId);
    }
  }
  if (distinctMatchedSkus.size >= 2) {
    const names = Array.from(distinctMatchedSkus).map(
      (id) => CATALOG.find((s) => s.skuId === id)!.name,
    );
    throw new ClarifyError(
      'AMBIGUOUS_SKU',
      `Ek line mein do alag item sunai diye (${names.join(' aur ')}). Har item alag-alag bolo.`,
      names,
    );
  }

  let scored = CATALOG.map((sku) => scoreSkuAgainstTokens(sku, skuTokens)).filter(
    (m) => m.score > 0,
  );

  if (scored.length === 0) {
    throw new ClarifyError(
      'UNKNOWN_SKU',
      `'${skuTokens.join(' ')}' catalog mein nahi mila. Sahi item ka naam bolo.`,
    );
  }

  // Filter candidates to SKUs that support ALL spoken units (if any candidate does)
  if (spokenUnits.length > 0) {
    const unitCompatible = scored.filter((m) => skuSupportsAllUnits(m.sku, spokenUnits));
    if (unitCompatible.length > 0) {
      scored = unitCompatible;
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Tie within 0.03 -> AMBIGUOUS_SKU
  if (scored.length >= 2 && scored[0].score - scored[1].score <= 0.03) {
    const topOptions = scored
      .filter((m) => scored[0].score - m.score <= 0.03)
      .map((m) => m.sku.name);
    const speak =
      topOptions.length === 2 &&
      scored[0].sku.skuId.startsWith('OIL') &&
      scored[1].sku.skuId.startsWith('OIL')
        ? 'Kaunsa tel chahiye — Fortune 1L pouch ya 15L tin?'
        : `Kaunsa item hai — ${topOptions.join(' ya ')}?`;
    throw new ClarifyError('AMBIGUOUS_SKU', speak, topOptions);
  }

  const winner = scored[0];
  if (winner.wasFuzzy) {
    flags.add('FUZZY_SKU');
  }

  // Step 9 safety invariant: NEVER silently ignore an unmatched SKU-position word!
  const knownWordsForWinner = new Set<string>(
    [...winner.sku.aliases, winner.sku.name.toLowerCase()]
      .flatMap((a) => a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/))
      .filter(Boolean),
  );

  for (const tok of skuTokens) {
    if (winner.matchedTokens.has(tok) || knownWordsForWinner.has(tok)) continue;
    // Check if close fuzzy match to one of winner's known words
    let closeToWinner = false;
    if (tok.length >= 4) {
      for (const kw of knownWordsForWinner) {
        if (kw.length >= 4 && sequenceRatio(tok, kw) >= 0.8) {
          closeToWinner = true;
          flags.add('FUZZY_SKU');
          break;
        }
      }
    }
    if (!closeToWinner) {
      flags.add('UNMATCHED_WORD');
    }
  }

  return winner.sku;
}

/**
 * Steps 10 & 11: Validate units for SKU and compute exact integer base quantity using Fraction.
 */
function computeBaseQty(
  parts: ParsedQtyPart[],
  sku: Sku,
  flags: Set<string>,
): { qtyBase: number; spokenParts: string[] } {
  if (parts.length === 0) {
    throw new ClarifyError(
      'NO_QTY',
      `${sku.name} ki kitni quantity hai? Number aur unit bolo.`,
    );
  }

  let totalBase = new Fraction(0);
  const spokenParts: string[] = [];

  for (const part of parts) {
    if (part.value.isZeroOrNegative()) {
      throw new ClarifyError(
        'NON_POSITIVE',
        'Quantity zero se zyada honi chahiye. Sahi number bolo.',
      );
    }

    let canonicalUnit: string;
    let displayUnit: string;
    if (part.unitWord === null) {
      canonicalUnit = sku.defaultUnit;
      displayUnit = canonicalUnit === 'carton' ? 'peti' : canonicalUnit;
      flags.add('ASSUMED_UNIT');
    } else {
      const resolved = resolveUnitForSku(part.unitWord, sku);
      if (!resolved) {
        const validSpoken = getSkuSpokenUnits(sku).join(', ');
        throw new ClarifyError(
          'UNIT_NOT_VALID_FOR_SKU',
          `${sku.name} ke liye '${part.unitWord}' valid nahi hai. ${validSpoken} mein bolo.`,
        );
      }
      canonicalUnit = resolved;
      displayUnit = canonicalUnit === 'carton' ? 'peti' : canonicalUnit;
    }

    const packSize = sku.packTable[canonicalUnit];
    const partBase = part.value.mul(new Fraction(packSize));
    totalBase = totalBase.add(partBase);
    spokenParts.push(`${part.value.formatFriendly()} ${displayUnit}`);
  }

  if (totalBase.isZeroOrNegative()) {
    throw new ClarifyError(
      'NON_POSITIVE',
      'Quantity zero se zyada honi chahiye.',
    );
  }

  if (!totalBase.isInteger()) {
    throw new ClarifyError(
      'FRACTIONAL_BASE_UNIT',
      `${sku.name} ka base unit (${sku.baseUnit}) poora number hona chahiye — ${totalBase.formatFriendly()} ${sku.baseUnit} nahi ho sakta.`,
    );
  }

  const qtyBase = totalBase.toInt();
  return { qtyBase, spokenParts };
}

export function buildStrongConfirmPrompt(flags: string[]): {
  needsStrongConfirm: boolean;
  strongConfirmPrompt: string | null;
} {
  const active = flags.filter((f) => CONFIRM_FLAGS.has(f));
  if (active.length === 0) {
    return { needsStrongConfirm: false, strongConfirmPrompt: null };
  }
  if (active.includes('LARGE_QTY')) {
    return {
      needsStrongConfirm: true,
      strongConfirmPrompt: 'Quantity bahut zyada hai, number dhyan se check karo.',
    };
  }
  return {
    needsStrongConfirm: true,
    strongConfirmPrompt: 'Mujhe thoda shak hai ki maine sahi suna — number aur item dhyan se verify karo.',
  };
}

/**
 * Resolve a spoken delivery item phrase into (sku, qtyBase, spokenSummary, flags).
 */
export function resolveDeliveryItem(rawPhrase: string): ResolvedItem {
  const parsed = parseSpokenPhrase(rawPhrase);
  const flags = new Set<string>(parsed.flags);

  if (parsed.parts.length === 0 && parsed.skuTokens.length > 0) {
    // Still check if SKU is valid or unknown, then ask for quantity
    const sku = resolveSku(parsed.skuTokens, [], flags);
    throw new ClarifyError(
      'NO_QTY',
      `${sku.name} ki kitni quantity hai? Number aur unit bolo.`,
    );
  }

  const spokenUnits = parsed.parts
    .map((p) => p.unitWord)
    .filter((u): u is string => u !== null);

  const sku = resolveSku(parsed.skuTokens, spokenUnits, flags);
  const { qtyBase, spokenParts } = computeBaseQty(parsed.parts, sku, flags);

  const defaultPack = sku.packTable[sku.defaultUnit];
  if (qtyBase / defaultPack > sku.typicalMax) {
    flags.add('LARGE_QTY');
  }

  const flagList = Array.from(flags);
  const { needsStrongConfirm, strongConfirmPrompt } = buildStrongConfirmPrompt(flagList);

  const spokenJoined = spokenParts.join(' + ');
  const spokenSummary =
    spokenParts.length === 1 && spokenParts[0].endsWith(` ${sku.baseUnit}`)
      ? `${qtyBase} ${sku.baseUnit}`
      : `${spokenJoined} (${qtyBase} ${sku.baseUnit})`;

  return {
    raw: rawPhrase,
    sku,
    qtyBase,
    spokenSummary,
    flags: flagList,
    needsStrongConfirm,
    strongConfirmPrompt,
  };
}

/**
 * Resolve a spoken damage claim phrase (supporting partitive containers, damage %, and damage kind).
 */
export function resolveDamageItem(rawPhrase: string): ResolvedDamageItem {
  const parsed = parseSpokenPhrase(rawPhrase);
  const flags = new Set<string>(parsed.flags);

  const spokenUnits = [
    ...parsed.parts.map((p) => p.unitWord),
    ...(parsed.containerParts ?? []).map((p) => p.unitWord),
  ].filter((u): u is string => u !== null);

  const sku = resolveSku(parsed.skuTokens, spokenUnits, flags);
  const { qtyBase, spokenParts } = computeBaseQty(parsed.parts, sku, flags);

  let containerBase: number | undefined;
  if (parsed.containerParts && parsed.containerParts.length > 0) {
    const container = computeBaseQty(parsed.containerParts, sku, flags);
    containerBase = container.qtyBase;
  }

  const damagePct = parsed.damagePct ?? 100;
  if (!Number.isInteger(damagePct) || damagePct < 1 || damagePct > 100) {
    throw new ClarifyError(
      'BAD_DAMAGE_PCT',
      'Damage percentage 1 se 100 ke beech hona chahiye.',
    );
  }

  const defaultPack = sku.packTable[sku.defaultUnit];
  if (qtyBase / defaultPack > sku.typicalMax) {
    flags.add('LARGE_QTY');
  }

  const flagList = Array.from(flags);
  const { needsStrongConfirm, strongConfirmPrompt } = buildStrongConfirmPrompt(flagList);
  const spokenJoined = spokenParts.join(' + ');
  const spokenSummary =
    spokenParts.length === 1 && spokenParts[0].endsWith(` ${sku.baseUnit}`)
      ? `${qtyBase} ${sku.baseUnit}`
      : `${spokenJoined} (${qtyBase} ${sku.baseUnit})`;

  return {
    raw: rawPhrase,
    sku,
    qtyBase,
    spokenSummary,
    flags: flagList,
    needsStrongConfirm,
    strongConfirmPrompt,
    damagePct,
    damageKind: parsed.damageKind ?? 'OTHER',
    containerBase,
  };
}

/**
 * Step 13: Resolve retailer by fuzzy alias/name matching (ignoring fillers).
 */
export function resolveRetailer(
  rawName: string,
  retailers: readonly Retailer[] = RETAILERS,
): { retailer: Retailer; flags: string[] } {
  const tokens = tokenize(rawName).filter((t) => !FILLERS.has(t));
  const cleaned = tokens.join(' ').trim();
  if (!cleaned) {
    const sampleNames = retailers.slice(0, 4).map((r) => r.name).join(', ');
    throw new ClarifyError(
      'UNKNOWN_RETAILER',
      `Retailer ka naam sunai nahi diya${sampleNames ? ` — jaise ${sampleNames}` : ''}.`,
    );
  }

  const flags: string[] = [];
  const scored: { retailer: Retailer; score: number; fuzzy: boolean }[] = [];

  for (const r of retailers) {
    let best = 0;
    let isFuzzy = false;
    const candidates = [r.name.toLowerCase(), ...r.aliases.map((a) => a.toLowerCase())];
    for (const cand of candidates) {
      if (cand === cleaned) {
        best = Math.max(best, 1.05);
        isFuzzy = false;
      } else if (tokens.length > 0 && cand.split(/\s+/).includes(tokens[0])) {
        best = Math.max(best, 1.0);
        isFuzzy = false;
      } else {
        const sim = sequenceRatio(cleaned, cand);
        if (sim >= 0.78 && sim > best) {
          best = sim;
          isFuzzy = true;
        }
        for (const tok of tokens) {
          if (tok.length < 4) continue;
          for (const cw of cand.split(/\s+/)) {
            if (cw.length < 4) continue;
            const wSim = sequenceRatio(tok, cw);
            if (wSim >= 0.8 && wSim > best) {
              best = wSim;
              isFuzzy = true;
            }
          }
        }
      }
    }
    if (best > 0) {
      scored.push({ retailer: r, score: best, fuzzy: isFuzzy });
    }
  }

  if (scored.length === 0) {
    const names = retailers.map((r) => r.name).join(', ');
    throw new ClarifyError(
      'UNKNOWN_RETAILER',
      `'${rawName}' khaata list mein nahi mila. Registered retailers hain: ${names || 'none'}.`,
    );
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length >= 2 && scored[0].score - scored[1].score <= 0.03) {
    const opts = scored
      .filter((s) => scored[0].score - s.score <= 0.03)
      .map((s) => s.retailer.name);
    throw new ClarifyError(
      'AMBIGUOUS_RETAILER',
      `Kaunsa retailer hai — ${opts.join(' ya ')}?`,
      opts,
    );
  }

  if (scored[0].fuzzy) {
    flags.push('FUZZY_WORD');
  }
  return { retailer: scored[0].retailer, flags };
}
