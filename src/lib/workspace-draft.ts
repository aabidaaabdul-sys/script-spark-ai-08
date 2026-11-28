export const WORKSPACE_DRAFT_KEY = "scriptforge.workspace.v3";

export type WorkspaceDraft = {
  originalScript: string;
  englishScript: string;
  meaningScript: string;
  mode: string;
};

export function readWorkspaceDraft(storage: Pick<Storage, "getItem">): WorkspaceDraft {
  try {
    const value: unknown = JSON.parse(storage.getItem(WORKSPACE_DRAFT_KEY) ?? "null");
    if (value && typeof value === "object" && "originalScript" in value && "englishScript" in value && "meaningScript" in value && "mode" in value &&
      typeof value.originalScript === "string" && typeof value.englishScript === "string" && typeof value.meaningScript === "string" && typeof value.mode === "string") {
      return { originalScript: value.originalScript, englishScript: value.englishScript, meaningScript: value.meaningScript, mode: value.mode };
    }
  } catch { /* Fall back to the original browser draft, never erase it. */ }
  return {
    originalScript: storage.getItem("scriptforge.input.v2") ?? storage.getItem("scriptforge.draft.v1") ?? "",
    englishScript: "", meaningScript: "",
    mode: storage.getItem("scriptforge.mode.v2") ?? storage.getItem("scriptforge.mode.v1") ?? "standard",
  };
}

/** Persist only completed outputs while allowing the original input to remain safe during generation. */
export function writeWorkspaceDraft(storage: Pick<Storage, "getItem" | "setItem">, draft: WorkspaceDraft, incomplete: boolean): void {
  const previous = incomplete ? readWorkspaceDraft(storage) : draft;
  storage.setItem(WORKSPACE_DRAFT_KEY, JSON.stringify({ ...draft, englishScript: previous.englishScript, meaningScript: previous.meaningScript }));
}