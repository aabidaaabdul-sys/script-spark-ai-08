/** Dubbing Studio types, defaults, dialogue extraction, and timecode helpers. */
import { hash, parseScenes } from "./screenplay";

export type FrameRate = 24 | 25 | 30;
export type SampleRate = 44100 | 48000;
export type TakeStatus = "draft" | "selected" | "rejected";
export type PreviewMode = "generated" | "recording" | "mix";
export type SnapMode = "off" | "frame" | "marker";
export type ExportScope = "line" | "scene" | "project";

export type DialogueLineItem = {
  id: string;
  elementKey: string;
  sceneId: string;
  sceneNumber: number;
  sceneHeading: string;
  orderIndex: number;
  character: string;
  parenthetical?: string;
  text: string;
};

export type RecordingTake = {
  id: string;
  dialogueLineId: string;
  character: string;
  takeNo: number;
  performerLabel: string;
  durationMs: number;
  sampleRate: number;
  channels: number;
  codec: "audio/wav";
  assetKey: string;
  notes: string;
  status: TakeStatus;
  createdAt: number;
};

export type ClipEdits = {
  offsetMs: number;
  trimStartMs: number;
  trimEndMs: number;
  padStartMs: number;
  padEndMs: number;
  gainDb: number;
  fadeInMs: number;
  fadeOutMs: number;
  normalizePeakDb: number | null;
  /** Pitch-preserving duration multiplier (1.0 = original length). */
  timeStretch: number;
  /** Duration-preserving pitch shift in semitones (-12..+12). */
  pitchSemitones: number;
  /** Fine pitch shift in cents (-50..+50). */
  pitchCents: number;
  /** Playback rate (changes both speed and pitch; distinct from timeStretch). */
  playbackRate: number;
};

export const DEFAULT_CLIP_EDITS: ClipEdits = {
  offsetMs: 0,
  trimStartMs: 0,
  trimEndMs: 0,
  padStartMs: 0,
  padEndMs: 0,
  gainDb: 0,
  fadeInMs: 15,
  fadeOutMs: 15,
  normalizePeakDb: null,
  timeStretch: 1,
  pitchSemitones: 0,
  pitchCents: 0,
  playbackRate: 1,
};

export type AudioTrack = {
  id: string;
  name: string;
  kind: "recorded" | "generated";
  character?: string;
  gainDb: number;
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  orderIndex: number;
};

export type AudioClip = {
  id: string;
  trackId: string;
  dialogueLineId: string;
  sceneId: string;
  kind: "recorded" | "generated";
  takeId?: string;
  assetKey: string;
  label: string;
  rawDurationMs: number;
  edits: ClipEdits;
  version: number;
};

export type TimelineMarker = {
  id: string;
  timeMs: number;
  label: string;
  dialogueLineId?: string;
};

export type DubbingSession = {
  id: string;
  scriptHash: string;
  sampleRate: SampleRate;
  frameRate: FrameRate;
  snapMode: SnapMode;
  masterGainDb: number;
  tracks: AudioTrack[];
  clips: AudioClip[];
  takes: RecordingTake[];
  markers: TimelineMarker[];
  updatedAt: number;
  version: number;
};

export function extractDialogueLines(script: string): DialogueLineItem[] {
  const scenes = parseScenes(script);
  const items: DialogueLineItem[] = [];
  for (const sc of scenes) {
    sc.dialogue.forEach((d, idx) => {
      const norm = d.text.trim().replace(/\s+/g, " ");
      const elementKey = `dl-${sc.number}-${idx + 1}-${hash(`${sc.number}|${idx}|${d.character}|${norm.slice(0, 80)}`)}`;
      const base: DialogueLineItem = {
        id: elementKey,
        elementKey,
        sceneId: sc.id,
        sceneNumber: sc.number,
        sceneHeading: sc.heading,
        orderIndex: idx,
        character: d.character || "NARRATOR",
        text: norm,
      };
      if (d.parenthetical) base.parenthetical = d.parenthetical;
      items.push(base);
    });
  }
  // If the script has prose/narration without character cues, expose each scene's action as a Narrator line.
  if (items.length === 0 && scenes.length > 0) {
    scenes.forEach((sc, idx) => {
      const text = sc.action.trim();
      if (!text) return;
      const elementKey = `dl-nar-${sc.number}-${hash(`${sc.number}|${text.slice(0, 80)}`)}`;
      items.push({
        id: elementKey,
        elementKey,
        sceneId: sc.id,
        sceneNumber: sc.number,
        sceneHeading: sc.heading,
        orderIndex: idx,
        character: "NARRATOR",
        text,
      });
    });
  }
  return items;
}

/** Effective rendered duration of a clip after trims, padding, time-stretch, and speed. */
export function effectiveClipDurationMs(rawDurationMs: number, edits: ClipEdits): number {
  const trimmed = Math.max(20, rawDurationMs - Math.max(0, edits.trimStartMs) - Math.max(0, edits.trimEndMs));
  const padded = trimmed + Math.max(0, edits.padStartMs) + Math.max(0, edits.padEndMs);
  const stretch = Math.min(2, Math.max(0.5, edits.timeStretch || 1));
  const rate = Math.min(2, Math.max(0.5, edits.playbackRate || 1));
  return Math.max(20, Math.round((padded * stretch) / rate));
}

export function formatTimecode(ms: number, fps: FrameRate, showFrames = false): string {
  const safe = Math.max(0, Math.round(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const rem = safe % 1000;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (showFrames) {
    const frame = Math.min(fps - 1, Math.floor((rem / 1000) * fps));
    return `${mm}:${ss}:${String(frame).padStart(2, "0")}`;
  }
  return `${mm}:${ss}.${String(rem).padStart(3, "0")}`;
}

export function snapTimeMs(
  ms: number,
  mode: SnapMode,
  fps: FrameRate,
  markers: TimelineMarker[],
  thresholdMs = 60,
): number {
  const clamped = Math.max(0, ms);
  if (mode === "off") return Math.round(clamped);
  if (mode === "frame") {
    const frameMs = 1000 / fps;
    return Math.round(Math.round(clamped / frameMs) * frameMs);
  }
  let best = Math.round(clamped);
  let dist = thresholdMs;
  for (const m of markers) {
    const d = Math.abs(m.timeMs - clamped);
    if (d < dist) {
      dist = d;
      best = Math.round(m.timeMs);
    }
  }
  return best;
}

export function createEmptySession(scriptHash: string): DubbingSession {
  return {
    id: `dub-${scriptHash}`,
    scriptHash,
    sampleRate: 48000,
    frameRate: 24,
    snapMode: "frame",
    masterGainDb: 0,
    tracks: [
      { id: "trk-generated", name: "Generated Reference", kind: "generated", gainDb: 0, pan: 0, mute: false, solo: false, orderIndex: 0 },
      { id: "trk-recorded", name: "My Recording", kind: "recorded", gainDb: 0, pan: 0, mute: false, solo: false, orderIndex: 1 },
    ],
    clips: [],
    takes: [],
    markers: [],
    updatedAt: Date.now(),
    version: 1,
  };
}