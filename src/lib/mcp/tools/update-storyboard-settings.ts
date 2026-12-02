import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import type { Json } from "@/integrations/supabase/types";
import {
  enforceRateLimit,
  logMcpAudit,
  normalizeStoryboardSettings,
  requireCaller,
  requireProjectGrant,
  validateSettingsPatch,
} from "../guards";

export default defineTool({
  name: "update_storyboard_settings",
  title: "Update Storyboard Settings",
  description: "Apply validated allow-listed storyboard setting updates with optimistic concurrency check and audit trail (scope: storyboard:write).",
  inputSchema: {
    projectId: z.string().uuid().describe("Project UUID."),
    expectedVersion: z.number().int().min(1).describe("Current settings_version from get_storyboard_settings."),
    patch: z
      .object({
        style: z.string().max(40).optional(),
        customStyle: z.string().max(300).optional(),
        aspect: z.string().max(16).optional(),
        quality: z.string().max(24).optional(),
      })
      .strict()
      .describe("Allow-listed storyboard settings fields to update."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async ({ projectId, expectedVersion, patch }, ctx) => {
    const { userId, clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);
    await requireProjectGrant(supabase, clientId, projectId, "storyboard:write");

    const cleanPatch = validateSettingsPatch(patch);
    const { data: sb, error } = await supabase
      .from("storyboards")
      .select("id, settings, settings_version")
      .eq("project_id", projectId)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!sb) throw new ToolError("Storyboard not found for this project.");
    if (sb.settings_version !== expectedVersion) {
      throw new ToolError(
        `Version conflict: expected v${expectedVersion}, but current settings version is v${sb.settings_version}. Read latest settings and retry.`,
      );
    }

    const merged = { ...normalizeStoryboardSettings(sb.settings), ...cleanPatch };
    const { data: saved, error: saveError } = await supabase.rpc("update_agent_storyboard_settings", {
      p_project_id: projectId, p_expected_version: expectedVersion, p_settings: merged as unknown as Json,
    });
    if (saveError || !saved || typeof saved !== "object" || Array.isArray(saved)) throw new ToolError("Storyboard update failed. No partial change was saved.");
    if (saved["conflict"] === true) throw new ToolError("Concurrent modification detected. Reload settings and retry.");
    const nextVersion = typeof saved["version"] === "number" ? saved["version"] : expectedVersion + 1;

    return {
      content: [{ type: "text", text: `Updated storyboard settings to v${nextVersion}.` }],
      structuredContent: {
        storyboardId: sb.id,
        projectId,
        version: nextVersion,
        settings: merged,
        updatedAt: saved["updatedAt"] ?? null,
      },
    };
  },
});