// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";
import { loadEnv, type ConfigEnv, type Plugin, type UserConfig } from "vite";
import {
  resolvePublicSupabaseConfig,
} from "./src/lib/supabase-env";
import { isolateBuildBackendEnv } from "./src/lib/build-env";
import { publicBackendConfig } from "./src/lib/public-backend-config";

const backendKeys = [
  "VITE_SUPABASE_PROJECT_ID", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_ANON_KEY",
  "SUPABASE_PROJECT_ID", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY",
] as const;

function managedPreview(): boolean {
  return (process.env["LOVABLE_SANDBOX"] === "1" || Boolean(process.env["DEV_SERVER__PROJECT_PATH"])) &&
    process.env["WORKERS_CI"] !== "1" && process.env["CF_PAGES"] !== "1" &&
    process.env["GITHUB_ACTIONS"] !== "true" && process.env["STRICT_SUPABASE_BUILD_ENV"] !== "1";
}

function stripPlaceholders(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const cleaned: Record<string, string | undefined> = { ...env };
  for (const key of backendKeys) {
    const val = cleaned[key]?.trim();
    if (!val || /^<[^>]+>$/.test(val)) {
      delete cleaned[key];
    }
  }
  return cleaned;
}

function safeIsolateSource(env: Record<string, string | undefined>, sandbox: boolean): { env: Record<string, string | undefined>; sanitized: boolean } {
  const cleaned = stripPlaceholders(env);
  try {
    return { env: isolateBuildBackendEnv(cleaned, sandbox), sanitized: false };
  } catch (err) {
    if (process.env["STRICT_SUPABASE_BUILD_ENV"] === "1") throw err;
    console.warn(`[ScriptCraft] Ignoring invalid Supabase env binding during Vite startup: ${err instanceof Error ? err.message : String(err)}`);
    const fallback = { ...cleaned };
    for (const key of backendKeys) delete fallback[key];
    return { env: fallback, sanitized: true };
  }
}

function prepareBackendEnv(mode: string) {
  const sandbox = managedPreview();
  // Validate each source before merging: a managed legacy source cannot overwrite
  // a correctly configured replacement source or lend it the wrong credentials.
  const disk = safeIsolateSource(loadEnv(mode, process.cwd(), ""), sandbox);
  const inherited = safeIsolateSource(process.env, sandbox);
  const merged: Record<string, string | undefined> = { ...disk.env, ...inherited.env };
  merged["VITE_SUPABASE_PROJECT_ID"] ??= publicBackendConfig.projectId;
  merged["VITE_SUPABASE_URL"] ??= publicBackendConfig.url;
  merged["VITE_SUPABASE_PUBLISHABLE_KEY"] ??= publicBackendConfig.publishableKey;
  for (const key of backendKeys) {
    const value = merged[key];
    if (value) process.env[key] = value;
    else delete process.env[key];
  }
  return { sandbox, sanitized: disk.sanitized || inherited.sanitized, merged };
}

function supabaseEnvGuardPlugin(): Plugin {
  return {
    name: "scriptcraft-supabase-env-guard",
    configResolved(config) {
      const { sandbox, sanitized, merged } = prepareBackendEnv(config.mode);
      if (sandbox || sanitized) {
        // Vite must not reload the generated .env or host bindings and reintroduce
        // rejected/placeholder values. Only validated public replacement settings
        // may be emitted to the browser.
        for (const key of backendKeys) {
          if (key.startsWith("VITE_")) {
            const value = merged[key] ?? "";
            config.env[key] = value;
            if (config.define) config.define[`import.meta.env.${key}`] = JSON.stringify(value);
          }
        }
      }
      const resolved = resolvePublicSupabaseConfig({
        buildProjectId: merged["VITE_SUPABASE_PROJECT_ID"],
        buildUrl: merged["VITE_SUPABASE_URL"],
        buildKey: merged["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? merged["VITE_SUPABASE_ANON_KEY"],
        runtimeProjectId: merged["SUPABASE_PROJECT_ID"],
        runtimeUrl: merged["SUPABASE_URL"],
        runtimeKey: merged["SUPABASE_PUBLISHABLE_KEY"] ?? merged["SUPABASE_ANON_KEY"],
      });
      if (!resolved.configured) console.warn("[ScriptCraft] Replacement backend settings are missing; authentication stays unavailable.");
    },
  };
}

const baseConfig = defineConfig({
  tanstackStart: { server: { entry: "server" } },
  nitro: {
    preset: "node-server",
  },
  vite: {
    optimizeDeps: {
      include: [
        "lucide-react",
        "sonner",
        "zod",
        "clsx",
        "tailwind-merge",
        "class-variance-authority",
        "partial-json",
        "use-webmcp-tool",
        "@supabase/supabase-js",
        "@tanstack/react-query",
        "@radix-ui/react-checkbox",
        "@radix-ui/react-dialog",
        "@radix-ui/react-dropdown-menu",
        "@radix-ui/react-progress",
        "@radix-ui/react-select",
        "@radix-ui/react-slider",
        "@radix-ui/react-slot",
        "@radix-ui/react-switch",
        "@radix-ui/react-tabs",
      ],
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
    build: {
      rollupOptions: {
        external: ["cloudflare:workers"],
      },
    },
  },
  plugins: [supabaseEnvGuardPlugin(), mcpPlugin({ trustForwardedHost: false, trustForwardedProto: false })],
});

export default async function viteConfig(env: ConfigEnv): Promise<UserConfig> {
  const { sandbox } = prepareBackendEnv(env.mode);
  const config = await (baseConfig as (env: ConfigEnv) => Promise<UserConfig>)(env);
  // .env is platform-generated in managed preview; already consumed and isolated.
  if (sandbox) config.envDir = false;
  return config;
}
