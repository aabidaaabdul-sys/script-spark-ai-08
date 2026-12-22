/** A closed connection is not proof of a completed generation. */
export function parseGenerationEvent(payload: string): { done: boolean; delta: string } {
  if (payload === "[DONE]") return { done: true, delta: "" };
  const parsed: unknown = JSON.parse(payload);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Invalid generation event");
  const event = parsed as Record<string, unknown>;
  if (event["error"]) throw new Error(typeof event["error"] === "string" ? event["error"] : "Generation interrupted");
  if (["language", "progress", "warning"].includes(String(event["type"]))) return { done: false, delta: "" };
  const choices = event["choices"];
  if (!Array.isArray(choices)) throw new Error("Invalid generation event");
  for (const choice of choices) {
    if (choice?.finish_reason === "length" || choice?.finish_reason === "content_filter")
      throw new Error("Generation interrupted");
  }
  const delta: unknown = choices[0]?.delta?.content;
  return { done: false, delta: typeof delta === "string" ? delta : "" };
}
