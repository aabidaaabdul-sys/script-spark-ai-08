import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { enforceRateLimit, normalizeStoryboardSettings, requireCaller, requireProjectGrant } from "../guards";

export default defineTool({
  name: "get_storyboard_settings",
  title: "Get Storyboard Settings",
  description: "Read current storyboard visual settings and concurrency version for an authorized project (scope: storyboard:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "storyboard:read");

    const { data: sb, error } = await supabase
      .from("storyboards")
      .select("id, settings, settings_version, updated_at")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!sb) throw new ToolError("Storyboard not found for this project.");

    const settings = normalizeStoryboardSettings(sb.settings);
    return {
      content: [
        {
          type: "text",
          text: `Storyboard v${sb.settings_version}: style=${settings.style}, aspect=${settings.aspect}, quality=${settings.quality}.`,
        },
      ],
      structuredContent: {
        storyboardId: sb.id,
        projectId,
        version: sb.settings_version,
        settings,
        updatedAt: sb.updated_at,
      },
    };
  },
});