/**
 * Real in-browser audio DSP:
 * - WSOLA pitch-preserving time-stretch
 * - Duration-preserving pitch shift (WSOLA + cubic resample)
 * - Explicit rate resample (changes speed + pitch together)
 * - Speech onset/offset detector and transparent alignment suggestion
 */

/** Linear/cubic resampler. ratio > 1 shortens output (higher pitch), ratio < 1 lengthens. */
export function resampleChannel(input: Float32Array, targetLength: number): Float32Array {
  const outLen = Math.max(1, Math.round(targetLength));
  if (input.length === 0) return new Float32Array(outLen);
  if (input.length === outLen) return new Float32Array(input);
  const out = new Float32Array(outLen);
  const scale = (input.length - 1) / Math.max(1, outLen - 1);
  for (let i = 0; i < outLen; i++) {
    const pos = i * scale;
    const idx = Math.floor(pos);
    const t = pos - idx;
    const y0 = input[Math.max(0, idx - 1)] ?? 0;
    const y1 = input[idx] ?? 0;
    const y2 = input[Math.min(input.length - 1, idx + 1)] ?? 0;
    const y3 = input[Math.min(input.length - 1, idx + 2)] ?? 0;
    // Catmull-Rom cubic interpolation for smooth vocal resampling
    const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    const a1 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const a2 = -0.5 * y0 + 0.5 * y2;
    out[i] = ((a0 * t + a1) * t + a2) * t + y1;
  }
  return out;
}

/**
 * WSOLA (Waveform Similarity Overlap-Add) time-stretching.
 * stretchRatio = outputDuration / inputDuration (0.5..2.0). Pitch is preserved.
 */
export function wsolaTimeStretch(
  input: Float32Array,
  sampleRate: number,
  stretchRatio: number,
): Float32Array {
  const ratio = Math.min(2.2, Math.max(0.45, stretchRatio));
  if (Math.abs(ratio - 1) < 1e-4 || input.length < 512) return new Float32Array(input);

  const winSize = Math.max(256, Math.min(4096, Math.round(sampleRate * 0.036))); // ~36 ms speech window
  const synthHop = Math.floor(winSize / 2);
  const searchRange = Math.max(32, Math.floor(winSize / 3));
  const targetLen = Math.max(winSize, Math.round(input.length * ratio));

  // Periodic Hann window (sums to 1 at 50% overlap)
  const win = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winSize));
  }

  const out = new Float32Array(targetLen + winSize);
  const norm = new Float32Array(targetLen + winSize);

  // Copy first frame
  const firstLen = Math.min(winSize, input.length);
  for (let i = 0; i < firstLen; i++) {
    out[i] = (input[i] ?? 0) * (win[i] ?? 0);
    norm[i] = win[i] ?? 0;
  }

  let prevSrcPos = 0;
  for (let outPos = synthHop; outPos < targetLen; outPos += synthHop) {
    const nominalSrc = Math.round(outPos / ratio);
    if (nominalSrc >= input.length - 16) break;

    // Natural continuation of previous frame serves as similarity template
    const refStart = Math.min(Math.max(0, prevSrcPos + synthHop), Math.max(0, input.length - synthHop));
    const minCand = Math.max(0, nominalSrc - searchRange);
    const maxCand = Math.min(Math.max(0, input.length - winSize), nominalSrc + searchRange);

    let bestSrc = Math.min(Math.max(0, nominalSrc), Math.max(0, input.length - winSize));
    let bestCorr = -Infinity;
    const cmpLen = Math.min(synthHop, input.length - refStart);
    // Stride 2 for fast correlation without sacrificing phase lock
    for (let cand = minCand; cand <= maxCand; cand += 2) {
      let dot = 0;
      let e1 = 1e-9;
      let e2 = 1e-9;
      for (let k = 0; k < cmpLen; k += 2) {
        const a = input[refStart + k] ?? 0;
        const b = input[cand + k] ?? 0;
        dot += a * b;
        e1 += a * a;
        e2 += b * b;
      }
      const score = dot / Math.sqrt(e1 * e2);
      if (score > bestCorr) {
        bestCorr = score;
        bestSrc = cand;
      }
    }

    for (let i = 0; i < winSize; i++) {
      const sIdx = bestSrc + i;
      if (sIdx >= input.length) break;
      const w = win[i] ?? 0;
      out[outPos + i] = (out[outPos + i] ?? 0) + (input[sIdx] ?? 0) * w;
      norm[outPos + i] = (norm[outPos + i] ?? 0) + w;
    }
    prevSrcPos = bestSrc;
  }

  const result = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i++) {
    const n = norm[i] ?? 0;
    result[i] = n > 1e-4 ? (out[i] ?? 0) / n : 0;
  }
  return result;
}

/**
 * Duration-preserving pitch shift (-12..+12 semitones, -50..+50 cents).
 * Stretches by pitchFactor with WSOLA, then resamples back to original length.
 */
export function pitchShiftPreserveDuration(
  input: Float32Array,
  sampleRate: number,
  semitones: number,
  cents = 0,
): Float32Array {
  const totalSemis = Math.max(-12, Math.min(12, semitones)) + Math.max(-50, Math.min(50, cents)) / 100;
  if (Math.abs(totalSemis) < 0.01 || input.length < 512) return new Float32Array(input);
  const pitchFactor = Math.pow(2, totalSemis / 12);
  // WSOLA stretch by pitchFactor (keeps pitch, scales length by pitchFactor)
  const stretched = wsolaTimeStretch(input, sampleRate, pitchFactor);
  // Resample back to input.length (shifts pitch by pitchFactor, restores exact duration)
  return resampleChannel(stretched, input.length);
}

