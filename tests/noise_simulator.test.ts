import { describe, expect, it } from 'vitest';
import { runNoiseSimulation } from '../src/core/noiseSimulator.ts';

describe('Transcript-level Noisy Hinglish Simulator (Section 12 acceptance bar)', () => {
  it('achieves ZERO silent errors on fixed-seed 2,000 perturbations', () => {
    const report = runNoiseSimulation(2000, 42);
    expect(report.totalRuns).toBe(2000);
    expect(report.counts.SILENT_ERROR).toBe(0);
    expect(report.silentErrorRate).toBe(0);
  });

  it('achieves ZERO silent errors over 25,000 fresh-seed perturbations', () => {
    const freshSeed = 20261206;
    const report = runNoiseSimulation(25000, freshSeed);
    expect(report.totalRuns).toBe(25000);
    expect(report.counts.SILENT_ERROR).toBe(0);
    expect(report.silentErrorRate).toBe(0);
    expect(report.counts.CORRECT_CLEAN + report.counts.CORRECT_FLAGGED + report.counts.CLARIFY + report.counts.WRONG_BUT_FLAGGED).toBe(25000);
  }, 20000);
});
