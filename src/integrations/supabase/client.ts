import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { safeBrowserStorage } from "./previewAuthStorage";

function readSupabaseEnv() {
  // Use import.meta.env for client-side (Vite build-time replacement)
  // Fall back to process.env for SSR (server-side rendering)
  const url =
    import.meta.env.VITE_SUPABASE_URL ||
    (typeof process !== "undefined" ? process.env.SUPABASE_URL : undefined);
  const key =
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
    (typeof process !== "undefined"
      ? process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY
      : undefined);
  return { url, key };
}

export function isSupabaseConfigured(): boolean {
  const { url, key } = readSupabaseEnv();
  return Boolean(url && key);
}

function createNoopQueryBuilder() {
  const result = { data: null, error: { message: "Supabase is not configured." } };
  const builder: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(builder, {
    get(_, prop) {
      if (prop === "then") {
        return (resolve: (val: typeof result) => void) => resolve(result);
      }
      return () => proxy;
    },
  });
  return proxy;
}

function createStubSupabaseClient() {
  console.warn("[ScriptForge] Supabase env vars not configured — running in local-only mode.");
  const notConfigured = { message: "Supabase is not configured." };
  return {
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signInWithOAuth: async () => ({ data: { provider: "google", url: null }, error: notConfigured }),
      signOut: async () => ({ error: null }),
      setSession: async () => ({ data: { session: null, user: null }, error: notConfigured }),
      getClaims: async () => ({ data: null, error: notConfigured }),
      updateUser: async () => ({ data: { user: null }, error: notConfigured }),
    },
    from: () => createNoopQueryBuilder(),
    rpc: async () => ({ data: null, error: notConfigured }),
    storage: {
      from: () => ({
        upload: async () => ({ data: null, error: notConfigured }),
        download: async () => ({ data: null, error: notConfigured }),
        createSignedUrl: async () => ({ data: null, error: notConfigured }),
        remove: async () => ({ data: null, error: notConfigured }),
      }),
    },
  } as unknown as ReturnType<typeof createClient<Database>>;
}

function createSupabaseClient() {
  const { url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY } = readSupabaseEnv();

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    return createStubSupabaseClient();
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: safeBrowserStorage(),
      flowType: "pkce",
      detectSessionInUrl: true,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

let _supabase: ReturnType<typeof createClient<Database>> | undefined;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createClient<Database>>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
