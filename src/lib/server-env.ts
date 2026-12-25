import {
  assertValidSupabaseTarget,
  extractSupabaseProjectRef,
  TARGET_SUPABASE_PROJECT_ID,
  quarantinePreviewSources,
} from "./supabase-env";
import { isolateBuildBackendEnv } from "./build-env";
import { publicBackendConfig } from "./public-backend-config";

/**
 * Read runtime environment variables across Node/Vite dev and Cloudflare Workers
 * (`process.env` with `nodejs_compat` plus Nitro's `globalThis.__env__` binding).
 */
export function getServerEnv(name: string): string | undefined {
  // The managed dev host re-injects its own backend bindings after Vite starts.
  // Never let those legacy credentials enter the replacement backend clients.
  if (import.meta.env?.DEV && typeof process !== "undefined" &&
      (process.env["LOVABLE_SANDBOX"] === "1" || Boolean(process.env["DEV_SERVER__PROJECT_PATH"])) &&
      /^(VITE_)?SUPABASE_/.test(name)) {
    const runtime = (globalThis as { __env__?: Record<string, unknown> }).__env__;
    const runtimeStrings: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(runtime ?? {})) {
      if (typeof value === "string") runtimeStrings[key] = value;
    }
    return isolateBuildBackendEnv(process.env, true)[name]?.trim() ||
      isolateBuildBackendEnv(runtimeStrings, true)[name]?.trim();
  }
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[name]?.trim() : undefined;
  if (fromProcess && !/^<[^>]+>$/.test(fromProcess)) return fromProcess;

  const runtimeEnv = (
    globalThis as { __env__?: Record<string, unknown> }
  ).__env__?.[name];
  if (typeof runtimeEnv === "string") {
    const trimmed = runtimeEnv.trim();
    if (trimmed && !/^<[^>]+>$/.test(trimmed)) return trimmed;
  }

  return undefined;
}

function publicBuildSources() {
  return quarantinePreviewSources({
    buildUrl: import.meta.env?.VITE_SUPABASE_URL ?? getServerEnv("VITE_SUPABASE_URL"),
    buildProjectId: import.meta.env?.VITE_SUPABASE_PROJECT_ID ?? getServerEnv("VITE_SUPABASE_PROJECT_ID"),
    buildKey: import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env?.VITE_SUPABASE_ANON_KEY ?? getServerEnv("VITE_SUPABASE_PUBLISHABLE_KEY") ?? getServerEnv("VITE_SUPABASE_ANON_KEY"),
  }, import.meta.env?.DEV === true);
}

export function getValidatedServerSupabaseUrl(): string | undefined {
  const runtimeUrl = getServerEnv("SUPABASE_URL");
  const viteUrl = publicBuildSources().buildUrl;
  assertValidSupabaseTarget([
    { name: "SUPABASE_URL", value: runtimeUrl, kind: "url" },
    { name: "VITE_SUPABASE_URL", value: viteUrl, kind: "url" },
  ]);
  return runtimeUrl ?? viteUrl?.trim() ?? publicBackendConfig.url;
}

export function getValidatedServerSupabasePublishableKey(): string | undefined {
  return (
    getServerEnv("SUPABASE_PUBLISHABLE_KEY") ??
    getServerEnv("SUPABASE_ANON_KEY") ??
    publicBuildSources().buildKey ?? publicBackendConfig.publishableKey
  );
}

export function getValidatedServerSupabaseProjectRef(): string {
  const runtimeProjectId = getServerEnv("SUPABASE_PROJECT_ID");
  const viteProjectId = publicBuildSources().buildProjectId;
  const url = getValidatedServerSupabaseUrl();
  assertValidSupabaseTarget([
    { name: "SUPABASE_PROJECT_ID", value: runtimeProjectId, kind: "projectId" },
    { name: "VITE_SUPABASE_PROJECT_ID", value: viteProjectId, kind: "projectId" },
  ]);
  return (
    viteProjectId?.trim() ||
    runtimeProjectId ||
    extractSupabaseProjectRef(url) ||
    TARGET_SUPABASE_PROJECT_ID
  );
}
