import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CloudVersionConflictError,
  computeBackoffMs,
  createIdempotencyKey,
  fingerprintDraft,
  runWithBackoff,
  shouldAllowAutosave,
} from "./cloud-sync-engine";
import { dataUrlToBlob } from "./storyboard-cloud-adapter";
import { parseScenes } from "./screenplay";

describe("Phase 1 — Autosave guards & signed-out local mode", () => {
  it("blocks all cloud autosave when signed out (strict zero-network local mode)", () => {
    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: false,
        hasCloudLink: true,
        hasContent: true,
        isGenerating: false,
        isTranslating: false,
        isOnline: true,
      }),
      { allow: false, reason: "signed_out" },
    );
  });

  it("never silently uploads unlinked local drafts before explicit user import/save", () => {
    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: true,
        hasCloudLink: false,
        hasContent: true,
        isGenerating: false,
        isTranslating: false,
        isOnline: true,
      }),
      { allow: false, reason: "no_cloud_link" },
    );
  });

  it("blocks autosave during active streaming or translation so partial output never overwrites last complete version", () => {
    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: true,
        hasCloudLink: true,
        hasContent: true,
        isGenerating: true,
        isTranslating: false,
        isOnline: true,
      }),
      { allow: false, reason: "incomplete_generation" },
    );

    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: true,
        hasCloudLink: true,
        hasContent: true,
        isGenerating: false,
        isTranslating: true,
        isOnline: true,
      }),
      { allow: false, reason: "incomplete_generation" },
    );
  });

  it("defers autosave cleanly when browser is offline", () => {
    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: true,
        hasCloudLink: true,
        hasContent: true,
        isGenerating: false,
        isTranslating: false,
        isOnline: false,
      }),
      { allow: false, reason: "offline" },
    );
  });

  it("allows autosave only when signed in, linked, online, and generation is complete", () => {
    assert.deepEqual(
      shouldAllowAutosave({
        isSignedIn: true,
        hasCloudLink: true,
        hasContent: true,
        isGenerating: false,
        isTranslating: false,
        isOnline: true,
      }),
      { allow: true },
    );
  });
});

describe("Phase 1 — Retry backoff, duplicate-save prevention & conflict handling", () => {
  it("computes capped exponential backoff delays", () => {
    assert.equal(computeBackoffMs(0, 500, 5000), 500);
    assert.equal(computeBackoffMs(1, 500, 5000), 1000);
    assert.equal(computeBackoffMs(2, 500, 5000), 2000);
    assert.equal(computeBackoffMs(5, 500, 5000), 5000);
  });

  it("retries transient upload/save failures with backoff and succeeds once recovered", async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await runWithBackoff(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error("Temporary network error");
        return { projectId: "p-1", version: 2 };
      },
      {
        maxAttempts: 3,
        baseMs: 100,
        delayFn: async (ms) => {
          delays.push(ms);
        },
      },
    );
    assert.deepEqual(result, { projectId: "p-1", version: 2 });
    assert.equal(calls, 3);
    assert.deepEqual(delays, [100, 200]);
  });

  it("does not retry optimistic concurrency conflicts or RLS permission denials", async () => {
    let conflictCalls = 0;
    await assert.rejects(
      () =>
        runWithBackoff(
          async () => {
            conflictCalls += 1;
            throw new CloudVersionConflictError("p-1", 2, 3);
          },
          { maxAttempts: 3, delayFn: async () => {} },
        ),
      (err: unknown) => err instanceof CloudVersionConflictError,
    );
    assert.equal(conflictCalls, 1);

    let rlsCalls = 0;
    await assert.rejects(
      () =>
        runWithBackoff(
          async () => {
            rlsCalls += 1;
            throw new Error("new row violates row-level security policy");
          },
          { maxAttempts: 3, delayFn: async () => {} },
        ),
      /row-level security/,
    );
    assert.equal(rlsCalls, 1);
  });

  it("prevents duplicate no-op saves via deterministic draft fingerprinting and generates unique idempotency keys", () => {
    const base = {
      title: "Midnight Rain",
      language: "hinglish",
      mode: "thriller",
      originalScript: "INT. STATION - NIGHT",
      englishScript: "INT. TRAIN STATION - NIGHT\n\nRain hammers the platform.",
      meaningScript: "",
    };
    assert.equal(fingerprintDraft(base), fingerprintDraft({ ...base }));
    assert.notEqual(fingerprintDraft(base), fingerprintDraft({ ...base, mode: "drama" }));
    assert.notEqual(createIdempotencyKey("proj"), createIdempotencyKey("proj"));
  });
});

