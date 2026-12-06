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
