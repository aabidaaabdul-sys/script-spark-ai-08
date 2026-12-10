import { oauthReturnPath } from "./oauth-return-path";

export const OAUTH_ATTEMPT_KEY = "scriptcraft.oauth.attempt";
export const OAUTH_ATTEMPT_TTL = 10 * 60 * 1000;

export function pendingOAuthDestination(raw: string | null, now = Date.now()): string {
  try {
    const value = JSON.parse(raw ?? "null") as { next?: unknown; startedAt?: unknown } | null;
    if (
      !value ||
      typeof value.startedAt !== "number" ||
      value.startedAt > now ||
      now - value.startedAt > OAUTH_ATTEMPT_TTL
    )
      return "/";
    return oauthReturnPath(value.next);
  } catch {
    return "/";
  }
}

export function oauthCallbackError(search: string, hash: string): string | null {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  if (
    !query.has("error") &&
    !query.has("error_description") &&
    !fragment.has("error") &&
    !fragment.has("error_description")
  )
    return null;
  const code = query.get("error") ?? fragment.get("error");
  return code === "access_denied"
    ? "Google sign-in was cancelled. You can try again or continue locally."
    : "Google sign-in could not finish. Please start a new sign-in attempt.";
}

/** Only callback material is removed; local drafts and unrelated query values survive. */
export function cleanOAuthCallbackUrl(url: string): string {
  const parsed = new URL(url);
  for (const name of ["code", "error", "error_description", "error_code"])
    parsed.searchParams.delete(name);
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  if (
    ["access_token", "refresh_token", "error", "error_description"].some((key) => fragment.has(key))
  )
    parsed.hash = "";
  return parsed.pathname + parsed.search + parsed.hash;
}
