import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { parseElements, parseScenes } from "@/lib/screenplay";

export default defineTool({
  name: "parse_screenplay",
  title: "Parse Screenplay",
  description: "Deterministically parse screenplay text into structured scenes, cast lists, and formatted screenplay elements.",
  inputSchema: {
    script: z.string().min(1).max(200_000).describe("Screenplay or rough script text to parse."),
    includeElements: z.boolean().optional().describe("Include line-by-line screenplay elements (default false)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: ({ script, includeElements }) => {
    const scenes = parseScenes(script).map((s) => ({
      id: s.id,
      number: s.number,
      heading: s.heading,
      intExt: s.intExt,
      location: s.location,
      timeOfDay: s.timeOfDay,
      characters: [...s.characters],
      dialogueCount: s.dialogue.length,
      actionPreview: s.action.slice(0, 300),
    }));
    const elements = includeElements
      ? parseElements(script).slice(0, 500).map((e) => ({ type: e.type, text: e.text }))
      : [];
    const summary = scenes.length
      ? `Parsed ${scenes.length} scene(s): ${scenes.map((s) => `#${s.number} ${s.heading}`).join("; ")}`
      : "No scenes detected in the provided text.";
    return {
      content: [{ type: "text", text: summary }],
      structuredContent: {
        sceneCount: scenes.length,
        scenes,
        ...(includeElements ? { elements } : {}),
      },
    };
  },
});