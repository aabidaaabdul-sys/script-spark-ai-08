import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadCloudProjectSnapshot,
  saveDraftToCloudProject,
  type CloudProjectSnapshot,
} from "@/lib/cloud-sync";
import {
  CloudVersionConflictError,
  createIdempotencyKey,
  fingerprintDraft,
  runWithBackoff,
  shouldAllowAutosave,
  type CloudSyncState,
} from "@/lib/cloud-sync-engine";

const CLOUD_LINK_KEY = "scriptforge.cloudProject.v1";
const IMPORT_DISMISSED_KEY = "scriptforge.importDismissed.v1";

type LinkedProject = { id: string; version: number; ownerId: string };

export function useCloudAutosave(opts: {
  userId: string | null;
  title: string;
  language: string;
  mode: string;
  originalScript: string;
  englishScript: string;
  meaningScript: string;
  isGenerating: boolean;
  isTranslating: boolean;
  onApplySnapshot: (snap: CloudProjectSnapshot) => void;
}) {
  const {
    userId,
    title,
    language,
    mode,
    originalScript,
    englishScript,
    meaningScript,
    isGenerating,
    isTranslating,
    onApplySnapshot,
  } = opts;

  const [linked, setLinked] = useState<LinkedProject | null>(null);
  const [syncState, setSyncState] = useState<CloudSyncState>({ status: "local" });
  const [isOnline, setIsOnline] = useState(true);
  const [importDismissed, setImportDismissed] = useState(false);

  const idempotencyKeyRef = useRef<string>(createIdempotencyKey("proj"));
  const lastSavedFingerprintRef = useRef<string>("");
  const inFlightRef = useRef(false);
  const linkedRef = useRef<LinkedProject | null>(null);
  linkedRef.current = linked;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const currentFingerprint = fingerprintDraft({
    title,
    language,
    mode,
    originalScript,
    englishScript,
    meaningScript,
  });
  const hasContent = Boolean(originalScript.trim() || englishScript.trim());

  // Track online/offline browser state
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Restore linked cloud project on refresh for the signed-in owner only (zero network when signed out)
  useEffect(() => {
    setLinked(null);
    setImportDismissed(false);
    lastSavedFingerprintRef.current = "";
    idempotencyKeyRef.current = createIdempotencyKey("proj");
    if (!userId) {
      setLinked(null);
      setSyncState({ status: "local" });
      return;
    }
    let cancelled = false;
    setSyncState({ status: "idle" });
    try {
      const dismissed = sessionStorage.getItem(IMPORT_DISMISSED_KEY);
      if (dismissed === userId) setImportDismissed(true);
      const raw = sessionStorage.getItem(CLOUD_LINK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LinkedProject;
        if (parsed?.id && parsed.ownerId === userId) {
          void loadCloudProjectSnapshot(parsed.id).then((snap) => {
            if (cancelled || !snap) return;
            setLinked({ id: snap.projectId, version: snap.version, ownerId: userId });
            lastSavedFingerprintRef.current = fingerprintDraft({
              title: snap.title,
              language: snap.language,
              mode: snap.mode,
              originalScript: snap.originalScript,
              englishScript: snap.englishScript,
              meaningScript: snap.meaningScript,
            });
            setSyncState({
              status: "saved",
              projectId: snap.projectId,
              version: snap.version,
              savedAt: Date.now(),
            });
          }).catch(() => {
            if (!cancelled) setSyncState({ status: "error", message: "Could not restore the cloud link. Your browser draft is safe; retry or import a new copy." });
          });
        }
      }
    } catch {
      // Ignore corrupt session storage
    }
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persistLink = useCallback((next: LinkedProject | null) => {
    setLinked(next);
    try {
      if (next) sessionStorage.setItem(CLOUD_LINK_KEY, JSON.stringify(next));
      else sessionStorage.removeItem(CLOUD_LINK_KEY);
    } catch {
      // Ignore quota errors
    }
  }, []);

  const performSave = useCallback(
    async (saveOpts?: { forceNew?: boolean; saveKind?: "autosave" | "manual" | "revision" }) => {
      if (!userId) return null;
      if (!hasContent) return null;
      if (isGenerating || isTranslating) return null;
      if (!isOnline) {
        setSyncState({
          status: "offline",
          ...(linkedRef.current ? { projectId: linkedRef.current.id, version: linkedRef.current.version } : {}),
          message: "Offline — your local browser copy is safe and will sync when back online.",
        });
        return null;
      }
      if (inFlightRef.current) return null;
      inFlightRef.current = true;

      const target = saveOpts?.forceNew || linkedRef.current?.ownerId !== userId ? null : linkedRef.current;
      const saveKey = createIdempotencyKey("save");
      if (saveOpts?.forceNew) {
        idempotencyKeyRef.current = createIdempotencyKey("proj");
      }

      try {
        const saved = await runWithBackoff(
          () => {
            if (userIdRef.current !== userId) throw new Error("Sign-in changed. Cloud save stopped.");
            return saveDraftToCloudProject({
              userId,
              ...(target
                ? { projectId: target.id, expectedVersion: target.version }
                : { clientIdempotencyKey: idempotencyKeyRef.current }),
              title,
              language,
              mode,
              originalScript,
              englishScript,
              meaningScript,
              saveKind: saveOpts?.saveKind ?? "autosave",
              saveKey,
            });
          },
          {
            maxAttempts: 3,
            onAttempt: (attempt) =>
              setSyncState({
                status: "saving",
                ...(target ? { projectId: target.id, version: target.version } : {}),
                attempt,
              }),
          },
        );

        if (userIdRef.current !== userId) return null;
        lastSavedFingerprintRef.current = currentFingerprint;
        persistLink({ id: saved.projectId, version: saved.version, ownerId: userId });
        setSyncState({
          status: "saved",
          projectId: saved.projectId,
          version: saved.version,
          savedAt: Date.now(),
        });
        return saved;
      } catch (err) {
        if (userIdRef.current !== userId) return null;
        if (err instanceof CloudVersionConflictError) {
          setSyncState({
            status: "conflict",
            projectId: err.projectId,
            expectedVersion: err.expectedVersion,
            latestVersion: err.latestVersion,
            message: err.message,
          });
        } else {
          setSyncState({
            status: "error",
            ...(target ? { projectId: target.id, version: target.version } : {}),
            message: err instanceof Error ? err.message : "Cloud save failed. Your local copy is safe.",
          });
        }
        return null;
      } finally {
        inFlightRef.current = false;
      }
    },
    [
      currentFingerprint,
      englishScript,
      hasContent,
      isGenerating,
      isOnline,
      isTranslating,
      language,
      meaningScript,
      mode,
      originalScript,
      persistLink,
      title,
      userId,
    ],
  );

  // Debounced autosave once linked to a cloud project (never while generating/translating, never while signed out)
  useEffect(() => {
    const guard = shouldAllowAutosave({
      isSignedIn: Boolean(userId),
      hasCloudLink: Boolean(linked && linked.ownerId === userId),
      hasContent,
      isGenerating,
      isTranslating,
      isOnline,
    });
    if (!guard.allow) {
      if (guard.reason === "offline" && linked) {
        setSyncState({
          status: "offline",
          projectId: linked.id,
          version: linked.version,
          message: "Offline — saved locally. Will retry automatically when reconnected.",
        });
      }
      return;
    }
    if (syncState.status === "conflict" || syncState.status === "error") return;
    if (currentFingerprint === lastSavedFingerprintRef.current) return;

    const timer = window.setTimeout(() => {
      void performSave({ saveKind: "autosave" });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    currentFingerprint,
    hasContent,
    isGenerating,
    isOnline,
    isTranslating,
    linked,
    performSave,
    syncState.status,
    userId,
  ]);

  const reloadFromCloud = useCallback(async () => {
    if (!userId || !linkedRef.current) return false;
    const snap = await loadCloudProjectSnapshot(linkedRef.current.id);
    if (!snap) return false;
    onApplySnapshot(snap);
    lastSavedFingerprintRef.current = fingerprintDraft({
      title: snap.title,
      language: snap.language,
      mode: snap.mode,
      originalScript: snap.originalScript,
      englishScript: snap.englishScript,
      meaningScript: snap.meaningScript,
    });
    persistLink({ id: snap.projectId, version: snap.version, ownerId: userId });
    setSyncState({
      status: "saved",
      projectId: snap.projectId,
      version: snap.version,
      savedAt: Date.now(),
    });
    return true;
  }, [onApplySnapshot, persistLink, userId]);

  const dismissImportPrompt = useCallback(() => {
    setImportDismissed(true);
    if (userId) {
      try {
        sessionStorage.setItem(IMPORT_DISMISSED_KEY, userId);
      } catch {
        // ignore
      }
    }
  }, [userId]);

  const showImportPrompt =
    Boolean(userId) && !linked && hasContent && !importDismissed && !isGenerating;

  return {
    cloudProject: linked,
    syncState,
    showImportPrompt,
    saveNow: () => performSave({ saveKind: "manual" }),
    saveAsNewCopy: () => performSave({ forceNew: true, saveKind: "manual" }),
    reloadFromCloud,
    dismissImportPrompt,
  };
}