import { GEMINI_SCREENPLAY_SCHEMA } from "../../../src/lib/gemini-screenplay-schema.ts";
import { legacyGeminiMessages, legacyGeminiStream, geminiFailure } from "../_shared/gemini.ts";
import { z } from "npm:zod@3";
import { corsHeaders, EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";
import { legacyConversionMessages } from "../_shared/creative-boundary.ts";

const Body = z.object({
  script: z.string().min(1).max(2_000_000).refine((t) => t.trim().length > 0),
  mode: z.enum(["standard", "thriller", "drama", "documentary", "shortfilm", "trailer", "hinglish", "hindi", "urdu", "english_meaning"]).default("standard"),
  output: z.enum(["paired", "screenplay", "meaning"]).default("screenplay"),
  inputLanguage: z.string().trim().min(2).max(80).default("auto"),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "convert");
  if (rejected) return rejected;

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS.convert.bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    return jsonResponse(request, { error: (err as { message?: string })?.message ?? "Invalid conversion request." }, status);
  }

  let stream: ReadableStream<Uint8Array>;
  try {
    const { system, contents } = legacyGeminiMessages(legacyConversionMessages(body));
    stream = await legacyGeminiStream({ task: "CONVERT", system, contents, signal: request.signal, maxTokens: 16000, jsonSchema: GEMINI_SCREENPLAY_SCHEMA });
  } catch (error) {
    const failure = geminiFailure(error, request.signal);
    return jsonResponse(request, { error: failure.message, code: failure.code }, failure.httpStatus);
  }

  return new Response(stream, {
    status: 200,
    headers: {
      ...corsHeaders(request),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
});
