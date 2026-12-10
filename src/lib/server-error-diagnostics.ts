/** Fixed categories only: never serialize exception messages, request URLs, or tokens. */
export function serverErrorCategory(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/Blocked retired Supabase/.test(message)) return "retired_backend_configuration";
  if (/Invalid Supabase|Unexpected Supabase|Supabase URL.*HTTPS/.test(message))
    return "invalid_backend_configuration";
  if (/Missing Supabase|Auth unavailable/.test(message)) return "missing_backend_configuration";
  if (/Cannot find module|not implemented|__dirname/.test(message)) return "runtime_module_failure";
  return "unclassified_server_failure";
}

export function reportServerError(error: unknown, boundary: string, requestId: string): void {
  console.error(
    JSON.stringify({
      event: "server_failure",
      boundary,
      requestId,
      category: serverErrorCategory(error),
    }),
  );
}

export async function reportSwallowedServerError(
  response: Response,
  requestId: string,
): Promise<void> {
  if (response.status < 500 || !response.headers.get("content-type")?.includes("application/json"))
    return;
  try {
    // Inspect only the bounded framework error envelope, not arbitrary provider data.
    const length = Number(response.headers.get("content-length"));
    if (length > 2048) return;
    const reader = response.clone().body?.getReader();
    if (!reader) return;
    const first = await reader.read();
    void reader.cancel().catch(() => {});
    if (!first.value || first.value.byteLength > 2048) return;
    const value = JSON.parse(new TextDecoder().decode(first.value)) as {
      unhandled?: unknown;
      message?: unknown;
    };
    if (value.unhandled === true && value.message === "HTTPError") {
      reportServerError(
        new Error("Framework swallowed the original exception"),
        "framework_response",
        requestId,
      );
    }
  } catch {
    /* Diagnostics must never replace the original response. */
  }
}
