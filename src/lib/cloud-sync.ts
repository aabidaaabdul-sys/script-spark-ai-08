/**
 * Cloud persistence, optimistic-concurrency project sync, local-to-cloud migration,
 * private Storage uploads with retry, and signed URL helpers.
 */
import { supabase } from "@/integrations/supabase/client";
import { hash, parseScenes } from "./screenplay";
import { getProject as getLocalStoryboard, getAsset as getLocalStoryboardAsset } from "./storyboard-store";
import { CloudVersionConflictError } from "./cloud-sync-engine";
import { dataUrlToBlob } from "./storyboard-cloud-adapter";
import type { Json } from "@/integrations/supabase/types";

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
      metadata: (opts.metadata ?? {}) as unknown as import("@/integrations/supabase/types").Json,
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
      await supabase.from("assets").update({ status: "ready" }).eq("id", asset.id);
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
}): Promise<{ projectId: string; version: number }> {
  let projectId = opts.projectId;
  let nextVersion = 1;
  const cleanTitle = opts.title.trim().slice(0, 120) || "Untitled Project";

  if (!projectId) {
    if (opts.clientIdempotencyKey) {
      const { data: existing } = await supabase
        .from("projects")
        .select("id, version")
        .eq("owner_id", opts.userId)
        .eq("client_idempotency_key", opts.clientIdempotencyKey)
        .maybeSingle();
      if (existing) {
        projectId = existing.id;
        nextVersion = existing.version;
      }
    }

    if (!projectId) {
      const { data, error } = await supabase
        .from("projects")
        .insert({
          owner_id: opts.userId,
          title: cleanTitle,
          language: opts.language,
          mode: opts.mode,
          version: 1,
          ...(opts.clientIdempotencyKey ? { client_idempotency_key: opts.clientIdempotencyKey } : {}),
        })
        .select("id, version")
        .single();

      if (error) {
        if (error.code === "23505" && opts.clientIdempotencyKey) {
          const { data: raced } = await supabase
            .from("projects")
            .select("id, version")
            .eq("owner_id", opts.userId)
            .eq("client_idempotency_key", opts.clientIdempotencyKey)
            .maybeSingle();
          if (raced) {
            projectId = raced.id;
            nextVersion = raced.version;
          } else {
            throw new Error(error.message);
          }
        } else {
          throw new Error(error.message || "Could not create cloud project.");
        }
      } else if (data) {
        projectId = data.id;
        nextVersion = data.version;
        await supabase.from("storyboards").insert({
          owner_id: opts.userId,
          project_id: projectId,
          settings: { style: "cinematic", customStyle: "", aspect: "16:9", quality: "cinematic" },
          settings_version: 1,
        });
      }
    }
  } else {
    const expected = opts.expectedVersion ?? 1;
    const { data, error } = await supabase
      .from("projects")
      .update({
        title: cleanTitle,
        language: opts.language,
        mode: opts.mode,
        version: expected + 1,
      })
      .eq("id", projectId)
      .eq("version", expected)
      .select("id, version")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      const { data: latestRow } = await supabase
        .from("projects")
        .select("version")
        .eq("id", projectId)
        .maybeSingle();
      throw new CloudVersionConflictError(projectId, expected, latestRow?.version ?? null);
    }
    nextVersion = data.version;
  }

  if (!projectId) throw new Error("Could not resolve cloud project ID.");

  await supabase.from("project_settings").upsert(
    {
      project_id: projectId,
      owner_id: opts.userId,
      autosave_enabled: true,
      default_mode: opts.mode,
      default_language: opts.language,
      version: nextVersion,
    },
    { onConflict: "project_id" },
  );

  const structuredKind: "structured" | "revision" =
    opts.saveKind === "revision" ? "revision" : "structured";
  const kinds: { kind: "original" | "structured" | "meaning" | "revision"; content: string }[] = [
    { kind: "original", content: opts.originalScript },
    { kind: structuredKind, content: opts.englishScript },
    { kind: "meaning", content: opts.meaningScript },
  ];

  for (const item of kinds) {
    if (!item.content.trim()) continue;
    const checksum = hash(item.content);
    const { data: latest } = await supabase
      .from("script_versions")
      .select("id, version_no, checksum")
      .eq("project_id", projectId)
      .eq("kind", item.kind)
      .order("version_no", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latest?.checksum === checksum) continue;
    const versionNo = (latest?.version_no ?? 0) + 1;
    const { data: ver, error: verErr } = await supabase
      .from("script_versions")
      .insert({
        owner_id: opts.userId,
        project_id: projectId,
        version_no: versionNo,
        kind: item.kind,
        content: item.content,
        checksum,
        is_complete: true,
        generation_status: "complete",
        parent_version_id: latest?.id ?? null,
      })
      .select("id")
      .single();
    if (verErr || !ver) continue;

    // Index parsed scenes + dialogue lines for structured (or original if structured missing)
    if (
      item.kind === "structured" ||
      item.kind === "revision" ||
      (item.kind === "original" && !opts.englishScript.trim())
    ) {
      const parsed = parseScenes(item.content);
      for (const sc of parsed) {
        const { data: sceneRow } = await supabase
          .from("scenes")
          .insert({
            owner_id: opts.userId,
            script_version_id: ver.id,
            scene_key: sc.id,
            number: sc.number,
            heading: sc.heading.slice(0, 200),
            int_ext: sc.intExt,
            location: sc.location.slice(0, 200),
            time_of_day: sc.timeOfDay.slice(0, 80),
            action: sc.action.slice(0, 4000),
          })
          .select("id")
          .single();
        if (sceneRow && sc.dialogue.length) {
          await supabase.from("dialogue_lines").insert(
            sc.dialogue.map((d, idx) => ({
              owner_id: opts.userId,
              scene_id: sceneRow.id,
              element_key: `dl-${sc.number}-${idx + 1}-${hash(`${sc.number}|${idx}|${d.character}|${d.text.slice(0, 80)}`)}`,
              character_name: d.character || "NARRATOR",
              parenthetical: d.parenthetical ?? null,
              text: d.text.slice(0, 4000),
              order_index: idx,
            })),
          );
        }
      }
    }
  }

  return { projectId, version: nextVersion };
}

