// Private storyboard images are returned inline on every request, after the
// project grant is rechecked. No bearer link outlives a revoked grant.
export const MAX_INLINE_IMAGE_BYTES = 6 * 1024 * 1024;
export const INLINE_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const STORYBOARD_IMAGE_BUCKET = "storyboard-images";

export type InlineImageAsset = {
  bucket: string;
  object_path: string;
  mime_type: string;
  size_bytes: number;
  project_id: string;
  status: string;
};

export function inlineImageRefusal(asset: InlineImageAsset | null, projectId: string): string | null {
  if (!asset || asset.status !== "ready") return "This frame has no image available.";
  if (asset.project_id !== projectId || asset.bucket !== STORYBOARD_IMAGE_BUCKET) {
    return "This frame has no image available.";
  }
  if (!(INLINE_IMAGE_MIME_TYPES as readonly string[]).includes(asset.mime_type)) {
    return "This image format cannot be returned.";
  }
  if (asset.size_bytes > MAX_INLINE_IMAGE_BYTES) return "This image is too large to return.";
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
