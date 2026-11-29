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
  reference?: { scriptFingerprint: string; dialogueLineId: string; sceneId: string; character: string; voiceId: string };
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
    t.oncomplete = () => { db.close(); resolve(req.result); };
    t.onabort = () => { db.close(); reject(t.error ?? new Error("Audio storage transaction failed.")); };
    t.onerror = () => reject(t.error);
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

export async function getVoiceReferences(sessionId: string, scriptFingerprint: string) {
  const assets = await tx<StoredAudioAsset[]>("audioAssets", "readonly", (s) => s.getAll());
  return assets.filter((asset) => asset.sessionId === sessionId && asset.reference?.scriptFingerprint === scriptFingerprint);
}

/** Removing a timeline reference must not resurrect it on refresh; keep its raw audio for undo. */
export async function unlinkVoiceReferences(sessionId: string, scriptFingerprint: string, dialogueLineId: string) {
  const assets = await getVoiceReferences(sessionId, scriptFingerprint);
  for (const asset of assets) {
    if (asset.reference?.dialogueLineId !== dialogueLineId) continue;
    const unlinked = { ...asset };
    delete unlinked.reference;
    await putAudioAsset(unlinked);
  }
}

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