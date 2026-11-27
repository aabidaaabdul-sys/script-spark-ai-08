import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import {
  enforceRateLimit,
  normalizeStoryboardSettings,
  requireCaller,
  requireProjectGrant,
  validateSettingsPatch,
} from "../guards";

export default defineTool({
  name: "propose_storyboard_changes",
  title: "Propose Storyboard Changes",
  description: "Preview a non-mutating diff of proposed storyboard setting changes before applying them (scope: storyboard:read).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
    patch: z
      .object({
        style: z.string().max(40).optional(),
        customStyle: z.string().max(300).optional(),
        aspect: z.string().max(16).optional(),
        quality: z.string().max(24).optional(),
      })
      .strict()
      .describe("Proposed settings fields to compare against current values."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ projectId, patch }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "storyboard:read");

    const cleanPatch = validateSettingsPatch(patch);
    const { data: sb, error } = await supabase
      .from("storyboards")
      .select("id, settings, settings_version")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!sb) throw new ToolError("Storyboard not found for this project.");

    const current = normalizeStoryboardSettings(sb.settings);
    const proposed = { ...current, ...cleanPatch };
    const diff = (Object.keys(cleanPatch) as (keyof typeof current)[]).map((field) => ({
      field,
      before: current[field],
      after: proposed[field],
      changed: current[field] !== proposed[field],
    }));

    return {
      content: [
        {
          type: "text",
          text: `Non-mutating proposal against v${sb.settings_version}: ${diff.filter((d) => d.changed).length} field(s) would change. Call update_storyboard_settings with expectedVersion=${sb.settings_version} to apply.`,
        },
      ],
      structuredContent: {
        applied: false,
        currentVersion: sb.settings_version,
        diff,
        proposedSettings: proposed,
      },
    };
  },
});