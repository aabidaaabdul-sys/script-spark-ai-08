import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createEmptySession, DEFAULT_CLIP_EDITS, extractDialogueLines, type AudioClip } from "./dubbing-types";
import type { StoredAudioAsset } from "./dubbing-store";
import { linkVoiceReferences } from "./voiceover-reference";

const script = "INT. ROOM - DAY\n\nRAHUL\nStay here.\n\nMAYA\nI will.";
const lines = extractDialogueLines(script);
const line = lines[0];
if (!line) throw new Error("Expected dialogue fixture.");
const session = createEmptySession("test");
const asset: StoredAudioAsset = {
  id: "voice-1", sessionId: session.id, kind: "generated", mimeType: "audio/mpeg", size: 100,
  sampleRate: 24000, durationMs: 1000, blob: new Blob(), peaks: [0.5], createdAt: 1,
  reference: { scriptFingerprint: "test", dialogueLineId: line.id, sceneId: line.sceneId, character: line.character, voiceId: "voice" },
};

describe("Voice Studio dialogue references", () => {
  it("links line audio to the generated timeline track and matching dialogue", () => {
    const linked = linkVoiceReferences(session, [asset], lines);
    assert.equal(linked.clips[0]?.assetKey, "voice-1");
    assert.equal(linked.clips[0]?.dialogueLineId, line.id);
    assert.equal(linked.clips[0]?.trackId, "trk-generated");
    assert.equal(linked.markers[0]?.dialogueLineId, line.id);
  });
  it("auto-aligns newly linked reference to an existing take without changing it", () => {
    const recording: AudioClip = { id: "take-clip", trackId: "trk-recorded", dialogueLineId: line.id,
      sceneId: line.sceneId, kind: "recorded", assetKey: "raw-take", label: "Take 1", rawDurationMs: 2000,
      edits: { ...DEFAULT_CLIP_EDITS, offsetMs: 1750, pitchSemitones: 2 }, version: 1 };
    const before = { ...session, clips: [recording] };
    const linked = linkVoiceReferences(before, [asset], lines);
    assert.equal(linked.clips.find((clip) => clip.kind === "generated")?.edits.offsetMs, 1750);
    assert.deepEqual(linked.clips[0], recording);
  });
  it("is idempotent when references reload after refresh", () => {
    const linked = linkVoiceReferences(session, [asset], lines);
    assert.equal(linkVoiceReferences(linked, [asset], lines), linked);
    assert.equal(linked.clips.length, 1);
  });
  it("uses latest regenerated audio, retaining reference timing and clearing obsolete trims", () => {
    const linked = linkVoiceReferences(session, [asset], lines);
    const edited = { ...linked, clips: linked.clips.map((clip) => ({ ...clip, edits: { ...clip.edits, offsetMs: 3200, trimStartMs: 500 } })) };
    const newer = { ...asset, id: "voice-2", createdAt: 2, durationMs: 250 };
    const updated = linkVoiceReferences(edited, [newer, asset], lines);
    assert.equal(updated.clips.length, 1);
    assert.equal(updated.clips[0]?.assetKey, "voice-2");
    assert.equal(updated.clips[0]?.edits.offsetMs, 3200);
    assert.equal(updated.clips[0]?.edits.trimStartMs, 0);
  });
  it("does not attach another session or an unmatched dialogue", () => {
    assert.equal(linkVoiceReferences(session, [{ ...asset, sessionId: "another" }], lines), session);
    assert.equal(linkVoiceReferences(session, [asset], []), session);
  });
});