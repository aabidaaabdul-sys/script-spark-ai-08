/**
 * Non-destructive audio clip processor and multi-track stereo mixdown renderer.
 * Source audio buffers are never mutated.
 */
import {
  effectiveClipDurationMs,
  type AudioClip,
  type AudioTrack,
  type ClipEdits,
  type ExportScope,
  type PreviewMode,
  type SampleRate,
} from "../dubbing-types";
import { pitchShiftPreserveDuration, resampleChannel, wsolaTimeStretch } from "./dsp";
import { dbToGain, encodeWav, measurePeakDb, type WavBitDepth } from "./wav";

export type DecodedClipAudio = {
  sampleRate: number;
  channels: Float32Array[];
};

export function decodeAudioToFloat(audioBuffer: AudioBuffer): DecodedClipAudio {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < Math.min(2, audioBuffer.numberOfChannels); ch++) {
    channels.push(new Float32Array(audioBuffer.getChannelData(ch)));
  }
  return { sampleRate: audioBuffer.sampleRate, channels };
}

/**
 * Apply a clip's non-destructive edit list to its raw decoded audio.
 * Order: resample to session SR -> trim -> silence pad -> WSOLA time-stretch ->
 * duration-preserving pitch shift -> explicit playbackRate -> normalize -> gain + fades.
 */
export function processClipBuffers(
  raw: DecodedClipAudio,
  edits: ClipEdits,
  targetSampleRate: number,
): Float32Array[] {
  // 1. Match session sample rate if needed
  let channels = raw.channels.map((ch) => {
    if (raw.sampleRate === targetSampleRate) return new Float32Array(ch);
    const outLen = Math.max(1, Math.round((ch.length * targetSampleRate) / raw.sampleRate));
    return resampleChannel(ch, outLen);
  });
  if (channels.length === 0) channels = [new Float32Array(1)];

  // 2. Trim start/end
  const len = channels[0]?.length ?? 0;
  const trimStartSamples = Math.max(0, Math.min(len - 1, Math.round((edits.trimStartMs / 1000) * targetSampleRate)));
  const trimEndSamples = Math.max(0, Math.min(len - trimStartSamples - 1, Math.round((edits.trimEndMs / 1000) * targetSampleRate)));
  const sliceEnd = Math.max(trimStartSamples + 1, len - trimEndSamples);
  channels = channels.map((ch) => ch.slice(trimStartSamples, sliceEnd));

  // 3. Silence padding
  const padStart = Math.max(0, Math.round((edits.padStartMs / 1000) * targetSampleRate));
  const padEnd = Math.max(0, Math.round((edits.padEndMs / 1000) * targetSampleRate));
  if (padStart > 0 || padEnd > 0) {
    channels = channels.map((ch) => {
      const padded = new Float32Array(padStart + ch.length + padEnd);
      padded.set(ch, padStart);
      return padded;
    });
  }

  // 4. Pitch-preserving WSOLA time-stretch
  const stretch = Math.min(2, Math.max(0.5, edits.timeStretch || 1));
  if (Math.abs(stretch - 1) > 0.005) {
    channels = channels.map((ch) => wsolaTimeStretch(ch, targetSampleRate, stretch));
  }

  // 5. Duration-preserving pitch shift
  if (Math.abs(edits.pitchSemitones) > 0.01 || Math.abs(edits.pitchCents) > 0.5) {
    channels = channels.map((ch) =>
      pitchShiftPreserveDuration(ch, targetSampleRate, edits.pitchSemitones, edits.pitchCents),
    );
  }

  // 6. Explicit playback speed (changes speed AND pitch together)
  const rate = Math.min(2, Math.max(0.5, edits.playbackRate || 1));
  if (Math.abs(rate - 1) > 0.005) {
    channels = channels.map((ch) => resampleChannel(ch, Math.max(1, Math.round(ch.length / rate))));
  }

  // 7. Normalize (if requested) + clip gain
  let scale = dbToGain(Math.max(-24, Math.min(12, edits.gainDb)));
  if (edits.normalizePeakDb !== null) {
    const { peakLinear } = measurePeakDb(channels);
    if (peakLinear > 1e-5) {
      const targetLinear = dbToGain(Math.max(-12, Math.min(-0.1, edits.normalizePeakDb)));
      scale *= targetLinear / peakLinear;
    }
  }

  const outLen = channels[0]?.length ?? 0;
  const fadeInSamples = Math.min(outLen, Math.max(0, Math.round((edits.fadeInMs / 1000) * targetSampleRate)));
  const fadeOutSamples = Math.min(outLen, Math.max(0, Math.round((edits.fadeOutMs / 1000) * targetSampleRate)));

  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      let v = (ch[i] ?? 0) * scale;
      if (fadeInSamples > 0 && i < fadeInSamples) {
        // Smooth half-cosine fade in
        v *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeInSamples));
      }
      const fromEnd = ch.length - 1 - i;
      if (fadeOutSamples > 0 && fromEnd < fadeOutSamples) {
        v *= 0.5 * (1 - Math.cos((Math.PI * fromEnd) / fadeOutSamples));
      }
      ch[i] = v;
    }
  }
  return channels;
}

