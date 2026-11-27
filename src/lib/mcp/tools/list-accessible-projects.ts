import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { decodeOffsetCursor, enforceRateLimit, listGrantedProjectIds, requireCaller } from "../guards";

export default defineTool({
  name: "list_accessible_projects",
  title: "List Accessible Projects",
  description: "List cloud projects explicitly granted to this assistant client (scope: project:read).",
  inputSchema: {
    cursor: z.string().max(16).optional().describe("Pagination offset cursor from a previous call."),
    limit: z.number().int().min(1).max(50).optional().describe("Maximum projects to return (default 20, max 50)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ cursor, limit }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    const grantedIds = await listGrantedProjectIds(supabase, clientId, "project:read");
    if (!grantedIds.length) {
      return {
        content: [{ type: "text", text: "No projects are currently granted to this client." }],
        structuredContent: { projects: [], nextCursor: null },
      };
    }
    const offset = decodeOffsetCursor(cursor);
    const pageSize = limit ?? 20;
    const { data, error } = await supabase
      .from("projects")
      .select("id, title, language, mode, version, updated_at")
      .in("id", grantedIds)
      .order("updated_at", { ascending: false })
      .range(offset, offset + pageSize);
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };

    const rows = (data ?? []).slice(0, pageSize).map((p) => ({
      id: p.id,
      title: p.title,
      language: p.language,
      mode: p.mode,
      version: p.version,
      updatedAt: p.updated_at,
      resourceUri: `scriptcraft://projects/${p.id}`,
    }));
    const nextCursor = (data?.length ?? 0) > pageSize ? String(offset + pageSize) : null;
    return {
      content: [{ type: "text", text: `Found ${rows.length} authorized project(s).` }],
      structuredContent: { projects: rows, nextCursor },
    };
  },
});