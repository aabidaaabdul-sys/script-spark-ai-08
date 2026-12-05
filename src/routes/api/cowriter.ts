import { readBoundedJson, API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { createFileRoute } from "@tanstack/react-router";
import {
  buildCowriterMessages,
  CowriterBodySchema,
  type ServerOwnedMessage,
} from "@/lib/cowriter-prompt";
import { getOpenAIApiKey, getOpenAIModel } from "@/lib/openai.server";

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
          await upstream.text().catch(() => "");
          console.warn("[cowriter] upstream rejected", upstream.status);
          let errMsg = `Co-Writer error (${upstream.status}).`;
          if (upstream.status === 429) errMsg = "Rate limit reached. Please wait a moment and retry.";
          else if (upstream.status === 402) errMsg = "OpenAI billing quota exceeded.";
          else if (upstream.status === 401 || upstream.status === 403) errMsg = "OpenAI API key unauthorized.";
          return new Response(JSON.stringify({ error: errMsg }), {
            status: upstream.status === 429 || upstream.status === 402 ? upstream.status : 502,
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
