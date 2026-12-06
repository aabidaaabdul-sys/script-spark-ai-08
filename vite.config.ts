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
  assertValidSupabaseTarget,
  findSupabaseConfigViolation,
  resolvePublicSupabaseConfig,
} from "./src/lib/supabase-env";

const SUPABASE_ENV_KEYS = [
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
  "SUPABASE_PROJECT_ID",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

function sanitizeOrRejectSupabaseEnv(mode: string) {
  const fileVite = loadEnv(mode, process.cwd(), "VITE_");
  const isStrictCiBuild =
    process.env.WORKERS_CI === "1" ||
    process.env.CF_PAGES === "1" ||
    process.env.GITHUB_ACTIONS === "true" ||
    process.env.STRICT_SUPABASE_BUILD_ENV === "1";

  const entries = [
    { name: "VITE_SUPABASE_PROJECT_ID", value: process.env.VITE_SUPABASE_PROJECT_ID ?? fileVite.VITE_SUPABASE_PROJECT_ID, kind: "projectId" as const },
    { name: "VITE_SUPABASE_URL", value: process.env.VITE_SUPABASE_URL ?? fileVite.VITE_SUPABASE_URL, kind: "url" as const },
    { name: "SUPABASE_PROJECT_ID", value: process.env.SUPABASE_PROJECT_ID, kind: "projectId" as const },
    { name: "SUPABASE_URL", value: process.env.SUPABASE_URL, kind: "url" as const },
  ];

  const violation = findSupabaseConfigViolation(entries);
  if (violation) {
    if (isStrictCiBuild) {
      assertValidSupabaseTarget(entries);
    }
    console.warn(`[ScriptCraft env] ${violation.message} Stripping legacy sandbox Supabase variables from build environment.`);
    for (const key of SUPABASE_ENV_KEYS) {
      delete process.env[key];
    }
  }
}

function supabaseEnvGuardPlugin(): Plugin {
  let checked = false;
  return {
    name: "scriptcraft-supabase-env-guard",
    configResolved(config) {
      if (checked) return;
      checked = true;
      const loadedVite = loadEnv(config.mode, config.root || process.cwd(), "VITE_");
      const env = { ...process.env, ...loadedVite };
      assertValidSupabaseTarget([
        { name: "VITE_SUPABASE_PROJECT_ID", value: env.VITE_SUPABASE_PROJECT_ID, kind: "projectId" },
        { name: "VITE_SUPABASE_URL", value: env.VITE_SUPABASE_URL, kind: "url" },
        { name: "SUPABASE_PROJECT_ID", value: env.SUPABASE_PROJECT_ID, kind: "projectId" },
        { name: "SUPABASE_URL", value: env.SUPABASE_URL, kind: "url" },
      ]);
      // Scrub any residual legacy project defines if an outer plugin injected them
      if (config.define) {
        for (const defineKey of Object.keys(config.define)) {
          const val = config.define[defineKey];
          if (typeof val === "string" && val.toLowerCase().includes("qtynrzsmfauvxxnqfmgg")) {
            config.define[defineKey] = JSON.stringify("");
          }
        }
      }
      const resolved = resolvePublicSupabaseConfig({
        buildProjectId: env.VITE_SUPABASE_PROJECT_ID,
        buildUrl: env.VITE_SUPABASE_URL,
        buildKey: env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY,
        runtimeProjectId: env.SUPABASE_PROJECT_ID,
        runtimeUrl: env.SUPABASE_URL,
        runtimeKey: env.SUPABASE_PUBLISHABLE_KEY ?? env.SUPABASE_ANON_KEY,
      });
      if (!resolved.configured) {
        console.warn(
          `[ScriptCraft env] Public Supabase config is incomplete (${resolved.missingFields.join(", ")}). ` +
            `Set Cloudflare Build Variables (VITE_SUPABASE_PROJECT_ID, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY) ` +
            `or supply Worker runtime bindings (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY).`,
        );
      } else if (config.command === "build" && resolved.source === "runtime") {
        console.warn(
          `[ScriptCraft env] Building without VITE_SUPABASE_* build variables; client auth will rely on Cloudflare Worker runtime fallback.`,
        );
      }
    },
  };
}

const baseConfig = defineConfig({
  nitro: {
    preset: "cloudflare-module",
    cloudflare: {
      nodeCompat: true,
      deployConfig: true,
    },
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
  sanitizeOrRejectSupabaseEnv(env.mode);
  return await (baseConfig as (env: ConfigEnv) => Promise<UserConfig>)(env);
}
