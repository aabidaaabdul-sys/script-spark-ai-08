import { legacyGeminiMessages, legacyGeminiStream, geminiFailure } from "../_shared/gemini.ts";
import { z } from "npm:zod@3";
import { corsHeaders, EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";
import { legacyCowriterMessages } from "../_shared/creative-boundary.ts";

const HistoryItem = z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(2000) }).strict();
const Body = z.object({
  messages: z.array(HistoryItem).min(1).max(20),
  script: z.string().max(40000).optional(),
  mode: z.string().max(60).optional(),
  lang: z.string().max(30).optional(),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "cowriter");
  if (rejected) return rejected;

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS.cowriter.bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    const message = (err as { message?: string })?.message ?? "Invalid request body.";
    return jsonResponse(request, { error: message }, status);
  }

  let stream: ReadableStream<Uint8Array>;
  try {
    const { system, contents } = legacyGeminiMessages(legacyCowriterMessages(body));
    stream = await legacyGeminiStream({ task: "COWRITER", system, contents, signal: request.signal, maxTokens: 8192, json: false });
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
