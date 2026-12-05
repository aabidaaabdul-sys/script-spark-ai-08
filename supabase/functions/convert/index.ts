import { z } from "npm:zod@3";
import { corsHeaders, EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";

const Body = z.object({
  script: z.string().min(1).max(2_000_000).refine((t) => t.trim().length > 0),
  mode: z.enum(["standard", "thriller", "drama", "documentary", "shortfilm", "trailer", "hinglish", "hindi", "urdu", "english_meaning"]).default("standard"),
  output: z.enum(["paired", "screenplay", "meaning"]).default("screenplay"),
  inputLanguage: z.string().trim().min(2).max(80).default("auto"),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "convert");
  if (rejected) return rejected;

  const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  if (!apiKey) return jsonResponse(request, { error: "Generation service is not configured." }, 500);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS.convert.bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    return jsonResponse(request, { error: (err as { message?: string })?.message ?? "Invalid conversion request." }, status);
  }

  const model = Deno.env.get("OPENAI_CONVERT_MODEL")?.trim() || Deno.env.get("OPENAI_MODEL")?.trim() || "gpt-4o-mini";
  const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: request.signal,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: true,
      response_format: { type: "json_object" },
      max_tokens: 16_000,
      messages: [
        {
          role: "system",
          content: `Convert rough scripts into a JSON object with keys language, characters, screenplay, meaning, warning for mode=${body.mode}, output=${body.output}, language=${body.inputLanguage}.`,
        },
        { role: "user", content: body.script },
      ],
    }),
  });

  if (!upstream.ok || !upstream.body) {
    await upstream.text().catch(() => "");
    return jsonResponse(request, { error: `Generation failed (${upstream.status}).` }, 502);
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      ...corsHeaders(request),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
});
