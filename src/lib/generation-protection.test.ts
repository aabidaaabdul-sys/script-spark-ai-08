import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGenerationAccessGuard } from "./api-security.server";
import { counterFailure, guestProtectionSubject, ProtectionFailure, resolveProtectionAdminConfig, validateCounterResult } from "./generation-protection.server";
import { getServerEnv } from "./server-env";
import { publicBackendConfig } from "./public-backend-config";
import { trustedGuestAddress } from "./request-security";

describe("Lovable production generation protection", () => {
  it("reads the owner admin secret from runtime bindings and binds only the replacement backend", () => {
    const runtime = globalThis as { __env__?: Record<string, unknown> };
    const previous = runtime.__env__;
    runtime.__env__ = { TEST_OWNER_ADMIN: "test-only-credential" };
    try {
      const config = resolveProtectionAdminConfig(name => name === "SCRIPTCRAFT_SUPABASE_ADMIN_KEY" ? getServerEnv("TEST_OWNER_ADMIN") : undefined, () => { throw new Error("legacy configuration must not be used"); });
      assert.equal(config.url, publicBackendConfig.url);
      assert.ok(Boolean(config.key));
    } finally { runtime.__env__ = previous; }
  });
  it("rejects missing admin credentials and invalid fallback backend configuration", () => {
    assert.throws(() => resolveProtectionAdminConfig(() => undefined), { dependency: "admin_secret" });
    assert.throws(() => resolveProtectionAdminConfig(name => name === "SUPABASE_SERVICE_ROLE_KEY" ? "test-only-credential" : undefined, () => "https://invalid.example"), { dependency: "backend_configuration" });
  });
  it("rejects missing HMAC secrets", async () => {
    await assert.rejects(guestProtectionSubject("198.51.100.1", () => undefined), { dependency: "hmac_secret" });
  });
  it("preserves stable domain-separated HMAC subjects with distinct visitor identities", async () => {
    const read = () => "test-only-hmac";
    const a = await guestProtectionSubject("198.51.100.1", read);
    assert.ok(a === await guestProtectionSubject("198.51.100.1", read));
    assert.ok(a !== await guestProtectionSubject("198.51.100.2", read));
    assert.ok(a.startsWith("guest:") && !a.includes("198.51.100"));
  });
  it("normalizes equivalent IPv6 addresses and rejects invalid or multi-valued ingress addresses", () => {
    const address = (ip: string) => trustedGuestAddress(new Request("https://scriptcraft.dev/api/convert", { headers: { "cf-connecting-ip": ip } }), false);
    assert.equal(address("2001:0DB8:0000:0000:0000:0000:0000:0001"), "2001:db8::1");
    for (const ip of ["1::2::3", "1:2:3", ":::1", "256.0.0.1", "198.51.100.1,198.51.100.2", "127.0.0.1:80", "fe80::1%eth0"]) assert.equal(address(ip), null);
  });
  it("categorizes unavailable RPC dependencies without including remote messages", () => {
    assert.equal(counterFailure(401), "counter_auth");
    assert.equal(counterFailure(403), "counter_permission");
    assert.equal(counterFailure(400, "42501"), "counter_permission");
    assert.equal(counterFailure(404, "PGRST202"), "counter_missing");
    assert.equal(counterFailure(503), "counter_service");
  });
  it("requires a valid single atomic counter result before admitting requests", () => {
    assert.deepEqual(validateCounterResult([{ allowed: false, retry_after: 60 }]), { allowed: false, retryAfter: 60 });
    for (const data of [null, [], [{}], [{ allowed: "true", retry_after: 60 }], [{ allowed: true, retry_after: -1 }], [{ allowed: true, retry_after: Infinity }], [{ allowed: true, retry_after: 0 }, { allowed: true, retry_after: 0 }]]) {
      assert.throws(() => validateCounterResult(data), { dependency: "counter_response" });
    }
  });
  for (const dependency of ["hmac_secret", "hmac_operation", "admin_secret", "backend_configuration", "counter_auth", "counter_permission", "counter_missing", "counter_timeout", "counter_service", "counter_response"] as const) {
    it(`fails closed and emits only a fixed category for ${dependency}`, async () => {
      const reports: unknown[] = [];
      const guard = createGenerationAccessGuard({ development: false, subject: async () => { if (dependency.startsWith("hmac")) throw new ProtectionFailure(dependency); return "guest:test"; }, consume: async () => { throw new ProtectionFailure(dependency); }, report: (category, path) => reports.push({ category, path }) });
      const request = new Request("https://scriptcraft.dev/api/convert", { method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.1" }, body: '{"input":"private creative content"}' });
      const response = await guard(request, "/api/convert");
      assert.equal(response?.status, 503);
      assert.equal(response?.headers.get("Cache-Control"), "no-store");
      assert.deepEqual(reports, [{ category: dependency, path: "/api/convert" }]);
      assert.ok(!(await response!.text()).includes(dependency));
    });
  }
  it("does not allow requests when diagnostic logging itself fails", async () => {
    const guard = createGenerationAccessGuard({ development: false, subject: async () => { throw new Error("private exception"); }, consume: async () => ({ allowed: true, retryAfter: 0 }), report: () => { throw new Error("log failure"); } });
    const response = await guard(new Request("https://scriptcraft.dev/api/voice", { method: "POST", headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.1" }, body: "{}" }), "/api/voice");
    assert.equal(response?.status, 503);
  });
});