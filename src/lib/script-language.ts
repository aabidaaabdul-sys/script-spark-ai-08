import { z } from "zod";

export const INPUT_LANGUAGES = [
  "English", "Hindi", "Hinglish", "Urdu", "German", "French", "Spanish", "Portuguese",
  "Italian", "Russian", "Arabic", "Chinese", "Japanese", "Korean", "Turkish", "Indonesian",
  "Bengali", "Punjabi", "Marathi", "Tamil", "Telugu", "Gujarati", "Persian", "Hebrew",
  "Vietnamese", "Thai", "Ukrainian", "Polish", "Dutch", "Other",
] as const;

export const LanguageSchema = z.object({
  originalLanguage: z.string().min(2).max(80),
  primaryLanguage: z.string().min(2).max(80),
  code: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
  mixed: z.boolean(),
  languages: z.array(z.string().min(2).max(80)).min(1).max(12),
  confidence: z.enum(["high", "uncertain", "insufficient"]),
  rtl: z.boolean(),
}).strict();
export type ScriptLanguage = z.infer<typeof LanguageSchema>;

export function languageLabel(language: string): string {
  return language.charAt(0).toUpperCase() + language.slice(1);
}
export function isRtlLanguage(language: string): boolean {
  return /^(arabic|urdu|persian|hebrew|pashto|ar|ur|fa|he|ps)(-|$)/i.test(language);
}
export const LANGUAGE_STORAGE_KEY = "scriptforge.language.v1";

/** Outputs and their language are a single committed unit, never a partial draft. */
export function restoreLanguage(storage: Pick<Storage, "getItem">): ScriptLanguage | null {
  try {
    const parsed = LanguageSchema.safeParse(JSON.parse(storage.getItem(LANGUAGE_STORAGE_KEY) ?? "null"));
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}