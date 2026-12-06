/**
 * Deterministic Hinglish phrase parser (Algorithm 5.2).
 * Handles Devanagari normalization, fuzzy matching with ambiguity detection,
 * context-dependent tokens (tin, saath, imperative/trailing do), stutter dedupe
 * across fillers, homophone risk (ten), additive multipliers & Indian fractions,
 * self-corrections, and partitive damage phrases.
 */

import { CATALOG } from './catalog.ts';
import {
  CONNECTORS,
  CORRECTION_MARKERS,
  DAMAGE_WORDS,
  DEVANAGARI_DIGITS,
  DEVANAGARI_WORDS,
  FILLERS,
  MODIFIERS,
  MULTIPLIERS,
  NUMBER_WORDS,
  PERCENT_WORDS,
  UNIT_CANDIDATES,
  VERB_FILLERS,
  type DamageKind,
  type ModifierKind,
} from './lexicon.ts';
import { Fraction } from './money.ts';

export type ClarifyCode =
  | 'AMBIGUOUS_WORD'
  | 'AMBIGUOUS_TRAILING_NUMBER'
  | 'AMBIGUOUS_NUMBER_SEQUENCE'
  | 'AMBIGUOUS_SKU'
  | 'UNKNOWN_SKU'
  | 'NO_SKU'
  | 'NO_QTY'
  | 'UNIT_NOT_VALID_FOR_SKU'
  | 'FRACTIONAL_BASE_UNIT'
  | 'NON_POSITIVE'
  | 'INCOMPLETE_MODIFIER'
  | 'INCOMPLETE_CORRECTION'
  | 'BAD_DAMAGE_PCT'
  | 'AMBIGUOUS_RETAILER'
  | 'UNKNOWN_RETAILER';

export class ClarifyError extends Error {
  readonly code: ClarifyCode;
  readonly speak: string;
  readonly options?: string[];

  constructor(code: ClarifyCode, speak: string, options?: string[]) {
    super(`${code}: ${speak}`);
    this.name = 'ClarifyError';
    this.code = code;
    this.speak = speak;
    this.options = options;
  }
}

export type TokenKind =
  | 'NUM'
  | 'MULT'
  | 'MOD'
  | 'UNIT'
  | 'PCT'
  | 'CONN'
  | 'MARK'
  | 'DMG'
  | 'FILL'
  | 'RAW_TIN'
  | 'RAW_SAATH'
  | 'OTHER';

export interface ClassifiedToken {
  raw: string;
  norm: string;
  kind: TokenKind;
  numVal?: Fraction;
  modKind?: ModifierKind;
  unitWord?: string;
  damageKind?: DamageKind;
  wasVerbFiller?: boolean;
  wasFuzzy?: boolean;
}

export interface ParsedQtyPart {
  value: Fraction;
  unitWord: string | null; // null means no unit was spoken (default unit)
  assumedCount1: boolean;
}

export interface ParsedPhrase {
  raw: string;
  parts: ParsedQtyPart[];
  skuTokens: string[];
  flags: string[];
  damageKind?: DamageKind;
  damagePct?: number;
  containerParts?: ParsedQtyPart[];
}

/**
 * Python difflib.SequenceMatcher(None, a, b).ratio() equivalent.
 * Uses Ratcliff/Obershelp recursive longest-common-substring matching.
 */
export function sequenceRatio(a: string, b: string): number {
  if (a === b) return 1.0;
  if (a.length === 0 || b.length === 0) return 0.0;
  const matches = countMatchingChars(a, b, 0, a.length, 0, b.length);
  return (2.0 * matches) / (a.length + b.length);
}

