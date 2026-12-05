import { z } from "npm:zod@3";
import { EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";

const Body = z.object({
  prompt: z.string().min(10).max(6000),
  aspectRatio: z.enum(["16:9", "9:16", "4:3", "1:1", "21:9"]).default("16:9"),
  quality: z.enum(["fast", "cinematic", "max"]).default("cinematic"),
  purpose: z.enum(["scene", "correct"]).default("scene"),
  references: z.array(z.string().max(6_000_000)).max(3).default([]),
  meta: z.record(z.unknown()).default({}),
}).strict();

const QUALITY = { fast: "low", cinematic: "medium", max: "high" } as const;
const sizeFor = (aspect: string) => (aspect === "9:16" ? "1024x1536" : aspect === "1:1" ? "1024x1024" : "1536x1024");

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "sb-image");
  if (rejected) return rejected;

  const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  if (!apiKey) return jsonResponse(request, { error: "Image service is not configured." }, 500);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS["sb-image"].bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    const message = (err as { message?: string })?.message ?? "Invalid image request.";
    return jsonResponse(request, { error: message }, status);
  }

  const rawModel = Deno.env.get("IMAGE_MODEL")?.trim();
  const model = !rawModel || rawModel.includes("sunburst") || rawModel.startsWith("google/")
    ? "gpt-image-1"
    : rawModel.startsWith("openai/")
      ? rawModel.slice("openai/".length)
      : rawModel;

  const refs: Array<{ mime: string; bytes: Uint8Array }> = [];
  for (const r of body.references) {
    const m = r.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!m) return jsonResponse(request, { error: "Reference images must be PNG, JPEG or WebP." }, 400);
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (bytes.byteLength > 4 * 1024 * 1024) {
      return jsonResponse(request, { error: "Reference image is larger than 4 MB." }, 400);
    }
    refs.push({ mime: m[1], bytes });
  }

  let prompt = body.prompt.trim();
  if (body.purpose === "correct") {
    if (!refs.length) return jsonResponse(request, { error: "Correction needs the image to fix." }, 400);
    prompt = `Edit the FIRST attached image. Keep composition, characters, identity, clothing, location and lighting the same; change ONLY what this correction asks:\n${prompt}`;
  } else if (refs.length) {
    prompt = `Use the attached reference image(s) only to keep the character/location appearance consistent. Create a NEW scene as described:\n${prompt}`;
  }

  const started = Date.now();
  let upstream: Response;
  if (refs.length > 0) {
    const form = new FormData();
    form.set("model", model);
    form.set("prompt", prompt);
    form.set("size", sizeFor(body.aspectRatio));
    form.set("quality", QUALITY[body.quality]);
    refs.forEach((ref, i) => form.append("image[]", new Blob([ref.bytes], { type: ref.mime }), `ref-${i}.png`));
    upstream = await fetch("https://api.openai.com/v1/images/edits", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: request.signal,
    });
  } else {
    upstream = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt, size: sizeFor(body.aspectRatio), quality: QUALITY[body.quality] }),
      signal: request.signal,
    });
  }

  if (!upstream.ok) {
    await upstream.text().catch(() => "");
    return jsonResponse(request, { error: `Image service error (${upstream.status}).` }, upstream.status >= 500 ? 502 : upstream.status);
  }

  const data = await upstream.json();
  const b64 = data?.data?.[0]?.b64_json;
  if (typeof b64 !== "string" || !b64) {
    return jsonResponse(request, { error: "The image service returned no image." }, 502);
  }

  return jsonResponse(request, {
    image: `data:image/png;base64,${b64}`,
    metadata: {
      provider: "openai",
      model,
      aspectRatio: body.aspectRatio,
      usedReferences: refs.length,
      quality: body.quality,
      purpose: body.purpose,
      ms: Date.now() - started,
      ...body.meta,
      createdAt: new Date().toISOString(),
    },
  });
});
