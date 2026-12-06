import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { readBoundedJson, API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { splitScript, LanguageUncertainError } from "@/lib/multilingual-screenplay";
import { generateScreenplayPart, generationErrorMessage } from "@/lib/multilingual-generation.server";
import type { ScriptLanguage } from "@/lib/script-language";

const Body = z.object({
  script: z.string().min(1).max(2_000_000).refine((text) => text.trim().length > 0),
  mode: z.enum(["standard", "thriller", "drama", "documentary", "shortfilm", "trailer", "hinglish", "hindi", "urdu", "english_meaning"]).default("standard"),
  output: z.enum(["paired", "screenplay", "meaning"]).default("screenplay"),
  inputLanguage: z.string().trim().min(2).max(80).default("auto"),
}).strict();

export const Route = createFileRoute("/api/convert")({
  server: { handlers: { POST: async ({ request }) => {
    let parsed: z.infer<typeof Body>;
    try { parsed = Body.parse(await readBoundedJson(request, API_LIMITS["/api/convert"].bytes)); }
    catch (error) {
      if (error instanceof RequestValidationError) throw error;
      return Response.json({ error: "Provide a non-empty script and a valid input language (maximum 2,000,000 characters)." }, { status: 400 });
    }
    const legacy: Record<string, string> = { hinglish: "Hinglish", hindi: "Hindi", urdu: "Urdu", english_meaning: "English" };
    const target = legacy[parsed.mode];
    const output = target ? "meaning" : parsed.output;
    const initialLanguage = target ?? parsed.inputLanguage;
    const chunks = splitScript(parsed.script);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const emit = (event: unknown) => {
          if (closed) return;
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); }
          catch { closed = true; }
        };
        try {
          let language: ScriptLanguage | undefined;
          let screenplay = "";
          let meaning = "";
          let context = "";
          for (let part = 0; part < chunks.length; part++) {
            if (request.signal.aborted || closed) throw new Error("Generation cancelled");
            const source = chunks[part];
            if (!source) continue;
            emit({ type: "progress", part: part + 1, total: chunks.length });
            let sentScreenplay = "";
            let sentMeaning = "";
            const result = await generateScreenplayPart({
              source, mode: target ? "standard" : parsed.mode, output,
              language: language?.originalLanguage ?? initialLanguage, context, part, total: chunks.length,
              signal: request.signal,
              onProgress: (progress) => {
                if (output !== "paired") return;
                const screenplayDelta = progress.screenplay?.startsWith(sentScreenplay) ? progress.screenplay.slice(sentScreenplay.length) : "";
                const meaningDelta = progress.meaning?.startsWith(sentMeaning) ? progress.meaning.slice(sentMeaning.length) : "";
                if (progress.screenplay?.startsWith(sentScreenplay)) sentScreenplay = progress.screenplay;
                if (progress.meaning?.startsWith(sentMeaning)) sentMeaning = progress.meaning;
                if (screenplayDelta || meaningDelta) emit({ type: "delta", language: progress.language,
                  screenplay: screenplayDelta, meaning: meaningDelta,
                });
              },
            });
            language ??= result.language;
            emit({ type: "language", language });
            if (output === "paired") {
              screenplay += result.screenplay + (part < chunks.length - 1 ? "\n\n" : "");
              meaning += result.meaning + (part < chunks.length - 1 ? "\n\n" : "");
              emit({ type: "preview", language, screenplay, meaning });
            } else {
              const text = output === "meaning" ? result.meaning : result.screenplay;
              emit({ choices: [{ delta: { content: (part > 0 ? "\n\n" : "") + text } }] });
            }
            context = JSON.stringify({ language, characters: result.characters, previousScreenplayTail: result.screenplay.slice(-1400), previousMeaningTail: result.meaning.slice(-600) });
            if (result.warning) emit({ type: "warning", message: result.warning });
          }
          if (output === "paired") emit({ type: "result", language, screenplay, meaning });
          if (!closed) controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch (error) {
          if (error instanceof LanguageUncertainError) emit({ error: error.message, code: "language_uncertain", language: error.language });
          else emit({ error: generationErrorMessage(error) });
          // Log only categories, never script text, provider payloads, prompts or keys.
          console.warn("[convert] generation incomplete", error instanceof Error ? error.name : "unknown");
        } finally { if (!closed) { try { controller.close(); } catch { /* Client closed */ } } }
      },
    });
    return new Response(stream, { headers: {
      "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform",
      "X-Chunks": String(chunks.length),
    } });
  } } },
});
