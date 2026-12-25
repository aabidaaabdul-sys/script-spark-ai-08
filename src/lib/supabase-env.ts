/**
 * Shared Supabase public environment validation and resolution.
 * Ensures ScriptCraft strictly targets `gxmpbmxddvdxjwtdfrxv` and never falls back
 * to the retired legacy project (`qtynrzsmfauvxxnqfmgg`).
 */

import { publicBackendConfig } from "./public-backend-config";
export const TARGET_SUPABASE_PROJECT_ID = publicBackendConfig.projectId;
export const TARGET_SUPABASE_URL = publicBackendConfig.url;
export const FORBIDDEN_SUPABASE_PROJECT_IDS = ["qtynrzsmfauvxxnqfmgg"] as const;

export type PublicSupabaseSources = {
  buildUrl?: string;
  buildProjectId?: string;
  buildKey?: string;
  hydratedUrl?: string;
  hydratedKey?: string;
  runtimeUrl?: string;
  runtimeProjectId?: string;
  runtimeKey?: string;
};

export type ResolvedPublicSupabaseConfig = {
  url?: string;
  projectId?: string;
  key?: string;
  configured: boolean;
  blockedLegacy: boolean;
  issue: string | null;
  missingFields: string[];
  source: "build" | "runtime" | "mixed" | "none";
};

function clean(value?: string | null): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || /^<[^>]+>$/.test(trimmed)) return undefined;
  return trimmed;
}

export function extractSupabaseProjectRef(value?: string): string | undefined {
  const trimmed = clean(value);
  if (!trimmed) return undefined;
  if (/^[a-z0-9]{15,32}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith(".supabase.co")) {
      const prefix = host.slice(0, -".supabase.co".length);
      return prefix || undefined;
    }
  } catch {
    // Check substring match below for malformed URLs containing a supabase domain
  }
  const match = trimmed.toLowerCase().match(/([a-z0-9]{15,32})\.supabase\.co/);
  return match?.[1];
}

export function findSupabaseConfigViolation(
  entries: ReadonlyArray<{
    name: string;
    value?: string;
    kind: "url" | "projectId" | "text";
    source?: string;
  }>,
): { blockedLegacy: boolean; message: string } | null {
  for (const entry of entries) {
    const trimmed = clean(entry.value);
    if (!trimmed) continue;
    const sourceSuffix = entry.source ? ` (source: ${entry.source})` : "";
    const lower = trimmed.toLowerCase();
    for (const forbidden of FORBIDDEN_SUPABASE_PROJECT_IDS) {
      if (lower.includes(forbidden)) {
        return {
          blockedLegacy: true,
          message: `Blocked retired Supabase project "${forbidden}" in ${entry.name}${sourceSuffix}. Configure target project "${TARGET_SUPABASE_PROJECT_ID}" (${TARGET_SUPABASE_URL}) instead.`,
        };
      }
    }
    if (entry.kind === "projectId") {
      if (lower !== TARGET_SUPABASE_PROJECT_ID) {
        return {
          blockedLegacy: false,
          message: `Invalid Supabase project ID "${trimmed}" in ${entry.name}${sourceSuffix}. Expected "${TARGET_SUPABASE_PROJECT_ID}".`,
        };
      }
    } else if (entry.kind === "url") {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        return {
          blockedLegacy: false,
          message: `Invalid Supabase URL format in ${entry.name}${sourceSuffix}. Expected "${TARGET_SUPABASE_URL}".`,
        };
      }
      if (parsed.protocol !== "https:") {
        return {
          blockedLegacy: false,
          message: `Supabase URL in ${entry.name}${sourceSuffix} must use HTTPS (${TARGET_SUPABASE_URL}).`,
        };
      }
      const ref = extractSupabaseProjectRef(trimmed);
      if (ref && ref !== TARGET_SUPABASE_PROJECT_ID) {
        return {
          blockedLegacy: false,
          message: `Unexpected Supabase project "${ref}" in ${entry.name}${sourceSuffix}. Expected "${TARGET_SUPABASE_PROJECT_ID}".`,
        };
      }
      if (parsed.origin !== new URL(TARGET_SUPABASE_URL).origin || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
        return { blockedLegacy: false, message: `Invalid Supabase URL in ${entry.name}${sourceSuffix}. Use only the configured backend origin.` };
      }
    }
  }
  return null;
}

const FORBIDDEN_VITE_KEY_NAME_RE =
  /(SERVICE_ROLE|PRIVATE|SECRET|PASSWORD|DB_URL|DATABASE_URL|GEMINI_API_KEY|ELEVENLABS_API_KEY|LOVABLE_API_KEY)/i;
const FORBIDDEN_VITE_VALUE_RE =
  /^(?:sb_secret_|postgres(?:ql)?:\/\/|sk-proj-|sk-ant-|sk_live_)/i;

