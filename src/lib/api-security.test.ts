import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGenerationAccessGuard } from "./api-security.server";
import { originAllowed } from "./request-security";
import {
  getServerEnv,
  getValidatedServerSupabaseProjectRef,
  getValidatedServerSupabaseUrl,
} from "./server-env";
import { resolvePublicSupabaseConfig, TARGET_SUPABASE_PROJECT_ID, TARGET_SUPABASE_URL } from "./supabase-env";

describe("guest generation and server env security", () => {
  for (const path of ["/api/voice", "/api/convert", "/api/cowriter", "/api/sb-analyze", "/api/sb-image", "/api/sb-inspect"] as const) {
    it(`${path} admits a guest without authentication after verified protection`, async () => {
      const subjects: string[] = [];
      const guard = createGenerationAccessGuard({ development: false, subject: async address => `guest:${address}`, consume: async subject => { subjects.push(subject); return { allowed: true, retryAfter: 0 }; } });
      const request = new Request(`https://scriptcraft.dev${path}`, { method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.1", "X-User-Id": "admin", Authorization: "Bearer forged", "X-Forwarded-For": "127.0.0.1" }, body: "{}" });
      assert.equal(await guard(request, path), null);
      assert.deepEqual(subjects, ["guest:198.51.100.1", "guest:198.51.100.1"]);
    });
    it(`${path} fails closed without a hosting ingress address, not with a login prompt`, async () => {
      const guard = createGenerationAccessGuard({ development: false, subject: async () => { throw new Error("must not run"); }, consume: async () => { throw new Error("must not run"); }, report: () => {} });
      const response = await guard(new Request(`https://scriptcraft.dev${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1" }, body: "{}" }), path);
      assert.equal(response?.status, 503);
    });
  }
  it("guest image generation admits exactly three concurrent requests and returns 429 for nine", async () => {
    const counts = new Map<string, number>();
    const guard = createGenerationAccessGuard({ development: true, subject: async () => "guest:test", consume: async (_subject, bucket, _seconds, limit) => { const count = counts.get(bucket) ?? 0; counts.set(bucket, count + 1); return { allowed: count < limit, retryAfter: 60 }; } });
    const responses = await Promise.all(Array.from({ length: 12 }, () => guard(new Request("https://scriptcraft.dev/api/sb-image", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), "/api/sb-image")));
    assert.equal(responses.filter(response => response === null).length, 3);
    assert.equal(responses.filter(response => response?.status === 429).length, 9);
    assert.equal(responses.find(response => response?.status === 429)?.headers.get("Retry-After"), "60");
  });
  it("fails closed when the shared counter fails", async () => {
    const guard = createGenerationAccessGuard({ development: true, subject: async () => "guest:test", consume: async () => { throw new Error("offline"); } });
    assert.equal((await guard(new Request("https://scriptcraft.dev/api/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), "/api/voice"))?.status, 503);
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
