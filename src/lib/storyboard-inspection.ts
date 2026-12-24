/** Scene inspection state types, pre-flight validation, response checks, and error classification. */
import type { InspectCheck, InspectReport } from "./storyboard-types";

export const MAX_INSPECT_IMAGE_CHARS = 12_000_000;
export const INSPECT_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;

export type InspectErrorCode =
  | "validation"
  | "rate_limited"
  | "credits_exhausted"
  | "access_denied"
  | "config_error"
  | "model_unavailable"
  | "invalid_response"
  | "network"
  | "upstream"
  | "cancelled";

export type InspectFailure = {
  code: InspectErrorCode;
  title: string;
  message: string;
  recovery: string;
  retryable: boolean;
  status?: number;
  retryAfter?: number;
  details?: string[];
  at: number;
};

export type InspectState =
  | { status: "idle" }
  | { status: "loading"; label: string; startedAt: number }
  | { status: "validation_error"; failure: InspectFailure }
  | { status: "api_error"; failure: InspectFailure }
  | { status: "cancelled"; at: number };

export type InspectSceneInput = {
  heading: string;
  description: string;
  keyMoment: string;
  location: string;
};

export type InspectApiErrorPayload = {
  error?: string;
  code?: InspectErrorCode;
  retryable?: boolean;
  retryAfter?: number;
  details?: string[];
};

export function validateInspectionInput(args: {
  image?: string;
  scene: InspectSceneInput;
}): { ok: true } | { ok: false; failure: InspectFailure } {
  const details: string[] = [];
  const img = args.image?.trim() ?? "";

  if (!img) {
    details.push("No image is attached to this scene yet.");
  } else {
    if (!INSPECT_IMAGE_RE.test(img)) {
      details.push("The scene image must be a valid PNG, JPEG, or WebP image.");
    }
    if (img.length > MAX_INSPECT_IMAGE_CHARS) {
      details.push("The scene image is too large to inspect (maximum ~9 MB).");
    }
  }

  const hasContext = [
    args.scene.heading,
    args.scene.description,
    args.scene.keyMoment,
    args.scene.location,
  ].some((v) => v.trim().length > 0);

  if (!hasContext) {
    details.push("The scene has no heading, description, location, or key moment to check against.");
  }

  if (details.length === 0) return { ok: true };

  const missingImage = !img;
  return {
    ok: false,
    failure: {
      code: "validation",
      title: missingImage ? "Image required for inspection" : "Scene validation failed",
      message: details[0]!,
      recovery: missingImage
        ? "Generate or upload an image for this scene, then run inspection."
        : "Fix the scene details or replace the image with a smaller PNG, JPEG, or WebP, then try again.",
      retryable: false,
      details,
      at: Date.now(),
    },
  };
}

export function validateInspectReport(raw: unknown): { ok: true; report: InspectReport } | { ok: false; failure: InspectFailure } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, failure: invalidResponseFailure("The inspection service returned an empty or unexpected response.") };
  }
  const r = raw as Record<string, unknown>;
  const status = r["status"];
  const fixType = r["fixType"];
  const rawChecks = r["checks"];

  if (status !== "approved" && status !== "needs_fix" && status !== "unresolved") {
    return { ok: false, failure: invalidResponseFailure("The inspection report was missing a valid status.") };
  }
  if (!Array.isArray(rawChecks) || rawChecks.length === 0) {
    return { ok: false, failure: invalidResponseFailure("The inspection report contained no quality checks.") };
  }

  const checks: InspectCheck[] = rawChecks
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && typeof (c as Record<string, unknown>)["name"] === "string")
    .map((c) => {
      const res = c["result"];
      return {
        name: String(c["name"]).slice(0, 60),
        result: res === "pass" || res === "issue" || res === "unclear" ? res : "unclear",
        note: typeof c["note"] === "string" ? c["note"].slice(0, 200) : "",
      };
    });

  if (checks.length === 0) {
    return { ok: false, failure: invalidResponseFailure("The inspection report checks could not be read.") };
  }

  const issues = Array.isArray(r["issues"])
    ? r["issues"].filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 10)
    : [];

  return {
    ok: true,
    report: {
      status,
      checks,
      issues,
      correction: typeof r["correction"] === "string" ? r["correction"].slice(0, 600) : "",
      fixType: fixType === "edit" || fixType === "regenerate" ? fixType : "none",
      model: typeof r["model"] === "string" ? r["model"] : "",
      at: typeof r["at"] === "number" ? r["at"] : Date.now(),
    },
  };
}

