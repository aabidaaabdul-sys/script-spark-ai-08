import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { decodeOffsetCursor, enforceRateLimit, requireCaller, requireProjectGrant, wrapUntrustedContent } from "../guards";

export default defineTool({
  name: "list_storyboard_frames",
  title: "List Storyboard Frames",
  description: "List storyboard frames for an authorized project ; fetch each private image with get_storyboard_frame_image, which rechecks access every time (scope: storyboard:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
    cursor: z.string().max(16).optional().describe("Pagination offset cursor."),
    limit: z.number().int().min(1).max(50).optional().describe("Page size (default 20, max 50)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId, cursor, limit }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "storyboard:read");

    const { data: sb, error: sbErr } = await supabase
      .from("storyboards")
      .select("id")
      .eq("project_id", projectId)
      .maybeSingle();
    if (sbErr) throw new ToolError(sbErr.message);
    if (!sb) {
      return {
        content: [{ type: "text", text: "No storyboard found for this project." }],
        structuredContent: { frames: [], nextCursor: null },
      };
    }

    const offset = decodeOffsetCursor(cursor);
    const pageSize = limit ?? 20;
    const { data, error } = await supabase
      .from("storyboard_frames")
      .select("id, order_index, heading, original_prompt, edited_prompt, status, current_asset_id, updated_at")
      .eq("storyboard_id", sb.id)
      .order("order_index", { ascending: true })
      .range(offset, offset + pageSize);
    if (error) throw new ToolError(error.message);

    const slice = (data ?? []).slice(0, pageSize);
    const assetIds = slice.map((f) => f.current_asset_id).filter((id): id is string => Boolean(id));
    const readyAssets = new Set<string>();
    if (assetIds.length) {
      const { data: assets } = await supabase
        .from("assets")
        .select("id")
        .in("id", assetIds)
        .eq("status", "ready");
      for (const a of assets ?? []) readyAssets.add(a.id);
    }

    const frames = slice.map((f) => ({
      id: f.id,
      orderIndex: f.order_index,
      status: f.status,
      updatedAt: f.updated_at,
      heading: wrapUntrustedContent("frame_heading", f.heading),
      prompt: wrapUntrustedContent("frame_prompt", (f.edited_prompt ?? f.original_prompt).slice(0, 2000)),
      hasImage: Boolean(f.current_asset_id && readyAssets.has(f.current_asset_id)),
      imageTool: "get_storyboard_frame_image",
    }));
    const nextCursor = (data?.length ?? 0) > pageSize ? String(offset + pageSize) : null;
    return {
      content: [{ type: "text", text: `Returned ${frames.length} storyboard frame(s).` }],
      structuredContent: {
        storyboardId: sb.id,
        resourceUri: `scriptcraft://projects/${projectId}/storyboards/${sb.id}/frames`,
        frames,
        nextCursor,
      },
    };
  },
});