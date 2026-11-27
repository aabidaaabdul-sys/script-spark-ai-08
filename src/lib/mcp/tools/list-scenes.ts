import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { decodeOffsetCursor, enforceRateLimit, requireCaller, requireProjectGrant, wrapUntrustedContent } from "../guards";

export default defineTool({
  name: "list_scenes",
  title: "List Scenes",
  description: "List parsed scenes for an authorized script version (scope: script:read).",
  inputSchema: {
    versionId: z.string().uuid().describe("Script version UUID."),
    cursor: z.string().max(16).optional().describe("Pagination offset cursor."),
    limit: z.number().int().min(1).max(50).optional().describe("Page size (default 25, max 50)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ versionId, cursor, limit }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);

    const { data: ver, error: vErr } = await supabase
      .from("script_versions")
      .select("id, project_id")
      .eq("id", versionId)
      .maybeSingle();
    if (vErr) throw new ToolError(vErr.message);
    if (!ver) throw new ToolError("Script version not found.");
    await requireProjectGrant(supabase, clientId, ver.project_id, "script:read");

    const offset = decodeOffsetCursor(cursor);
    const pageSize = limit ?? 25;
    const { data, error } = await supabase
      .from("scenes")
      .select("id, scene_key, number, heading, int_ext, location, time_of_day")
      .eq("script_version_id", versionId)
      .order("number", { ascending: true })
      .range(offset, offset + pageSize);
    if (error) throw new ToolError(error.message);

    const scenes = (data ?? []).slice(0, pageSize).map((s) => ({
      id: s.id,
      sceneKey: s.scene_key,
      number: s.number,
      intExt: s.int_ext,
      timeOfDay: s.time_of_day,
      heading: wrapUntrustedContent(`scene_heading:${s.id}`, s.heading),
      location: wrapUntrustedContent(`scene_location:${s.id}`, s.location),
    }));
    const nextCursor = (data?.length ?? 0) > pageSize ? String(offset + pageSize) : null;
    return {
      content: [{ type: "text", text: `Found ${scenes.length} scene(s).` }],
      structuredContent: { scenes, nextCursor },
    };
  },
});