export type RenderMixOptions = {
  tracks: AudioTrack[];
  clips: AudioClip[];
  decodedAssets: Map<string, DecodedClipAudio>;
  sampleRate: SampleRate;
  masterGainDb: number;
  previewMode: PreviewMode;
  scope: ExportScope;
  activeLineId?: string;
  activeSceneId?: string;
  bitDepth?: WavBitDepth;
  signal?: AbortSignal;
  onProgress?: (pct: number, stage: string) => void;
};

export type RenderMixResult = {
  left: Float32Array;
  right: Float32Array;
  sampleRate: SampleRate;
  durationMs: number;
  peakDb: number;
  clipping: boolean;
  wavBlob: Blob;
};

/** Determine which tracks are audible given mute, solo, and preview mode. */
export function isTrackAudible(
  track: AudioTrack,
  allTracks: AudioTrack[],
  previewMode: PreviewMode,
): boolean {
  if (previewMode === "generated" && track.kind !== "generated") return false;
  if (previewMode === "recording" && track.kind !== "recorded") return false;
  if (track.mute) return false;
  const anySolo = allTracks.some((t) => {
    if (previewMode === "generated" && t.kind !== "generated") return false;
    if (previewMode === "recording" && t.kind !== "recorded") return false;
    return t.solo;
  });
  return anySolo ? track.solo : true;
}

export async function renderMix(opts: RenderMixOptions): Promise<RenderMixResult> {
  const { tracks, clips, decodedAssets, sampleRate, masterGainDb, previewMode, scope, signal, onProgress } = opts;
  const checkAbort = () => {
    if (signal?.aborted) throw new DOMException("Render cancelled", "AbortError");
  };

  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const activeClips = clips.filter((c) => {
    const track = trackMap.get(c.trackId);
    if (!track || !isTrackAudible(track, tracks, previewMode)) return false;
    if (scope === "line" && opts.activeLineId && c.dialogueLineId !== opts.activeLineId) return false;
    if (scope === "scene" && opts.activeSceneId && c.sceneId !== opts.activeSceneId) return false;
    return decodedAssets.has(c.assetKey);
  });

  if (activeClips.length === 0) {
    throw new Error("No audible clips match the selected scope and preview mode.");
  }

  // For single-line or single-scene exports, shift earliest clip to 0 so there is no dead lead-in.
  const minStartMs = scope === "project" ? 0 : Math.min(...activeClips.map((c) => Math.max(0, c.edits.offsetMs)));
  let maxEndMs = 0;
  for (const c of activeClips) {
    const end = Math.max(0, c.edits.offsetMs - minStartMs) + effectiveClipDurationMs(c.rawDurationMs, c.edits);
    if (end > maxEndMs) maxEndMs = end;
  }

  // Reserve tail margin for rounding differences
  const totalSamples = Math.max(1, Math.ceil(((maxEndMs + 250) / 1000) * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  let actualLastSample = 1;
  for (let i = 0; i < activeClips.length; i++) {
    checkAbort();
    const clip = activeClips[i]!;
    const track = trackMap.get(clip.trackId)!;
    const raw = decodedAssets.get(clip.assetKey)!;
    onProgress?.(Math.round(((i + 0.2) / activeClips.length) * 80), `Processing ${clip.label}…`);
    // Yield to UI event loop between clips so progress bar & cancel stay responsive
    await new Promise((r) => setTimeout(r, 0));
    checkAbort();

    const processed = processClipBuffers(raw, clip.edits, sampleRate);
    const srcL = processed[0] ?? new Float32Array(0);
    const srcR = processed[1] ?? srcL;
    const startSample = Math.max(0, Math.round(((clip.edits.offsetMs - minStartMs) / 1000) * sampleRate));

    // Equal-power stereo pan law
    const pan = Math.max(-1, Math.min(1, track.pan));
    const angle = ((pan + 1) * Math.PI) / 4;
    const trackGain = dbToGain(Math.max(-36, Math.min(12, track.gainDb)));
    const gainL = trackGain * Math.cos(angle) * Math.SQRT2 * 0.7071;
    const gainR = trackGain * Math.sin(angle) * Math.SQRT2 * 0.7071;

    const endSample = Math.min(totalSamples, startSample + srcL.length);
    for (let s = 0; s < endSample - startSample; s++) {
      left[startSample + s] = (left[startSample + s] ?? 0) + (srcL[s] ?? 0) * gainL;
      right[startSample + s] = (right[startSample + s] ?? 0) + (srcR[s] ?? 0) * gainR;
    }
    if (endSample > actualLastSample) actualLastSample = endSample;
  }

  checkAbort();
  onProgress?.(88, "Applying master bus & encoding WAV…");
  const trimmedL = left.subarray(0, actualLastSample);
  const trimmedR = right.subarray(0, actualLastSample);
  const masterGain = dbToGain(Math.max(-36, Math.min(12, masterGainDb)));
  for (let i = 0; i < actualLastSample; i++) {
    trimmedL[i] = (trimmedL[i] ?? 0) * masterGain;
    trimmedR[i] = (trimmedR[i] ?? 0) * masterGain;
  }

  const { peakDb, clipping } = measurePeakDb([trimmedL, trimmedR]);
  const wavBlob = encodeWav([trimmedL, trimmedR], sampleRate, opts.bitDepth ?? 16);
  onProgress?.(100, "Complete");

  return {
    left: trimmedL,
    right: trimmedR,
    sampleRate,
    durationMs: Math.round((actualLastSample / sampleRate) * 1000),
    peakDb,
    clipping,
    wavBlob,
  };
}