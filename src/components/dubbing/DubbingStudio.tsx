import { generationFetch } from "@/lib/generation-fetch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HardDrive, Mic2 } from "lucide-react";
import { hash } from "@/lib/screenplay";
import {
  createEmptySession,
  DEFAULT_CLIP_EDITS,
  effectiveClipDurationMs,
  extractDialogueLines,
  type AudioClip,
  type AudioTrack,
  type ClipEdits,
  type DialogueLineItem,
  type DubbingSession,
  type ExportScope,
  type PreviewMode,
  type RecordingTake,
  type SampleRate,
} from "@/lib/dubbing-types";
import {
  deleteAudioAsset,
  getAudioAsset,
  getDubbingSession,
  getVoiceReferences,
  getStorageUsage,
  putAudioAsset,
  putDubbingSession,
  unlinkVoiceReferences,
} from "@/lib/dubbing-store";
import { computeWaveformPeaks, type WavBitDepth } from "@/lib/audio/wav";
import { suggestAlignment, type AlignmentSuggestion } from "@/lib/audio/dsp";
import { decodeAudioToFloat, renderMix, type DecodedClipAudio } from "@/lib/audio/render";
import type { RecordedTakeResult } from "@/lib/audio/recorder";
import { MicRecorder } from "./MicRecorder";
import { DialogueSidebar } from "./DialogueSidebar";
import { TimelinePanel } from "./TimelinePanel";
import { ClipInspector } from "./ClipInspector";
import { MixerBar } from "./MixerBar";
import { linkVoiceReferences, saveVoiceReference, VOICE_REFERENCE_SAVED } from "@/lib/voiceover-reference";

