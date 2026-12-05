import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { secureHtmlScripts } from "./html-script-security";

describe("production script security", () => {
  it("preserves router null-delimited IDs without browser hash corruption", async () => {
    const source = 'self.router={id:"__root__\u0000"};';
    const secured = await secureHtmlScripts(`<script>${source}</script>`);
    assert.equal(secured.html, '<script>self.router={id:"__root__\\u0000"};</script>');
    const content = secured.html.slice(8, -9);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
    assert.equal(secured.hashes[0], `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`);
    assert.equal(JSON.parse('{"id":"__root__\\u0000"}').id, "__root__\u0000");
  });
  it("hashes browser-normalized newlines and preserves surrounding metadata", async () => {
    const secured = await secureHtmlScripts('<title>ScriptCraft</title><script>one();\r\ntwo();\r</script><script src="/app.js"></script>');
    assert.equal(secured.html, '<title>ScriptCraft</title><script>one();\ntwo();\n</script><script src="/app.js"></script>');
    assert.equal(secured.hashes.length, 1);
  });
});