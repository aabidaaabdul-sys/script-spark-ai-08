import { defineMcp } from "@lovable.dev/mcp-js";
import parseScreenplayTool from "./tools/parse-screenplay";
import listStoryboardPresetsTool from "./tools/list-storyboard-presets";
import validateSceneInspectionTool from "./tools/validate-scene-inspection";

export default defineMcp({
  name: "scriptcraft-ai",
  title: "ScriptCraft AI",
  version: "0.1.0",
  instructions:
    "Public stateless tools for ScriptCraft AI: parse screenplays into scenes (`parse_screenplay`), list storyboard styles/shots/aspect ratios/quality modes (`list_storyboard_presets`), and validate scene inspection inputs (`validate_scene_inspection`). User drafts and storyboards are stored only in each user's browser and are not exposed by this server.",
  tools: [parseScreenplayTool, listStoryboardPresetsTool, validateSceneInspectionTool],
});