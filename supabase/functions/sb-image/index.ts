import { legacyGeminiGenerate, legacyGeminiModel, geminiFailure } from "../_shared/gemini.ts";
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

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "sb-image");
  if (rejected) return rejected;

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS["sb-image"].bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    const message = (err as { message?: string })?.message ?? "Invalid image request.";
    return jsonResponse(request, { error: message }, status);
  }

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
  try {
    const model = legacyGeminiModel("IMAGE");
    const result = await legacyGeminiGenerate({ task: "IMAGE", signal: request.signal, maxTokens: 8192,
      contents: [{ role: "user", parts: [{ text: prompt }, ...refs.map((ref) => {
        let binary = "";
        for (let i = 0; i < ref.bytes.length; i += 0x8000) binary += String.fromCharCode(...ref.bytes.subarray(i, i + 0x8000));
        return { inlineData: { mimeType: ref.mime, data: btoa(binary) } };
      })] }],
      imageConfig: { aspectRatio: body.aspectRatio, imageSize: body.quality === "fast" ? "1K" : body.quality === "cinematic" ? "2K" : "4K" },
    });
    const image = result.candidates?.[0]?.content?.parts?.find((part) => !part.thought && part.inlineData?.mimeType?.startsWith("image/"))?.inlineData;
    if (!image?.data || !image.mimeType || image.data.length > 32_000_000 || !["image/png", "image/jpeg", "image/webp"].includes(image.mimeType)) return jsonResponse(request, { error: "The image service returned no valid image." }, 502);
  return jsonResponse(request, {
    image: `data:${image.mimeType};base64,${image.data}`,
    metadata: {
      provider: "google",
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
  } catch (error) {
    const failure = geminiFailure(error, request.signal);
    return jsonResponse(request, { error: failure.message, code: failure.code }, failure.httpStatus);
  }
});
