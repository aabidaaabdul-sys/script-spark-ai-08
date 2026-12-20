import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bytesToBase64, inlineImageRefusal, MAX_INLINE_IMAGE_BYTES } from "./frame-image";

const project = "11111111-1111-4111-8111-111111111111";
const ok = {
  bucket: "storyboard-images",
  object_path: "o/p/x.png",
  mime_type: "image/png",
  size_bytes: 1000,
  project_id: project,
  status: "ready",
};

test("inline image is allowed only for a ready storyboard image of the granted project", () => {
  assert.equal(inlineImageRefusal(ok, project), null);
  assert.ok(inlineImageRefusal(null, project));
  assert.ok(inlineImageRefusal({ ...ok, status: "pending" }, project));
  assert.ok(inlineImageRefusal({ ...ok, project_id: "22222222-2222-4222-8222-222222222222" }, project));
  assert.ok(inlineImageRefusal({ ...ok, bucket: "recordings" }, project));
  assert.ok(inlineImageRefusal({ ...ok, mime_type: "image/svg+xml" }, project));
  assert.ok(inlineImageRefusal({ ...ok, size_bytes: MAX_INLINE_IMAGE_BYTES + 1 }, project));
});

test("bytes encode to standard base64 across chunk boundaries", () => {
  const bytes = new Uint8Array(70_000).map((_, i) => i % 251);
  assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString("base64"));
});

test("private MCP tools never issue signed image links and recheck the grant per image", () => {
  const dir = new URL("./tools/", import.meta.url);
  const list = readFileSync(new URL("list-storyboard-frames.ts", dir), "utf8");
  const image = readFileSync(new URL("get-storyboard-frame-image.ts", dir), "utf8");
  assert.ok(!/createSignedUrl|signedUrl/i.test(list));
  assert.ok(!/createSignedUrl|signedUrl/i.test(image));
  assert.ok(image.indexOf("requireProjectGrant") < image.indexOf(".download("));
});
