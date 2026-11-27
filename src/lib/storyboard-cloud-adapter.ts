/**
 * Storyboard cloud sync adapter for signed-in users.
 * - Signed-out users keep 100% IndexedDB local storage with zero network calls.
 * - Signed-in users upload frame images to private Storage (`storyboard-images`)
 *   and store storyboard settings + frame metadata in PostgreSQL.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { Aspect, QualityMode, StoryFrame } from "./storyboard-types";
import { uploadPrivateAssetWithRetry } from "./cloud-sync";

export type StoryboardCloudPayload = {
  style: string;
  customStyle: string;
  aspect: Aspect;
  quality?: QualityMode;
  frames: StoryFrame[];
};

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string; ext: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error("Invalid image data URL.");
  }
  const mimeType = match[1] ?? "image/png";
  const b64 = match[2] ?? "";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ext = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
  return { blob: new Blob([bytes], { type: mimeType }), mimeType, ext };
}

export async function syncStoryboardToCloud(opts: {
  userId: string;
  projectId: string;
  storyboard: StoryboardCloudPayload;
  images: Record<string, string>;
  uploadedAssetMap?: Map<string, string>;
}): Promise<{
  storyboardId: string;
  settingsVersion: number;
  syncedFrames: number;
  uploadedImages: number;
}> {
  const { userId, projectId, storyboard, images } = opts;
  const uploadedMap = opts.uploadedAssetMap ?? new Map<string, string>();

  const nextSettings = {
    style: storyboard.style || "cinematic",
    customStyle: (storyboard.customStyle || "").slice(0, 300),
    aspect: storyboard.aspect || "16:9",
    quality: storyboard.quality || "cinematic",
  };

  let { data: sb } = await supabase
    .from("storyboards")
    .select("id, settings, settings_version")
    .eq("project_id", projectId)
    .maybeSingle();

  if (!sb) {
    const { data: created, error } = await supabase
      .from("storyboards")
      .insert({
        owner_id: userId,
        project_id: projectId,
        settings: nextSettings as unknown as Json,
        settings_version: 1,
      })
      .select("id, settings, settings_version")
      .single();
    if (error || !created) throw new Error(error?.message || "Could not create cloud storyboard.");
    sb = created;
  } else if (JSON.stringify(sb.settings) !== JSON.stringify(nextSettings)) {
    const nextVer = sb.settings_version + 1;
    const { data: updated, error } = await supabase
      .from("storyboards")
      .update({
        settings: nextSettings as unknown as Json,
        settings_version: nextVer,
      })
      .eq("id", sb.id)
      .eq("settings_version", sb.settings_version)
      .select("id, settings, settings_version")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (updated) {
      sb = updated;
      await supabase.from("storyboard_settings_history").insert({
        owner_id: userId,
        storyboard_id: sb.id,
        version: nextVer,
        settings: nextSettings as unknown as Json,
        changed_by: userId,
        source: "ui",
      });
    }
  }

  let uploadedImages = 0;
  const frameRows = [];
  for (let idx = 0; idx < Math.min(storyboard.frames.length, 80); idx++) {
    const f = storyboard.frames[idx];
    if (!f) continue;
    let assetId: string | null = null;
    if (f.imageKey) {
      const existingAsset = uploadedMap.get(f.imageKey);
      if (existingAsset) {
        assetId = existingAsset;
      } else {
        const dataUrl = images[f.imageKey];
        if (dataUrl && dataUrl.startsWith("data:image/")) {
          const { blob, mimeType, ext } = dataUrlToBlob(dataUrl);
          const safeKey = f.imageKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
          const uploaded = await uploadPrivateAssetWithRetry({
            userId,
            projectId,
            bucket: "storyboard-images",
            type: "image",
            objectSubpath: `frames/${safeKey}.${ext}`,
            blob,
            mimeType,
            metadata: { frameId: f.id, imageKey: f.imageKey, heading: f.heading.slice(0, 120) },
          });
          assetId = uploaded.assetId;
          uploadedMap.set(f.imageKey, assetId);
          uploadedImages += 1;
        }
      }
    }
    const status =
      f.status === "completed" || f.status === "failed" || f.status === "queued" || f.status === "processing" || f.status === "cancelled"
        ? f.status
        : "idle";
    frameRows.push({
      owner_id: userId,
      storyboard_id: sb.id,
      order_index: idx,
      heading: (f.heading || `Scene ${idx + 1}`).slice(0, 200),
      original_prompt: (f.originalPrompt || "").slice(0, 4000),
      edited_prompt: f.editedPrompt ? f.editedPrompt.slice(0, 4000) : null,
      analysis: {
        localFrameId: f.id,
        sceneNumber: f.number,
        description: f.description,
        cameraShot: f.cameraShot,
        cameraDirection: f.cameraDirection,
        lighting: f.lighting,
        mood: f.mood,
        imageKey: f.imageKey ?? null,
      } as unknown as Json,
      status,
      current_asset_id: assetId,
    });
  }

  const { error: delErr } = await supabase
    .from("storyboard_frames")
    .delete()
    .eq("storyboard_id", sb.id);
  if (delErr) throw new Error(delErr.message);

  if (frameRows.length > 0) {
    const { error: insErr } = await supabase.from("storyboard_frames").insert(frameRows);
    if (insErr) throw new Error(insErr.message);
  }

  return {
    storyboardId: sb.id,
    settingsVersion: sb.settings_version,
    syncedFrames: frameRows.length,
    uploadedImages,
  };
}

/** Fetch a short-lived signed URL for an owned storyboard image asset (never public). */
export async function getSignedStoryboardAssetUrl(
  objectPath: string,
  expiresInSeconds = 900,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from("storyboard-images")
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Could not create signed image URL.");
  }
  return data.signedUrl;
}