describe("Phase 1 — Storyboard binary adapter & screenplay parser regression", () => {
  it("converts base64 image data URLs to binary blobs for private Storage upload and rejects malformed input", () => {
    const png1x1 =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const { blob, mimeType, ext } = dataUrlToBlob(png1x1);
    assert.equal(mimeType, "image/png");
    assert.equal(ext, "png");
    assert.ok(blob.size > 20);
    assert.throws(() => dataUrlToBlob("https://example.com/not-data-url.png"), /Invalid image data URL/);
  });

  it("deterministically parses screenplay scenes and dialogue without mutating user text", () => {
    const raw = [
      "INT. OLD TEA STALL - NIGHT",
      "Rain drips from the tin roof.",
      "",
      "AARAV",
      "(whispering)",
      "They know we are here.",
      "",
      "EXT. BACK ALLEY - CONTINUOUS",
      "Footsteps echo down the wet bricks.",
    ].join("\n");
    const copy = raw.slice();
    const scenes = parseScenes(raw);
    assert.equal(raw, copy);
    assert.equal(scenes.length, 2);
    assert.ok(scenes[0]?.location.includes("OLD TEA STALL"));
    assert.equal(scenes[0]?.dialogue[0]?.character, "AARAV");
    assert.equal(scenes[0]?.dialogue[0]?.parenthetical, "whispering");
    assert.equal(scenes[0]?.dialogue[0]?.text, "They know we are here.");
  });
});

describe("Phase 1 — Migration schema & security invariants", () => {
  const m0 = readFileSync(
    resolve(process.cwd(), "drizzle/migrations/0000_scriptcraft_phase1_dubbing_mcp_schema.sql"),
    "utf8",
  );
  const m1 = readFileSync(
    resolve(process.cwd(), "drizzle/migrations/0001_phase1_foundation_hardening.sql"),
    "utf8",
  );
  const m2 = readFileSync(
    resolve(process.cwd(), "drizzle/migrations/0002_script_versions_allow_revision.sql"),
    "utf8",
  );
  const m3 = readFileSync(
    resolve(process.cwd(), "drizzle/migrations/0003_revoke_anon_private_tables.sql"),
    "utf8",
  );
  const combined = `${m0}\n${m1}\n${m2}\n${m3}`;

  it("enables RLS and authenticated GRANTs on all Phase 1 tables with zero anon grants", () => {
    const phase1Tables = [
      "profiles",
      "projects",
      "project_settings",
      "script_versions",
      "scenes",
      "dialogue_lines",
      "storyboards",
      "storyboard_frames",
      "storyboard_settings_history",
      "assets",
    ];
    for (const t of phase1Tables) {
      assert.ok(combined.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`), `Missing RLS on ${t}`);
      assert.ok(combined.includes(`ON public.${t} TO authenticated;`), `Missing authenticated GRANT on ${t}`);
    }
    assert.doesNotMatch(combined, /GRANT\s+.*TO\s+anon\b/i);
    assert.ok(combined.includes("FROM anon;"));
  });

  it("enforces idempotency, completeness, revision kind, FK ownership helpers, and project-scoped Storage paths", () => {
    assert.ok(combined.includes("idx_projects_owner_idempotency"));
    assert.ok(combined.includes("is_complete BOOLEAN NOT NULL DEFAULT true"));
    assert.ok(combined.includes("'revision'"));
    assert.ok(combined.includes("FUNCTION public.user_owns_project"));
    assert.ok(combined.includes("FUNCTION public.storage_path_owned_by_user"));
  });
});