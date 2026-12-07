// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";
import { loadEnv, type ConfigEnv, type Plugin, type UserConfig } from "vite";
import {
  assertValidSupabaseTarget,
  findForbiddenClientSecretEnv,
  findSupabaseConfigViolation,
  resolvePublicSupabaseConfig,
} from "./src/lib/supabase-env";

const VITE_SUPABASE_ENV_KEYS = [
  "VITE_SUPABASE_PROJECT_ID",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
] as const;

const SERVER_SUPABASE_ENV_KEYS = [
  "SUPABASE_PROJECT_ID",
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const parsed: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

function readDiskEnvSources(mode: string, rootDir = process.cwd()) {
  const candidates = [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`];
  const values: Record<string, string> = {};
  const sources: Record<string, string> = {};
  for (const filename of candidates) {
    const parsed = parseDotEnvFile(path.join(rootDir, filename));
    for (const [k, v] of Object.entries(parsed)) {
      values[k] = v;
      sources[k] = filename;
    }
  }
  return { values, sources };
}

function describeProcessEnvSource(): string {
  if (process.env.WORKERS_CI === "1") {
    return 'process environment (Cloudflare Workers Builds "Build variables and secrets")';
  }
  if (process.env.CF_PAGES === "1") {
    return "process environment (Cloudflare Pages CI build variables)";
  }
  if (process.env.GITHUB_ACTIONS === "true") {
    return "process environment (GitHub Actions workflow env/vars)";
  }
  return "process environment (CI/shell env)";
}

function sanitizeOrRejectSupabaseEnv(mode: string) {
  const disk = readDiskEnvSources(mode, process.cwd());
  const isStrictCiBuild =
    process.env.WORKERS_CI === "1" ||
    process.env.CF_PAGES === "1" ||
    process.env.GITHUB_ACTIONS === "true" ||
    process.env.STRICT_SUPABASE_BUILD_ENV === "1";

  const secretError = findForbiddenClientSecretEnv(
    { ...disk.values, ...process.env },
    (k) => (process.env[k] ? describeProcessEnvSource() : disk.sources[k]),
  );
  if (secretError) {
    throw new Error(secretError);
  }

  // Always reject legacy/invalid Supabase references stored in committed or local .env* files
  assertValidSupabaseTarget([
    { name: "VITE_SUPABASE_PROJECT_ID", value: disk.values.VITE_SUPABASE_PROJECT_ID, kind: "projectId", source: disk.sources.VITE_SUPABASE_PROJECT_ID },
    { name: "VITE_SUPABASE_URL", value: disk.values.VITE_SUPABASE_URL, kind: "url", source: disk.sources.VITE_SUPABASE_URL },
    { name: "SUPABASE_PROJECT_ID", value: disk.values.SUPABASE_PROJECT_ID, kind: "projectId", source: disk.sources.SUPABASE_PROJECT_ID },
    { name: "SUPABASE_URL", value: disk.values.SUPABASE_URL, kind: "url", source: disk.sources.SUPABASE_URL },
  ]);

  const procSource = describeProcessEnvSource();
  const procViteEntries = [
    { name: "VITE_SUPABASE_PROJECT_ID", value: process.env.VITE_SUPABASE_PROJECT_ID, kind: "projectId" as const, source: procSource },
    { name: "VITE_SUPABASE_URL", value: process.env.VITE_SUPABASE_URL, kind: "url" as const, source: procSource },
  ];
  const procServerEntries = [
    { name: "SUPABASE_PROJECT_ID", value: process.env.SUPABASE_PROJECT_ID, kind: "projectId" as const, source: procSource },
    { name: "SUPABASE_URL", value: process.env.SUPABASE_URL, kind: "url" as const, source: procSource },
  ];

  if (isStrictCiBuild) {
    assertValidSupabaseTarget([...procViteEntries, ...procServerEntries]);
  }

  const viteViolation = findSupabaseConfigViolation(procViteEntries);
  if (viteViolation) {
    console.warn(`[ScriptCraft env] ${viteViolation.message} Stripping legacy sandbox VITE_SUPABASE_* variables from local build environment.`);
    for (const key of VITE_SUPABASE_ENV_KEYS) {
      delete process.env[key];
    }
  }

  const serverViolation = findSupabaseConfigViolation(procServerEntries);
  if (serverViolation) {
    console.warn(`[ScriptCraft env] ${serverViolation.message} Stripping legacy sandbox SUPABASE_* variables from local build environment.`);
    for (const key of SERVER_SUPABASE_ENV_KEYS) {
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
      const rootDir = config.root || process.cwd();
      const disk = readDiskEnvSources(config.mode, rootDir);
      const loadedVite = loadEnv(config.mode, rootDir, "VITE_");
      const env = { ...process.env, ...loadedVite };
      const sourceFor = (k: string) =>
        process.env[k] ? describeProcessEnvSource() : disk.sources[k] ?? "vite config";

      const secretError = findForbiddenClientSecretEnv(env, sourceFor);
      if (secretError) {
        throw new Error(secretError);
      }

      assertValidSupabaseTarget([
        { name: "VITE_SUPABASE_PROJECT_ID", value: env.VITE_SUPABASE_PROJECT_ID, kind: "projectId", source: sourceFor("VITE_SUPABASE_PROJECT_ID") },
        { name: "VITE_SUPABASE_URL", value: env.VITE_SUPABASE_URL, kind: "url", source: sourceFor("VITE_SUPABASE_URL") },
        { name: "SUPABASE_PROJECT_ID", value: env.SUPABASE_PROJECT_ID, kind: "projectId", source: sourceFor("SUPABASE_PROJECT_ID") },
        { name: "SUPABASE_URL", value: env.SUPABASE_URL, kind: "url", source: sourceFor("SUPABASE_URL") },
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

      if (resolved.projectId) {
        console.info(
          `[ScriptCraft env] Resolved Supabase target project: ${resolved.projectId} (source: ${resolved.source}).`,
        );
      }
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
