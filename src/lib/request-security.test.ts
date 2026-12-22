import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_LIMITS,
  readBoundedJson,
  originAllowed,
  rateLimitResponse,
  imageBytesMatch,
  trustedGuestAddress,
} from "./request-security";
import { parseGenerationEvent } from "./generation-event";

describe("request security and complete-output protection", () => {
  it("enforces guest image limits more strictly than authenticated image limits", () => {
    assert.equal(API_LIMITS["/api/sb-image"].guest, 3);
    assert.equal(API_LIMITS["/api/sb-image"].user, 10);
    assert.ok(API_LIMITS["/api/sb-image"].guest < API_LIMITS["/api/cowriter"].guest);
  });
  it("rejects oversized chunked bodies even without Content-Length", async () => {
    const r = new Request("https://studio.test/api/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "a".repeat(50) }),
    });
    await assert.rejects(readBoundedJson(r, 20), { status: 413 });
  });
  it("rejects malformed JSON and non-JSON uploads", async () => {
    await assert.rejects(
      readBoundedJson(
        new Request("https://studio.test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{",
        }),
        100,
      ),
      { status: 400 },
    );
    await assert.rejects(
      readBoundedJson(new Request("https://studio.test", { method: "POST", body: "{}" }), 100),
      { status: 415 },
    );
  });
  it("rejects cross-origin browser generation", () => {
    assert.equal(
      originAllowed(
        new Request("https://studio.test", { headers: { origin: "https://evil.test" } }),
      ),
      false,
    );
    assert.equal(
      originAllowed(
        new Request("https://studio.test", { headers: { origin: "https://studio.test" } }),
      ),
      true,
    );
  });
  it("returns HTTP 429 with retry metadata", async () => {
    const r = rateLimitResponse(42);
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("Retry-After"), "42");
    assert.equal(((await r.json()) as { code: string }).code, "rate_limited");
  });
  it("rejects non-image content disguised as an image", () => {
    assert.equal(
      imageBytesMatch(new TextEncoder().encode("<script>bad</script>"), "image/png"),
      false,
    );
    assert.equal(
      imageBytesMatch(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), "image/png"),
      true,
    );
  });
  it("rejects structured server errors while preserving the safe error message", () => {
    assert.throws(() => parseGenerationEvent('{"error":"upstream failed"}'), { message: "upstream failed" });
    assert.throws(() => parseGenerationEvent('{"error":{"code":"failed"}}'), { message: "Generation interrupted" });
  });
  it("rejects token-truncated output", () => {
    assert.throws(
      () => parseGenerationEvent('{"choices":[{"finish_reason":"length"}]}'),
      /interrupted/,
    );
  });
  it("requires an explicit completion event", () => {
    assert.deepEqual(parseGenerationEvent('{"choices":[{"delta":{"content":"partial"}}]}'), {
      done: false,
      delta: "partial",
    });
    assert.deepEqual(parseGenerationEvent("[DONE]"), { done: true, delta: "" });
  });
  it("accepts the hosting ingress address without Cloudflare-only Request.cf", () => {
    const request = new Request("https://studio.test", {
      headers: { "cf-connecting-ip": "198.51.100.1", "X-Forwarded-For": "198.51.100.2" },
    });
    assert.equal(trustedGuestAddress(request, false), "198.51.100.1");
  });
  it("ignores forwarded guest identities even on an edge request", () => {
    const request = new Request("https://studio.test", {
      headers: { "X-Forwarded-For": "198.51.100.2", "X-User-Id": "admin" },
    });
    Object.defineProperty(request, "cf", { value: { country: "US" } });
    assert.equal(trustedGuestAddress(request, false), null);
  });
  it("accepts only the runtime edge client address", () => {
    const request = new Request("https://studio.test", {
      headers: { "cf-connecting-ip": "2001:DB8::1", "X-Forwarded-For": "198.51.100.2" },
    });
    Object.defineProperty(request, "cf", { value: { country: "US" } });
    assert.equal(trustedGuestAddress(request, false), "2001:db8::1");
  });
  it("rejects aborted body uploads without waiting indefinitely", async () => {
    const controller = new AbortController();
    controller.abort();
    const request = new Request("https://studio.test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    await assert.rejects(readBoundedJson(request, 100), { status: 408 });
  });
});
