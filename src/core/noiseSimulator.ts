/**
 * Transcript-level Noisy Hinglish Simulator (Section 12 & 13).
 * Perturbs clean wholesale Hinglish phrases with:
 * - dropped letters, duplicated letters, swapped adjacent letters
 * - filler insertions ("umm", "bhaiya", "uh", "ji")
 * - stutters (repeated numbers/units, including across fillers & spelling variants)
 * - junk ASR tokens
 * - imperative tails ("likh do", "kar do", "do")
 * - mid-utterance truncation
 *
 * Classifies every outcome into:
 *   CORRECT_CLEAN | CORRECT_FLAGGED | CLARIFY | WRONG_BUT_FLAGGED | SILENT_ERROR
 *
 * Acceptance bar: SILENT_ERROR === 0 across both fixed seeds and 25,000+ fresh-seed perturbations.
 * HONESTY NOTE: This measures transcript-level parser robustness, NOT acoustic ASR robustness.
 */

import { CONFIRM_FLAGS } from './lexicon.ts';
import { ClarifyError } from './parser.ts';
import { resolveDeliveryItem } from './resolve.ts';

export type SimOutcome =
  | 'CORRECT_CLEAN'
  | 'CORRECT_FLAGGED'
  | 'CLARIFY'
  | 'WRONG_BUT_FLAGGED'
  | 'SILENT_ERROR';

export interface CleanSeedPhrase {
  phrase: string;
  expectedSku: string;
  expectedQtyBase: number;
}

export const CLEAN_SEED_PHRASES: readonly CleanSeedPhrase[] = [
  { phrase: 'teen peti maggi', expectedSku: 'MAGGI', expectedQtyBase: 288 },
  { phrase: 'do peti maggi', expectedSku: 'MAGGI', expectedQtyBase: 192 },
  { phrase: 'char peti parle', expectedSku: 'PARLEG', expectedQtyBase: 576 },
  { phrase: 'paanch katta atta', expectedSku: 'ATTA10', expectedQtyBase: 5 },
  { phrase: 'ek bori chini', expectedSku: 'SUGAR', expectedQtyBase: 50 },
  { phrase: 'dedh bori chini', expectedSku: 'SUGAR', expectedQtyBase: 75 },
  { phrase: 'do tin tel', expectedSku: 'OIL15T', expectedQtyBase: 2 },
  { phrase: 'do dozen parle', expectedSku: 'PARLEG', expectedQtyBase: 24 },
  { phrase: 'ek sau bees packet parle', expectedSku: 'PARLEG', expectedQtyBase: 120 },
  { phrase: 'saade teen peti maggi', expectedSku: 'MAGGI', expectedQtyBase: 336 },
  { phrase: 'paune do peti maggi', expectedSku: 'MAGGI', expectedQtyBase: 168 },
  { phrase: 'aadhi peti maggi', expectedSku: 'MAGGI', expectedQtyBase: 48 },
  { phrase: 'do quintal sugar', expectedSku: 'SUGAR', expectedQtyBase: 200 },
  { phrase: 'saath packet maggi', expectedSku: 'MAGGI', expectedQtyBase: 60 },
  { phrase: 'das peti namak', expectedSku: 'SALT1', expectedQtyBase: 250 },
  { phrase: 'do peti aur paanch packet maggi', expectedSku: 'MAGGI', expectedQtyBase: 197 },
];

export interface SimulationSample {
  clean: string;
  perturbed: string;
  mutation: string;
  outcome: SimOutcome;
  resolvedSku?: string;
  resolvedQtyBase?: number;
  flags: string[];
  clarifyCode?: string;
}