function countMatchingChars(
  a: string,
  b: string,
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number {
  let bestLen = 0;
  let bestA = aStart;
  let bestB = bStart;

  for (let i = aStart; i < aEnd; i++) {
    for (let j = bStart; j < bEnd; j++) {
      let k = 0;
      while (i + k < aEnd && j + k < bEnd && a[i + k] === b[j + k]) {
        k++;
      }
      if (k > bestLen) {
        bestLen = k;
        bestA = i;
        bestB = j;
      }
    }
  }

  if (bestLen === 0) return 0;

  let total = bestLen;
  if (bestA > aStart && bestB > bStart) {
    total += countMatchingChars(a, b, aStart, bestA, bStart, bestB);
  }
  if (bestA + bestLen < aEnd && bestB + bestLen < bEnd) {
    total += countMatchingChars(a, b, bestA + bestLen, aEnd, bestB + bestLen, bEnd);
  }
  return total;
}

// Precompute all SKU alias single tokens for fuzzy precedence check
const SKU_ALIAS_TOKENS: string[] = Array.from(
  new Set(
    CATALOG.flatMap((sku) =>
      [...sku.aliases, sku.name.toLowerCase()]
        .flatMap((alias) => alias.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/))
        .filter((t) => t.length >= 2),
    ),
  ),
);

interface VocabEntry {
  word: string;
  kind: 'NUM' | 'MULT' | 'MOD' | 'UNIT' | 'DMG';
  meaningKey: string;
}

const FUZZY_VOCAB: VocabEntry[] = [
  ...Object.entries(NUMBER_WORDS).map(([word, val]) => ({
    word,
    kind: 'NUM' as const,
    meaningKey: `NUM:${val.toString()}`,
  })),
  ...Object.entries(MULTIPLIERS).map(([word, val]) => ({
    word,
    kind: 'MULT' as const,
    meaningKey: `MULT:${val.toString()}`,
  })),
  ...Object.entries(MODIFIERS).map(([word, mod]) => ({
    word,
    kind: 'MOD' as const,
    meaningKey: `MOD:${mod}`,
  })),
  ...Object.entries(UNIT_CANDIDATES).map(([word, cands]) => ({
    word,
    kind: 'UNIT' as const,
    meaningKey: `UNIT:${cands.join(',')}`,
  })),
  ...Object.entries(DAMAGE_WORDS).map(([word, dmg]) => ({
    word,
    kind: 'DMG' as const,
    meaningKey: `DMG:${dmg}`,
  })),
];

/**
 * Step 1: Tokenize Hinglish + Devanagari phrase into normalized lowercase tokens.
 */
