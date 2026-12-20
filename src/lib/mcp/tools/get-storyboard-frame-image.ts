import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { enforceRateLimit, requireCaller, requireProjectGrant } from "../guards";
import { bytesToBase64, inlineImageRefusal, MAX_INLINE_IMAGE_BYTES } from "../frame-image";

export default defineTool({
  name: "get_storyboard_frame_image",
  title: "Get Storyboard Frame Image",
  description:
    "Return the current private image of one storyboard frame inline. Access is rechecked on every call; no shareable link is issued (scope: storyboard:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
    frameId: z.string().uuid().describe("Storyboard frame UUID from list_storyboard_frames."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId, frameId }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "storyboard:read");

    const { data: sb, error: sbErr } = await supabase
      .from("storyboards")
      .select("id")
      .eq("project_id", projectId)
      .maybeSingle();
    if (sbErr) throw new ToolError(sbErr.message);
    if (!sb) throw new ToolError("This frame has no image available.");

    const { data: frame, error: frameErr } = await supabase
      .from("storyboard_frames")
      .select("id, current_asset_id")
      .eq("id", frameId)
      .eq("storyboard_id", sb.id)
      .maybeSingle();
    if (frameErr) throw new ToolError(frameErr.message);
    if (!frame?.current_asset_id) throw new ToolError("This frame has no image available.");

    const { data: asset, error: assetErr } = await supabase
      .from("assets")
      .select("bucket, object_path, mime_type, size_bytes, project_id, status")
      .eq("id", frame.current_asset_id)
      .maybeSingle();
    if (assetErr) throw new ToolError(assetErr.message);
    const refusal = inlineImageRefusal(asset, projectId);
    if (refusal || !asset) throw new ToolError(refusal ?? "This frame has no image available.");

    const { data: blob, error: dlErr } = await supabase.storage.from(asset.bucket).download(asset.object_path);
    if (dlErr || !blob) throw new ToolError("The image could not be retrieved.");
    if (blob.size > MAX_INLINE_IMAGE_BYTES) throw new ToolError("This image is too large to return.");
    const bytes = new Uint8Array(await blob.arrayBuffer());

    return {
      content: [{ type: "image", data: bytesToBase64(bytes), mimeType: asset.mime_type }],
      structuredContent: { frameId: frame.id, mimeType: asset.mime_type, sizeBytes: bytes.length },
    };
  },
});