export interface SimulationReport {
  seed: number;
  totalRuns: number;
  counts: Record<SimOutcome, number>;
  silentErrorRate: number;
  safeRate: number; // (total - SILENT_ERROR) / total
  silentErrorSamples: SimulationSample[];
  exampleFlagged: SimulationSample[];
  exampleClarify: SimulationSample[];
  note: string;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible fixed-seed and fresh-seed runs.
 */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE_FILLERS = ['umm', 'bhaiya', 'uh', 'ji', 'haan', 'toh', 'arre'];
const JUNK_TOKENS = ['krzz', 'beep', 'vroom', 'xyzq', 'hnnk', 'krrr', 'blup'];
const IMPERATIVE_TAILS = ['likh do', 'kar do', 'de do', 'do', 'note kar do'];

function dropLetter(word: string, rng: () => number): string {
  if (word.length <= 2) return word;
  const idx = Math.floor(rng() * word.length);
  return word.slice(0, idx) + word.slice(idx + 1);
}

function duplicateLetter(word: string, rng: () => number): string {
  if (word.length < 2) return word;
  const idx = Math.floor(rng() * word.length);
  return word.slice(0, idx) + word[idx] + word.slice(idx);
}

function swapAdjacent(word: string, rng: () => number): string {
  if (word.length < 3) return word;
  const idx = Math.floor(rng() * (word.length - 1));
  if (word[idx] === word[idx + 1]) return word;
  return word.slice(0, idx) + word[idx + 1] + word[idx] + word.slice(idx + 2);
}

export function applyNoisePerturbation(
  cleanPhrase: string,
  rng: () => number,
): { perturbed: string; mutation: string } {
  const words = cleanPhrase.split(/\s+/);
  const mode = Math.floor(rng() * 9);

  switch (mode) {
    case 0: {
      // Drop a letter from a random word
      const i = Math.floor(rng() * words.length);
      const copy = [...words];
      copy[i] = dropLetter(copy[i], rng);
      return { perturbed: copy.join(' '), mutation: 'DROP_LETTER' };
    }
    case 1: {
      // Duplicate a letter in a random word
      const i = Math.floor(rng() * words.length);
      const copy = [...words];
      copy[i] = duplicateLetter(copy[i], rng);
      return { perturbed: copy.join(' '), mutation: 'DUP_LETTER' };
    }
    case 2: {
      // Swap adjacent letters
      const i = Math.floor(rng() * words.length);
      const copy = [...words];
      copy[i] = swapAdjacent(copy[i], rng);
      return { perturbed: copy.join(' '), mutation: 'SWAP_LETTER' };
    }
    case 3: {
      // Insert warehouse filler
      const filler = NOISE_FILLERS[Math.floor(rng() * NOISE_FILLERS.length)];
      const pos = Math.floor(rng() * (words.length + 1));
      const copy = [...words];
      copy.splice(pos, 0, filler);
      return { perturbed: copy.join(' '), mutation: 'FILLER_INSERT' };
    }
    case 4: {
      // Stutter a word (optionally with a filler in between, e.g. "paanch umm paanch")
      const i = Math.floor(rng() * words.length);
      const copy = [...words];
      const withFiller = rng() < 0.5;
      const repeatWord =
        words[i] === 'char' && rng() < 0.5 ? 'chaar' : words[i];
      if (withFiller) {
        copy.splice(i + 1, 0, 'umm', repeatWord);
      } else {
        copy.splice(i + 1, 0, repeatWord);
      }
      return { perturbed: copy.join(' '), mutation: 'STUTTER' };
    }
    case 5: {
      // Inject junk ASR noise token
      const junk = JUNK_TOKENS[Math.floor(rng() * JUNK_TOKENS.length)];
      const pos = Math.floor(rng() * (words.length + 1));
      const copy = [...words];
      copy.splice(pos, 0, junk);
      return { perturbed: copy.join(' '), mutation: 'JUNK_TOKEN' };
    }
    case 6: {
      // Append imperative tail ("likh do", "do", etc.)
      const tail = IMPERATIVE_TAILS[Math.floor(rng() * IMPERATIVE_TAILS.length)];
      return { perturbed: `${cleanPhrase} ${tail}`, mutation: 'IMPERATIVE_TAIL' };
    }
    case 7: {
      // Truncate utterance from the end (1 to words.length-1 tokens kept)
      const keep = Math.max(1, Math.floor(rng() * words.length));
      return { perturbed: words.slice(0, keep).join(' '), mutation: 'TRUNCATION' };
    }
    default: {
      // ASR homophone swap: "teen" -> "ten", or "tin" -> "tin tin"
      const copy = [...words];
      const teenIdx = copy.indexOf('teen');
      if (teenIdx !== -1) {
        copy[teenIdx] = 'ten';
        return { perturbed: copy.join(' '), mutation: 'HOMOPHONE_TEN' };
      }
      const tinIdx = copy.indexOf('tin');
      if (tinIdx !== -1) {
        copy.splice(tinIdx + 1, 0, 'tin');
        return { perturbed: copy.join(' '), mutation: 'TIN_STUTTER' };
      }
      // Fallback: combined filler + drop letter
      const i = Math.floor(rng() * copy.length);
      copy[i] = dropLetter(copy[i], rng);
      copy.unshift('umm');
      return { perturbed: copy.join(' '), mutation: 'COMBO_NOISE' };
    }
  }
}

export function runNoiseSimulation(
  totalRuns: number,
  seed: number = 42,
): SimulationReport {
  const rng = mulberry32(seed);
  const counts: Record<SimOutcome, number> = {
    CORRECT_CLEAN: 0,
    CORRECT_FLAGGED: 0,
    CLARIFY: 0,
    WRONG_BUT_FLAGGED: 0,
    SILENT_ERROR: 0,
  };
  const silentErrorSamples: SimulationSample[] = [];
  const exampleFlagged: SimulationSample[] = [];
  const exampleClarify: SimulationSample[] = [];

  for (let i = 0; i < totalRuns; i++) {
    const base = CLEAN_SEED_PHRASES[Math.floor(rng() * CLEAN_SEED_PHRASES.length)];
    const { perturbed, mutation } = applyNoisePerturbation(base.phrase, rng);

    try {
      const resolved = resolveDeliveryItem(perturbed);
      const isCorrect =
        resolved.sku.skuId === base.expectedSku &&
        resolved.qtyBase === base.expectedQtyBase;
      const isFlagged = resolved.flags.some((f) => CONFIRM_FLAGS.has(f));

      let outcome: SimOutcome;
      if (isCorrect && !isFlagged) {
        outcome = 'CORRECT_CLEAN';
      } else if (isCorrect && isFlagged) {
        outcome = 'CORRECT_FLAGGED';
      } else if (!isCorrect && isFlagged) {
        outcome = 'WRONG_BUT_FLAGGED';
      } else {
        outcome = 'SILENT_ERROR';
      }

      counts[outcome] += 1;

      if (outcome === 'SILENT_ERROR' && silentErrorSamples.length < 20) {
        silentErrorSamples.push({
          clean: base.phrase,
          perturbed,
          mutation,
          outcome,
          resolvedSku: resolved.sku.skuId,
          resolvedQtyBase: resolved.qtyBase,
          flags: resolved.flags,
        });
      } else if (
        (outcome === 'CORRECT_FLAGGED' || outcome === 'WRONG_BUT_FLAGGED') &&
        exampleFlagged.length < 8
      ) {
        exampleFlagged.push({
          clean: base.phrase,
          perturbed,
          mutation,
          outcome,
          resolvedSku: resolved.sku.skuId,
          resolvedQtyBase: resolved.qtyBase,
          flags: resolved.flags,
        });
      }
    } catch (err) {
      if (err instanceof ClarifyError) {
        counts.CLARIFY += 1;
        if (exampleClarify.length < 8) {
          exampleClarify.push({
            clean: base.phrase,
            perturbed,
            mutation,
            outcome: 'CLARIFY',
            flags: [],
            clarifyCode: err.code,
          });
        }
      } else {
        throw err;
      }
    }
  }

  return {
    seed,
    totalRuns,
    counts,
    silentErrorRate: totalRuns > 0 ? counts.SILENT_ERROR / totalRuns : 0,
    safeRate: totalRuns > 0 ? (totalRuns - counts.SILENT_ERROR) / totalRuns : 1,
    silentErrorSamples,
    exampleFlagged,
    exampleClarify,
    note: 'Transcript-level robustness measured on synthetic text perturbations (NOT acoustic ASR robustness).',
  };
}