export function tokenize(input: string): string[] {
  let text = input.trim();
  // Convert Devanagari digits to ASCII
  text = text.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
  // Replace % with " percent "
  text = text.replace(/%/g, ' percent ');
  // Lowercase ASCII portion
  text = text.toLowerCase();

  // Split on whitespace and punctuation (preserving Devanagari letters and ASCII letters/digits/decimals)
  const rawParts = text
    .replace(/[,;!?()[\]{}"'₹।]+/g, ' ')
    .replace(/([a-z\u0900-\u097f])[-/]+([a-z\u0900-\u097f])/g, '$1 $2')
    .replace(/[-/]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const tokens: string[] = [];
  for (const part of rawParts) {
    // Strip trailing dots unless decimal number
    const cleaned = /^\d+\.\d+$/.test(part) ? part : part.replace(/^\.+|\.+$/g, '');
    if (!cleaned) continue;

    // Map Devanagari words if present
    if (DEVANAGARI_WORDS[cleaned]) {
      tokens.push(DEVANAGARI_WORDS[cleaned]);
      continue;
    }

    // Split number+unit glued tokens like "10pcs", "5kg", "2peti", "40pct", but NOT "1l" or "15l"
    const glued = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(cleaned);
    if (glued && glued[2] !== 'l') {
      tokens.push(glued[1], glued[2]);
      continue;
    }

    tokens.push(cleaned);
  }

  return tokens;
}

function bestSkuTokenSimilarity(tok: string): number {
  let best = 0;
  for (const aliasTok of SKU_ALIAS_TOKENS) {
    const score = sequenceRatio(tok, aliasTok);
    if (score > best) best = score;
  }
  return best;
}

/**
 * Step 2: Classify each token (exact match first, then guarded fuzzy match >= 0.8 for len >= 4).
 */
function classifyTokens(rawTokens: string[], flags: Set<string>): ClassifiedToken[] {
  const result: ClassifiedToken[] = [];

  for (const raw of rawTokens) {
    // Context-dependent special words first
    if (raw === 'tin') {
      result.push({ raw, norm: 'tin', kind: 'RAW_TIN' });
      continue;
    }
    if (raw === 'saath' || raw === 'sath') {
      result.push({ raw, norm: raw, kind: 'RAW_SAATH' });
      continue;
    }

    // Numeric literal (integer or decimal)
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      result.push({
        raw,
        norm: raw,
        kind: 'NUM',
        numVal: Fraction.fromString(raw),
      });
      continue;
    }

    // Exact lexicon matches
    if (raw in NUMBER_WORDS) {
      if (
        raw === 'ten' ||
        raw === 'saat' ||
        raw === 'sat' ||
        raw === 'aath' ||
        raw === 'aat'
      ) {
        flags.add('HOMOPHONE_RISK');
      }
      result.push({
        raw,
        norm: raw,
        kind: 'NUM',
        numVal: NUMBER_WORDS[raw],
      });
      continue;
    }
    if (raw in MULTIPLIERS) {
      result.push({ raw, norm: raw, kind: 'MULT', numVal: MULTIPLIERS[raw] });
      continue;
    }
    if (raw in MODIFIERS) {
      result.push({ raw, norm: raw, kind: 'MOD', modKind: MODIFIERS[raw] });
      continue;
    }
    if (raw in UNIT_CANDIDATES) {
      result.push({ raw, norm: raw, kind: 'UNIT', unitWord: raw });
      continue;
    }
    if (PERCENT_WORDS.has(raw)) {
      result.push({ raw, norm: 'percent', kind: 'PCT' });
      continue;
    }
    if (CONNECTORS.has(raw)) {
      result.push({ raw, norm: raw, kind: 'CONN' });
      continue;
    }
    if (CORRECTION_MARKERS.has(raw)) {
      result.push({ raw, norm: raw, kind: 'MARK' });
      continue;
    }
    if (raw in DAMAGE_WORDS) {
      result.push({ raw, norm: raw, kind: 'DMG', damageKind: DAMAGE_WORDS[raw] });
      continue;
    }
    if (FILLERS.has(raw)) {
      result.push({
        raw,
        norm: raw,
        kind: 'FILL',
        wasVerbFiller: VERB_FILLERS.has(raw),
      });
      continue;
    }

    // Fuzzy matching for length >= 4 against vocab ONLY if strictly closer than to any SKU alias token
    if (raw.length >= 4 && /^[a-z]+$/.test(raw)) {
      const skuSim = bestSkuTokenSimilarity(raw);

      let bestScore = 0;
      const scored: { entry: VocabEntry; score: number }[] = [];
      for (const entry of FUZZY_VOCAB) {
        if (Math.abs(entry.word.length - raw.length) > 2) continue;
        const score = sequenceRatio(raw, entry.word);
        if (score >= 0.8) {
          scored.push({ entry, score });
          if (score > bestScore) bestScore = score;
        }
      }

      if (bestScore >= 0.8 && bestScore > skuSim) {
        // Group by distinct meaningKey and take highest score per meaning
        const byMeaning = new Map<string, { entry: VocabEntry; score: number }>();
        for (const item of scored) {
          const prev = byMeaning.get(item.entry.meaningKey);
          if (!prev || item.score > prev.score) {
            byMeaning.set(item.entry.meaningKey, item);
          }
        }
        const ranked = Array.from(byMeaning.values()).sort((a, b) => b.score - a.score);
        if (ranked.length >= 2 && ranked[0].score - ranked[1].score <= 0.05) {
          throw new ClarifyError(
            'AMBIGUOUS_WORD',
            `'${raw}' samajh nahi aaya — '${ranked[0].entry.word}' ya '${ranked[1].entry.word}' bol rahe the?`,
            [ranked[0].entry.word, ranked[1].entry.word],
          );
        }

        const win = ranked[0].entry;
        if (win.kind === 'NUM' || win.kind === 'MULT' || win.kind === 'MOD') {
          flags.add('FUZZY_NUM');
        } else {
          flags.add('FUZZY_WORD');
        }

        if (win.kind === 'NUM') {
          if (win.word === 'ten') flags.add('HOMOPHONE_RISK');
          result.push({
            raw,
            norm: win.word,
            kind: 'NUM',
            numVal: NUMBER_WORDS[win.word],
            wasFuzzy: true,
          });
          continue;
        }
        if (win.kind === 'MULT') {
          result.push({
            raw,
            norm: win.word,
            kind: 'MULT',
            numVal: MULTIPLIERS[win.word],
            wasFuzzy: true,
          });
          continue;
        }
        if (win.kind === 'MOD') {
          result.push({
            raw,
            norm: win.word,
            kind: 'MOD',
            modKind: MODIFIERS[win.word],
            wasFuzzy: true,
          });
          continue;
        }
        if (win.kind === 'UNIT') {
          result.push({
            raw,
            norm: win.word,
            kind: 'UNIT',
            unitWord: win.word,
            wasFuzzy: true,
          });
          continue;
        }
        if (win.kind === 'DMG') {
          result.push({
            raw,
            norm: win.word,
            kind: 'DMG',
            damageKind: DAMAGE_WORDS[win.word],
            wasFuzzy: true,
          });
          continue;
        }
      }
    }

    result.push({ raw, norm: raw, kind: 'OTHER' });
  }

  return result;
}

/**
 * Steps 3 & 4: Context-dependent resolution (imperative do, saath, tin) and stutter dedupe across fillers.
 */
function resolveContextAndStutters(
  tokens: ClassifiedToken[],
  flags: Set<string>,
): ClassifiedToken[] {
  // Pass 1: Collapse consecutive RAW_TIN stutters (even across fillers) BEFORE deciding if tin is 3 or UNIT
  const afterTinDedupe: ClassifiedToken[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind === 'RAW_TIN') {
      // Check previous non-fill token
      let prevIdx = afterTinDedupe.length - 1;
      while (prevIdx >= 0 && afterTinDedupe[prevIdx].kind === 'FILL') prevIdx--;
      if (prevIdx >= 0 && afterTinDedupe[prevIdx].kind === 'RAW_TIN') {
        flags.add('STUTTER');
        continue;
      }
    }
    afterTinDedupe.push({ ...tok });
  }

  // Pass 2: Resolve imperative "do" right after verb filler, RAW_SAATH, and RAW_TIN
  for (let i = 0; i < afterTinDedupe.length; i++) {
    const tok = afterTinDedupe[i];

    // "do" right after a verb filler -> imperative filler (not 2)
    if (tok.kind === 'NUM' && tok.raw === 'do') {
      const prev = i > 0 ? afterTinDedupe[i - 1] : null;
      if (prev && prev.kind === 'FILL' && prev.wasVerbFiller) {
        tok.kind = 'FILL';
        tok.numVal = undefined;
        continue;
      }
    }

    // RAW_SAATH -> 60 only when followed by a UNIT (or RAW_TIN), else filler ("with")
    if (tok.kind === 'RAW_SAATH') {
      let nextIdx = i + 1;
      while (nextIdx < afterTinDedupe.length && afterTinDedupe[nextIdx].kind === 'FILL') nextIdx++;
      const next = nextIdx < afterTinDedupe.length ? afterTinDedupe[nextIdx] : null;
      if (next && (next.kind === 'UNIT' || next.kind === 'RAW_TIN')) {
        tok.kind = 'NUM';
        tok.numVal = new Fraction(60);
      } else {
        tok.kind = 'FILL';
      }
      continue;
    }

    // RAW_TIN -> UNIT after NUM/MULT/MOD; NUM(3) before UNIT; else UNIT + AMBIGUOUS_TIN
    if (tok.kind === 'RAW_TIN') {
      let prevIdx = i - 1;
      while (prevIdx >= 0 && afterTinDedupe[prevIdx].kind === 'FILL') prevIdx--;
      const prev = prevIdx >= 0 ? afterTinDedupe[prevIdx] : null;

      let nextIdx = i + 1;
      while (nextIdx < afterTinDedupe.length && afterTinDedupe[nextIdx].kind === 'FILL') nextIdx++;
      const next = nextIdx < afterTinDedupe.length ? afterTinDedupe[nextIdx] : null;

      if (prev && (prev.kind === 'NUM' || prev.kind === 'MULT' || prev.kind === 'MOD')) {
        tok.kind = 'UNIT';
        tok.unitWord = 'tin';
      } else if (next && next.kind === 'UNIT') {
        tok.kind = 'NUM';
        tok.numVal = new Fraction(3);
      } else {
        tok.kind = 'UNIT';
        tok.unitWord = 'tin';
        flags.add('AMBIGUOUS_TIN');
      }
    }
  }

  // Pass 3: Stutter dedupe for NUM, MULT, MOD, UNIT across FILL tokens
  const deduped: ClassifiedToken[] = [];
  for (const tok of afterTinDedupe) {
    let prevIdx = deduped.length - 1;
    while (prevIdx >= 0 && deduped[prevIdx].kind === 'FILL') prevIdx--;
    const prev = prevIdx >= 0 ? deduped[prevIdx] : null;

    if (prev) {
      if (
        tok.kind === 'NUM' &&
        prev.kind === 'NUM' &&
        tok.numVal &&
        prev.numVal &&
        tok.numVal.equals(prev.numVal)
      ) {
        flags.add('STUTTER');
        continue;
      }
      if (
        tok.kind === 'MULT' &&
        prev.kind === 'MULT' &&
        tok.numVal &&
        prev.numVal &&
        tok.numVal.equals(prev.numVal)
      ) {
        flags.add('STUTTER');
        continue;
      }
      if (tok.kind === 'MOD' && prev.kind === 'MOD' && tok.modKind === prev.modKind) {
        flags.add('STUTTER');
        continue;
      }
      if (tok.kind === 'UNIT' && prev.kind === 'UNIT' && tok.unitWord && prev.unitWord) {
        const c1 = (UNIT_CANDIDATES[tok.unitWord] ?? []).join(',');
        const c2 = (UNIT_CANDIDATES[prev.unitWord] ?? []).join(',');
        if (c1 === c2) {
          flags.add('STUTTER');
          continue;
        }
      }
    }

    deduped.push(tok);
  }

  return deduped;
}

/**
 * Step 6: Evaluate a run of NUM / MULT / MOD tokens into a single exact Fraction.
 */
export function evaluateNumberRun(run: ClassifiedToken[]): Fraction {
  if (run.length === 0) {
    throw new ClarifyError('NO_QTY', 'Kitni quantity hai? Number aur unit saaf bolo.');
  }

  // Handle leading modifier (sawa, saade, paune)
  if (run[0].kind === 'MOD') {
    const mod = run[0].modKind!;
    if (run.length === 1) {
      if (mod === 'SAWA') return new Fraction(5, 4);
      if (mod === 'PAUNE') return new Fraction(3, 4);
      throw new ClarifyError(
        'INCOMPLETE_MODIFIER',
        "'Saade' ke baad poora number bolo (jaise 'saade teen').",
      );
    }

    // e.g. sawa sau = 125, paune sau = 75, sawa hazaar = 1250
    if (run.length === 2 && run[1].kind === 'MULT') {
      const mult = run[1].numVal!;
      if (mod === 'SAWA') return new Fraction(5, 4).mul(mult);
      if (mod === 'PAUNE') return new Fraction(3, 4).mul(mult);
      throw new ClarifyError(
        'INCOMPLETE_MODIFIER',
        "'Saade' ke baad number bolo, seedha sau nahi.",
      );
    }

    // e.g. saade teen = 3.5, paune do = 1.75, sawa char = 4.25, saade teen sau = 350
    if (run[1].kind === 'NUM') {
      const base = run[1].numVal!;
      let modified: Fraction;
      if (mod === 'SAWA') modified = base.add(new Fraction(1, 4));
      else if (mod === 'SAADE') modified = base.add(new Fraction(1, 2));
      else modified = base.sub(new Fraction(1, 4));

      if (run.length === 2) {
        return modified;
      }
      if (run.length === 3 && run[2].kind === 'MULT') {
        return modified.mul(run[2].numVal!);
      }
    }

    throw new ClarifyError(
      'AMBIGUOUS_NUMBER_SEQUENCE',
      'Number samajh nahi aaya, kripya saaf dobara bolo.',
    );
  }

  // Additive with multipliers: e.g. "ek sau bees" = 120, "do sau" = 200, "dedh sau" = 150, "twenty five" = 25
  let total = new Fraction(0);
  let current: Fraction | null = null;
  let lastWasMult = false;

  for (let i = 0; i < run.length; i++) {
    const tok = run[i];
    if (tok.kind === 'NUM') {
      const val = tok.numVal!;
      if (current === null) {
        current = val;
        lastWasMult = false;
      } else if (!lastWasMult) {
        // Allow tens + ones (e.g. "twenty five" = 25, "thirty two" = 32)
        const curNum = current.toNumber();
        const valNum = val.toNumber();
        if (
          current.isInteger() &&
          val.isInteger() &&
          curNum >= 20 &&
          curNum <= 90 &&
          curNum % 10 === 0 &&
          valNum >= 1 &&
          valNum <= 9
        ) {
          current = current.add(val);
        } else {
          throw new ClarifyError(
            'AMBIGUOUS_NUMBER_SEQUENCE',
            'Do alag number saath sunai diye. Ek hi sahi number bolo.',
          );
        }
      } else {
        // After a multiplier (e.g. ek sau + bees), add to total
        current = val;
        lastWasMult = false;
      }
    } else if (tok.kind === 'MULT') {
      const mult = tok.numVal!;
      if (current === null) {
        total = total.add(mult);
      } else {
        total = total.add(current.mul(mult));
        current = null;
      }
      lastWasMult = true;
    } else {
      throw new ClarifyError(
        'AMBIGUOUS_NUMBER_SEQUENCE',
        'Number ka format samajh nahi aaya, dobara bolo.',
      );
    }
  }

  if (current !== null) {
    total = total.add(current);
  }

  return total;
}

interface SegmentSlots {
  parts: ParsedQtyPart[];
  skuTokens: string[];
  damageKind?: DamageKind;
  damagePct?: number;
  hasExplicitNumberOnly: boolean;
  hasExplicitUnitOnly: boolean;
}

/**
 * Parse a single segment (between correction markers) into quantity parts, SKU tokens, and damage info.
 */
function parseSegment(segTokens: ClassifiedToken[], flags: Set<string>): SegmentSlots {
  const meaningful = segTokens.filter((t) => t.kind !== 'FILL');
  const parts: ParsedQtyPart[] = [];
  const skuTokens: string[] = [];
  let damageKind: DamageKind | undefined;
  let damagePct: number | undefined;

  let i = 0;
  let expectingPartAfterConn = false;

  while (i < meaningful.length) {
    const tok = meaningful[i];

    if (tok.kind === 'DMG') {
      damageKind = tok.damageKind;
      i++;
      continue;
    }

    if (tok.kind === 'CONN') {
      expectingPartAfterConn = true;
      i++;
      continue;
    }

    if (tok.kind === 'OTHER') {
      skuTokens.push(tok.raw);
      i++;
      continue;
    }

    if (tok.kind === 'PCT') {
      i++;
      continue;
    }

    // Number run: NUM / MULT / MOD
    if (tok.kind === 'NUM' || tok.kind === 'MULT' || tok.kind === 'MOD') {
      const run: ClassifiedToken[] = [];
      while (
        i < meaningful.length &&
        (meaningful[i].kind === 'NUM' ||
          meaningful[i].kind === 'MULT' ||
          meaningful[i].kind === 'MOD')
      ) {
        run.push(meaningful[i]);
        i++;
      }

      // Check if followed by PCT (e.g. "40 percent kharab")
      if (i < meaningful.length && meaningful[i].kind === 'PCT') {
        const pctVal = evaluateNumberRun(run);
        if (!pctVal.isInteger()) {
          throw new ClarifyError(
            'BAD_DAMAGE_PCT',
            'Damage percentage 1 se 100 ke beech poora number hona chahiye.',
          );
        }
        damagePct = pctVal.toInt();
        i++; // consume PCT
        continue;
      }

      // Check if followed by UNIT
      if (i < meaningful.length && meaningful[i].kind === 'UNIT') {
        const val = evaluateNumberRun(run);
        const unitWord = meaningful[i].unitWord!;
        parts.push({ value: val, unitWord, assumedCount1: false });
        expectingPartAfterConn = false;
        i++; // consume UNIT
        continue;
      }

      // No unit follows this number run.
      // If we ALREADY have a complete quantity part and NO connector led into this number:
      if (parts.length > 0 && !expectingPartAfterConn) {
        if (run.length === 1 && run[0].raw === 'do') {
          flags.add('TRAILING_DO_DROPPED');
          continue;
        }
        throw new ClarifyError(
          'AMBIGUOUS_TRAILING_NUMBER',
          `Aakhir mein '${run.map((r) => r.raw).join(' ')}' sunai diya — sahi quantity kya hai?`,
        );
      }

      // Otherwise this is a unit-less quantity part (may inherit unit in self-correction or use SKU default unit)
      const val = evaluateNumberRun(run);
      parts.push({ value: val, unitWord: null, assumedCount1: false });
      expectingPartAfterConn = false;
      continue;
    }

    // Standalone UNIT with no preceding number -> count = 1 (assumed)
    if (tok.kind === 'UNIT') {
      parts.push({
        value: new Fraction(1),
        unitWord: tok.unitWord!,
        assumedCount1: true,
      });
      expectingPartAfterConn = false;
      i++;
      continue;
    }

    i++;
  }

  const hasExplicitNumberOnly =
    parts.length > 0 && parts.every((p) => p.unitWord === null && !p.assumedCount1);
  const hasExplicitUnitOnly =
    parts.length > 0 && parts.every((p) => p.unitWord !== null && p.assumedCount1);

  return {
    parts,
    skuTokens,
    damageKind,
    damagePct,
    hasExplicitNumberOnly,
    hasExplicitUnitOnly,
  };
}

/**
 * Parse a non-partitive token sequence handling self-corrections (Step 7).
 */
function parseWithSelfCorrection(
  tokens: ClassifiedToken[],
  flags: Set<string>,
): {
  parts: ParsedQtyPart[];
  skuTokens: string[];
  damageKind?: DamageKind;
  damagePct?: number;
} {
  // Split at MARK tokens (collapsing consecutive MARK tokens)
  const segments: ClassifiedToken[][] = [];
  let current: ClassifiedToken[] = [];
  let sawMarker = false;
  let lastWasMarker = false;

  for (const tok of tokens) {
    if (tok.kind === 'MARK') {
      sawMarker = true;
      if (!lastWasMarker) {
        segments.push(current);
        current = [];
      }
      lastWasMarker = true;
    } else {
      current.push(tok);
      lastWasMarker = false;
    }
  }
  segments.push(current);

  if (!sawMarker) {
    const seg = parseSegment(segments[0] ?? [], flags);
    for (const p of seg.parts) {
      if (p.assumedCount1) flags.add('ASSUMED_COUNT_1');
    }
    return {
      parts: seg.parts,
      skuTokens: seg.skuTokens,
      damageKind: seg.damageKind,
      damagePct: seg.damagePct,
    };
  }

  // If the trailing segment after a correction marker has no meaningful tokens -> incomplete correction
  const lastSegMeaningful = (segments[segments.length - 1] ?? []).filter((t) => t.kind !== 'FILL');
  if (lastSegMeaningful.length === 0) {
    throw new ClarifyError(
      'INCOMPLETE_CORRECTION',
      'Aapne correction bola par naya number ya item nahi bataya. Dobara poora bolo.',
    );
  }

  flags.add('SELF_CORRECTED');

  let mergedParts: ParsedQtyPart[] = [];
  let mergedSku: string[] = [];
  let mergedDmgKind: DamageKind | undefined;
  let mergedDmgPct: number | undefined;

  for (const segTokens of segments) {
    if (segTokens.filter((t) => t.kind !== 'FILL').length === 0) continue;
    const seg = parseSegment(segTokens, flags);

    if (seg.parts.length > 0) {
      if (seg.hasExplicitNumberOnly && mergedParts.length > 0 && mergedParts[0].unitWord) {
        // Inherit previous unit
        const inheritedUnit = mergedParts[0].unitWord;
        mergedParts = seg.parts.map((p) => ({
          ...p,
          unitWord: p.unitWord ?? inheritedUnit,
        }));
      } else if (seg.hasExplicitUnitOnly && mergedParts.length > 0 && !mergedParts[0].assumedCount1) {
        // Inherit previous number
        const inheritedVal = mergedParts[0].value;
        mergedParts = seg.parts.map((p) => ({
          value: inheritedVal,
          unitWord: p.unitWord,
          assumedCount1: false,
        }));
      } else {
        mergedParts = seg.parts;
      }
    }

    if (seg.skuTokens.length > 0) {
      mergedSku = seg.skuTokens;
    }
    if (seg.damageKind !== undefined) {
      mergedDmgKind = seg.damageKind;
    }
    if (seg.damagePct !== undefined) {
      mergedDmgPct = seg.damagePct;
    }
  }

  for (const p of mergedParts) {
    if (p.assumedCount1) flags.add('ASSUMED_COUNT_1');
  }

  return {
    parts: mergedParts,
    skuTokens: mergedSku,
    damageKind: mergedDmgKind,
    damagePct: mergedDmgPct,
  };
}

/**
 * Find partitive marker ("mein se", "me se", "out of") in raw token stream.
 */
function findPartitiveSplit(rawTokens: string[]): number {
  for (let i = 0; i < rawTokens.length - 1; i++) {
    if (
      (rawTokens[i] === 'mein' || rawTokens[i] === 'me') &&
      rawTokens[i + 1] === 'se'
    ) {
      return i;
    }
    if (rawTokens[i] === 'out' && rawTokens[i + 1] === 'of') {
      return i;
    }
  }
  return -1;
}

/**
 * Main parser entry point for both delivery items and damage claims.
 */
export function parseSpokenPhrase(rawInput: string): ParsedPhrase {
  const rawTokens = tokenize(rawInput);
  const flags = new Set<string>();

  if (rawTokens.length === 0) {
    throw new ClarifyError('NO_QTY', 'Kuch sunai nahi diya — item aur quantity dobara bolo.');
  }

  const partitiveIdx = findPartitiveSplit(rawTokens);
  if (partitiveIdx !== -1) {
    flags.add('PARTITIVE');
    const leftRaw = rawTokens.slice(0, partitiveIdx);
    const rightRaw = rawTokens.slice(partitiveIdx + 2);

    const leftClassified = resolveContextAndStutters(classifyTokens(leftRaw, flags), flags);
    const rightClassified = resolveContextAndStutters(classifyTokens(rightRaw, flags), flags);

    const leftParsed = parseWithSelfCorrection(leftClassified, flags);
    const rightParsed = parseWithSelfCorrection(rightClassified, flags);

    const combinedSku =
      rightParsed.skuTokens.length > 0 && leftParsed.skuTokens.length > 0
        ? [...leftParsed.skuTokens, ...rightParsed.skuTokens]
        : rightParsed.skuTokens.length > 0
          ? rightParsed.skuTokens
          : leftParsed.skuTokens;

    return {
      raw: rawInput,
      parts: rightParsed.parts,
      containerParts: leftParsed.parts,
      skuTokens: combinedSku,
      flags: Array.from(flags),
      damageKind: rightParsed.damageKind ?? leftParsed.damageKind,
      damagePct: rightParsed.damagePct ?? leftParsed.damagePct,
    };
  }

  const classified = resolveContextAndStutters(classifyTokens(rawTokens, flags), flags);
  const parsed = parseWithSelfCorrection(classified, flags);

  return {
    raw: rawInput,
    parts: parsed.parts,
    skuTokens: parsed.skuTokens,
    flags: Array.from(flags),
    damageKind: parsed.damageKind,
    damagePct: parsed.damagePct,
  };
}
