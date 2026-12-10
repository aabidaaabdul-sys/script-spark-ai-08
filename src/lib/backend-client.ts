import { supabase as generatedClient, isSupabaseConfigured } from "@/integrations/supabase/client";

export {
  hydratePublicSupabaseConfig,
  isSupabaseConfigured,
  getSupabaseConfigIssue,
} from "@/integrations/supabase/client";

/** Never let application callers reach the generated no-op fallback. */
export function requireConfiguredBackend(configured: boolean): void {
  if (!configured)
    throw new Error(
      "Authentication configuration is unavailable or conflicts with the configured backend. Local drafts remain available.",
    );
}

export const supabase: typeof generatedClient = new Proxy(generatedClient, {
  get(target, property, receiver) {
    requireConfiguredBackend(isSupabaseConfigured());
    return Reflect.get(target, property, receiver);
  },
});
