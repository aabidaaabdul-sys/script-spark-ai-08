/** Pure TypeScript lossless PCM WAV encoder, decoder helpers, peak cache, and metering. */

export type WavBitDepth = 16 | 24;

export function encodeWav(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepth = 16,
): Blob {
  const numChannels = Math.max(1, channels.length);
  const length = channels[0]?.length ?? 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const raw = channels[ch]?.[i] ?? 0;
      const clamped = Math.max(-1, Math.min(1, Number.isFinite(raw) ? raw : 0));
      if (bitDepth === 16) {
        const s = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        view.setInt16(offset, Math.max(-32768, Math.min(32767, s)), true);
        offset += 2;
      } else {
        const s = clamped < 0 ? Math.round(clamped * 8388608) : Math.round(clamped * 8388607);
        const val = Math.max(-8388608, Math.min(8388607, s));
        view.setUint8(offset, val & 0xff);
        view.setUint8(offset + 1, (val >> 8) & 0xff);
        view.setUint8(offset + 2, (val >> 16) & 0xff);
        offset += 3;
      }
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** Fast symmetric peak envelope (0..1) for waveform canvas rendering. */
export function computeWaveformPeaks(samples: Float32Array, buckets = 240): number[] {
  const count = Math.max(8, Math.min(1024, buckets));
  const out = new Array<number>(count).fill(0);
  if (samples.length === 0) return out;
  const step = samples.length / count;
  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let max = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i] ?? 0);
      if (a > max) max = a;
    }
    out[b] = Math.min(1, max);
  }
  return out;
}

export function measurePeakDb(channels: Float32Array[]): {
  peakLinear: number;
  peakDb: number;
  clipping: boolean;
} {
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i] ?? 0);
      if (a > peak) peak = a;
    }
  }
  const peakDb = peak <= 1e-6 ? -120 : 20 * Math.log10(peak);
  return { peakLinear: peak, peakDb, clipping: peak >= 0.995 };
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}