import { createStart, createMiddleware } from "@tanstack/react-start";
import { API_LIMITS, RequestValidationError } from "@/lib/request-security";
import { checkGenerationAccess } from "@/lib/api-security.server";
import { secureHtmlScripts } from "@/lib/html-script-security";
import { reportServerError } from "@/lib/server-error-diagnostics";
import {
  getServerEnv,
  getValidatedServerSupabasePublishableKey,
  getValidatedServerSupabaseUrl,
} from "@/lib/server-env";

let loggedRuntimeWarning = false;

function warnIncompleteRuntimeConfigOnce() {
  if (loggedRuntimeWarning) return;
  loggedRuntimeWarning = true;
  const missing: string[] = [];
  if (!getValidatedServerSupabaseUrl()) missing.push("SUPABASE_URL");
  if (!getValidatedServerSupabasePublishableKey()) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (!import.meta.env.DEV && !getServerEnv("SUPABASE_SERVICE_ROLE_KEY")) {
    missing.push("SUPABASE_SERVICE_ROLE_KEY");
  }
  if (missing.length > 0) {
    console.warn(`[ScriptCraft runtime] Incomplete Supabase server env (${missing.join(", ")}).`);
  }
}

const securityMiddleware = createMiddleware().server(async ({ request, pathname, next }) => {
  try {
  warnIncompleteRuntimeConfigOnce();
  const started = Date.now();
  const requestId = crypto.randomUUID();
  let response: Response;
  if (Object.hasOwn(API_LIMITS, pathname)) {
    const rejected = await checkGenerationAccess(request, pathname as keyof typeof API_LIMITS);
    if (rejected) response = rejected;
    else {
      try { response = (await next()).response; }
      catch (err) { response = Response.json({ error: err instanceof RequestValidationError ? err.message : "Request failed. Please retry." }, { status: err instanceof RequestValidationError ? err.status : 500 }); }
    }
    // Do not log scripts, query strings, tokens, IPs, provider bodies or exception objects.
    console.info(JSON.stringify({ requestId, endpoint: pathname, status: response.status, ms: Date.now() - started }));
  } else response = (await next()).response;
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");
  if (new URL(request.url).protocol === "https:") headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("X-Request-Id", requestId);
  if (pathname.startsWith("/api/") || pathname === "/projects" || pathname === "/auth" || pathname.includes("oauth") || pathname === "/mcp") headers.set("Cache-Control", "no-store");
  let body: BodyInit | null = response.body;
  if (headers.get("content-type")?.includes("text/html")) {
    const { html, hashes } = await secureHtmlScripts(await response.text());
    const cloudUrl = getValidatedServerSupabaseUrl();
    let cloudOrigin = "";
    if (cloudUrl) {
      try {
        cloudOrigin = new URL(cloudUrl).origin;
      } catch {
        cloudOrigin = "";
      }
    }
    const websocketOrigin = cloudOrigin.replace(/^https:/, "wss:");
    const csp = [
      "default-src 'self'",
      `script-src 'self' ${hashes.join(" ")}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: data:",
      `connect-src 'self' ${cloudOrigin} ${websocketOrigin}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com",
      "frame-src 'self'",
    ].join("; ");
    // Development HMR injects inline/eval code; production blocks it. Existing React
    // controls require style attributes, hence the documented style-only exception.
    headers.set(import.meta.env.DEV ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", csp);
    headers.delete("content-length");
    body = html;
  }
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    reportServerError(error, "request_dispatch", crypto.randomUUID());
    throw error;
  }
});

export const startInstance = createStart(() => ({ requestMiddleware: [securityMiddleware] }));