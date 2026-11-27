/** Browser persistence (IndexedDB) for Dubbing Studio sessions, audio blobs, and cached waveform peaks. */
import type { DubbingSession } from "./dubbing-types";

const DB_NAME = "scriptforge-dubbing";
const DB_VER = 1;

export type StoredAudioAsset = {
  id: string;
  sessionId: string;
  kind: "recording" | "generated" | "export";
  mimeType: string;
  size: number;
  sampleRate: number;
  durationMs: number;
  blob: Blob;
  peaks: number[];
  createdAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("sessions")) db.createObjectStore("sessions");
      if (!db.objectStoreNames.contains("audioAssets")) db.createObjectStore("audioAssets");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const putDubbingSession = (session: DubbingSession) =>
  tx("sessions", "readwrite", (s) => s.put(session, session.id));

export const getDubbingSession = (id: string) =>
  tx<DubbingSession | undefined>("sessions", "readonly", (s) => s.get(id) as IDBRequest<DubbingSession | undefined>);

export const putAudioAsset = (asset: StoredAudioAsset) =>
  tx("audioAssets", "readwrite", (s) => s.put(asset, asset.id));

export const getAudioAsset = (id: string) =>
  tx<StoredAudioAsset | undefined>("audioAssets", "readonly", (s) => s.get(id) as IDBRequest<StoredAudioAsset | undefined>);

export const deleteAudioAsset = (id: string) =>
  tx("audioAssets", "readwrite", (s) => s.delete(id));

export async function getStorageUsage(): Promise<{ usedBytes: number; quotaBytes: number; ratio: number } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    const usedBytes = est.usage ?? 0;
    const quotaBytes = est.quota ?? 0;
    return { usedBytes, quotaBytes, ratio: quotaBytes > 0 ? usedBytes / quotaBytes : 0 };
  } catch {
    return null;
  }
}