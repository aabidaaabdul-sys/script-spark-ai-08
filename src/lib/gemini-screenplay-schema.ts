/** Exact paired-output contract shared by Google requests, without server credentials. */
export const GEMINI_SCREENPLAY_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["language", "characters", "screenplay", "meaning", "warning"],
  properties: {
    language: { type: "object", additionalProperties: false,
      required: ["originalLanguage", "primaryLanguage", "code", "mixed", "languages", "confidence", "rtl"],
      properties: {
        originalLanguage: { type: "string" }, primaryLanguage: { type: "string" }, code: { type: "string" },
        mixed: { type: "boolean" }, languages: { type: "array", items: { type: "string" } },
        confidence: { type: "string", enum: ["high", "uncertain", "insufficient"] }, rtl: { type: "boolean" },
      },
    },
    characters: { type: "array", items: { type: "string" } }, screenplay: { type: "string" },
    meaning: { type: "string" }, warning: { type: "string" },
  },
} as const;
