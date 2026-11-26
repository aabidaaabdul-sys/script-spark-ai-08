import { createFileRoute } from "@tanstack/react-router";
import {
  buildCowriterMessages,
  CowriterBodySchema,
  type ServerOwnedMessage,
} from "@/lib/cowriter-prompt";

type Provider = { name: string; url: string; key: string; model: string };

function getProviders(): Provider[] {
  const out: Provider[] = [];
  const lk = process.env.LOVABLE_API_KEY;
  if (lk)
    out.push({
      name: "lovable",
      url: "https://ai.gateway.lovable.dev/v1/chat/completions",
      key: lk,
      model: "google/gemini-3-flash-preview",
    });
  const ok = process.env.OPENAI_API_KEY;
  if (ok)
    out.push({
      name: "openai",
      url: "https://api.openai.com/v1/chat/completions",
      key: ok,
      model: "gpt-4o-mini",
    });
  return out;
}

async function callStream(
  provider: Provider,
  messages: readonly ServerOwnedMessage[],
  signal: AbortSignal,
): Promise<Response> {
  return fetch(provider.url, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${provider.key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: provider.model,
      stream: true,
      messages,
    }),
  });
}

export const Route = createFileRoute("/api/cowriter")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const providers = getProviders();
        if (providers.length === 0) {
          return new Response(
            JSON.stringify({ error: "Service is not configured." }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        let body;
        try {
          body = CowriterBodySchema.parse(await request.json());
        } catch {
          return new Response(
            JSON.stringify({ error: "Invalid request body." }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }

        const messages = buildCowriterMessages(body);

        let upstream: Response | null = null;
        let lastErr = "Service unavailable.";
        for (const provider of providers) {
          try {
            const r = await callStream(provider, messages, request.signal);
            if (r.ok && r.body) {
              upstream = r;
              break;
            }
            const t = await r.text().catch(() => "");
            console.error(`[cowriter] ${provider.name} ${r.status}: ${t.slice(0, 300)}`);
            if (r.status === 429) lastErr = "Rate limit reached. Please wait a moment and retry.";
            else if (r.status === 402) lastErr = "Credits exhausted. Add credits in Workspace → Usage.";
            else if (r.status === 401 || r.status === 403) lastErr = "Key unauthorized.";
            else lastErr = `${provider.name} error (${r.status}).`;
          } catch (e) {
            console.error(`[cowriter] ${provider.name} threw:`, e);
            lastErr = `${provider.name} request failed.`;
          }
        }
        if (!upstream) {
          return new Response(JSON.stringify({ error: lastErr }), {
            status: 502,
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
