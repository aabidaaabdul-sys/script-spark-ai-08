import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkGenerationAccess } from "./api-security.server";
import { originAllowed } from "./request-security";
import {
  getServerEnv,
  getValidatedServerSupabaseProjectRef,
  getValidatedServerSupabaseUrl,
} from "./server-env";
import { resolvePublicSupabaseConfig, TARGET_SUPABASE_PROJECT_ID, TARGET_SUPABASE_URL } from "./supabase-env";

describe("mandatory API authentication and server env security", () => {
  for (const path of ["/api/voice", "/api/convert", "/api/sb-image", "/api/sb-inspect"] as const) {
    it(`${path} rejects unauthenticated generation with HTTP 401`, async () => {
      const req = new Request(`https://scriptcraft.dev${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://scriptcraft.dev",
          // Client-supplied identity must never replace a verified session.
          "X-User-Id": "00000000-0000-4000-8000-000000000001",
          "X-Forwarded-For": "127.0.0.1",
        },
        body: JSON.stringify({ script: "INT. ROOM - DAY", prompt: "Cinematic frame" }),
      });
      const res = await checkGenerationAccess(req, path);
      assert.ok(res);
      assert.equal(res.status, 401);
    });

    it(`${path} rejects malformed bearer tokens with HTTP 401`, async () => {
      const req = new Request(`https://scriptcraft.dev${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://scriptcraft.dev",
          Authorization: "Bearer invalid token with spaces!",
        },
        body: JSON.stringify({ script: "INT. ROOM - DAY", prompt: "Cinematic frame" }),
      });
      const res = await checkGenerationAccess(req, path);
      assert.ok(res);
      assert.equal(res.status, 401);
    });
  }

  it("rejects spoofed x-forwarded-host origin bypass attempts", () => {
    const req = new Request("https://scriptcraft.dev/api/cowriter", {
      method: "POST",
      headers: {
        Origin: "https://attacker.example",
        Host: "scriptcraft.dev",
        "X-Forwarded-Host": "attacker.example",
      },
    });
    assert.equal(originAllowed(req), false);
  });

  it("reads runtime secrets from Cloudflare globalThis.__env__ when process.env lacks them", () => {
    const g = globalThis as { __env__?: Record<string, unknown> };
    const previous = g.__env__;
    g.__env__ = { TEST_CF_RUNTIME_KEY: "  runtime-value  " };
    try {
      assert.equal(getServerEnv("TEST_CF_RUNTIME_KEY"), "runtime-value");
    } finally {
      g.__env__ = previous;
    }
  });

  it("blocks retired Supabase project URLs when passed via Worker __env__ bindings", () => {
    const g = globalThis as { __env__?: Record<string, unknown> };
    const previous = g.__env__;
    g.__env__ = { SUPABASE_URL: "https://qtynrzsmfauvxxnqfmgg.supabase.co" };
    try {
      assert.throws(() => getValidatedServerSupabaseUrl(), /qtynrzsmfauvxxnqfmgg/);
    } finally {
      g.__env__ = previous;
    }
  });

  it("resolves frontend and server helpers to identical target Supabase project gxmpbmxddvdxjwtdfrxv", () => {
    const g = globalThis as { __env__?: Record<string, unknown> };
    const previous = g.__env__;
    const keys = ["SUPABASE_URL", "SUPABASE_PROJECT_ID", "SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_URL", "VITE_SUPABASE_PROJECT_ID", "VITE_SUPABASE_PUBLISHABLE_KEY"];
    const inherited = new Map(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    g.__env__ = {
      SUPABASE_PROJECT_ID: TARGET_SUPABASE_PROJECT_ID,
      SUPABASE_URL: TARGET_SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_only",
    };
    try {
      const serverUrl = getValidatedServerSupabaseUrl();
      const serverRef = getValidatedServerSupabaseProjectRef();
      const clientResolved = resolvePublicSupabaseConfig({
        runtimeProjectId: serverRef,
        runtimeUrl: serverUrl,
        runtimeKey: getServerEnv("SUPABASE_PUBLISHABLE_KEY"),
      });
      assert.equal(serverUrl, TARGET_SUPABASE_URL);
      assert.equal(serverRef, TARGET_SUPABASE_PROJECT_ID);
      assert.equal(clientResolved.configured, true);
      assert.equal(clientResolved.projectId, serverRef);
      assert.equal(clientResolved.url, serverUrl);
    } finally {
      g.__env__ = previous;
      for (const [key, value] of inherited) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