export function findForbiddenClientSecretEnv(
  env: Record<string, string | undefined>,
  sourceResolver?: (key: string) => string | undefined,
): string | null {
  for (const [key, raw] of Object.entries(env)) {
    if (!key.startsWith("VITE_")) continue;
    const value = clean(raw);
    if (!value) continue;
    const source = sourceResolver?.(key);
    const sourceSuffix = source ? ` (source: ${source})` : "";
    if (FORBIDDEN_VITE_KEY_NAME_RE.test(key)) {
      return `Forbidden private credential variable "${key}"${sourceSuffix}. Never expose service-role keys, database passwords, or private API keys via VITE_* variables.`;
    }
    if (FORBIDDEN_VITE_VALUE_RE.test(value)) {
      return `Forbidden private credential format detected in "${key}"${sourceSuffix}. Only public publishable keys may be exposed via VITE_* variables.`;
    }
  }
  return null;
}

export function assertValidSupabaseTarget(
  entries: ReadonlyArray<{
    name: string;
    value?: string;
    kind: "url" | "projectId" | "text";
    source?: string;
  }>,
): void {
  const violation = findSupabaseConfigViolation(entries);
  if (violation) {
    throw new Error(violation.message);
  }
}

export function resolvePublicSupabaseConfig(
  sources: PublicSupabaseSources,
): ResolvedPublicSupabaseConfig {
  // Preview tooling may inject generated values independently of Vite's envDir.
  // Quarantine known legacy groups in development; never accept or use them.
  // Non-sandbox builds still reject them in the build guard before execution.
  sources = quarantinePreviewSources(sources, import.meta.env?.DEV === true);
  const buildUrl = clean(sources.buildUrl);
  const buildProjectId = clean(sources.buildProjectId);
  const buildKey = clean(sources.buildKey);
  const hydratedUrl = clean(sources.hydratedUrl);
  const hydratedKey = clean(sources.hydratedKey);
  const runtimeUrl = clean(sources.runtimeUrl);
  const runtimeProjectId = clean(sources.runtimeProjectId);
  const runtimeKey = clean(sources.runtimeKey);

  const violation = findSupabaseConfigViolation([
    { name: "VITE_SUPABASE_URL", value: buildUrl, kind: "url" },
    { name: "VITE_SUPABASE_PROJECT_ID", value: buildProjectId, kind: "projectId" },
    { name: "hydrated Supabase URL", value: hydratedUrl, kind: "url" },
    { name: "SUPABASE_URL", value: runtimeUrl, kind: "url" },
    { name: "SUPABASE_PROJECT_ID", value: runtimeProjectId, kind: "projectId" },
  ]);

  if (violation) {
    return {
      configured: false,
      blockedLegacy: violation.blockedLegacy,
      issue: violation.message,
      missingFields: [],
      source: "none",
    };
  }

  const url = buildUrl ?? hydratedUrl ?? runtimeUrl ?? publicBackendConfig.url;
  const key = buildKey ?? hydratedKey ?? runtimeKey ?? publicBackendConfig.publishableKey;
  const projectId =
    buildProjectId ??
    runtimeProjectId ??
    extractSupabaseProjectRef(url);

  const missingFields: string[] = [];
  if (!projectId) missingFields.push("VITE_SUPABASE_PROJECT_ID");
  if (!url) missingFields.push("VITE_SUPABASE_URL");
  if (!key) missingFields.push("VITE_SUPABASE_PUBLISHABLE_KEY");

  const configured = Boolean(url && key);
  const hasBuild = Boolean(buildUrl || buildKey);
  const hasFallback = Boolean(
    (!buildUrl && (hydratedUrl || runtimeUrl)) ||
      (!buildKey && (hydratedKey || runtimeKey)),
  );
  const source: ResolvedPublicSupabaseConfig["source"] = !configured
    ? "none"
    : hasBuild && hasFallback
      ? "mixed"
      : hasBuild
        ? "build"
        : "runtime";

  return {
    url,
    projectId,
    key,
    configured,
    blockedLegacy: false,
    issue: configured
      ? null
      : `Incomplete Supabase public configuration (missing: ${missingFields.join(", ")}).`,
    missingFields,
    source,
  };
}

export function quarantinePreviewSources(sources: PublicSupabaseSources, preview: boolean): PublicSupabaseSources {
  if (!preview) return sources;
  const result = { ...sources };
  const groups = [
    ["buildProjectId", "buildUrl", "buildKey"],
    ["runtimeProjectId", "runtimeUrl", "runtimeKey"],
    ["hydratedUrl", "hydratedKey"],
  ] as const;
  for (const group of groups) {
    const legacy = group.some((key) => {
      const value = result[key];
      return typeof value === "string" && FORBIDDEN_SUPABASE_PROJECT_IDS.some((ref) => value.includes(ref));
    });
    if (legacy) for (const key of group) delete result[key];
  }
  return result;
}