export type SpeechBounds = {
  onsetMs: number;
  offsetMs: number;
  activeDurationMs: number;
  totalDurationMs: number;
  rmsDb: number;
  pauses: { startMs: number; endMs: number }[];
};

/** Detect speech onset, offset, and internal pauses via 10 ms RMS energy frames. */
export function detectSpeechBounds(samples: Float32Array, sampleRate: number): SpeechBounds {
  const totalDurationMs = Math.round((samples.length / sampleRate) * 1000);
  const hop = Math.max(1, Math.round(sampleRate * 0.01)); // 10 ms
  const frames = Math.floor(samples.length / hop);
  if (frames === 0) {
    return { onsetMs: 0, offsetMs: totalDurationMs, activeDurationMs: 0, totalDurationMs, rmsDb: -120, pauses: [] };
  }

  const rms = new Float32Array(frames);
  let maxRms = 0;
  let sumSq = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i++) {
      const v = samples[base + i] ?? 0;
      s += v * v;
    }
    const r = Math.sqrt(s / hop);
    rms[f] = r;
    if (r > maxRms) maxRms = r;
    sumSq += s;
  }

  const overallRms = Math.sqrt(sumSq / Math.max(1, samples.length));
  const rmsDb = overallRms <= 1e-6 ? -120 : 20 * Math.log10(overallRms);
  // Adaptive threshold: 10% of peak or -42 dBFS floor
  const threshold = Math.max(0.008, maxRms * 0.1);

  let onsetFrame = 0;
  while (onsetFrame < frames && (rms[onsetFrame] ?? 0) < threshold) onsetFrame++;
  let offsetFrame = frames - 1;
  while (offsetFrame > onsetFrame && (rms[offsetFrame] ?? 0) < threshold) offsetFrame--;

  if (onsetFrame >= frames) {
    return { onsetMs: 0, offsetMs: totalDurationMs, activeDurationMs: 0, totalDurationMs, rmsDb, pauses: [] };
  }

  // Internal pauses >= 180 ms
  const pauses: { startMs: number; endMs: number }[] = [];
  let pauseStart = -1;
  for (let f = onsetFrame; f <= offsetFrame; f++) {
    if ((rms[f] ?? 0) < threshold * 0.75) {
      if (pauseStart === -1) pauseStart = f;
    } else if (pauseStart !== -1) {
      if (f - pauseStart >= 18) pauses.push({ startMs: pauseStart * 10, endMs: f * 10 });
      pauseStart = -1;
    }
  }

  const onsetMs = onsetFrame * 10;
  const offsetMs = Math.min(totalDurationMs, (offsetFrame + 1) * 10);
  return {
    onsetMs,
    offsetMs,
    activeDurationMs: Math.max(0, offsetMs - onsetMs),
    totalDurationMs,
    rmsDb,
    pauses,
  };
}

export type AlignmentSuggestion = {
  suggestedOffsetMs: number;
  suggestedTrimStartMs: number;
  suggestedTimeStretch: number;
  confidence: "high" | "medium" | "low";
  reason: string;
  recordedBounds: SpeechBounds;
  referenceBounds: SpeechBounds;
};

/**
 * Suggest clip offset, leading-silence trim, and gentle time-stretch to align a recorded take
 * with a generated reference voiceover. Never auto-applied; always reviewable by the user.
 */
export function suggestAlignment(
  recorded: Float32Array,
  reference: Float32Array,
  sampleRate: number,
  referenceStartMs = 0,
): AlignmentSuggestion {
  const rec = detectSpeechBounds(recorded, sampleRate);
  const ref = detectSpeechBounds(reference, sampleRate);

  if (rec.activeDurationMs < 80 || ref.activeDurationMs < 80) {
    return {
      suggestedOffsetMs: Math.round(referenceStartMs),
      suggestedTrimStartMs: 0,
      suggestedTimeStretch: 1,
      confidence: "low",
      reason: "Too little speech energy detected to compute automatic alignment reliably. Adjust manually.",
      recordedBounds: rec,
      referenceBounds: ref,
    };
  }

  const trimLead = Math.max(0, rec.onsetMs - 20);
  const suggestedOffsetMs = Math.max(0, Math.round(referenceStartMs + ref.onsetMs - (rec.onsetMs - trimLead)));
  const rawRatio = ref.activeDurationMs / rec.activeDurationMs;
  const clampedStretch = Math.round(Math.min(1.4, Math.max(0.7, rawRatio)) * 100) / 100;

  const extreme = rawRatio > 1.35 || rawRatio < 0.72;
  const moderate = rawRatio > 1.15 || rawRatio < 0.85;
  const confidence: AlignmentSuggestion["confidence"] = extreme ? "low" : moderate ? "medium" : "high";

  const reason =
    confidence === "high"
      ? `Speech onset matched (+${Math.round(ref.onsetMs)} ms ref vs +${Math.round(rec.onsetMs)} ms take) with ${Math.round(clampedStretch * 100)}% duration match.`
      : confidence === "medium"
        ? `Duration differs noticeably (${(rec.activeDurationMs / 1000).toFixed(2)}s vs ${(ref.activeDurationMs / 1000).toFixed(2)}s ref). Verify sync after applying.`
        : `Large timing difference (${(rec.activeDurationMs / 1000).toFixed(2)}s vs ${(ref.activeDurationMs / 1000).toFixed(2)}s ref). Time-stretch capped at ${clampedStretch}×; manual trim recommended.`;

  return {
    suggestedOffsetMs,
    suggestedTrimStartMs: trimLead,
    suggestedTimeStretch: clampedStretch,
    confidence,
    reason,
    recordedBounds: rec,
    referenceBounds: ref,
  };
}