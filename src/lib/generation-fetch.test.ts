import { it } from "node:test";
import assert from "node:assert/strict";
import { generationFetch } from "./generation-fetch";

it("guest generation never sends an existing bearer or session cookies", async () => {
  const previous = globalThis.fetch;
  let received: RequestInit | undefined;
  globalThis.fetch = async (_input, init) => { received = init; return new Response("ok"); };
  try {
    await generationFetch("/api/convert", { method: "POST", headers: { Authorization: "Bearer old-session", "Content-Type": "application/json" }, credentials: "include", body: "{}" });
    assert.equal(new Headers(received?.headers).get("Authorization"), null);
    assert.equal(new Headers(received?.headers).get("Content-Type"), "application/json");
    assert.equal(received?.credentials, "omit");
  } finally { globalThis.fetch = previous; }
});
