import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkGenerationAccess } from "./api-security.server";
import { originAllowed } from "./request-security";
import { getServerEnv, getValidatedServerSupabaseUrl } from "./server-env";

describe("mandatory API authentication and server env security", () => {
  it("rejects unauthenticated requests to protected AI routes with HTTP 401", async () => {
    const req = new Request("https://scriptcraft.dev/api/convert", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://scriptcraft.dev",
      },
      body: JSON.stringify({ script: "INT. ROOM - DAY" }),
    });
    const res = await checkGenerationAccess(req, "/api/convert");
    assert.ok(res);
    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /Authentication required/i);
  });

  it("rejects malformed bearer tokens with HTTP 401", async () => {
    const req = new Request("https://scriptcraft.dev/api/sb-image", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://scriptcraft.dev",
        Authorization: "Bearer invalid token with spaces!",
      },
      body: JSON.stringify({ prompt: "Cinematic frame" }),
    });
    const res = await checkGenerationAccess(req, "/api/sb-image");
    assert.ok(res);
    assert.equal(res.status, 401);
  });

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
});
