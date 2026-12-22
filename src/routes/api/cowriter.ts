import { readBoundedJson, API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { createFileRoute } from "@tanstack/react-router";
import {
  buildCowriterMessages,
  CowriterBodySchema,
  type ServerOwnedMessage,
} from "@/lib/cowriter-prompt";
import { classifyOpenAIRejection, getOpenAIApiKey, getOpenAIModel } from "@/lib/openai.server";

async function callOpenAIStream(
  apiKey: string,
  model: string,
  messages: readonly ServerOwnedMessage[],
  signal: AbortSignal,
): Promise<Response> {
  return fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages,
    }),
  });
}

export const Route = createFileRoute("/api/cowriter")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(API_LIMITS["/api/cowriter"].timeout)]);
        const apiKey = getOpenAIApiKey();
        if (!apiKey) {
          return new Response(
            JSON.stringify({ error: "Co-writer service is not configured." }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        let body;
        try {
          body = CowriterBodySchema.parse(await readBoundedJson(request, API_LIMITS["/api/cowriter"].bytes));
        } catch (error) {
          if (error instanceof RequestValidationError) throw error;
          return new Response(
            JSON.stringify({ error: "Invalid request body." }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }

        const messages = buildCowriterMessages(body);
        const model = getOpenAIModel("OPENAI_COWRITER_MODEL", "gpt-4o-mini");

        let upstream: Response;
        try {
          upstream = await callOpenAIStream(apiKey, model, messages, signal);
        } catch {
          return new Response(JSON.stringify({ error: "Could not reach Co-Writer service." }), {
            status: 502,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (!upstream.ok || !upstream.body) {
          const rejected: unknown = await upstream.json().catch(() => null);
          const failure = classifyOpenAIRejection(upstream.status, rejected);
          console.warn("[cowriter] upstream rejected", upstream.status, failure.code);
          return new Response(JSON.stringify({ error: failure.message, code: failure.code }), {
            status: failure.status,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(upstream.body, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});