function invalidResponseFailure(message: string): InspectFailure {
  return {
    code: "invalid_response",
    title: "Incomplete analysis response",
    message,
    recovery: "Retry inspection to request a fresh analysis of this scene.",
    retryable: true,
    status: 502,
    at: Date.now(),
  };
}

export function classifyInspectApiError(
  status: number,
  payload?: InspectApiErrorPayload,
  retryAfterHeader?: number,
): InspectFailure {
  const at = Date.now();
  const msg = payload?.error?.trim();
  const retryAfter = payload?.retryAfter ?? (retryAfterHeader && retryAfterHeader > 0 ? Math.ceil(retryAfterHeader) : undefined);
  const details = Array.isArray(payload?.details) ? payload.details.filter(Boolean) : undefined;

  if (status === 0 || payload?.code === "network") {
    return {
      code: "network",
      title: "Connection interrupted",
      message: msg || "Could not reach the inspection service. Check your internet connection.",
      recovery: "Verify your connection and retry inspection.",
      retryable: true,
      status: 0,
      at,
    };
  }

  if (status === 400 || payload?.code === "validation") {
    return {
      code: "validation",
      title: "Inspection request rejected",
      message: msg || "The scene or image did not pass validation.",
      recovery: "Check the validation details below, update the scene or image, and run inspection again.",
      retryable: false,
      status: 400,
      ...(details?.length ? { details } : {}),
      at,
    };
  }

  if (status === 401 || payload?.code === "config_error") {
    return {
      code: "config_error",
      title: "Service configuration error",
      message: msg || "The scene inspection service is not configured correctly.",
      recovery: "Check that the server API key is configured, then try again.",
      retryable: false,
      status,
      at,
    };
  }

  if (status === 402 || payload?.code === "credits_exhausted") {
    return {
      code: "credits_exhausted",
      title: "Provider quota or billing exhausted",
      message: msg || "Gemini quota or billing allowance is exhausted, so scene inspection could not run.",
      recovery: "The site owner needs to check Google AI Studio quota and billing, then retry inspection.",
      retryable: false,
      status: 402,
      at,
    };
  }

  if (status === 403 || payload?.code === "access_denied") {
    return {
      code: "access_denied",
      title: "Inspection request denied",
      message: msg || "The inspection service refused this request.",
      recovery: "Review your scene content or workspace settings before running a new inspection.",
      retryable: false,
      status: 403,
      at,
    };
  }

  if (status === 404 || payload?.code === "model_unavailable") {
    return {
      code: "model_unavailable",
      title: "Inspection model unavailable",
      message: msg || "The scene inspection model is currently unavailable.",
      recovery: "Try again later once the inspection service is available.",
      retryable: false,
      status: 404,
      at,
    };
  }

  if (status === 429 || payload?.code === "rate_limited") {
    return {
      code: "rate_limited",
      title: "Too many requests",
      message: msg || "The inspection service is temporarily rate limited.",
      recovery: retryAfter
        ? `Wait about ${retryAfter} second${retryAfter === 1 ? "" : "s"}, then retry inspection.`
        : "Wait a short moment, then retry inspection.",
      retryable: true,
      status: 429,
      ...(retryAfter ? { retryAfter } : {}),
      at,
    };
  }

  if (payload?.code === "invalid_response") {
    return invalidResponseFailure(msg || "The inspection service returned unreadable data.");
  }

  return {
    code: "upstream",
    title: "Inspection service error",
    message: msg || `The inspection service failed (status ${status}).`,
    recovery: "This is usually temporary. Retry inspection in a moment.",
    retryable: payload?.retryable ?? true,
    status,
    at,
  };
}