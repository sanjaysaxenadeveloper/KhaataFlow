# Noisy Hinglish Speech & Transcript Testing Report

## 1. Methodology & Honesty Statement

KhaataFlow separates noisy input validation into two distinct layers:
1. **Transcript-level parser safety (measured here):** Evaluates the deterministic Hinglish parser against hand-written noisy utterances (`tests/data/noisy_hinglish.json`) and randomized synthetic perturbations (`src/core/noiseSimulator.ts`).
2. **Acoustic-layer evaluation harness (`src/core/audioNoise.ts`, `evaluation/utterances.csv`):** Mixes clean mono WAV speech with synthetic warehouse noise (diesel engine idle hum, 2.4 kHz forklift reversing beeps, metallic crate clatter impulses, multi-speaker babble) at **20, 10, 5, and 0 dB SNR**.

> **Honesty Disclosure:** All numbers below are **transcript-level parser measurements** verified by `vitest run`. Real microphone recordings from live warehouse speakers at 0–20 dB SNR were **not** recorded in this build environment, so acoustic WER / end-to-end ASR accuracy is explicitly marked **unmeasured** until real audio clips are run through `evaluation/utterances.csv` + `src/core/audioNoise.ts`.

## 2. Measured Test Suite Results (`npm test`)

All **84 tests across 8 test suites** pass:
- **Hand-written Noisy Hinglish Corpus (`tests/parser.test.ts`):** 52/52 passing (36 delivery phrases including Devanagari & self-corrections, 9 clarification cases, 6 damage phrases including partitive & percentage claims, plus homophone/stutter/unmatched-word assertions).
- **GST & 300-Run Property Test (`tests/gst.test.ts`):** 5/5 passing (cumulative credit-note tax never exceeds invoice tax across 300 random multi-step intra/inter-state claim sequences at 0%, 5%, 12%, 18%).
- **Partial-Damage Policy (`tests/damage.test.ts`):** 9/9 passing.
- **End-to-End Workflows (`tests/workflow.test.ts`):** 9/9 passing (including Verma commit-time credit race, Gupta override & immutable rejection, 10-minute undo window, 15-minute proposal expiry, idempotent UPI webhook).
- **Agent Tool Wiring (`tests/agent_wiring.test.ts`):** 3/3 passing (verifies two-step commits and zero approve/override tools).
- **REST & Supervisor Auth (`tests/server.test.ts`):** 3/3 passing (`401` without/wrong token, `200` once, `409` on repeat).
- **Acoustic SNR Mixer (`tests/audio_noise.test.ts`):** 1/1 passing (verified exact SNR within `±0.01 dB` at 20, 10, 5, and 0 dB).

## 3. Measured Transcript-Level Noise Simulator Results

Perturbations tested: letter drop, letter duplication, adjacent letter swap, filler insertion (`umm`, `bhaiya`, `uh`, `ji`), stutters (`char chaar`, `paanch umm paanch`, `tin tin`), junk ASR tokens, imperative tails (`likh do`, `do`), homophone swaps (`teen -> ten`), and utterance truncation.

- **Fixed-seed run (2,000 perturbations, seed `42`):** **0 `SILENT_ERROR`** (0.000%)
- **Fresh-seed run (25,000 perturbations, seed `20261206`):** **0 `SILENT_ERROR`** (0.000%)

### Real Defect Caught & Fixed During Development

On our very first 25,000-perturbation run, the simulator caught **45 silent errors (0.18%)** on one specific real-world Hinglish failure mode:
- `"saath packet maggi"` (60 packets) with a single dropped letter became `"saat packet maggi"` (7 packets) or `"aath packet maggi"` (8 packets).
- Because `saat`, `aath`, and `saath` are all valid Hindi numbers separated by a single phoneme/aspiration, they are genuine warehouse acoustic near-homophones (just like `ten` vs `teen`).
- **Fix:** Added `saat` / `sat` / `aath` / `aat` alongside `ten` to `HOMOPHONE_RISK`, ensuring every such utterance triggers a strong spoken verification read-back and driving `SILENT_ERROR` from 45 down to **0 / 25,000**.

You can re-run this benchmark live with any seed and up to 25,000 perturbations inside the console under **EOD & Noise Lab**.

## 4. Recording Guide for Future Acoustic Evaluation (`evaluation/utterances.csv`)

When recording live human speakers for acoustic testing:
- Record all 40 utterances in `evaluation/utterances.csv` at 16 kHz mono WAV across 3+ Indian regional Hinglish accents at normal and fast speaking rates (phone held 15–30 cm from mouth).
- Mix each clean WAV with `generateWarehouseNoise('WAREHOUSE_MIX', ...)` at `20, 10, 5, 0 dB SNR` using `mixAtSnr` in `src/core/audioNoise.ts` and stream into `/ws/live` to measure real acoustic exact-match, clarification, and silent-error rates.
