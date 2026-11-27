import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { enforceRateLimit, requireCaller, requireProjectGrant } from "../guards";

export default defineTool({
  name: "get_project_overview",
  title: "Get Project Overview",
  description: "Read metadata and summary counts for one authorized project (scope: project:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "project:read");

    const { data: proj, error } = await supabase
      .from("projects")
      .select("id, title, language, mode, version, created_at, updated_at")
      .eq("id", projectId)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!proj) throw new ToolError("Project not found.");

    const [verRes, sbRes] = await Promise.all([
      supabase.from("script_versions").select("id, kind, version_no").eq("project_id", projectId),
      supabase.from("storyboards").select("id, settings_version").eq("project_id", projectId).maybeSingle(),
    ]);
    let frameCount = 0;
    if (sbRes.data?.id) {
      const { count } = await supabase
        .from("storyboard_frames")
        .select("id", { count: "exact", head: true })
        .eq("storyboard_id", sbRes.data.id);
      frameCount = count ?? 0;
    }

    const overview = {
      id: proj.id,
      title: proj.title,
      language: proj.language,
      mode: proj.mode,
      version: proj.version,
      createdAt: proj.created_at,
      updatedAt: proj.updated_at,
      scriptVersionCount: verRes.data?.length ?? 0,
      storyboardId: sbRes.data?.id ?? null,
      storyboardSettingsVersion: sbRes.data?.settings_version ?? null,
      storyboardFrameCount: frameCount,
      resourceUri: `scriptcraft://projects/${proj.id}`,
    };
    return {
      content: [{ type: "text", text: `Project "${proj.title}" (v${proj.version}): ${overview.scriptVersionCount} script version(s), ${frameCount} storyboard frame(s).` }],
      structuredContent: { project: overview },
    };
  },
});