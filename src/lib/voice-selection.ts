import { z } from "zod";

// Server authority: exactly the existing Voice Studio presets and casting pools.
export const NARRATOR_VOICE_IDS = [
  "JBFqnCBsd6RMkjVDRZzb", "nPczCjzI2devNBz1zQrb", "TX3LPaxmHKxFdv7VOQHJ",
  "onwK4e9ZLuTAKqWW03F9", "bIHbv24MWmeRgasZH58o", "cjVigY5qzO86Huf0OWal",
  "iP95p4xoKVk53GoZ742B", "CwhRBWXzGAHq8TQ4Fs17", "kPtEHAvRnjUJFv7SK9WI",
] as const;
export const CHARACTER_VOICE_IDS = [
  "TX3LPaxmHKxFdv7VOQHJ", "IKne3meq5aSn9XLyUdCD", "N2lVS1w4EtoT3dr4eOWO",
  "iP95p4xoKVk53GoZ742B", "cjVigY5qzO86Huf0OWal", "onwK4e9ZLuTAKqWW03F9",
  "bIHbv24MWmeRgasZH58o", "pqHfZKP75CvOlQylNhV4", "EXAVITQu4vr4xnSDxMaL",
  "FGY2WhTYpPnrIDTdsKH5", "Xb7hH8MSUJpSbSDYk0k2", "XrExE9yKIg1WjnnlVkGX",
  "cgSgspJ2msm6clMCkdW9", "pFZP5JQG7iQjIQuC4Bku",
] as const;

export const ApprovedSpeechVoiceSchema = z.enum([...NARRATOR_VOICE_IDS, ...CHARACTER_VOICE_IDS]);

export const VoiceSelectionSchema = z.object({
  narratorVoiceId: z.enum(NARRATOR_VOICE_IDS),
  defaultMaleVoiceId: z.enum(CHARACTER_VOICE_IDS).optional(),
  defaultFemaleVoiceId: z.enum(CHARACTER_VOICE_IDS).optional(),
  overrides: z.array(z.object({
    character: z.string().min(1).max(80),
    voiceId: z.enum(CHARACTER_VOICE_IDS),
  }).strict()).max(60).default([]),
}).strict();