export function DubbingStudio({
  englishScript,
  originalScript,
  onSessionSaved,
}: {
  englishScript: string;
  originalScript: string;
  onSessionSaved?: (session: DubbingSession) => void;
}) {
  const activeScript = englishScript.trim() || originalScript.trim();
  const lines = useMemo(() => extractDialogueLines(activeScript), [activeScript]);
  const scriptHash = useMemo(() => hash(activeScript.slice(0, 4000) || "empty"), [activeScript]);

  const [session, setSession] = useState<DubbingSession>(() => createEmptySession(scriptHash));
  const [undoStack, setUndoStack] = useState<DubbingSession[]>([]);
  const [redoStack, setRedoStack] = useState<DubbingSession[]>([]);
  const [sceneFilter, setSceneFilter] = useState("all");
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [zoomPxPerSec, setZoomPxPerSec] = useState(90);
  const [showFrames, setShowFrames] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("mix");
  const [playing, setPlaying] = useState(false);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [lastPeak, setLastPeak] = useState<{ db: number | null; clipping: boolean }>({ db: null, clipping: false });
  const [generatingLineId, setGeneratingLineId] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<AlignmentSuggestion | null>(null);
  const [storageInfo, setStorageInfo] = useState<{ usedMb: number; ratio: number } | null>(null);
  const [exportState, setExportState] = useState<{
    busy: boolean;
    pct: number;
    stage: string;
    error: string | null;
    url: string | null;
    filename: string;
  }>({ busy: false, pct: 0, stage: "", error: null, url: null, filename: "" });

  const decodedCacheRef = useRef<Map<string, DecodedClipAudio>>(new Map());
  const [peaksByAsset, setPeaksByAsset] = useState<Map<string, number[]>>(() => new Map());
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const recordTriggerRef = useRef<(() => void) | null>(null);
  const rafPlayRef = useRef<number | null>(null);
  const [readySessionId, setReadySessionId] = useState<string | null>(null);

  const refreshStorage = useCallback(async () => {
    const usage = await getStorageUsage();
    if (usage) setStorageInfo({ usedMb: usage.usedBytes / (1024 * 1024), ratio: usage.ratio });
  }, []);

  const decodeBlobIntoCache = useCallback(async (assetKey: string, blob: Blob): Promise<DecodedClipAudio> => {
    const cached = decodedCacheRef.current.get(assetKey);
    if (cached) return cached;
    const ctx = new AudioContext();
    try {
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const decoded = decodeAudioToFloat(buf);
      decodedCacheRef.current.set(assetKey, decoded);
      return decoded;
    } finally {
      void ctx.close().catch(() => {});
    }
  }, []);

  // Load persisted IndexedDB session when script changes
  useEffect(() => {
    const targetId = `dub-${scriptHash}`;
    setReadySessionId(null);
    let cancelled = false;
    (async () => {
      try {
        const saved = await getDubbingSession(targetId);
        if (cancelled) return;
        const references = await getVoiceReferences(targetId, hash(activeScript));
        if (cancelled) return;
        const next = linkVoiceReferences(saved ?? createEmptySession(scriptHash), references, lines);
        setSession(next);
        setUndoStack([]);
        setRedoStack([]);
        const assetIds = new Set([...next.clips.map((c) => c.assetKey), ...next.takes.map((t) => t.assetKey)]);
        const peakMap = new Map<string, number[]>();
        for (const id of assetIds) {
          const asset = await getAudioAsset(id);
          if (asset && !cancelled) {
            peakMap.set(id, asset.peaks);
            void decodeBlobIntoCache(id, asset.blob).catch(() => {});
          }
        }
        if (!cancelled) { setPeaksByAsset(peakMap); setReadySessionId(targetId); }
        await refreshStorage();
      } catch {
        if (!cancelled) toast.error("Could not restore dubbing audio from browser storage. Refresh to retry.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeScript, lines, decodeBlobIntoCache, refreshStorage, scriptHash]);

  // Both studios use the same lossless take store and generated reference assets.
  useEffect(() => {
    if (readySessionId !== `dub-${scriptHash}`) return;
    let cancelled = false;
    const loadReferences = async () => {
      try {
        const assets = await getVoiceReferences(readySessionId, hash(activeScript));
        for (const asset of assets) {
          await decodeBlobIntoCache(asset.id, asset.blob);
        }
        if (cancelled) return;
        setPeaksByAsset((prev) => {
          const next = new Map(prev);
          for (const asset of assets) next.set(asset.id, asset.peaks);
          return next;
        });
        setSession((prev) => prev.id === readySessionId ? linkVoiceReferences(prev, assets, lines) : prev);
      } catch {
        if (!cancelled) toast.error("Could not load the line’s reference audio. Refresh to retry.");
      }
    };
    const onSaved = (event: Event) => {
      if ((event as CustomEvent<string>).detail === readySessionId) void loadReferences();
    };
    window.addEventListener(VOICE_REFERENCE_SAVED, onSaved);
    void loadReferences();
    return () => { cancelled = true; window.removeEventListener(VOICE_REFERENCE_SAVED, onSaved); };
  }, [activeScript, lines, readySessionId, scriptHash, decodeBlobIntoCache]);

  // Auto-select first dialogue line when script updates
  useEffect(() => {
    if (lines.length && (!activeLineId || !lines.some((l) => l.id === activeLineId))) {
      const firstLine = lines[0];
      if (firstLine) setActiveLineId(firstLine.id);
    }
  }, [activeLineId, lines]);

  // Persist session to IndexedDB with short debounce
  useEffect(() => {
    if (readySessionId !== session.id || session.id !== `dub-${scriptHash}`) return;
    const t = window.setTimeout(() => {
      void putDubbingSession(session).catch(() => {});
      onSessionSaved?.(session);
    }, 300);
    return () => clearTimeout(t);
  }, [onSessionSaved, session, readySessionId, scriptHash]);

  const commitSession = useCallback((updater: (prev: DubbingSession) => DubbingSession, pushUndo = true) => {
    setSession((prev) => {
      const next = { ...updater(prev), updatedAt: Date.now(), version: prev.version + 1 };
      if (pushUndo) {
        setUndoStack((s) => [...s.slice(-29), prev]);
        setRedoStack([]);
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      if (!previous) return stack;
      setRedoStack((r) => [...r.slice(-29), session]);
      setSession(previous);
      return stack.slice(0, -1);
    });
  }, [session]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      if (!next) return stack;
      setUndoStack((u) => [...u.slice(-29), session]);
      setSession(next);
      return stack.slice(0, -1);
    });
  }, [session]);

  const activeLine = useMemo(() => lines.find((l) => l.id === activeLineId) ?? null, [activeLineId, lines]);
  const selectedClip = useMemo(() => session.clips.find((c) => c.id === selectedClipId) ?? null, [selectedClipId, session.clips]);

  // Handle newly recorded microphone take (lossless WAV saved to IndexedDB, never mutated)
  const handleTakeRecorded = useCallback(
    async (res: RecordedTakeResult) => {
      if (!activeLine) {
        toast.error("Select a dialogue line before recording.");
        return;
      }
      const assetKey = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const peaks = computeWaveformPeaks(res.samples, 220);
      decodedCacheRef.current.set(assetKey, { sampleRate: res.sampleRate, channels: [res.samples] });
      setPeaksByAsset((m) => new Map(m).set(assetKey, peaks));

      await putAudioAsset({
        id: assetKey,
        sessionId: session.id,
        kind: "recording",
        mimeType: "audio/wav",
        size: res.blob.size,
        sampleRate: res.sampleRate,
        durationMs: res.durationMs,
        blob: res.blob,
        peaks,
        createdAt: Date.now(),
      });

      const existingTakes = session.takes.filter((t) => t.dialogueLineId === activeLine.id);
      const takeNo = existingTakes.reduce((m, t) => Math.max(m, t.takeNo), 0) + 1;
      const takeId = `take-${Date.now()}-${takeNo}`;
      const newTake: RecordingTake = {
        id: takeId,
        dialogueLineId: activeLine.id,
        character: activeLine.character,
        takeNo,
        performerLabel: "Me",
        durationMs: res.durationMs,
        sampleRate: res.sampleRate,
        channels: 1,
        codec: "audio/wav",
        assetKey,
        notes: "",
        status: "selected",
        createdAt: Date.now(),
      };

      // Align initial placement with reference voiceover for this line if present, else after last clip
      const refClip = session.clips.find((c) => c.dialogueLineId === activeLine.id && c.kind === "generated");
      const fallbackStart = session.clips.reduce(
        (m, c) => Math.max(m, c.edits.offsetMs + effectiveClipDurationMs(c.rawDurationMs, c.edits) + 250),
        0,
      );
      const clipId = `clip-${takeId}`;

      commitSession((prev) => {
        // Ensure a character recording track exists
        let recTrack = prev.tracks.find((t) => t.kind === "recorded" && t.character === activeLine.character);
        const tracks = [...prev.tracks];
        if (!recTrack) {
          const generic = tracks.find((t) => t.id === "trk-recorded");
          if (generic && !generic.character) {
            generic.character = activeLine.character;
            generic.name = `${activeLine.character} (Rec)`;
            recTrack = generic;
          } else {
            recTrack = {
              id: `trk-rec-${hash(activeLine.character)}`,
              name: `${activeLine.character} (Rec)`,
              kind: "recorded",
              character: activeLine.character,
              gainDb: 0,
              pan: 0,
              mute: false,
              solo: false,
              orderIndex: tracks.length,
            };
            tracks.push(recTrack);
          }
        }
        const updatedTakes = prev.takes.map((t) =>
          t.dialogueLineId === activeLine.id && t.status === "selected" ? { ...t, status: "draft" as const } : t,
        );
        const newClip: AudioClip = {
          id: clipId,
          trackId: recTrack.id,
          dialogueLineId: activeLine.id,
          sceneId: activeLine.sceneId,
          kind: "recorded",
          takeId,
          assetKey,
          label: `${activeLine.character} · Take ${takeNo}`,
          rawDurationMs: res.durationMs,
          edits: { ...DEFAULT_CLIP_EDITS, offsetMs: refClip ? refClip.edits.offsetMs : fallbackStart },
          version: 1,
        };
        const markers = prev.markers.some((m) => m.dialogueLineId === activeLine.id)
          ? prev.markers
          : [...prev.markers, { id: `mk-${activeLine.id}`, timeMs: newClip.edits.offsetMs, label: `Sc${activeLine.sceneNumber} ${activeLine.character}`, dialogueLineId: activeLine.id }];
        return { ...prev, tracks, takes: [...updatedTakes, newTake], clips: [...prev.clips, newClip], markers };
      });
      setSelectedClipId(clipId);
      await refreshStorage();
      toast.success(`Saved Take ${takeNo} (${(res.durationMs / 1000).toFixed(2)}s WAV)`);
    },
    [activeLine, commitSession, refreshStorage, session.clips, session.id, session.takes],
  );

  // Generate reference voiceover for a dialogue line via existing server-only /api/voice route
  const handleGenerateReference = useCallback(
    async (line: DialogueLineItem) => {
      setGeneratingLineId(line.id);
      try {
        const res = await generationFetch("/api/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            script: `${line.character}\n${line.text}`,
            narratorVoiceId: "TX3LPaxmHKxFdv7VOQHJ",
            speed: 1.0,
            stability: 0.45,
            similarity: 0.8,
            style: 0.35,
            model: "eleven_multilingual_v2",
            vibe: "drama",
          }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          throw new Error(j.error || `Reference voice generation failed (${res.status})`);
        }
        const blob = await res.blob();
        if (!blob.size) throw new Error("Empty voiceover returned.");
        await saveVoiceReference(activeScript, line, "TX3LPaxmHKxFdv7VOQHJ", blob);
        await refreshStorage();
        toast.success(`Reference voice ready for ${line.character}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not generate reference voice.");
      } finally {
        setGeneratingLineId(null);
      }
    },
    [activeScript, refreshStorage],
  );

  // Play / Pause actual processed mix
  const stopPlayback = useCallback(() => {
    if (rafPlayRef.current !== null) cancelAnimationFrame(rafPlayRef.current);
    rafPlayRef.current = null;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setPlaying(false);
    setPlayheadMs(0);
  }, []);

  const handlePlayPause = useCallback(async () => {
    if (playing && audioElRef.current) {
      audioElRef.current.pause();
      if (rafPlayRef.current !== null) cancelAnimationFrame(rafPlayRef.current);
      setPlaying(false);
      return;
    }
    if (!session.clips.length) {
      toast.error("Record a take or generate a reference voice first.");
      return;
    }
    setRenderingPreview(true);
    try {
      // Ensure all clip assets are decoded in cache
      for (const c of session.clips) {
        if (!decodedCacheRef.current.has(c.assetKey)) {
          const asset = await getAudioAsset(c.assetKey);
          if (asset) await decodeBlobIntoCache(c.assetKey, asset.blob);
        }
      }
      const rendered = await renderMix({
        tracks: session.tracks,
        clips: session.clips,
        decodedAssets: decodedCacheRef.current,
        sampleRate: session.sampleRate,
        masterGainDb: session.masterGainDb,
        previewMode,
        scope: "project",
        bitDepth: 16,
      });
      setLastPeak({ db: rendered.peakDb, clipping: rendered.clipping });
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(rendered.wavBlob);
      previewUrlRef.current = url;
      if (!audioElRef.current) audioElRef.current = new Audio();
      const audio = audioElRef.current;
      audio.src = url;
      audio.currentTime = Math.min(playheadMs / 1000, Math.max(0, rendered.durationMs / 1000 - 0.05));
      audio.onended = () => {
        if (rafPlayRef.current !== null) cancelAnimationFrame(rafPlayRef.current);
        setPlaying(false);
      };
      await audio.play();
      setPlaying(true);
      const tick = () => {
        if (!audio.paused) {
          setPlayheadMs(audio.currentTime * 1000);
          rafPlayRef.current = requestAnimationFrame(tick);
        }
      };
      rafPlayRef.current = requestAnimationFrame(tick);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Playback render failed.");
    } finally {
      setRenderingPreview(false);
    }
  }, [decodeBlobIntoCache, playheadMs, playing, previewMode, session]);

  // Voice Timing Match (onset suggestion, never auto-applied)
  const matchingPair = useMemo(() => {
    const recClip =
      (selectedClip?.kind === "recorded" ? selectedClip : null) ??
      session.clips.find((c) => c.dialogueLineId === activeLineId && c.kind === "recorded") ??
      null;
    if (!recClip) return null;
    const refClip = session.clips.find((c) => c.dialogueLineId === recClip.dialogueLineId && c.kind === "generated") ?? null;
    if (!refClip) return null;
    return { recClip, refClip };
  }, [activeLineId, selectedClip, session.clips]);

  const handleRequestAlign = useCallback(() => {
    if (!matchingPair) return;
    const recAudio = decodedCacheRef.current.get(matchingPair.recClip.assetKey);
    const refAudio = decodedCacheRef.current.get(matchingPair.refClip.assetKey);
    if (!recAudio?.channels[0] || !refAudio?.channels[0]) {
      toast.error("Audio buffers are still loading. Try again in a moment.");
      return;
    }
    setSuggestion(suggestAlignment(recAudio.channels[0], refAudio.channels[0], recAudio.sampleRate, matchingPair.refClip.edits.offsetMs));
  }, [matchingPair]);

  const handleApplySuggestion = useCallback(() => {
    if (!suggestion || !matchingPair) return;
    commitSession((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === matchingPair.recClip.id
          ? {
              ...c,
              edits: {
                ...c.edits,
                offsetMs: suggestion.suggestedOffsetMs,
                trimStartMs: suggestion.suggestedTrimStartMs,
                timeStretch: suggestion.suggestedTimeStretch,
              },
              version: c.version + 1,
            }
          : c,
      ),
    }));
    setSuggestion(null);
    toast.success("Alignment suggestion applied (undo anytime).");
  }, [commitSession, matchingPair, suggestion]);

  // Split selected clip at playhead (non-destructive: two clips pointing at same raw asset with trims)
  const handleSplitAtPlayhead = useCallback(() => {
    if (!selectedClip) return;
    const relMs = playheadMs - selectedClip.edits.offsetMs;
    const effMs = effectiveClipDurationMs(selectedClip.rawDurationMs, selectedClip.edits);
    if (relMs <= 120 || relMs >= effMs - 120) return;
    const scale = selectedClip.edits.playbackRate / selectedClip.edits.timeStretch;
    const rawSplitOffset = Math.round(relMs * scale);
    const leftTrimEnd = Math.max(0, selectedClip.rawDurationMs - (selectedClip.edits.trimStartMs + rawSplitOffset));
    const rightTrimStart = Math.min(selectedClip.rawDurationMs - 80, selectedClip.edits.trimStartMs + rawSplitOffset);

    const rightClip: AudioClip = {
      ...selectedClip,
      id: `${selectedClip.id}-b-${Date.now()}`,
      label: `${selectedClip.label} (B)`,
      edits: { ...selectedClip.edits, offsetMs: Math.round(playheadMs), trimStartMs: rightTrimStart },
      version: 1,
    };
    commitSession((prev) => ({
      ...prev,
      clips: prev.clips.flatMap((c) =>
        c.id === selectedClip.id
          ? [{ ...c, edits: { ...c.edits, trimEndMs: leftTrimEnd }, version: c.version + 1 }, rightClip]
          : [c],
      ),
    }));
    setSelectedClipId(rightClip.id);
    toast.success("Clip split at playhead.");
  }, [commitSession, playheadMs, selectedClip]);

  // Export WAV (line / scene / project)
  const handleExport = useCallback(
    async (opts: { scope: ExportScope; sampleRate: SampleRate; bitDepth: WavBitDepth }) => {
      exportAbortRef.current?.abort();
      const ctrl = new AbortController();
      exportAbortRef.current = ctrl;
      setExportState({ busy: true, pct: 5, stage: "Decoding tracks…", error: null, url: null, filename: "" });
      try {
        for (const c of session.clips) {
          if (!decodedCacheRef.current.has(c.assetKey)) {
            const asset = await getAudioAsset(c.assetKey);
            if (asset) await decodeBlobIntoCache(c.assetKey, asset.blob);
          }
        }
        const activeSceneId = activeLine?.sceneId;
        const res = await renderMix({
          tracks: session.tracks,
          clips: session.clips,
          decodedAssets: decodedCacheRef.current,
          sampleRate: opts.sampleRate,
          masterGainDb: session.masterGainDb,
          previewMode,
          scope: opts.scope,
          ...(activeLineId ? { activeLineId } : {}),
          ...(activeSceneId ? { activeSceneId } : {}),
          bitDepth: opts.bitDepth,
          signal: ctrl.signal,
          onProgress: (pct, stage) => setExportState((s) => ({ ...s, pct, stage })),
        });
        const url = URL.createObjectURL(res.wavBlob);
        const filename = `scriptforge-dub-${opts.scope}-${opts.sampleRate / 1000}k-${opts.bitDepth}bit.wav`;
        setExportState({ busy: false, pct: 100, stage: "Ready", error: null, url, filename });
        setLastPeak({ db: res.peakDb, clipping: res.clipping });
        toast.success(`Rendered ${filename} (${(res.durationMs / 1000).toFixed(2)}s)`);
      } catch (err) {
        const msg = err instanceof DOMException && err.name === "AbortError"
          ? "Export cancelled."
          : err instanceof Error ? err.message : "Export failed.";
        setExportState((s) => ({ ...s, busy: false, error: msg }));
      }
    },
    [activeLine?.sceneId, activeLineId, decodeBlobIntoCache, previewMode, session],
  );

  // Keyboard shortcuts when Dubbing Studio is focused (ignores inputs/textareas)
  const containerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !containerRef.current?.contains(target)) return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        void handlePlayPause();
      } else if (e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        recordTriggerRef.current?.();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const step = Math.round(1000 / session.frameRate) * (e.key === "ArrowLeft" ? -1 : 1);
        setPlayheadMs((p) => Math.max(0, p + step));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlePlayPause, handleRedo, handleUndo, session.frameRate]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      audioElRef.current?.pause();
    };
  }, []);

  const updateClipEdits = useCallback(
    (clipId: string, patch: Partial<ClipEdits>, commitHistory = true) => {
      commitSession(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            c.id === clipId ? { ...c, edits: { ...c.edits, ...patch }, version: c.version + 1 } : c,
          ),
        }),
        commitHistory,
      );
    },
    [commitSession],
  );

  const handlePreviewTake = useCallback(async (take: RecordingTake) => {
    const asset = await getAudioAsset(take.assetKey);
    if (!asset) {
      toast.error("Raw take audio was not found in browser storage.");
      return;
    }
    const url = URL.createObjectURL(asset.blob);
    const a = new Audio(url);
    a.onended = () => URL.revokeObjectURL(url);
    await a.play().catch(() => toast.error("Playback blocked by browser."));
  }, []);

  const handleDeleteTake = useCallback(
    async (takeId: string) => {
      const take = session.takes.find((t) => t.id === takeId);
      if (!take) return;
      commitSession((prev) => ({
        ...prev,
        takes: prev.takes.filter((t) => t.id !== takeId),
        clips: prev.clips.filter((c) => c.takeId !== takeId),
      }));
      decodedCacheRef.current.delete(take.assetKey);
      await deleteAudioAsset(take.assetKey).catch(() => {});
      await refreshStorage();
      toast.success(`Deleted Take ${take.takeNo}`);
    },
    [commitSession, refreshStorage, session.takes],
  );

  return (
    <section
      id="dubbing-studio"
      ref={containerRef}
      tabIndex={-1}
      aria-label="Dubbing Studio"
      className="mt-6 rounded-2xl border border-border/60 bg-card/75 p-4 shadow-elevated backdrop-blur-xl sm:p-5 space-y-4 outline-none"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary/40 bg-primary/10">
            <Mic2 className="h-4 w-4 text-primary" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold leading-tight text-foreground">
              Dubbing Studio
            </h2>
            <p className="text-xs text-muted-foreground">
              Record your own dialogue, align to screenplay lines, edit timing &amp; pitch non-destructively, and export WAV.
            </p>
          </div>
        </div>
        {storageInfo && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-background/60 px-2.5 py-1 text-[11px] text-muted-foreground">
            <HardDrive className="h-3 w-3" />
            {storageInfo.usedMb.toFixed(1)} MB local
            {storageInfo.ratio > 0.8 ? " · Near quota" : ""}
          </span>
        )}
      </header>

      <MicRecorder
        activeLineLabel={activeLine ? `Sc ${activeLine.sceneNumber} · ${activeLine.character}` : null}
        onTakeRecorded={handleTakeRecorded}
        recordTriggerRef={recordTriggerRef}
      />

      {/* 3-panel responsive studio layout */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[270px_minmax(0,1fr)_270px]">
        <DialogueSidebar
          lines={lines}
          sceneFilter={sceneFilter}
          onSceneFilterChange={setSceneFilter}
          activeLineId={activeLineId}
          onSelectLine={setActiveLineId}
          takes={session.takes}
          onSelectTake={(take) => {
            setActiveLineId(take.dialogueLineId);
            const clip = session.clips.find((c) => c.takeId === take.id);
            if (clip) { setSelectedClipId(clip.id); setPlayheadMs(clip.edits.offsetMs); }
          }}
          onUpdateTake={(takeId, patch) =>
            commitSession((prev) => ({
              ...prev,
              takes: prev.takes.map((t) => (t.id === takeId ? { ...t, ...patch } : t)),
            }))
          }
          onDeleteTake={handleDeleteTake}
          onPreviewTake={handlePreviewTake}
          onGenerateReference={handleGenerateReference}
          generatingLineId={generatingLineId}
          hasReferenceForLine={(id) => session.clips.some((c) => c.dialogueLineId === id && c.kind === "generated")}
        />

        <TimelinePanel
          tracks={session.tracks}
          clips={session.clips}
          markers={session.markers}
          peaksByAsset={peaksByAsset}
          selectedClipId={selectedClipId}
          onSelectClip={setSelectedClipId}
          onUpdateClipEdits={updateClipEdits}
          playheadMs={playheadMs}
          onSeek={setPlayheadMs}
          zoomPxPerSec={zoomPxPerSec}
          onZoomChange={setZoomPxPerSec}
          frameRate={session.frameRate}
          onFrameRateChange={(fps) => commitSession((p) => ({ ...p, frameRate: fps }))}
          snapMode={session.snapMode}
          onSnapModeChange={(mode) => commitSession((p) => ({ ...p, snapMode: mode }))}
          showFrames={showFrames}
          onToggleShowFrames={() => setShowFrames((s) => !s)}
          suggestion={suggestion}
          onRequestAlign={handleRequestAlign}
          onApplySuggestion={handleApplySuggestion}
          onDismissSuggestion={() => setSuggestion(null)}
          canSuggestAlign={Boolean(matchingPair)}
        />

        <ClipInspector
          clip={selectedClip}
          frameRate={session.frameRate}
          playheadMs={playheadMs}
          onUpdateEdits={(patch, commit) => selectedClip && updateClipEdits(selectedClip.id, patch, commit)}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onDeleteClip={async () => {
            if (!selectedClip) return;
            if (selectedClip.kind === "generated") {
              try { await unlinkVoiceReferences(session.id, hash(activeScript), selectedClip.dialogueLineId); }
              catch { toast.error("Could not remove the saved reference. Please retry."); return; }
            }
            commitSession((prev) => ({ ...prev, clips: prev.clips.filter((c) => c.id !== selectedClip.id) }));
            setSelectedClipId(null);
          }}
        />
      </div>

      <MixerBar
        tracks={session.tracks}
        onUpdateTrack={(trackId, patch: Partial<AudioTrack>) =>
          commitSession((prev) => ({
            ...prev,
            tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
          }))
        }
        masterGainDb={session.masterGainDb}
        onMasterGainChange={(db) => commitSession((prev) => ({ ...prev, masterGainDb: db }), false)}
        previewMode={previewMode}
        onPreviewModeChange={setPreviewMode}
        playing={playing}
        renderingPreview={renderingPreview}
        onPlayPause={handlePlayPause}
        onStop={stopPlayback}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        lastPeakDb={lastPeak.db}
        clipping={lastPeak.clipping}
        onExport={handleExport}
        exportState={exportState}
        onCancelExport={() => exportAbortRef.current?.abort()}
      />
    </section>
  );
}