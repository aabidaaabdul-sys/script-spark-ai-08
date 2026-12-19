import { z } from "npm:zod@3";
import { corsHeaders, EDGE_LIMITS, enforceEdgeAccess, jsonResponse, readBoundedJson } from "../_shared/security.ts";
import { allowedLegacyNarratorVoice } from "../_shared/creative-boundary.ts";

const Body = z.object({
  script: z.string().min(1).max(60_000),
  narratorVoiceId: z.string().regex(/^[A-Za-z0-9]{10,64}$/).refine(allowedLegacyNarratorVoice, "Select an available narrator voice."),
  speed: z.number().min(0.7).max(1.2).default(1.0),
  stability: z.number().min(0).max(1).default(0.45),
  similarity: z.number().min(0).max(1).default(0.8),
  style: z.number().min(0).max(1).default(0.4),
  model: z.enum(["eleven_multilingual_v2", "eleven_turbo_v2_5"]).default("eleven_multilingual_v2"),
}).strict();

Deno.serve(async (request: Request) => {
  const rejected = await enforceEdgeAccess(request, "voice");
  if (rejected) return rejected;

  const apiKey = Deno.env.get("ELEVENLABS_API_KEY")?.trim();
  if (!apiKey) return jsonResponse(request, { error: "Voice studio is not configured." }, 500);

  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await readBoundedJson(request, EDGE_LIMITS.voice.bytes));
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 400;
    return jsonResponse(request, { error: (err as { message?: string })?.message ?? "Invalid voice request." }, status);
  }

  const speakable = body.script.trim().slice(0, 12_000);
  const upstream = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${body.narratorVoiceId}?output_format=mp3_44100_128`,
    {
      method: "POST",
      signal: request.signal,
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: speakable,
        model_id: body.model,
        voice_settings: {
          stability: body.stability,
          similarity_boost: body.similarity,
          style: body.style,
          speed: body.speed,
          use_speaker_boost: true,
        },
      }),
    },
  );

  if (!upstream.ok) {
    await upstream.text().catch(() => "");
    return jsonResponse(request, { error: `Voice service error (${upstream.status}).` }, 502);
  }

  const audio = await upstream.arrayBuffer();
  return new Response(audio, {
    status: 200,
    headers: {
      ...corsHeaders(request),
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-store",
    },
  });
});
