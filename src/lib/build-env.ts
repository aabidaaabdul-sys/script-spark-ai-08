import { assertValidSupabaseTarget, findForbiddenClientSecretEnv, findSupabaseConfigViolation } from "./supabase-env";

const groups = [
  ["VITE_SUPABASE_PROJECT_ID", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_ANON_KEY"],
  ["SUPABASE_PROJECT_ID", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"],
] as const;

/** Discard an entire legacy credential group only inside a managed sandbox. */
export function isolateBuildBackendEnv(env: Record<string, string | undefined>, sandbox: boolean): Record<string, string | undefined> {
  const secretError = findForbiddenClientSecretEnv(env);
  if (secretError) throw new Error(secretError);
  const result = { ...env };
  for (const group of groups) {
    const entries = [
      { name: group[0], value: env[group[0]], kind: "projectId" as const },
      { name: group[1], value: env[group[1]], kind: "url" as const },
    ];
    const violation = findSupabaseConfigViolation(entries);
    if (sandbox && violation?.blockedLegacy) {
      for (const key of group) delete result[key];
    } else {
      assertValidSupabaseTarget(entries);
    }
  }
  return result;
}