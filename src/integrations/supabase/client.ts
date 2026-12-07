import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { safeBrowserStorage } from "./previewAuthStorage";
import { resolvePublicSupabaseConfig, type ResolvedPublicSupabaseConfig } from "@/lib/supabase-env";

let hydratedPublicConfig: { url?: string; key?: string } = {};
let warnedIncomplete = false;
let warnedBlocked = false;

export function hydratePublicSupabaseConfig(config: {
  url?: string;
  key?: string;
}) {
  const nextUrl = config.url?.trim();
  const nextKey = config.key?.trim();
  const changed =
    (nextUrl && nextUrl !== hydratedPublicConfig.url) ||
    (nextKey && nextKey !== hydratedPublicConfig.key);
  if (nextUrl || nextKey) {
    hydratedPublicConfig = {
      url: nextUrl || hydratedPublicConfig.url,
      key: nextKey || hydratedPublicConfig.key,
    };
  }
  if (changed) {
    _supabase = undefined;
  }
}

function readDomHydratedSupabaseConfig(): { url?: string; key?: string } {
  if (typeof document === "undefined") return {};
  try {
    const el = document.getElementById("scriptforge-public-config");
    if (!el?.textContent) return {};
    const parsed = JSON.parse(el.textContent) as { url?: unknown; key?: unknown };
    return {
      url: typeof parsed.url === "string" ? parsed.url : undefined,
      key: typeof parsed.key === "string" ? parsed.key : undefined,
    };
  } catch {
    return {};
  }
}

function readSupabaseConfig(): ResolvedPublicSupabaseConfig {
  const runtimeEnv = (
    globalThis as { __env__?: Record<string, unknown> }
  ).__env__;
  const domConfig = readDomHydratedSupabaseConfig();
  const serverUrl =
    (typeof process !== "undefined" ? process.env.SUPABASE_URL : undefined) ||
    (typeof runtimeEnv?.SUPABASE_URL === "string"
      ? runtimeEnv.SUPABASE_URL
      : undefined);
  const serverProjectId =
    (typeof process !== "undefined" ? process.env.SUPABASE_PROJECT_ID : undefined) ||
    (typeof runtimeEnv?.SUPABASE_PROJECT_ID === "string"
      ? runtimeEnv.SUPABASE_PROJECT_ID
      : undefined);
  const serverKey =
    (typeof process !== "undefined"
      ? process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY
      : undefined) ||
    (typeof runtimeEnv?.SUPABASE_PUBLISHABLE_KEY === "string"
      ? runtimeEnv.SUPABASE_PUBLISHABLE_KEY
      : undefined) ||
    (typeof runtimeEnv?.SUPABASE_ANON_KEY === "string"
      ? runtimeEnv.SUPABASE_ANON_KEY
      : undefined);

  return resolvePublicSupabaseConfig({
    buildUrl: import.meta.env.VITE_SUPABASE_URL,
    buildProjectId: import.meta.env.VITE_SUPABASE_PROJECT_ID,
    buildKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
    hydratedUrl: hydratedPublicConfig.url ?? domConfig.url,
    hydratedKey: hydratedPublicConfig.key ?? domConfig.key,
    runtimeUrl: serverUrl,
    runtimeProjectId: serverProjectId,
    runtimeKey: serverKey,
  });
}

export function getSupabaseConfigIssue(): string | null {
  const resolved = readSupabaseConfig();
  return resolved.configured ? null : resolved.issue;
}

export function isSupabaseConfigured(): boolean {
  return readSupabaseConfig().configured;
}

function createNoopQueryBuilder(message = "Supabase is not configured.") {
  const result = { data: null, error: { message } };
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

function createStubSupabaseClient(message = "Supabase is not configured.") {
  const notConfigured = { message };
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
    from: () => createNoopQueryBuilder(message),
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
  const resolved = readSupabaseConfig();

  if (!resolved.configured || !resolved.url || !resolved.key) {
    if (resolved.blockedLegacy && !warnedBlocked) {
      warnedBlocked = true;
      console.error(`[ScriptCraft env] ${resolved.issue}`);
    } else if (!resolved.blockedLegacy && !warnedIncomplete) {
      warnedIncomplete = true;
      console.warn(`[ScriptCraft env] ${resolved.issue}`);
    }
    return createStubSupabaseClient(resolved.issue ?? undefined);
  }

  return createClient<Database>(resolved.url, resolved.key, {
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
