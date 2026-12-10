import { reportServerError, reportSwallowedServerError } from "./lib/server-error-diagnostics";

type ServerEntry = {
  fetch: (request: Request, ...args: unknown[]) => Response | Promise<Response>;
};
let entryPromise: Promise<ServerEntry> | undefined;

function getEntry(): Promise<ServerEntry> {
  entryPromise ??= import("@tanstack/react-start/server-entry")
    .then((module) => module.default as ServerEntry)
    .catch((error: unknown) => {
      entryPromise = undefined;
      throw error;
    });
  return entryPromise;
}

export default {
  async fetch(request: Request, ...args: unknown[]) {
    const requestId = crypto.randomUUID();
    try {
      const entry = await getEntry();
      const response = await entry.fetch(request, ...args);
      await reportSwallowedServerError(response, requestId);
      return response;
    } catch (error) {
      reportServerError(error, "server_entry", requestId);
      // Preserve the failure, rather than returning a fake successful page.
      throw error;
    }
  },
};
