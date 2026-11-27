/**
 * Phase 1 autosave and cloud-sync state logic:
 * - Signed-out zero-network guarantee
 * - Complete-output-only guard (never overwrites last complete version with partial stream)
 * - Optimistic concurrency conflict error typing
 * - Capped exponential backoff retry helper
 */
import { hash } from "./screenplay";

export type CloudSyncState =
  | { status: "local" }
  | { status: "idle"; projectId?: string; version?: number }
  | { status: "saving"; projectId?: string; version?: number; attempt: number }
  | { status: "saved"; projectId: string; version: number; savedAt: number }
  | { status: "offline"; projectId?: string; version?: number; message: string }
  | {
      status: "conflict";
      projectId: string;
      expectedVersion: number;
      latestVersion: number | null;
      message: string;
    }
  | { status: "error"; projectId?: string; version?: number; message: string };

export class CloudVersionConflictError extends Error {
  readonly code = "VERSION_CONFLICT";
  readonly projectId: string;
  readonly expectedVersion: number;
  readonly latestVersion: number | null;

  constructor(projectId: string, expectedVersion: number, latestVersion: number | null) {
    super(
      latestVersion !== null
        ? `Version conflict: your copy is v${expectedVersion}, cloud is v${latestVersion}. Reload or save as a new copy.`
        : "Version conflict: this project was updated elsewhere. Reload or save as a new copy.",
    );
    this.name = "CloudVersionConflictError";
    this.projectId = projectId;
    this.expectedVersion = expectedVersion;
    this.latestVersion = latestVersion;
  }
}

export type AutosaveGuardInput = {
  isSignedIn: boolean;
  isGenerating: boolean;
  isTranslating: boolean;
  isOnline: boolean;
  hasContent: boolean;
  hasCloudLink: boolean;
};

export type AutosaveGuardResult =
  | { allow: true }
  | {
      allow: false;
      reason:
        | "signed_out"
        | "no_cloud_link"
        | "empty"
        | "incomplete_generation"
        | "offline";
    };

/** Pure guard ensuring signed-out mode stays 100% local and partial streams never overwrite complete versions. */
export function shouldAllowAutosave(input: AutosaveGuardInput): AutosaveGuardResult {
  if (!input.isSignedIn) return { allow: false, reason: "signed_out" };
  if (!input.hasCloudLink) return { allow: false, reason: "no_cloud_link" };
  if (!input.hasContent) return { allow: false, reason: "empty" };
  if (input.isGenerating || input.isTranslating) {
    return { allow: false, reason: "incomplete_generation" };
  }
  if (!input.isOnline) return { allow: false, reason: "offline" };
  return { allow: true };
}

export function computeBackoffMs(attempt: number, baseMs = 600, maxMs = 10_000): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
}

/** Retry transient failures with exponential backoff; never retries version conflicts or validation errors. */
export async function runWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  opts?: {
    maxAttempts?: number;
    baseMs?: number;
    maxMs?: number;
    shouldRetry?: (err: unknown) => boolean;
    onAttempt?: (attempt: number) => void;
    delayFn?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3);
  const delay = opts?.delayFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const shouldRetry =
    opts?.shouldRetry ??
    ((err: unknown) => {
      if (err instanceof CloudVersionConflictError) return false;
      const msg = err instanceof Error ? err.message.toLowerCase() : "";
      if (msg.includes("permission") || msg.includes("row-level security") || msg.includes("jwt")) {
        return false;
      }
      return true;
    });

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    opts?.onAttempt?.(attempt);
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !shouldRetry(err)) throw err;
      await delay(computeBackoffMs(attempt - 1, opts?.baseMs, opts?.maxMs));
    }
  }
  throw lastErr;
}

export function fingerprintDraft(draft: {
  title: string;
  language: string;
  mode: string;
  originalScript: string;
  englishScript: string;
  meaningScript: string;
}): string {
  return hash(
    [
      draft.title.trim(),
      draft.language,
      draft.mode,
      draft.originalScript,
      draft.englishScript,
      draft.meaningScript,
    ].join("\u001f"),
  );
}

export function createIdempotencyKey(prefix = "proj"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}