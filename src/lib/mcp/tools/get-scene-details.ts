import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { enforceRateLimit, requireCaller, requireProjectGrant, wrapUntrustedContent } from "../guards";

export default defineTool({
  name: "get_scene_details",
  title: "Get Scene Details",
  description: "Read action and dialogue lines for one authorized scene (scope: script:read).",
  inputSchema: {
    sceneId: z.string().uuid().describe("Scene UUID."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ sceneId }, ctx) => {
    const { clientId, supabase } = requireCaller(ctx);
    await enforceRateLimit(supabase, clientId);

    const { data: scene, error } = await supabase
      .from("scenes")
      .select("id, script_version_id, scene_key, number, heading, int_ext, location, time_of_day, action")
      .eq("id", sceneId)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!scene) throw new ToolError("Scene not found.");

    const { data: ver } = await supabase
      .from("script_versions")
      .select("project_id")
      .eq("id", scene.script_version_id)
      .maybeSingle();
    if (!ver) throw new ToolError("Parent script version not found.");
    await requireProjectGrant(supabase, clientId, ver.project_id, "script:read");

    const { data: dialogue } = await supabase
      .from("dialogue_lines")
      .select("id, element_key, character_name, parenthetical, text, order_index")
      .eq("scene_id", sceneId)
      .order("order_index", { ascending: true })
      .limit(100);

    return {
      content: [{ type: "text", text: `Scene ${scene.number}: ${dialogue?.length ?? 0} dialogue line(s).` }],
      structuredContent: {
        scene: {
          id: scene.id,
          projectId: ver.project_id,
          number: scene.number,
          intExt: scene.int_ext,
          timeOfDay: scene.time_of_day,
          heading: wrapUntrustedContent("heading", scene.heading),
          location: wrapUntrustedContent("location", scene.location),
          action: wrapUntrustedContent("action", scene.action.slice(0, 4000)),
          dialogue: (dialogue ?? []).map((d) => ({
            id: d.id,
            elementKey: d.element_key,
            orderIndex: d.order_index,
            character: d.character_name,
            parenthetical: d.parenthetical ?? null,
            line: wrapUntrustedContent(`dialogue:${d.id}`, d.text.slice(0, 1000)),
          })),
        },
      },
    };
  },
});