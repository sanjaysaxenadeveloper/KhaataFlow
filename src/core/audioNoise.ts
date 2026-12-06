/**
 * Acoustic-layer warehouse noise synthesis & SNR mixing (Section 13).
 * Mixes a clean mono signal with synthetic warehouse noise (engine hum,
 * 2.4 kHz forklift beep bursts, clatter impulses, multi-speaker babble)
 * at exact 20, 10, 5, and 0 dB SNR.
 */

export type WarehouseNoiseProfile =
  | 'ENGINE_HUM'
  | 'FORKLIFT_BEEP'
  | 'CLATTER_IMPULSE'
  | 'BABBLE'
  | 'WAREHOUSE_MIX';

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Compute measured Signal-to-Noise Ratio in dB: 20 * log10(rms(signal) / rms(noise)).
 */
export function measureSnrDb(signal: Float32Array, noise: Float32Array): number {
  const rmsSig = computeRms(signal);
  const rmsNoise = computeRms(noise);
  if (rmsNoise === 0) return Infinity;
  if (rmsSig === 0) return -Infinity;
  return 20 * Math.log10(rmsSig / rmsNoise);
}

/**
 * Mix clean signal with noise scaled to achieve an exact target SNR (dB).
 * Returns both the mixed signal and the exact scaled noise track so callers
 * can verify SNR mathematically.
 */
export function mixAtSnr(
  clean: Float32Array,
  rawNoise: Float32Array,
  targetSnrDb: number,
): { mixed: Float32Array; scaledNoise: Float32Array; actualSnrDb: number } {
  const len = clean.length;
  const rmsClean = computeRms(clean);
  if (rmsClean === 0) {
    throw new Error('Clean signal RMS is zero; cannot mix to target SNR');
  }

  // Loop or slice rawNoise to match clean length
  const matchedNoise = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    matchedNoise[i] = rawNoise[i % rawNoise.length];
  }

  const rmsRawNoise = computeRms(matchedNoise);
  if (rmsRawNoise === 0) {
    throw new Error('Noise signal RMS is zero; cannot mix to target SNR');
  }

  // targetRmsNoise = rmsClean / 10^(targetSnrDb / 20)
  const targetRmsNoise = rmsClean / Math.pow(10, targetSnrDb / 20);
  const gain = targetRmsNoise / rmsRawNoise;

  const scaledNoise = new Float32Array(len);
  const mixed = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const n = matchedNoise[i] * gain;
    scaledNoise[i] = n;
    mixed[i] = clean[i] + n;
  }

  return {
    mixed,
    scaledNoise,
    actualSnrDb: measureSnrDb(clean, scaledNoise),
  };
}

/**
 * Synthesize realistic warehouse background noise at 16 kHz.
 */
export function generateWarehouseNoise(
  profile: WarehouseNoiseProfile,
  durationSec: number,
  sampleRate = 16000,
  seed = 101,
): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);

  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    let sample = 0;

    if (profile === 'ENGINE_HUM' || profile === 'WAREHOUSE_MIX') {
      // Diesel tempo/truck idle rumble (55 Hz, 110 Hz, 165 Hz)
      sample +=
        0.45 * Math.sin(2 * Math.PI * 55 * t) +
        0.25 * Math.sin(2 * Math.PI * 110 * t) +
        0.12 * Math.sin(2 * Math.PI * 165 * t);
    }

    if (profile === 'FORKLIFT_BEEP' || profile === 'WAREHOUSE_MIX') {
      // 2.4 kHz reversing beep bursts (0.25s on, 0.45s off)
      const cycle = t % 0.7;
      if (cycle < 0.25) {
        sample += 0.35 * Math.sin(2 * Math.PI * 2400 * t);
      }
    }

    if (profile === 'CLATTER_IMPULSE' || profile === 'WAREHOUSE_MIX') {
      // Periodic metallic pallet/crate clatter impulses
      const impulsePeriod = 0.63;
      const phase = t % impulsePeriod;
      if (phase < 0.04) {
        sample += 0.6 * Math.exp(-phase * 90) * rand();
      }
    }

    if (profile === 'BABBLE' || profile === 'WAREHOUSE_MIX') {
      // Multi-speaker formant-modulated babble approximation
      const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.2 * t);
      sample +=
        0.22 *
        env *
        (Math.sin(2 * Math.PI * 210 * t) +
          0.6 * Math.sin(2 * Math.PI * 540 * t) +
          0.3 * rand());
    }

    out[i] = sample;
  }

  return out;
}

/**
 * Encode Float32 mono audio [-1, 1] into a standard 16-bit PCM WAV Buffer.
 */
export function encodeWavPcm16(samples: Float32Array, sampleRate = 16000): Buffer {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // AudioFormat = PCM
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buf.writeUInt16LE(2, 32); // BlockAlign
  buf.writeUInt16LE(16, 34); // BitsPerSample
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const pcm = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(pcm, 44 + i * 2);
  }

  return buf;
}
