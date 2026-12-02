/**
 * Cloud persistence, optimistic-concurrency project sync, local-to-cloud migration,
 * private Storage uploads with retry, and signed URL helpers.
 */
import { supabase } from "@/integrations/supabase/client";
import { hash, parseScenes } from "./screenplay";
import { getProject as getLocalStoryboard, getAsset as getLocalStoryboardAsset } from "./storyboard-store";
import { CloudVersionConflictError, createIdempotencyKey } from "./cloud-sync-engine";
import { readWorkspaceDraft } from "./workspace-draft";
import { dataUrlToBlob } from "./storyboard-cloud-adapter";
import type { Database, Json } from "@/integrations/supabase/types";

export type CloudProjectRow = {
  id: string;
  title: string;
  language: string;
  mode: string;
  version: number;
  updated_at: string;
};

export type PrivateBucket = "recordings" | "audio-derived" | "storyboard-images";

export type CloudProjectSnapshot = {
  projectId: string;
  title: string;
  language: string;
  mode: string;
  version: number;
  originalScript: string;
  englishScript: string;
  meaningScript: string;
};

/** Upload a private binary to owner-scoped Storage path with exponential backoff retry. */
export async function uploadPrivateAssetWithRetry(opts: {
  userId: string;
  projectId: string;
  bucket: PrivateBucket;
  type: "image" | "recording" | "derived_audio" | "voiceover" | "export";
  objectSubpath: string;
  blob: Blob;
  mimeType: string;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
}): Promise<{ assetId: string; objectPath: string }> {
  if (opts.blob.size < 1 || opts.blob.size > (opts.bucket === "storyboard-images" ? 15 : 50) * 1024 * 1024 || opts.mimeType !== opts.blob.type || !/^[A-Za-z0-9/_-]+\.[A-Za-z0-9]+$/.test(opts.objectSubpath) || opts.objectSubpath.includes("..")) throw new Error("Unsupported file or path.");
  const objectPath = `${opts.userId}/${opts.projectId}/${opts.objectSubpath}`;
  // 1. Register pending asset record first so failed uploads can be tracked & cleaned up
  const { data: asset, error: insertErr } = await supabase
    .from("assets")
    .insert({
      owner_id: opts.userId,
      project_id: opts.projectId,
      type: opts.type,
      bucket: opts.bucket,
      object_path: objectPath,
      mime_type: opts.mimeType,
      size_bytes: opts.blob.size,
      status: "pending",
      metadata: (opts.metadata ?? {}) as unknown as NonNullable<import("@/integrations/supabase/types").Json>,
    })
    .select("id")
    .single();

  if (insertErr || !asset) throw new Error(insertErr?.message || "Failed to register asset metadata.");

  const attempts = Math.max(1, opts.maxAttempts ?? 3);
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    const { error } = await supabase.storage.from(opts.bucket).upload(objectPath, opts.blob, {
      contentType: opts.mimeType,
      upsert: true,
    });
    if (!error) {
      const { error: readyError } = await supabase.from("assets").update({ status: "ready" }).eq("id", asset.id);
      if (readyError) throw new Error("Upload finished, but cloud confirmation failed. Your local copy is safe.");
      return { assetId: asset.id, objectPath };
    }
    lastErr = error;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i)));
  }

  await supabase.from("assets").update({ status: "failed" }).eq("id", asset.id);
  throw new Error(lastErr instanceof Error ? lastErr.message : "Upload failed after retries.");
}

/**
 * Save current workspace draft (original, structured English, meaning) to cloud with:
 * - Idempotency key on creation (network retries never create duplicate projects)
 * - Optimistic concurrency (`expectedVersion`) throwing CloudVersionConflictError on stale writes
 * - Complete-output tracking (`is_complete`, `generation_status`) & `parent_version_id` lineage
 * - Deterministic screenplay parser scene & dialogue indexing without mutating script text
 */
