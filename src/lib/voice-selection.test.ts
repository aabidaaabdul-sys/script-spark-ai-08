import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ApprovedSpeechVoiceSchema, CHARACTER_VOICE_IDS, NARRATOR_VOICE_IDS, VoiceSelectionSchema } from "./voice-selection";

const narratorVoiceId = "JBFqnCBsd6RMkjVDRZzb";
const unauthorized = "UnapprovedVoice12345";

describe("approved speech resources", () => {
  it("preserves every narrator and character choice currently shown in Voice Studio", () => {
    const ui = readFileSync(new URL("../components/VoiceStudio.tsx", import.meta.url), "utf8");
    const ids = [...ui.matchAll(/voiceId: "([A-Za-z0-9]+)"/g)].map((match) => match[1]);
    assert.equal(ids.length, 23);
    for (const id of ids) assert.equal(ApprovedSpeechVoiceSchema.safeParse(id).success, true);
    for (const id of NARRATOR_VOICE_IDS) assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId: id }).success, true);
    for (const id of CHARACTER_VOICE_IDS) assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId, overrides: [{ character: "MARA", voiceId: id }] }).success, true);
  });
  it("rejects arbitrary well-formed narrator IDs", () => {
    assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId: unauthorized }).success, false);
  });
  it("rejects arbitrary default male and female IDs", () => {
    for (const field of ["defaultMaleVoiceId", "defaultFemaleVoiceId"]) {
      assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId, [field]: unauthorized }).success, false);
    }
  });
  it("rejects arbitrary character overrides even with an approved narrator", () => {
    assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId, overrides: [{ character: "MARA", voiceId: unauthorized }] }).success, false);
  });
  it("keeps Dubbing Studio's existing line reference voice allowed", () => {
    assert.equal(VoiceSelectionSchema.safeParse({ narratorVoiceId: "TX3LPaxmHKxFdv7VOQHJ" }).success, true);
  });
  it("rejects arbitrary resources at the final outgoing speech boundary", () => {
    assert.throws(() => ApprovedSpeechVoiceSchema.parse(unauthorized));
    for (const id of CHARACTER_VOICE_IDS) assert.equal(ApprovedSpeechVoiceSchema.parse(id), id);
  });
});