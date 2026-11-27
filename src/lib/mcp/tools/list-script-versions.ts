import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { decodeOffsetCursor, enforceRateLimit, requireCaller, requireProjectGrant } from "../guards";

export default defineTool({
  name: "list_script_versions",
  title: "List Script Versions",
  description: "List saved script versions for an authorized project (scope: script:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
    kind: z.enum(["original", "structured", "meaning"]).optional().describe("Filter by script version kind."),
    cursor: z.string().max(16).optional().describe("Pagination offset cursor."),
    limit: z.number().int().min(1).max(50).optional().describe("Page size (default 20, max 50)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId, kind, cursor, limit }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "script:read");

    const offset = decodeOffsetCursor(cursor);
    const pageSize = limit ?? 20;
    let query = supabase
      .from("script_versions")
      .select("id, kind, version_no, checksum, created_at, updated_at")
      .eq("project_id", projectId)
      .order("version_no", { ascending: false })
      .range(offset, offset + pageSize);
    if (kind) query = query.eq("kind", kind);

    const { data, error } = await query;
    if (error) throw new ToolError(error.message);

    const versions = (data ?? []).slice(0, pageSize).map((v) => ({
      id: v.id,
      kind: v.kind,
      versionNo: v.version_no,
      checksum: v.checksum,
      createdAt: v.created_at,
      updatedAt: v.updated_at,
      resourceUri: `scriptcraft://projects/${projectId}/scripts/${v.id}`,
    }));
    const nextCursor = (data?.length ?? 0) > pageSize ? String(offset + pageSize) : null;
    return {
      content: [{ type: "text", text: `Found ${versions.length} script version(s).` }],
      structuredContent: { versions, nextCursor },
    };
  },
});