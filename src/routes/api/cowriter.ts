import { readBoundedJson, API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { createFileRoute } from "@tanstack/react-router";
import {
  buildCowriterMessages,
  CowriterBodySchema,
  type ServerOwnedMessage,
} from "@/lib/cowriter-prompt";
import { geminiContents, startGeminiTextStream, geminiFailure } from "@/lib/gemini.server";

export const Route = createFileRoute("/api/cowriter")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(API_LIMITS["/api/cowriter"].timeout)]);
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

        const { system, contents } = geminiContents(buildCowriterMessages(body));
        let chunks: AsyncGenerator<string>;
        try {
          chunks = await startGeminiTextStream({ task: "COWRITER", system, contents, signal, maxTokens: 8192 });
        } catch (error) {
          const failure = geminiFailure(error, signal);
          console.warn("[cowriter] gemini rejected", failure.code);
          return Response.json({ error: failure.message, code: failure.code }, { status: failure.httpStatus });
        }
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const emit = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            try {
              for await (const delta of chunks) emit({ choices: [{ delta: { content: delta } }] });
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            } catch (error) {
              const failure = geminiFailure(error, signal);
              try { emit({ error: failure.message, code: failure.code }); } catch { /* Visitor disconnected. */ }
              console.warn("[cowriter] gemini incomplete", failure.code);
            } finally { try { controller.close(); } catch { /* Visitor disconnected. */ } }
          },
          cancel() { void chunks.return(undefined); },
        });

        return new Response(stream, {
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
