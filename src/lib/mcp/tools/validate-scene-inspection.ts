import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { validateInspectionInput } from "@/lib/storyboard-inspection";

export default defineTool({
  name: "validate_scene_inspection",
  title: "Validate Scene Inspection Input",
  description: "Validate whether a scene image data URL and screenplay context are ready for visual quality inspection.",
  inputSchema: {
    image: z.string().optional().describe("Base64 PNG, JPEG, or WebP data URL of the scene image."),
    heading: z.string().max(200).optional().describe("Scene heading (e.g. INT. OFFICE - NIGHT)."),
    description: z.string().max(1000).optional().describe("Short description of what happens in the scene."),
    keyMoment: z.string().max(500).optional().describe("Primary visual moment to verify."),
    location: z.string().max(400).optional().describe("Location name and details."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: ({ image, heading, description, keyMoment, location }) => {
    const result = validateInspectionInput({
      image,
      scene: {
        heading: heading ?? "",
        description: description ?? "",
        keyMoment: keyMoment ?? "",
        location: location ?? "",
      },
    });
    if (result.ok) {
      return {
        content: [{ type: "text", text: "Scene input is valid and ready for inspection." }],
        structuredContent: { valid: true, details: [] },
      };
    }
    return {
      content: [{ type: "text", text: `${result.failure.title}: ${result.failure.message} ${result.failure.recovery}` }],
      structuredContent: {
        valid: false,
        code: result.failure.code,
        title: result.failure.title,
        message: result.failure.message,
        recovery: result.failure.recovery,
        details: result.failure.details ?? [],
      },
    };
  },
});