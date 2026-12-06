/**
 * AudioWorkletProcessor that captures microphone Float32 samples,
 * downsamples to 16 kHz mono PCM16 little-endian, and posts Int16 frames
 * along with RMS audio level back to the main thread.
 */
class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetSampleRate = (options && options.processorOptions && options.processorOptions.targetSampleRate) || 16000;
    this.buffer = [];
    this.frameSize = 1600; // 100ms chunks at 16 kHz
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }

    const channel = input[0];
    const ratio = sampleRate / this.targetSampleRate;

    if (Math.abs(ratio - 1) < 0.01) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer.push(channel[i]);
      }
    } else {
      // Linear-interpolation downsampler for clean 48k/44.1k -> 16k conversion
      const outLength = Math.floor(channel.length / ratio);
      for (let i = 0; i < outLength; i++) {
        const srcIdx = i * ratio;
        const idx0 = Math.floor(srcIdx);
        const idx1 = Math.min(idx0 + 1, channel.length - 1);
        const frac = srcIdx - idx0;
        const sample = channel[idx0] * (1 - frac) + channel[idx1] * frac;
        this.buffer.push(sample);
      }
    }

    while (this.buffer.length >= this.frameSize) {
      const chunk = this.buffer.splice(0, this.frameSize);
      const pcm = new Int16Array(this.frameSize);
      let sumSq = 0;
      for (let i = 0; i < this.frameSize; i++) {
        const clamped = Math.max(-1, Math.min(1, chunk[i]));
        sumSq += clamped * clamped;
        pcm[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      }
      const rms = Math.sqrt(sumSq / this.frameSize);
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm16-capture-processor', Pcm16CaptureProcessor);
