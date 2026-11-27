import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectSpeechBounds, pitchShiftPreserveDuration, suggestAlignment, wsolaTimeStretch } from "./dsp";
import { encodeWav, measurePeakDb } from "./wav";
import { DEFAULT_CLIP_EDITS, effectiveClipDurationMs, formatTimecode, snapTimeMs } from "../dubbing-types";
import { processClipBuffers } from "./render";

/** Generate a pure sine tone for deterministic DSP verification. */
function makeTone(freqHz: number, durationSec: number, sampleRate: number, amp = 0.5): Float32Array {
  const len = Math.round(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

/** Estimate fundamental frequency from zero crossings in the stable middle 60% of a tone. */
function estimateFreqHz(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.2);
  const end = Math.floor(samples.length * 0.8);
  let crossings = 0;
  for (let i = start + 1; i < end; i++) {
    if ((samples[i - 1] ?? 0) <= 0 && (samples[i] ?? 0) > 0) crossings++;
  }
  const durSec = (end - start) / sampleRate;
  return crossings / durSec;
}

describe("Dubbing DSP & timing math", () => {
  const SR = 24000;

  it("WSOLA time-stretch changes duration while preserving pitch", () => {
    const tone = makeTone(220, 0.5, SR);
    const stretched = wsolaTimeStretch(tone, SR, 1.4);
    assert.equal(stretched.length, Math.round(tone.length * 1.4));
    const freq = estimateFreqHz(stretched, SR);
    assert.ok(Math.abs(freq - 220) < 12, `Expected ~220 Hz, got ${freq}`);
  });

  it("pitchShiftPreserveDuration shifts pitch by +12 semitones without changing duration", () => {
    const tone = makeTone(220, 0.5, SR);
    const shifted = pitchShiftPreserveDuration(tone, SR, 12, 0);
    assert.equal(shifted.length, tone.length);
    const freq = estimateFreqHz(shifted, SR);
    assert.ok(Math.abs(freq - 440) < 20, `Expected ~440 Hz, got ${freq}`);
  });

  it("pitchShiftPreserveDuration shifts pitch down by -5 semitones preserving exact length", () => {
    const tone = makeTone(440, 0.5, SR);
    const shifted = pitchShiftPreserveDuration(tone, SR, -5, 0);
    assert.equal(shifted.length, tone.length);
    const expected = 440 * Math.pow(2, -5 / 12);
    const freq = estimateFreqHz(shifted, SR);
    assert.ok(Math.abs(freq - expected) < 18, `Expected ~${expected} Hz, got ${freq}`);
  });

  it("detects speech onset/offset and suggests alignment transparently", () => {
    const sr = 16000;
    // Reference: 200ms silence + 800ms tone + 100ms silence
    const ref = new Float32Array(Math.round(1.1 * sr));
    ref.set(makeTone(300, 0.8, sr, 0.4), Math.round(0.2 * sr));
    // Recording: 450ms silence + 800ms tone + 100ms silence
    const rec = new Float32Array(Math.round(1.35 * sr));
    rec.set(makeTone(300, 0.8, sr, 0.4), Math.round(0.45 * sr));

    const bounds = detectSpeechBounds(rec, sr);
    assert.ok(bounds.onsetMs >= 430 && bounds.onsetMs <= 470, `Unexpected onset ${bounds.onsetMs}`);

    const suggestion = suggestAlignment(rec, ref, sr, 1000);
    assert.equal(suggestion.confidence, "high");
    assert.ok(suggestion.suggestedTrimStartMs > 350);
    assert.ok(Math.abs(suggestion.suggestedTimeStretch - 1) < 0.1);
  });

  it("encodes valid RIFF/WAVE 16-bit and 24-bit headers with accurate byte size", async () => {
    const tone = makeTone(440, 0.1, 44100);
    const wav16 = encodeWav([tone, tone], 44100, 16);
    assert.equal(wav16.type, "audio/wav");
    assert.equal(wav16.size, 44 + tone.length * 2 * 2);

    const wav24 = encodeWav([tone], 48000, 24);
    assert.equal(wav24.size, 44 + tone.length * 3);
  });

  it("applies non-destructive trims, padding, normalize, and speed without mutating source", () => {
    const rawSamples = makeTone(330, 1.0, SR, 0.25);
    const snapshot = new Float32Array(rawSamples);
    const processed = processClipBuffers(
      { sampleRate: SR, channels: [rawSamples] },
      { ...DEFAULT_CLIP_EDITS, trimStartMs: 100, trimEndMs: 100, padStartMs: 50, normalizePeakDb: -1, playbackRate: 1 },
      SR,
    );
    // Source buffer untouched
    assert.deepEqual(rawSamples, snapshot);
    // Expected duration ~ 850ms
    assert.ok(Math.abs((processed[0]!.length / SR) * 1000 - 850) < 10);
    const { peakDb } = measurePeakDb(processed);
    assert.ok(Math.abs(peakDb - -1) < 0.5);
  });

  it("computes effective duration, timecodes, and frame snapping accurately", () => {
    assert.equal(effectiveClipDurationMs(2000, { ...DEFAULT_CLIP_EDITS, trimStartMs: 200, trimEndMs: 300, timeStretch: 1.2 }), 1800);
    assert.equal(formatTimecode(62500, 24, true), "01:02:12");
    assert.equal(formatTimecode(62500, 24, false), "01:02.500");
    assert.equal(snapTimeMs(102, "frame", 25, []), 120);
    assert.equal(snapTimeMs(515, "marker", 24, [{ id: "m1", timeMs: 500, label: "Cue" }]), 500);
  });
});