export async function saveDraftToCloudProject(opts: {
  userId: string;
  projectId?: string;
  expectedVersion?: number;
  clientIdempotencyKey?: string;
  title: string;
  language: string;
  mode: string;
  originalScript: string;
  englishScript: string;
  meaningScript: string;
  saveKind?: "autosave" | "manual" | "revision";
  saveKey?: string;
}): Promise<{ projectId: string; version: number }> {
  const kinds = [
    { kind: "original", content: opts.originalScript },
    { kind: opts.saveKind === "revision" ? "revision" : "structured", content: opts.englishScript },
    { kind: "meaning", content: opts.meaningScript },
  ];
  const scripts = kinds.map((item) => ({
    ...item,
    checksum: hash(item.content),
    scenes: (item.kind === "structured" || item.kind === "revision" || (item.kind === "original" && !opts.englishScript.trim()))
      ? parseScenes(item.content).map((scene) => ({
          ...scene,
          dialogue: scene.dialogue.map((line, orderIndex) => ({
            ...line, orderIndex,
            elementKey: `dl-${scene.number}-${orderIndex + 1}-${hash(`${scene.number}|${orderIndex}|${line.character}|${line.text}`)}`,
          })),
        }))
      : [],
  }));
  // PostgreSQL accepts null for function parameters; generated RPC Args omit their nullability.
  const args = {
    p_project_id: opts.projectId ?? null,
    p_expected_version: opts.expectedVersion ?? null,
    p_creation_key: opts.clientIdempotencyKey ?? createIdempotencyKey("proj"),
    p_save_key: opts.saveKey ?? createIdempotencyKey("save"),
    p_title: opts.title,
    p_language: opts.language,
    p_mode: opts.mode,
    p_scripts: scripts as unknown as NonNullable<Json>,
  };
  const { data, error } = await supabase.rpc("save_workspace_atomic", args as unknown as Database["public"]["Functions"]["save_workspace_atomic"]["Args"]);
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof data["projectId"] !== "string" || typeof data["version"] !== "number") {
    throw new Error("Cloud save did not return a confirmed version. Your browser copy is safe.");
  }
  if (data["conflict"] === true) {
    throw new CloudVersionConflictError(data["projectId"], opts.expectedVersion ?? 1, data["version"]);
  }
  return { projectId: data["projectId"], version: data["version"] };
}

/** Load the latest complete snapshot of a cloud project for refresh recovery or conflict resolution. */
export async function loadCloudProjectSnapshot(projectId: string): Promise<CloudProjectSnapshot | null> {
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, language, mode, version")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !project) return null;

  const latest = async (kinds: string[]) => {
    const { data, error: readError } = await supabase.from("script_versions")
      .select("content").eq("project_id", projectId).in("kind", kinds)
      .eq("is_complete", true).order("created_at", { ascending: false })
      .order("version_no", { ascending: false }).limit(1).maybeSingle();
    if (readError) throw new Error(readError.message);
    return data?.content ?? "";
  };
  const [originalScript, englishScript, meaningScript] = await Promise.all([
    latest(["original"]), latest(["structured", "revision"]), latest(["meaning"]),
  ]);

  return {
    projectId: project.id,
    title: project.title,
    language: project.language,
    mode: project.mode,
    version: project.version,
    originalScript, englishScript, meaningScript,
  };
}

