import { readBoundedJson, API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { INSPECT_IMAGE_RE, MAX_INSPECT_IMAGE_CHARS, type InspectErrorCode } from "@/lib/storyboard-inspection";
import { getOpenAIApiKey, getOpenAIModel, isOpenAIReasoningModel } from "@/lib/openai.server";

/**
 * Visual QA: a vision-capable model compares a generated frame against the
 * structured scene requirements. Returns categorical checks (no invented
 * numeric scores) plus a targeted correction instruction when fixable.
 */
const Body = z.object({
  image: z
    .string()
    .min(1, "No image was provided for inspection.")
    .max(MAX_INSPECT_IMAGE_CHARS, "Scene image exceeds the maximum inspection size (~9 MB).")
    .regex(INSPECT_IMAGE_RE, "Scene image must be a valid PNG, JPEG, or WebP data URL."),
  scene: z.object({
    heading: z.string().max(200).default(""),
    description: z.string().max(1000).default(""),
    keyMoment: z.string().max(500).default(""),
    timeOfDay: z.string().max(60).default(""),
    location: z.string().max(400).default(""),
    characters: z.array(z.string().max(500)).max(12).default([]),
    objects: z.string().max(400).default(""),
    cameraShot: z.string().max(80).default(""),
    lighting: z.string().max(200).default(""),
    style: z.string().max(300).default(""),
  }).strict(),
}).strict();

const CHECKS = [
  "Character count", "Character identity & clothing", "Character positions", "Objects & props",
  "Location & environment", "Time of day & lighting", "Composition & camera shot", "Anatomy & faces",
  "Artifacts & unintended text", "Perspective", "Contradictions with screenplay",
];

const SYSTEM = `You are a strict storyboard quality inspector. Look at the image and compare it to the scene requirements.
Return ONLY a json object: {"checks":[{"name":string,"result":"pass"|"issue"|"unclear","note":string}],"issues":[string],"fixType":"none"|"edit"|"regenerate","correction":string}
- Include exactly these checks in order: ${CHECKS.join(", ")}.
- "issue" only for a clear, meaningful defect a director would reject (wrong number of people, wrong gender/clothing, missing key prop, day instead of night, extra limbs/fingers, garbled face, visible text/watermark, wrong location). Minor stylistic differences are "pass". Use "unclear" when you cannot judge.
- "fixType": "edit" for a localized defect fixable by editing this image; "regenerate" when the whole composition is wrong; "none" if no issues.
- "correction": one concise imperative instruction describing exactly what to change (e.g. "Remove the third person on the left; make the lamp off; keep everything else identical"). "" if none.
- notes <= 20 words each. Never invent details not in the requirements.`;

const json = (o: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders },
  });

const errJson = (
  status: number,
  code: InspectErrorCode,
  error: string,
  opts?: { retryable?: boolean; details?: string[]; retryAfter?: number },
) =>
  json(
    {
      error,
      code,
      retryable: opts?.retryable ?? false,
      ...(opts?.details?.length ? { details: opts.details } : {}),
      ...(opts?.retryAfter ? { retryAfter: opts.retryAfter } : {}),
    },
    status,
    opts?.retryAfter ? { "Retry-After": String(opts.retryAfter) } : undefined,
  );

function parseUpstreamError(raw: string): { message: string; type: string } {
  try {
    const j = JSON.parse(raw);
    const message = typeof j?.error?.message === "string" ? j.error.message : typeof j?.message === "string" ? j.message : "";
    const type = typeof j?.error?.type === "string" ? j.error.type : typeof j?.type === "string" ? j.type : "";
    return { message: message.slice(0, 300), type };
  } catch {
    return { message: "", type: "" };
  }
}

class InspectStreamError extends Error {
  constructor(
    message: string,
    public code: "access_denied" | "invalid_response" | "upstream",
    public status: number,
  ) {
    super(message);
  }
}

async function readStream(r: Response): Promise<string> {
  if (!r.body) throw new InspectStreamError("Inspection stream ended unexpectedly.", "invalid_response", 502);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "", text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of frame.split("\n")) {
        if (!line.startsWith("data:")) continue;
        const d = line.slice(5).trim();
        if (!d || d === "[DONE]") continue;
        let ev: any;
        try { ev = JSON.parse(d); } catch { continue; }
        if (ev.type === "response.output_text.delta") text += ev.delta ?? "";
        if (ev.type === "response.refusal.delta" || ev.type === "response.refusal.done") {
          throw new InspectStreamError("The inspection service refused to analyze this image.", "access_denied", 403);
        }
        if (ev.type === "response.incomplete") {
          const reason = ev.response?.incomplete_details?.reason;
          if (reason === "content_filter") {
            throw new InspectStreamError("The inspection service refused to analyze this image.", "access_denied", 403);
          }
          throw new InspectStreamError("Inspection stopped before finishing the analysis.", "invalid_response", 502);
        }
        if (ev.type === "error" || ev.type === "response.failed")
          throw new InspectStreamError("Inspection failed. Please retry.", "upstream", 502);
      }
    }
  }
  return text;
}

