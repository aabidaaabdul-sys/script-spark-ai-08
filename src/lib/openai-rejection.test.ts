import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyOpenAIRejection, openAIErrorMessage, OpenAIServiceError } from "./openai.server";
import { generateScreenplayPart, generationErrorMessage } from "./multilingual-generation.server";
import { parseGenerationEvent } from "./generation-event";
import { parseMultilingualEvent } from "./multilingual-stream";

describe("OpenAI billing versus temporary throttling", () => {
  for (const error of [
    { type: "insufficient_quota", code: "credit_balance_exhausted" },
    { code: "insufficient_quota" },
    { code: "credit_balance_exhausted" },
    { code: "billing_hard_limit_reached" },
  ]) {
    it(`classifies ${JSON.stringify(error)} as billing, not visitor throttling`, () => {
      const failure = classifyOpenAIRejection(429, { error });
      assert.equal(failure.status, 402);
      assert.equal(failure.code, "billing_quota");
      assert.equal(failure.message, openAIErrorMessage(402));
    });
  }
  it("preserves real provider throttling", () => {
    const failure = classifyOpenAIRejection(429, { error: { code: "rate_limit_exceeded" } });
    assert.equal(failure.status, 429);
    assert.equal(failure.code, "provider_throttled");
    assert.match(failure.message, /wait/i);
  });
  it("handles non-JSON errors without exposing provider messages", () => {
    for (const payload of [null, "invalid", {}, { error: { message: "PRIVATE PROVIDER DETAIL" } }]) {
      const failure = classifyOpenAIRejection(503, payload);
      assert.equal(failure.status, 502);
      assert.ok(!failure.message.includes("PRIVATE PROVIDER DETAIL"));
    }
  });
  it("keeps both stream formats' billing messages and explicit completion", () => {
    const message = openAIErrorMessage(402);
    assert.throws(() => parseGenerationEvent(JSON.stringify({ error: message })), { message });
    const paired = parseMultilingualEvent(JSON.stringify({ error: message }));
    assert.equal(paired.type, "error");
    if (paired.type === "error") assert.equal(paired.message, message);
    assert.deepEqual(parseGenerationEvent("[DONE]"), { done: true, delta: "" });
    assert.equal(parseMultilingualEvent("[DONE]").type, "done");
  });
  it("conversion rejects a real-shaped exhausted-credit response without committing output", async () => {
    const previousFetch = globalThis.fetch;
    const previousKey = process.env["OPENAI_API_KEY"];
    let progress = 0;
    process.env["OPENAI_API_KEY"] = "test-only-credential";
    globalThis.fetch = async () => Response.json({ error: { type: "insufficient_quota", code: "credit_balance_exhausted" } }, { status: 429 });
    try {
      await assert.rejects(generateScreenplayPart({ source: "A traveler arrives home.", mode: "standard", output: "paired", language: "English", context: "", part: 0, total: 1, signal: new AbortController().signal, onProgress: () => { progress++; } }), (error: unknown) => {
        assert.ok(error instanceof OpenAIServiceError);
        assert.equal(error.httpStatus, 402);
        assert.equal(generationErrorMessage(error), openAIErrorMessage(402));
        return true;
      });
      assert.equal(progress, 0);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousKey === undefined) delete process.env["OPENAI_API_KEY"];
      else process.env["OPENAI_API_KEY"] = previousKey;
    }
  });
});