/** Import browser-local draft + local storyboard metadata into a new private cloud project. Local copies stay intact. */
export async function importLocalWorkspaceToCloud(
  userId: string,
  clientIdempotencyKey?: string,
): Promise<{ projectId: string; version: number; importedFrames: number; uploadedImages: number }> {
  const draft = readWorkspaceDraft(localStorage);
  if (!draft.originalScript.trim() && !draft.englishScript.trim()) {
    throw new Error("No browser draft is available to import.");
  }
  const title = (draft.englishScript.trim() || draft.originalScript.trim()).split("\n")[0]?.slice(0, 60) || "Imported Browser Draft";
  const { projectId, version } = await saveDraftToCloudProject({
    userId,
    clientIdempotencyKey: clientIdempotencyKey ?? createIdempotencyKey("import"),
    title, language: "hinglish", mode: draft.mode,
    originalScript: draft.originalScript,
    englishScript: draft.englishScript,
    meaningScript: draft.meaningScript,
  });

  let importedFrames = 0;
  let uploadedImages = 0;
  try {
    const localSb = await getLocalStoryboard<{
      style?: string;
      customStyle?: string;
      aspect?: string;
      quality?: string;
      frames?: Array<{
        id?: string;
        heading?: string;
        originalPrompt?: string;
        editedPrompt?: string;
        imageKey?: string;
        status?: string;
      }>;
    }>("default");
    if (localSb) {
      const { data: sbRow } = await supabase
        .from("storyboards")
        .update({
          settings: {
            style: localSb.style ?? "cinematic",
            customStyle: (localSb.customStyle ?? "").slice(0, 300),
            aspect: localSb.aspect ?? "16:9",
            quality: localSb.quality ?? "cinematic",
          } as unknown as NonNullable<Json>,
        })
        .eq("project_id", projectId)
        .select("id")
        .single();
      if (sbRow && Array.isArray(localSb.frames) && localSb.frames.length) {
        const rows = [];
        for (let idx = 0; idx < Math.min(localSb.frames.length, 80); idx++) {
          const f = localSb.frames[idx];
          if (!f) continue;
          let assetId: string | null = null;
          if (f.imageKey) {
            const localImg = await getLocalStoryboardAsset(f.imageKey).catch(() => undefined);
            if (localImg?.dataUrl?.startsWith("data:image/")) {
              try {
                const { blob, mimeType, ext } = dataUrlToBlob(localImg.dataUrl);
                const safeKey = f.imageKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
                const uploaded = await uploadPrivateAssetWithRetry({
                  userId,
                  projectId,
                  bucket: "storyboard-images",
                  type: "image",
                  objectSubpath: `frames/${safeKey}.${ext}`,
                  blob,
                  mimeType,
                  metadata: { imageKey: f.imageKey, imported: true },
                });
                assetId = uploaded.assetId;
                uploadedImages += 1;
              } catch {
                // Keep frame metadata even if an individual image fails; local copy stays intact
              }
            }
          }
          rows.push({
            owner_id: userId,
            storyboard_id: sbRow.id,
            order_index: idx,
            heading: (f.heading ?? `Scene ${idx + 1}`).slice(0, 200),
            original_prompt: (f.originalPrompt ?? "").slice(0, 4000),
            edited_prompt: f.editedPrompt ? f.editedPrompt.slice(0, 4000) : null,
            status: assetId ? ("completed" as const) : ("idle" as const),
            current_asset_id: assetId,
          });
        }
        const { error } = await supabase.from("storyboard_frames").insert(rows);
        if (error) throw new Error("Storyboard frame import failed.");
        importedFrames = rows.length;
      }
    }
  } catch {
    throw new Error("Your scripts were saved, but storyboard import needs retry. All browser copies are intact.");
  }

  return { projectId, version, importedFrames, uploadedImages };
}

/** Clean up orphaned pending/failed/deleted asset records and their storage objects for the signed-in owner. */
export async function cleanupOrphanAssets(userId: string): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error: readError } = await supabase
    .from("assets")
    .select("id, bucket, object_path, status, updated_at")
    .eq("owner_id", userId)
    .or(`status.eq.deleted,status.eq.failed,and(status.eq.pending,updated_at.lt.${cutoff})`)
    .limit(100);

  if (readError) throw new Error("Could not read files for cleanup.");
  if (!data?.length) return 0;
  const byBucket = new Map<string, string[]>();
  for (const row of data) {
    const list = byBucket.get(row.bucket) ?? [];
    list.push(row.object_path);
    byBucket.set(row.bucket, list);
  }
  for (const [bucket, paths] of byBucket) {
    const { error } = await supabase.storage.from(bucket).remove(paths);
    if (error) throw new Error("File cleanup failed. Retry before removing metadata.");
  }
  const ids = data.map((r) => r.id);
  const { error: deleteError } = await supabase.from("assets").delete().in("id", ids);
  if (deleteError) throw new Error("Files removed, but metadata cleanup needs retry.");
  return ids.length;
}