import { defineTool } from "@lovable.dev/mcp-js";
import { ASPECTS, QUALITY_MODES, SHOT_TYPES, VISUAL_STYLES } from "@/lib/storyboard-types";

export default defineTool({
  name: "list_storyboard_presets",
  title: "List Storyboard Presets",
  description: "List supported visual styles, camera shot types, aspect ratios, and quality modes in ScriptCraft AI.",
  inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: () => {
    const styles = VISUAL_STYLES.map((s) => ({ id: s.id, label: s.label, hint: s.hint }));
    const qualityModes = QUALITY_MODES.map((m) => ({
      id: m.id,
      label: m.label,
      hint: m.hint,
      inspect: m.inspect,
      maxAutoCorrections: m.corrections,
    }));
    const aspects = [...ASPECTS];
    const shotTypes = [...SHOT_TYPES];
    return {
      content: [
        {
          type: "text",
          text: `${styles.length} visual styles, ${shotTypes.length} camera shots, ${aspects.length} aspect ratios, and ${qualityModes.length} quality modes available.`,
        },
      ],
      structuredContent: { styles, shotTypes, aspects, qualityModes },
    };
  },
});