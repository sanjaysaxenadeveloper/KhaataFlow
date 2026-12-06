import { describe, expect, it } from 'vitest';
import {
  encodeWavPcm16,
  generateWarehouseNoise,
  mixAtSnr,
} from '../src/core/audioNoise.ts';

describe('Acoustic warehouse noise synthesis & SNR math (Section 13)', () => {
  it('mixes clean speech-like tone with warehouse noise at exact 20, 10, 5, and 0 dB SNR', () => {
    const sampleRate = 16000;
    const duration = 1.0;
    const clean = new Float32Array(sampleRate * duration);
    for (let i = 0; i < clean.length; i++) {
      clean[i] = 0.4 * Math.sin((2 * Math.PI * 300 * i) / sampleRate);
    }

    const noise = generateWarehouseNoise('WAREHOUSE_MIX', duration, sampleRate, 77);

    for (const targetSnr of [20, 10, 5, 0]) {
      const { mixed, actualSnrDb } = mixAtSnr(clean, noise, targetSnr);
      expect(mixed.length).toBe(clean.length);
      expect(Math.abs(actualSnrDb - targetSnr)).toBeLessThan(0.01);
    }

    const wav = encodeWavPcm16(clean, sampleRate);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.length).toBe(44 + clean.length * 2);
  });
});