/** Load the latest complete snapshot of a cloud project for refresh recovery or conflict resolution. */
export async function loadCloudProjectSnapshot(projectId: string): Promise<CloudProjectSnapshot | null> {
  const { data: project, error } = await supabase
    .from("projects")
    .select("id, title, language, mode, version")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !project) return null;

  const { data: versions } = await supabase
    .from("script_versions")
    .select("kind, content, version_no, is_complete")
    .eq("project_id", projectId)
    .eq("is_complete", true)
    .order("version_no", { ascending: false })
    .limit(40);

  const latestByKind = new Map<string, string>();
  for (const v of versions ?? []) {
    if (!latestByKind.has(v.kind)) latestByKind.set(v.kind, v.content);
  }

  return {
    projectId: project.id,
    title: project.title,
    language: project.language,
    mode: project.mode,
    version: project.version,
    originalScript: latestByKind.get("original") ?? "",
    englishScript: latestByKind.get("revision") ?? latestByKind.get("structured") ?? "",
    meaningScript: latestByKind.get("meaning") ?? "",
  };
}

/** Import browser-local draft + local storyboard metadata into a new private cloud project. Local copies stay intact. */
export async function importLocalWorkspaceToCloud(
  userId: string,
  clientIdempotencyKey?: string,
): Promise<{ projectId: string; version: number; importedFrames: number; uploadedImages: number }> {
  const rawDraft =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("scriptforge.input.v2") ?? localStorage.getItem("scriptforge.draft.v1") ?? ""
      : "";
  const mode =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("scriptforge.mode.v2") ?? localStorage.getItem("scriptforge.mode.v1") ?? "standard"
      : "standard";
  const title = rawDraft.trim().split("\n")[0]?.slice(0, 60) || "Imported Browser Draft";

  const { projectId, version } = await saveDraftToCloudProject({
    userId,
    ...(clientIdempotencyKey ? { clientIdempotencyKey } : {}),
    title,
    language: "hinglish",
    mode,
    originalScript: rawDraft || "INT. STUDIO - DAY\n\nImported project.",
    englishScript: "",
    meaningScript: "",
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
          } as unknown as Json,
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
        if (!error) importedFrames = rows.length;
      }
    }
  } catch {
    // Local storyboard optional
  }

  return { projectId, version, importedFrames, uploadedImages };
}

/** Clean up orphaned pending/failed/deleted asset records and their storage objects for the signed-in owner. */
export async function cleanupOrphanAssets(userId: string): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from("assets")
    .select("id, bucket, object_path, status, updated_at")
    .eq("owner_id", userId)
    .or(`status.eq.deleted,status.eq.failed,and(status.eq.pending,updated_at.lt.${cutoff})`)
    .limit(100);

  if (!data?.length) return 0;
  const byBucket = new Map<string, string[]>();
  for (const row of data) {
    const list = byBucket.get(row.bucket) ?? [];
    list.push(row.object_path);
    byBucket.set(row.bucket, list);
  }
  for (const [bucket, paths] of byBucket) {
    await supabase.storage.from(bucket).remove(paths);
  }
  const ids = data.map((r) => r.id);
  await supabase.from("assets").delete().in("id", ids);
  return ids.length;
}