import { z } from "npm:zod@3";
import { EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";

const s = (n: number) => z.string().max(n).default("");
const Scene = z.object({
  id: z.string().max(80),
  heading: s(200),
  intExt: s(10),
  location: s(160),
  timeOfDay: s(60),
  characters: z.array(z.string().max(60)).max(20).default([]),
  action: s(2000),
  dialogue: s(1200),
}).strict();
const Body = z.object({
  scenes: z.array(Scene).min(1).max(15),
  characters: z.array(z.record(z.string(), z.string().max(400))).max(60).default([]),
  locations: z.array(z.record(z.string(), z.string().max(400))).max(60).default([]),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "sb-analyze");
  if (rejected) return rejected;

  const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  if (!apiKey) return jsonResponse(request, { error: "Analysis service is not configured." }, 500);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS["sb-analyze"].bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    return jsonResponse(request, { error: (err as { message?: string })?.message ?? "Invalid analysis request." }, status);
  }

  const model = Deno.env.get("OPENAI_ANALYZE_MODEL")?.trim() || Deno.env.get("OPENAI_MODEL")?.trim() || "gpt-4o-mini";
  const upstream = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: request.signal,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      store: false,
      instructions: 'Return ONLY one json object with keys "characters", "locations", "scenes" describing the screenplay scenes conservatively without inventing new plot facts.',
      input: `Analyze these scenes and return json:\n${JSON.stringify({ existingCharacterBible: body.characters, existingLocationBible: body.locations, scenes: body.scenes })}`,
      text: { format: { type: "json_object" } },
    }),
  });

  if (!upstream.ok) {
    await upstream.text().catch(() => "");
    return jsonResponse(request, { error: `Script analysis failed (${upstream.status}).` }, upstream.status === 429 ? 429 : 502);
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
    return jsonResponse(request, JSON.parse(rawText));
  } catch {
    return jsonResponse(request, { error: "Script analysis returned unreadable data." }, 502);
  }
});
