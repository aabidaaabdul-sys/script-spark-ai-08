/**
 * Cloud persistence, optimistic-concurrency project sync, local-to-cloud migration,
 * private Storage uploads with retry, and signed URL helpers.
 */
import { supabase } from "@/integrations/supabase/client";
import { hash, parseScenes } from "./screenplay";
import { getProject as getLocalStoryboard } from "./storyboard-store";

export type CloudProjectRow = {
  id: string;
  title: string;
  language: string;
  mode: string;
  version: number;
  updated_at: string;
};

export type PrivateBucket = "recordings" | "audio-derived" | "storyboard-images";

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

/** Save current workspace draft (original, structured English, meaning) to cloud with scene indexing. */
export async function saveDraftToCloudProject(opts: {
  userId: string;
  projectId?: string;
  expectedVersion?: number;
  title: string;
  language: string;
  mode: string;
  originalScript: string;
  englishScript: string;
  meaningScript: string;
}): Promise<{ projectId: string; version: number }> {
  let projectId = opts.projectId;
  let nextVersion = 1;

  if (!projectId) {
    const { data, error } = await supabase
      .from("projects")
      .insert({
        owner_id: opts.userId,
        title: opts.title.trim().slice(0, 120) || "Untitled Project",
        language: opts.language,
        mode: opts.mode,
        version: 1,
      })
      .select("id, version")
      .single();
    if (error || !data) throw new Error(error?.message || "Could not create cloud project.");
    projectId = data.id;
    nextVersion = data.version;
    await supabase.from("storyboards").insert({
      owner_id: opts.userId,
      project_id: projectId,
      settings: { style: "cinematic", customStyle: "", aspect: "16:9", quality: "cinematic" },
      settings_version: 1,
    });
  } else {
    const expected = opts.expectedVersion ?? 1;
    const { data, error } = await supabase
      .from("projects")
      .update({
        title: opts.title.trim().slice(0, 120) || "Untitled Project",
        language: opts.language,
        mode: opts.mode,
        version: expected + 1,
      })
      .eq("id", projectId)
      .eq("version", expected)
      .select("id, version")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Project was updated elsewhere (version conflict). Reload to sync.");
    nextVersion = data.version;
  }

  const kinds: { kind: "original" | "structured" | "meaning"; content: string }[] = [
    { kind: "original", content: opts.originalScript },
    { kind: "structured", content: opts.englishScript },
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
      })
      .select("id")
      .single();
    if (verErr || !ver) continue;

    // Index parsed scenes + dialogue lines for structured (or original if structured missing)
    if (item.kind === "structured" || (item.kind === "original" && !opts.englishScript.trim())) {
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

/** Import browser-local draft + local storyboard metadata into a new private cloud project. Local copies stay intact. */
export async function importLocalWorkspaceToCloud(userId: string): Promise<{ projectId: string; importedFrames: number }> {
  const rawDraft =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("scriptforge.input.v2") ?? localStorage.getItem("scriptforge.draft.v1") ?? ""
      : "";
  const mode =
    typeof localStorage !== "undefined"
      ? localStorage.getItem("scriptforge.mode.v2") ?? localStorage.getItem("scriptforge.mode.v1") ?? "standard"
      : "standard";
  const title = rawDraft.trim().split("\n")[0]?.slice(0, 60) || "Imported Browser Draft";

  const { projectId } = await saveDraftToCloudProject({
    userId,
    title,
    language: "hinglish",
    mode,
    originalScript: rawDraft || "INT. STUDIO - DAY\n\nImported project.",
    englishScript: "",
    meaningScript: "",
  });

  let importedFrames = 0;
  try {
    const localSb = await getLocalStoryboard<{
      style?: string;
      customStyle?: string;
      aspect?: string;
      quality?: string;
      frames?: Array<{ heading?: string; originalPrompt?: string; editedPrompt?: string; status?: string }>;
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
          },
        })
        .eq("project_id", projectId)
        .select("id")
        .single();
      if (sbRow && Array.isArray(localSb.frames) && localSb.frames.length) {
        const rows = localSb.frames.slice(0, 80).map((f, idx) => ({
          owner_id: userId,
          storyboard_id: sbRow.id,
          order_index: idx,
          heading: (f.heading ?? `Scene ${idx + 1}`).slice(0, 200),
          original_prompt: (f.originalPrompt ?? "").slice(0, 4000),
          edited_prompt: f.editedPrompt ? f.editedPrompt.slice(0, 4000) : null,
          status: "idle" as const,
        }));
        const { error } = await supabase.from("storyboard_frames").insert(rows);
        if (!error) importedFrames = rows.length;
      }
    }
  } catch {
    // Local storyboard optional
  }

  return { projectId, importedFrames };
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