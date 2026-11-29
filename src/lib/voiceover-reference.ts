import { hash } from "./screenplay";
import { DEFAULT_CLIP_EDITS, effectiveClipDurationMs, type AudioClip, type DubbingSession, type DialogueLineItem } from "./dubbing-types";
import { putAudioAsset, type StoredAudioAsset } from "./dubbing-store";
import { computeWaveformPeaks } from "./audio/wav";

export const VOICE_REFERENCE_SAVED = "scriptforge:voice-reference-saved";

/** Raw line audio is shared locally; full-script narration is never guessed into line segments. */
export async function saveVoiceReference(script: string, line: DialogueLineItem, voiceId: string, blob: Blob) {
  const context = new AudioContext();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    if (!buffer.length || !buffer.duration) throw new Error("The generated voiceover has no playable audio.");
    const asset: StoredAudioAsset = {
      id: `ref-${crypto.randomUUID()}`,
      sessionId: `dub-${hash(script.slice(0, 4000) || "empty")}`,
      kind: "generated", mimeType: blob.type || "audio/mpeg", size: blob.size,
      sampleRate: buffer.sampleRate, durationMs: Math.round(buffer.duration * 1000),
      blob, peaks: computeWaveformPeaks(buffer.getChannelData(0), 220), createdAt: Date.now(),
      reference: { scriptFingerprint: hash(script), dialogueLineId: line.id, sceneId: line.sceneId, character: line.character, voiceId },
    };
    await putAudioAsset(asset);
    window.dispatchEvent(new CustomEvent(VOICE_REFERENCE_SAVED, { detail: asset.sessionId }));
    return asset;
  } finally { await context.close(); }
}

export function linkVoiceReferences(session: DubbingSession, assets: StoredAudioAsset[], lines: DialogueLineItem[]): DubbingSession {
  let next = session;
  const latest = new Map<string, StoredAudioAsset>();
  for (const asset of assets) {
    const ref = asset.reference;
    if (!ref || asset.sessionId !== session.id || !lines.some((line) => line.id === ref.dialogueLineId && line.sceneId === ref.sceneId)) continue;
    const previous = latest.get(ref.dialogueLineId);
    if (!previous || asset.createdAt >= previous.createdAt) latest.set(ref.dialogueLineId, asset);
  }
  for (const [lineId, asset] of latest) {
    const ref = asset.reference;
    if (!ref) continue;
    const existing = next.clips.find((clip) => clip.dialogueLineId === lineId && clip.kind === "generated");
    if (existing?.assetKey === asset.id) continue;
    const takeClip = next.clips.find((clip) => clip.dialogueLineId === lineId && clip.kind === "recorded");
    const offsetMs = existing?.edits.offsetMs ?? takeClip?.edits.offsetMs ?? next.clips
      .filter((clip) => clip.kind === "generated")
      .reduce((end, clip) => Math.max(end, clip.edits.offsetMs + effectiveClipDurationMs(clip.rawDurationMs, clip.edits) + 300), 0);
    const clip: AudioClip = {
      id: existing?.id ?? `clip-ref-${lineId}`, trackId: "trk-generated", dialogueLineId: lineId,
      sceneId: ref.sceneId, kind: "generated", assetKey: asset.id, label: `Ref · ${ref.character}`,
      rawDurationMs: asset.durationMs,
      edits: existing ? { ...existing.edits, trimStartMs: 0, trimEndMs: 0 } : { ...DEFAULT_CLIP_EDITS, offsetMs },
      version: (existing?.version ?? 0) + 1,
    };
    next = { ...next,
      clips: existing ? next.clips.map((item) => item.id === existing.id ? clip : item) : [...next.clips, clip],
      markers: next.markers.some((marker) => marker.dialogueLineId === lineId) ? next.markers : [...next.markers, { id: `mk-${lineId}`, timeMs: offsetMs, label: ref.character, dialogueLineId: lineId }],
      version: next.version + 1, updatedAt: Date.now(),
    };
  }
  return next;
}