import { z } from "npm:zod@3";
import { EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";

const Body = z.object({
  image: z.string().min(1).max(12_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/),
  scene: z.object({
    heading: z.string().max(200).default(""),
    description: z.string().max(1000).default(""),
    keyMoment: z.string().max(500).default(""),
    timeOfDay: z.string().max(60).default(""),
    location: z.string().max(400).default(""),
    characters: z.array(z.string().max(500)).max(12).default([]),
    objects: z.string().max(400).default(""),
    cameraShot: z.string().max(80).default(""),
    lighting: z.string().max(200).default(""),
    style: z.string().max(300).default(""),
  }).strict(),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "sb-inspect");
  if (rejected) return rejected;

  const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  if (!apiKey) return jsonResponse(request, { error: "Inspection service is not configured.", code: "config_error" }, 500);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS["sb-inspect"].bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    return jsonResponse(request, { error: (err as { message?: string })?.message ?? "Invalid inspection request.", code: "validation" }, status);
  }

  const model = Deno.env.get("OPENAI_INSPECT_MODEL")?.trim() || Deno.env.get("OPENAI_MODEL")?.trim() || "gpt-4o-mini";
  const upstream = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: request.signal,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      store: false,
      instructions: 'Inspect the storyboard image against the scene requirements and return ONLY JSON: {"checks":[{"name":string,"result":"pass"|"issue"|"unclear","note":string}],"issues":[string],"fixType":"none"|"edit"|"regenerate","correction":string}.',
      text: { format: { type: "json_object" } },
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: `Inspect against:\n${JSON.stringify(body.scene)}` },
          { type: "input_image", image_url: body.image },
        ],
      }],
    }),
  });

  if (!upstream.ok) {
    await upstream.text().catch(() => "");
    return jsonResponse(request, { error: `Image inspection failed (${upstream.status}).`, code: "upstream" }, upstream.status === 429 ? 429 : 502);
  }

  const resp = await upstream.json();
  let rawText = "";
  for (const item of resp?.output ?? []) {
    if (item?.type === "message") {
      for (const part of item?.content ?? []) {
        if (part?.type === "output_text" && part?.text) rawText += part.text;
      }
    }
  }
  try {
    const parsed = JSON.parse(rawText);
    const issues = Array.isArray(parsed?.issues) ? parsed.issues.filter((x: unknown) => typeof x === "string" && x.trim()) : [];
    const checks = Array.isArray(parsed?.checks) ? parsed.checks : [];
    const hasIssue = issues.length > 0 || checks.some((c: { result?: string }) => c?.result === "issue");
    return jsonResponse(request, {
      status: hasIssue ? "needs_fix" : "approved",
      checks,
      issues,
      fixType: hasIssue ? (parsed?.fixType === "regenerate" ? "regenerate" : "edit") : "none",
      correction: hasIssue && typeof parsed?.correction === "string" ? parsed.correction.slice(0, 600) : "",
      model,
      at: Date.now(),
    });
  } catch {
    return jsonResponse(request, { error: "Inspection returned unreadable data.", code: "invalid_response" }, 502);
  }
});
