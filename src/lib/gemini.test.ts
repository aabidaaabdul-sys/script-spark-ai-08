import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyGeminiRejection, GeminiServiceError, geminiFailure, requireGeminiCompletion, GEMINI_MESSAGES } from "./gemini-errors";
import { geminiContents, generateGeminiText, getGeminiModel, inlineImage, retryGemini, startGeminiTextStream } from "./gemini.server";
import { generateScreenplayPart, generationErrorMessage } from "./multilingual-generation.server";
import { parseGenerationEvent } from "./generation-event";
import { parseMultilingualEvent } from "./multilingual-stream";
const signal = () => new AbortController().signal;
const request = () => ({ task: "COWRITER" as const, contents: [{ role: "user", parts: [{ text: "test" }] }], signal: signal() });
const output = (text: string, reason = "STOP") => ({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: reason }] });
async function mocked<T>(fetcher: typeof fetch, run: () => Promise<T>): Promise<T> {
  const old = globalThis.fetch; const key = process.env["GEMINI_API_KEY"];
  process.env["GEMINI_API_KEY"] = "synthetic-test-credential"; globalThis.fetch = fetcher;
  try { return await run(); } finally { globalThis.fetch = old; if (key === undefined) delete process.env["GEMINI_API_KEY"]; else process.env["GEMINI_API_KEY"] = key; }
}
describe("Gemini failure and completion contract", () => {
  it("distinguishes exhausted daily/zero quota from provider per-minute throttling", () => {
    for (const violation of [{ quotaId: "GenerateRequestsPerDay", quotaValue: "25" }, { quotaId: "GenerateRequestsPerMinute", quotaValue: "0" }]) {
      const e = classifyGeminiRejection(429, { error: { details: [{ violations: [violation] }] } });
      assert.equal(e.code, "billing_quota"); assert.equal(e.httpStatus, 402); assert.equal(e.retryable, false);
    }
    const e = classifyGeminiRejection(429, { error: { details: [{ violations: [{ quotaId: "GenerateRequestsPerMinute", quotaValue: "10" }] }] } });
    assert.equal(e.code, "provider_throttled"); assert.equal(e.httpStatus, 429); assert.equal(e.retryable, true);
    assert.equal(classifyGeminiRejection(429, {}).code, "provider_capacity");
  });
  it("maps invalid key, missing model and invalid input safely", () => {
    assert.equal(classifyGeminiRejection(400, { error: { details: [{ reason: "API_KEY_INVALID" }] } }).code, "authentication");
    assert.equal(classifyGeminiRejection(403, {}).code, "authentication");
    assert.equal(classifyGeminiRejection(404, {}).code, "model_unavailable");
    assert.equal(classifyGeminiRejection(400, {}).code, "validation");
  });
  it("does not expose private error messages or credentials", () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
      assert.ok(!classifyGeminiRejection(status, { error: { message: "PRIVATE-PROMPT-CREDENTIAL" } }).message.includes("PRIVATE-PROMPT"));
    }
  });
  it("accepts only explicit STOP and rejects truncation/safety/refusal", () => {
    requireGeminiCompletion("STOP");
    for (const reason of [undefined, "MAX_TOKENS", "OTHER", "SAFETY", "RECITATION"]) assert.throws(() => requireGeminiCompletion(reason), GeminiServiceError);
    assert.throws(() => requireGeminiCompletion("STOP", true), GeminiServiceError);
  });
  it("distinguishes network, cancellation and timeout", () => {
    assert.equal(geminiFailure(new TypeError("private network detail")).code, "network");
    const cancel = new AbortController(); cancel.abort(); assert.equal(geminiFailure(new Error(), cancel.signal).code, "cancelled");
    const timeout = new AbortController(); timeout.abort(new DOMException("deadline", "TimeoutError")); assert.equal(geminiFailure(new Error(), timeout.signal).code, "timeout");
  });
  it("preserves fixed errors through both existing stream formats", () => {
    const e = new GeminiServiceError("billing_quota", 402);
    assert.equal(generationErrorMessage(e), e.message);
    assert.throws(() => parseGenerationEvent(JSON.stringify({ error: e.message })), { message: e.message });
    const paired = parseMultilingualEvent(JSON.stringify({ error: e.message })); assert.equal(paired.type, "error");
    if (paired.type === "error") assert.equal(paired.message, e.message);
    assert.equal(parseGenerationEvent("[DONE]").done, true);
  });
});
describe("Gemini service and bounded requests (mocked transport, not live proof)", () => {
  it("keeps system instructions separate and maps assistant history to model", () => {
    const mapped = geminiContents([{ role: "system", content: "trusted" }, { role: "user", content: "untrusted" }, { role: "assistant", content: "prior" }]);
    assert.equal(mapped.system, "trusted"); assert.deepEqual(mapped.contents.map((m) => m.role), ["user", "model"]);
  });
  it("rejects invalid model configuration and reference URLs", () => {
    const old = process.env["GEMINI_COWRITER_MODEL"]; process.env["GEMINI_COWRITER_MODEL"] = "foreign-provider/model";
    try { assert.throws(() => getGeminiModel("COWRITER"), GeminiServiceError); } finally { if (old === undefined) delete process.env["GEMINI_COWRITER_MODEL"]; else process.env["GEMINI_COWRITER_MODEL"] = old; }
    assert.throws(() => inlineImage("https://private.example/image.png"), GeminiServiceError);
    assert.deepEqual(inlineImage("data:image/png;base64,AAAA"), { inlineData: { mimeType: "image/png", data: "AAAA" } });
  });
  it("fails closed with a missing key before any provider call", async () => {
    const old = process.env["GEMINI_API_KEY"]; const runtime = (globalThis as { __env__?: Record<string, unknown> }).__env__;
    delete process.env["GEMINI_API_KEY"]; (globalThis as { __env__?: Record<string, unknown> }).__env__ = {};
    try { await assert.rejects(generateGeminiText(request()), (e: unknown) => e instanceof GeminiServiceError && e.code === "config_error"); }
    finally { if (old !== undefined) process.env["GEMINI_API_KEY"] = old; (globalThis as { __env__?: Record<string, unknown> }).__env__ = runtime; }
  });
  it("uses only Google HTTPS and returns a complete response", async () => {
    await mocked(async (url, init) => {
      assert.match(String(url), /^https:\/\/generativelanguage.googleapis.com\//);
      assert.ok(!String(url).includes("key="));
      const body = JSON.parse(String(init?.body)); assert.equal(body.generationConfig.maxOutputTokens, 4096);
      return Response.json(output("ready"));
    }, async () => assert.equal(await generateGeminiText(request()), "ready"));
  });
  it("rejects real-shaped billing errors without retries or progress", async () => {
    let calls = 0, progress = 0;
    await mocked(async () => { calls++; return Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded, limit: 0" } }, { status: 429 }); }, async () => {
      await assert.rejects(generateScreenplayPart({ source: "A traveler arrives home.", mode: "standard", output: "paired", language: "English", context: "", part: 0, total: 1, signal: signal(), onProgress: () => { progress++; } }), (e: unknown) => e instanceof GeminiServiceError && e.code === "billing_quota");
    }); assert.equal(calls, 1); assert.equal(progress, 0);
  });
  it("retries an explicit temporary rejection at most once, never network ambiguity", async () => {
    let calls = 0;
    await assert.rejects(retryGemini(async () => { calls++; throw new GeminiServiceError("upstream", 502, true); }, signal(), 1), GeminiServiceError); assert.equal(calls, 2);
    calls = 0; await assert.rejects(retryGemini(async () => { calls++; throw new TypeError("connection lost"); }, signal(), 1), GeminiServiceError); assert.equal(calls, 1);
  });
  it("does not start a call for a cancelled request", async () => {
    const ctrl = new AbortController(); ctrl.abort(); let calls = 0;
    await assert.rejects(retryGemini(async () => { calls++; return 1; }, ctrl.signal), GeminiServiceError); assert.equal(calls, 0);
  });
  it("streams complete output and rejects an interrupted or truncated stream", async () => {
    for (const reason of ["STOP", "MAX_TOKENS", undefined]) {
      await mocked(async () => new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "partial" }] }, ...(reason ? { finishReason: reason } : {}) }] })}\n\n`, { headers: { "Content-Type": "text/event-stream" } }), async () => {
        const run = async () => { const chunks = await startGeminiTextStream(request()); let text = ""; for await (const delta of chunks) text += delta; return text; };
        if (reason === "STOP") assert.equal(await run(), "partial"); else await assert.rejects(run(), GeminiServiceError);
      });
    }
  });
  it("validates paired screenplay data before committing", async () => {
    const result = { language: { originalLanguage: "English", primaryLanguage: "English", code: "en", mixed: false, languages: ["English"], confidence: "high", rtl: false }, characters: [], screenplay: "INT. HOME - DAY\nA traveler arrives home.", meaning: "A traveler arrives home.", warning: "" };
    await mocked(async () => new Response(`data: ${JSON.stringify(output(JSON.stringify(result)))}\n\n`, { headers: { "Content-Type": "text/event-stream" } }), async () => {
      const out = await generateScreenplayPart({ source: "A traveler arrives home.", mode: "standard", output: "paired", language: "English", context: "", part: 0, total: 1, signal: signal(), onProgress: () => {} }); assert.equal(out.screenplay, result.screenplay);
    });
  });
  it("keeps all route protection independent of provider errors", () => {
    assert.notEqual(GEMINI_MESSAGES.provider_throttled, GEMINI_MESSAGES.billing_quota);
    const security = readFileSync("src/lib/generation-protection.server.ts", "utf8"); assert.ok(security.includes("RATE_LIMIT_HMAC_KEY"));
    const files = ["src/routes/api/cowriter.ts", "src/routes/api/sb-analyze.ts", "src/routes/api/sb-inspect.ts", "src/lib/multilingual-generation.server.ts", "src/lib/image-generation.server.ts", "src/lib/mcp/tools/inspect-scene.ts"];
    for (const name of files) assert.ok(!/api\.openai\.com|OPENAI_API_KEY/.test(readFileSync(name, "utf8")), name);
    const mcp = readFileSync(files[5]!, "utf8"); assert.ok(mcp.includes("requireProjectGrant")); assert.ok(mcp.includes("enforceRateLimit"));
  });
});
