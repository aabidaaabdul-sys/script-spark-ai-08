import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readWorkspaceDraft, writeWorkspaceDraft, WORKSPACE_DRAFT_KEY } from "./workspace-draft";

function memoryStorage() {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); } };
}

describe("complete browser-local fallback", () => {
  const draft = { originalScript: "Station par baarish", englishScript: "INT. STATION - NIGHT", meaningScript: "Station par raat hai", mode: "screenplay" };
  it("retains all three representations across refresh and cloud import", () => {
    const storage = memoryStorage();
    writeWorkspaceDraft(storage, draft, false);
    assert.deepEqual(readWorkspaceDraft(storage), draft);
    assert.equal(JSON.parse(storage.getItem(WORKSPACE_DRAFT_KEY) ?? "{}").englishScript, "INT. STATION - NIGHT");
  });
  it("does not replace complete outputs with an interrupted generation", () => {
    const storage = memoryStorage();
    writeWorkspaceDraft(storage, draft, false);
    writeWorkspaceDraft(storage, { ...draft, originalScript: "New input", englishScript: "Partial...", meaningScript: "Partial..." }, true);
    assert.deepEqual(readWorkspaceDraft(storage), { ...draft, originalScript: "New input" });
  });
  it("recovers the legacy local draft if the new record is corrupt", () => {
    const storage = memoryStorage();
    storage.setItem(WORKSPACE_DRAFT_KEY, "invalid JSON");
    storage.setItem("scriptforge.input.v2", "Original kept");
    assert.equal(readWorkspaceDraft(storage).originalScript, "Original kept");
  });
});