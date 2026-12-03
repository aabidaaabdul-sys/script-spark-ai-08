import { imageBytesMatch } from "./request-security";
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
  if (dataUrl.length > 21_000_000 || !["image/png", "image/jpeg", "image/webp"].includes(mimeType))
    throw new Error("Unsupported or oversized image.");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (!imageBytesMatch(bytes, mimeType))
    throw new Error("Image contents do not match the declared type.");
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

  if (storyboard.frames.length > 80)
    throw new Error("Cloud storyboard limit is 80 frames. Your full browser copy is safe.");
  const { data: existingStoryboard, error: readError } = await supabase
    .from("storyboards")
    .select("id, settings, settings_version")
    .eq("project_id", projectId)
    .maybeSingle();

  if (readError) throw new Error("Could not check the cloud storyboard. Please retry.");
  let sb = existingStoryboard;
  if (!sb) {
    const { data: created, error } = await supabase
      .from("storyboards")
      .insert({
        owner_id: userId,
        project_id: projectId,
        settings: nextSettings as unknown as NonNullable<Json>,
        settings_version: 1,
      })
      .select("id, settings, settings_version")
      .single();
    if (error || !created) throw new Error(error?.message || "Could not create cloud storyboard.");
    sb = created;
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
        if (!dataUrl || !dataUrl.startsWith("data:image/"))
          throw new Error(
            "A storyboard image is missing. Your browser copy is safe; cloud save was not completed.",
          );
        if (dataUrl.startsWith("data:image/")) {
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
      f.status === "completed" ||
      f.status === "failed" ||
      f.status === "queued" ||
      f.status === "processing" ||
      f.status === "cancelled"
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
      } as unknown as NonNullable<Json>,
      status,
      current_asset_id: assetId,
    });
  }

  const { data: saved, error: saveError } = await supabase.rpc("save_storyboard_atomic", {
    p_project_id: projectId,
    p_expected_version: sb.settings_version,
    p_settings: nextSettings as unknown as NonNullable<Json>,
    p_frames: frameRows as unknown as NonNullable<Json>,
  });
  if (saveError || !saved || typeof saved !== "object" || Array.isArray(saved))
    throw new Error("Storyboard could not be saved. Your browser copy is safe.");
  if (saved["conflict"] === true)
    throw new Error(
      "Storyboard changed elsewhere. Reload before saving; your browser copy is safe.",
    );
  const savedVersion = typeof saved["version"] === "number" ? saved["version"] : null;
  if (savedVersion === null) throw new Error("Storyboard save was not confirmed.");

  return {
    storyboardId: sb.id,
    settingsVersion: savedVersion,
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
