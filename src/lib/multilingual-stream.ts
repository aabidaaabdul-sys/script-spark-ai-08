import { z } from "zod";
import { LanguageSchema } from "./script-language";

const StreamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("progress"), part: z.number().int().positive(), total: z.number().int().positive() }),
  z.object({ type: z.literal("language"), language: LanguageSchema }),
  z.object({ type: z.literal("preview"), language: LanguageSchema.optional(), screenplay: z.string().optional(), meaning: z.string().optional() }),
  z.object({ type: z.literal("delta"), language: LanguageSchema.optional(), screenplay: z.string().optional(), meaning: z.string().optional() }),
  z.object({ type: z.literal("result"), language: LanguageSchema, screenplay: z.string().min(1), meaning: z.string().min(1) }),
  z.object({ type: z.literal("warning"), message: z.string() }),
]);
export function parseMultilingualEvent(payload: string) {
  if (payload === "[DONE]") return { type: "done" as const };
  const value: unknown = JSON.parse(payload);
  if (value && typeof value === "object" && "error" in value) {
    const language = "language" in value ? LanguageSchema.safeParse(value.language) : null;
    return { type: "error" as const, message: typeof value.error === "string" ? value.error : "Generation interrupted.", language: language?.success ? language.data : null };
  }
  return StreamEventSchema.parse(value);
}