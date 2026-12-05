/** Safe browser storage helper for Supabase Auth sessions. */
export interface PreviewAuthStorage {
  getItem: (key: string) => string | null | Promise<string | null>;
  setItem: (key: string, value: string) => void | Promise<void>;
  removeItem: (key: string) => void | Promise<void>;
}

/** Undefined when the browser blocks storage, so Supabase keeps the session in memory. */
export function safeBrowserStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const storage = window.localStorage;
    storage.getItem("__scriptforge_storage_probe__");
    return storage;
  } catch {
    return undefined;
  }
}

export function brokeredPreviewStorage(): PreviewAuthStorage | undefined {
  return safeBrowserStorage();
}
