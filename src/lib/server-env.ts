import {
  assertValidSupabaseTarget,
  extractSupabaseProjectRef,
  TARGET_SUPABASE_PROJECT_ID,
} from "./supabase-env";

/**
 * Read runtime environment variables across Node/Vite dev and Cloudflare Workers
 * (`process.env` with `nodejs_compat` plus Nitro's `globalThis.__env__` binding).
 */
export function getServerEnv(name: string): string | undefined {
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[name]?.trim() : undefined;
  if (fromProcess) return fromProcess;

  const runtimeEnv = (
    globalThis as { __env__?: Record<string, unknown> }
  ).__env__?.[name];
  if (typeof runtimeEnv === "string") {
    const trimmed = runtimeEnv.trim();
    if (trimmed) return trimmed;
  }

  return undefined;
}

export function getValidatedServerSupabaseUrl(): string | undefined {
  const runtimeUrl = getServerEnv("SUPABASE_URL");
  const viteUrl =
    (import.meta.env?.VITE_SUPABASE_URL as string | undefined) ??
    getServerEnv("VITE_SUPABASE_URL");
  assertValidSupabaseTarget([
    { name: "SUPABASE_URL", value: runtimeUrl, kind: "url" },
    { name: "VITE_SUPABASE_URL", value: viteUrl, kind: "url" },
  ]);
  return runtimeUrl ?? viteUrl?.trim();
}

export function getValidatedServerSupabasePublishableKey(): string | undefined {
  return (
    getServerEnv("SUPABASE_PUBLISHABLE_KEY") ??
    getServerEnv("SUPABASE_ANON_KEY") ??
    (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ??
    (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ??
    getServerEnv("VITE_SUPABASE_PUBLISHABLE_KEY") ??
    getServerEnv("VITE_SUPABASE_ANON_KEY")
  );
}

export function getValidatedServerSupabaseProjectRef(): string {
  const runtimeProjectId = getServerEnv("SUPABASE_PROJECT_ID");
  const viteProjectId =
    (import.meta.env?.VITE_SUPABASE_PROJECT_ID as string | undefined) ??
    getServerEnv("VITE_SUPABASE_PROJECT_ID");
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
