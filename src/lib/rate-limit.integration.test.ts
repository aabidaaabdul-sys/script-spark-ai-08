import { it } from "node:test";
import assert from "node:assert/strict";

// Opt-in live check; run on an otherwise unused development guest window.
it("atomic shared guest image limiter admits exactly 3 of 12 concurrent requests and rejects the rest with HTTP 429", { skip: process.env["RUN_LIVE_LIMIT_TEST"] !== "1" }, async () => {
  const responses = await Promise.all(Array.from({ length: 12 }, () => fetch("http://localhost:8080/api/sb-image", {
    method: "POST", headers: { "Content-Type": "application/json", "X-User-Id": crypto.randomUUID(), "X-Forwarded-For": `198.51.100.${Math.floor(Math.random()*200)}` }, body: "{}",
  })));
  assert.equal(responses.filter(r => r.status === 400).length, 3);
  assert.equal(responses.filter(r => r.status === 429).length, 9);
  for (const response of responses.filter(r => r.status === 429)) assert.ok(Number(response.headers.get("Retry-After")) > 0);
});