export const Route = createFileRoute("/api/sb-inspect")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(API_LIMITS["/api/sb-inspect"].timeout)]);
        const key = getOpenAIApiKey();
        if (!key) return errJson(500, "config_error", "Inspection service is not configured.");
        const model = getOpenAIModel("OPENAI_INSPECT_MODEL", "gpt-4o-mini");
        let rawBody: unknown;
        try { rawBody = await readBoundedJson(request, API_LIMITS["/api/sb-inspect"].bytes); }
        catch (error) { if (error instanceof RequestValidationError) throw error; return errJson(400, "validation", "Invalid JSON in inspection request.", { details: ["Request body must be valid JSON."] }); }
        let body: z.infer<typeof Body>;
        const parsedBody = Body.safeParse(rawBody);
        if (!parsedBody.success) {
          const details = parsedBody.error.issues.slice(0, 5).map((issue) => {
            const path = issue.path.join(".");
            return path && !issue.message.toLowerCase().includes("image") ? `${path}: ${issue.message}` : issue.message;
          });
          return errJson(400, "validation", details[0] || "Invalid inspection request.", { details });
        }
        body = parsedBody.data;
        const sc = body.scene;
        const hasContext = [sc.heading, sc.description, sc.keyMoment, sc.location].some((v) => v.trim().length > 0);
        if (!hasContext) {
          return errJson(400, "validation", "Scene context is required for inspection.", {
            details: ["Provide a scene heading, description, location, or key moment to inspect against."],
          });
        }
        const req = [
          `Heading: ${sc.heading}`, `What happens: ${sc.description}`, `Key moment: ${sc.keyMoment}`,
          `Time of day: ${sc.timeOfDay || "unspecified"}`, `Location: ${sc.location}`,
          `Characters that must be visible (${sc.characters.length}): ${sc.characters.join(" | ") || "none"}`,
          `Important objects: ${sc.objects || "none"}`, `Camera: ${sc.cameraShot}`, `Lighting: ${sc.lighting}`, `Style: ${sc.style}`,
        ].join("\n");
        const payload: Record<string, unknown> = {
          model,
          store: false,
          stream: true,
          instructions: SYSTEM,
          text: { format: { type: "json_object" } },
          input: [{ role: "user", content: [
            { type: "input_text", text: `Scene requirements:\n${req}\n\nInspect the image and return json.` },
            { type: "input_image", image_url: body.image },
          ] }],
        };
        if (isOpenAIReasoningModel(model)) {
          payload["reasoning"] = { effort: "low" };
        }
        let r: Response;
        try {
          r = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            signal,
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        } catch {
          if (signal.aborted) return new Response(null, { status: 499 });
          return errJson(502, "network", "Could not reach the inspection service.", { retryable: true });
        }
        if (!r.ok) {
          const t = await r.text().catch(() => "");
          console.warn("[sb-inspect] upstream rejected", r.status);
          parseUpstreamError(t);
          if (r.status === 400) return errJson(400, "validation", "The inspection request was rejected.");
          if (r.status === 401) return errJson(401, "config_error", "Inspection service authentication failed. Check server configuration.");
          if (r.status === 402) return errJson(402, "credits_exhausted", "Credits are used up. Check billing settings to continue.");
          if (r.status === 403) return errJson(403, "access_denied", "The inspection service denied this request.");
          if (r.status === 404) return errJson(404, "model_unavailable", "The scene inspection model is currently unavailable.");
          if (r.status === 429) {
            const ra = Number(r.headers.get("Retry-After"));
            return errJson(429, "rate_limited", "Too many inspection requests. Please wait a moment.", {
              retryable: true,
              retryAfter: Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : undefined,
            });
          }
          return errJson(502, "upstream", `Image inspection failed (${r.status}).`, { retryable: true });
        }
        let parsed: any;
        try {
          const rawText = (await readStream(r)).trim();
          if (!rawText) throw new InspectStreamError("Inspection returned an empty response.", "invalid_response", 502);
          parsed = JSON.parse(rawText);
        }
        catch (e) {
          if (signal.aborted) return new Response(null, { status: 499 });
          if (e instanceof InspectStreamError) {
            return errJson(e.status, e.code, e.message, { retryable: e.code !== "access_denied" });
          }
          console.warn("[sb-inspect] invalid response");
          return errJson(502, "invalid_response", "Inspection returned unreadable data. Retry inspection.", { retryable: true });
        }
        const s = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
        const checks = (Array.isArray(parsed.checks) ? parsed.checks : []).slice(0, 14).map((c: any) => ({
          name: s(c?.name, 60), result: ["pass", "issue", "unclear"].includes(c?.result) ? c.result : "unclear", note: s(c?.note, 200),
        })).filter((c: any) => c.name.length > 0);
        if (checks.length === 0) {
          return errJson(502, "invalid_response", "Inspection returned an incomplete report with no quality checks.", { retryable: true });
        }
        const issues = (Array.isArray(parsed.issues) ? parsed.issues : []).map((x: unknown) => s(x, 200)).filter(Boolean).slice(0, 10);
        const hasIssue = issues.length > 0 || checks.some((c: any) => c.result === "issue");
        const fixType = hasIssue ? (parsed.fixType === "regenerate" ? "regenerate" : "edit") : "none";
        return json({
          status: hasIssue ? "needs_fix" : "approved",
          checks, issues, fixType,
          correction: hasIssue ? s(parsed.correction, 600) : "",
          model, at: Date.now(),
        });
      },
    },
  },
});
