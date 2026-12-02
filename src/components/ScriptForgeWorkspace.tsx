import { parseGenerationEvent } from "@/lib/generation-event";
import { generationFetch } from "@/lib/generation-fetch";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import {
  Sparkles,
  Loader2,
  Copy,
  Check,
  Trash2,
  Download,
  StopCircle,
  Wand2,
  Flame,
  Film,
  Clapperboard,
  BookOpen,
  Feather,
  Type,
  Bot,
  Undo2,
  Cloud,
  CloudOff,
  AlertTriangle,
  RefreshCw,
  LogIn,
  User as UserIcon,
} from "lucide-react";
import { ExportPanel } from "@/components/ExportPanel";
import { CoWriterChat } from "@/components/CoWriterChat";
import { VoiceStudio } from "@/components/VoiceStudio";
import { DubbingStudio } from "@/components/dubbing/DubbingStudio";
import { VisualStoryboard } from "@/components/VisualStoryboard";
import { useAuth } from "@/hooks/useAuth";
import { useCloudAutosave } from "@/hooks/useCloudAutosave";
import { readWorkspaceDraft, writeWorkspaceDraft } from "@/lib/workspace-draft";

const STORAGE_KEY = "scriptforge.input.v2";
const MODE_KEY = "scriptforge.mode.v2";

type Mode =
  | "standard"
  | "thriller"
  | "drama"
  | "documentary"
  | "shortfilm"
  | "trailer";

const MODES: {
  id: Mode;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: "standard",
    label: "Standard Movie Script",
    desc: "Industry-standard screenplay format",
    icon: Film,
  },
  {
    id: "thriller",
    label: "Thriller Script",
    desc: "Tense, suspenseful, sharp dialogue",
    icon: Flame,
  },
  {
    id: "drama",
    label: "Emotional Drama",
    desc: "Heartfelt, grounded, human beats",
    icon: BookOpen,
  },
  {
    id: "documentary",
    label: "Documentary Script",
    desc: "Narrator V.O. + observational scenes",
    icon: Feather,
  },
  {
    id: "shortfilm",
    label: "Short Film Script",
    desc: "Tight single arc, every line earns it",
    icon: Type,
  },
  {
    id: "trailer",
    label: "Cinematic Trailer",
    desc: "Punchy beats, hard cuts, big finish",
    icon: Clapperboard,
  },
];

function wordCount(t: string) {
  const trimmed = t.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

type Stage =
  | { kind: "idle" }
  | { kind: "thinking" }
  | { kind: "streaming"; chars: number }
  | { kind: "done" }
  | { kind: "error"; message: string };

type Lang = "hinglish" | "hindi" | "urdu" | "english";

const LANG_META: Record<Lang, { label: string; mode: string; rtl: boolean; font?: string }> = {
  hinglish: { label: "Hinglish Meaning", mode: "hinglish", rtl: false },
  hindi: { label: "Hindi Meaning", mode: "hindi", rtl: false, font: '"Noto Sans Devanagari", "Mangal", system-ui, sans-serif' },
  urdu: { label: "Urdu Meaning", mode: "urdu", rtl: true, font: '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Noto Naskh Arabic", serif' },
  english: { label: "English Meaning", mode: "english_meaning", rtl: false },
};

export function ScriptForgeWorkspace() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [hinglish, setHinglish] = useState("");
  const [hinglishBusy, setHinglishBusy] = useState(false);
  const [detectedLang, setDetectedLang] = useState<Lang>("hinglish");
  const [mode, setMode] = useState<Mode>("standard");
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  const [copiedHi, setCopiedHi] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const hinglishAbortRef = useRef<AbortController | null>(null);
  const startedAtRef = useRef(0);
  const outputRef = useRef<HTMLDivElement | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [draftLoaded, setDraftLoaded] = useState(false);

  // Restore draft + mode
  useEffect(() => {
    try {
      const draft = readWorkspaceDraft(localStorage);
      setInput(draft.originalScript);
      setOutput(draft.englishScript);
      setHinglish(draft.meaningScript);
      const validMode = MODES.find((x) => x.id === draft.mode)?.id;
      if (validMode) setMode(validMode);
    } catch { toast.error("Browser storage is unavailable. Keep a downloaded copy of your script."); }
    setDraftLoaded(true);
  }, []);
  useEffect(() => {
    if (!draftLoaded) return;
    const t = setTimeout(() => {
      try {
        writeWorkspaceDraft(localStorage, { originalScript: input, englishScript: output, meaningScript: hinglish, mode }, stage.kind === "thinking" || stage.kind === "streaming" || hinglishBusy);
        localStorage.setItem(STORAGE_KEY, input);
        localStorage.setItem(MODE_KEY, mode);
      } catch { toast.error("Could not save in this browser. Download a copy before closing this page."); }
    }, 400);
    return () => clearTimeout(t);
  }, [draftLoaded, input, output, hinglish, mode, stage.kind, hinglishBusy]);

  // Elapsed timer
  useEffect(() => {
    if (stage.kind !== "thinking" && stage.kind !== "streaming") return;
    const id = setInterval(
      () => setElapsed((Date.now() - startedAtRef.current) / 1000),
      100,
    );
    return () => clearInterval(id);
  }, [stage.kind]);

  const inWords = useMemo(() => wordCount(input), [input]);
  const outWords = useMemo(() => wordCount(output), [output]);
  const inChars = input.length;

  const translateToHinglish = useCallback(
    async (englishScript: string, translationMode: string) => {
      if (!englishScript.trim()) return;
      hinglishAbortRef.current?.abort();
      const ctrl = new AbortController();
      hinglishAbortRef.current = ctrl;
      const previousMeaning = readWorkspaceDraft(localStorage).meaningScript;
      let completed = false;
      setHinglish("");
      setHinglishBusy(true);

      // rAF-throttled flushing for huge outputs to keep the UI smooth.
      let pending = "";
      let rafId: number | null = null;
      const flush = () => {
        rafId = null;
        if (!pending) return;
        const chunk = pending;
        pending = "";
        setHinglish((prev) => prev + chunk);
      };
      const schedule = (s: string) => {
        pending += s;
        if (rafId == null) rafId = requestAnimationFrame(flush);
      };

      try {
        const res = await generationFetch("/api/convert", {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ script: englishScript, mode: translationMode }),
        });
        if (!res.ok || !res.body) {
          throw new Error("Translation could not finish");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamDone = false;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf("\n")) !== -1) {
            let line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            const event = parseGenerationEvent(payload);
            if (event.done) streamDone = true;
            if (event.delta) schedule(event.delta);
          }
        }
        if (ctrl.signal.aborted || !streamDone) throw new Error("Translation interrupted");
        flush();
        completed = true;
      } catch (err: unknown) {
        if ((err as { name?: string })?.name !== "AbortError") {
          toast.error("Meaning translation could not finish. Your previous version is safe.");
        }
      } finally {
        if (rafId != null) cancelAnimationFrame(rafId);
        if (completed) flush(); else { pending = ""; setHinglish(previousMeaning); }
        setHinglishBusy(false);
      }
    },
    [],
  );

  const handleCoWriterUpdate = useCallback(
    (next: string) => {
      setOutput((prev) => {
        if (prev) {
          setHistory((h) => {
            const arr = [...h, prev];
            return arr.length > 20 ? arr.slice(arr.length - 20) : arr;
          });
        }
        return next;
      });
      if (next.trim()) translateToHinglish(next, LANG_META[detectedLang].mode);
      else setHinglish("");
    },
    [detectedLang, translateToHinglish],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      setOutput(prev);
      if (prev.trim()) translateToHinglish(prev, LANG_META[detectedLang].mode);
      else setHinglish("");
      toast.success("Reverted to previous version");
      return h.slice(0, -1);
    });
  }, [detectedLang, translateToHinglish]);

  const handleConvert = useCallback(async () => {
    if (!input.trim()) {
      toast.error("Paste or type your rough script first.");
      return;
    }
    abortRef.current?.abort();
    hinglishAbortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const previousOutput = output;
    const previousMeaning = hinglish;
    let completed = false;
    let stopStream = () => {};
    setOutput("");
    setHinglish("");
    setHistory([]);
    startedAtRef.current = Date.now();
    setElapsed(0);
    setStage({ kind: "thinking" });
    // Smoothly bring output into view on small screens
    setTimeout(() => {
      outputRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);

    try {
      const res = await generationFetch("/api/convert", {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: input, mode }),
      });
      if (!res.ok || !res.body) {
        let msg = "Conversion failed.";
        try {
          const j = await res.json();
          if (j?.error) msg = j.error;
        } catch {}
        setStage({ kind: "error", message: msg });
        toast.error(msg);
        return;
      }

      const headerLang = (res.headers.get("X-Lang") || "hinglish").toLowerCase();
      const lang: Lang =
        headerLang === "hindi" || headerLang === "urdu" || headerLang === "english"
          ? (headerLang as Lang)
          : "hinglish";
      setDetectedLang(lang);
      const totalChunks = Math.max(1, parseInt(res.headers.get("X-Chunks") || "1", 10) || 1);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamDone = false;
      let acc = "";

      // rAF-throttled UI updates so very large outputs don't block the main thread.
      let pending = "";
      let rafId: number | null = null;
      const flush = () => {
        rafId = null;
        if (!pending) return;
        acc += pending;
        pending = "";
        setOutput(acc);
        setStage({ kind: "streaming", chars: acc.length });
      };
      const schedule = (s: string) => {
        pending += s;
        if (rafId == null) rafId = requestAnimationFrame(flush);
      };
      stopStream = () => { if (rafId != null) cancelAnimationFrame(rafId); pending = ""; };

      while (true) {
        if (ctrl.signal.aborted) throw new Error("Generation cancelled");
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          let line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6).trim();
          const event = parseGenerationEvent(payload);
          if (event.done) streamDone = true;
          if (event.delta) schedule(event.delta);
        }
      }
      if (rafId != null) cancelAnimationFrame(rafId);
      flush();
      void totalChunks;

      if (!streamDone || ctrl.signal.aborted) throw new Error("Generation interrupted");
      completed = true;
      setStage({ kind: "done" });
      toast.success(
        `Done in ${((Date.now() - startedAtRef.current) / 1000).toFixed(1)}s`,
      );
      // Auto-generate meaning version in the user's original input language
      if (acc.trim()) {
        translateToHinglish(acc, LANG_META[lang].mode);
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === "AbortError") {
        setStage({ kind: "idle" });
        return;
      }
      console.error(err);
      const msg = "Conversion error. Please retry.";
      setStage({ kind: "error", message: msg });
      toast.error(msg);
    }
    finally {
      stopStream();
      if (!completed) { setOutput(previousOutput); setHinglish(previousMeaning); }
    }
  }, [input, mode, output, hinglish, translateToHinglish]);

  const cancelConvert = useCallback(() => {
    abortRef.current?.abort();
    hinglishAbortRef.current?.abort();
    setHinglishBusy(false);
    setStage({ kind: "idle" });
  }, []);

  const copyOutput = useCallback(async () => {
    if (!output) return;
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Copy failed");
    }
  }, [output]);

  const copyHinglish = useCallback(async () => {
    if (!hinglish) return;
    try {
      await navigator.clipboard.writeText(hinglish);
      setCopiedHi(true);
      toast.success("Hinglish copied");
      setTimeout(() => setCopiedHi(false), 1500);
    } catch {
      toast.error("Copy failed");
    }
  }, [hinglish]);

  const downloadOutput = useCallback(() => {
    if (!output) return;
    const blob = new Blob([output], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scriptforge-${mode}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [output, mode]);

  const downloadHinglish = useCallback(() => {
    if (!hinglish) return;
    const blob = new Blob([hinglish], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scriptforge-${mode}-hinglish.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [hinglish, mode]);

  // Shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key === "Enter") {
        e.preventDefault();
        handleConvert();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleConvert]);

  const isBusy = stage.kind === "thinking" || stage.kind === "streaming";
  const { user, profile } = useAuth();
  const derivedTitle = (output.trim() || input.trim()).split("\n")[0]?.slice(0, 60) || "Untitled Script";
  const {
    cloudProject,
    syncState,
    showImportPrompt,
    saveNow,
    saveAsNewCopy,
    reloadFromCloud,
    dismissImportPrompt,
  } = useCloudAutosave({
    userId: user?.id ?? null,
    title: derivedTitle,
    language: detectedLang,
    mode,
    originalScript: input,
    englishScript: output,
    meaningScript: hinglish,
    isGenerating: isBusy,
    isTranslating: hinglishBusy,
    onApplySnapshot: useCallback((snap) => {
      setInput(snap.originalScript);
      setOutput(snap.englishScript);
      setHinglish(snap.meaningScript);
      const validMode = MODES.find((m) => m.id === snap.mode)?.id;
      if (validMode) setMode(validMode);
      toast.success(`Loaded cloud version v${snap.version}.`);
    }, []),
  });
  const savingCloud = syncState.status === "saving";

  const handleSaveToCloud = useCallback(async () => {
    if (!user) return;
    if (!input.trim() && !output.trim()) {
      toast.error("Write or generate a script before saving to the cloud.");
      return;
    }
    if (isBusy || hinglishBusy) {
      toast.error("Wait for generation to finish so incomplete output is not saved.");
      return;
    }
    const saved = await saveNow();
    if (saved) toast.success(`Saved to Cloud (v${saved.version})`);
  }, [hinglishBusy, input, isBusy, output, saveNow, user]);

  const progressPct =
    stage.kind === "streaming"
      ? Math.min(
          95,
          Math.round((stage.chars / Math.max(input.length * 1.4, 400)) * 100),
        )
      : stage.kind === "thinking"
        ? 8
        : stage.kind === "done"
          ? 100
          : 0;

  return (
    <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-[1880px] flex-col px-3 py-5 sm:px-6 sm:py-8 md:px-8 lg:px-10 xl:px-12">
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-primary shadow-glow">
            <Wand2 className="h-5 w-5 text-primary-foreground" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold leading-none tracking-tight sm:text-3xl">
              ScriptForge
            </h1>
            <p className="mt-1.5 text-xs text-muted-foreground sm:text-sm">
              Rough Hinglish → professional movie screenplay. Industry format. Instantly.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Button
            onClick={() => setChatOpen(true)}
            size="sm"
            variant="outline"
            className="group relative gap-2 border-primary/40 bg-primary/5 text-foreground hover:border-primary/70 hover:bg-primary/10"
          >
            <Bot className="h-4 w-4 text-primary" />
            <span className="font-medium">Co-Writer</span>
            {history.length > 0 && (
              <span className="rounded-full bg-primary/20 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
                {history.length}
              </span>
            )}
          </Button>
          {user ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={savingCloud || isBusy || hinglishBusy}
                onClick={handleSaveToCloud}
                className="gap-1.5 text-xs"
              >
                {savingCloud ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : syncState.status === "offline" ? (
                  <CloudOff className="h-3.5 w-3.5 text-amber-400" />
                ) : syncState.status === "conflict" || syncState.status === "error" ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
                ) : (
                  <Cloud className="h-3.5 w-3.5 text-primary" />
                )}
                {syncState.status === "saving"
                  ? "Saving…"
                  : syncState.status === "offline"
                    ? "Offline · Local Safe"
                    : syncState.status === "conflict"
                      ? "Sync Conflict"
                      : syncState.status === "error"
                        ? "Retry Cloud Save"
                        : cloudProject
                          ? `Synced v${cloudProject.version}`
                          : "Save to Cloud"}
              </Button>
              <Link
                to="/projects"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/60 bg-card/80 px-2.5 text-xs font-medium text-foreground hover:border-primary/60"
              >
                <UserIcon className="h-3.5 w-3.5 text-primary" />
                <span className="max-w-[110px] truncate">{profile?.display_name || user.email?.split("@")[0] || "Account"}</span>
              </Link>
            </>
          ) : (
            <Link
              to="/auth"
              search={{ next: "/projects" }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/60 bg-card/80 px-2.5 text-xs font-medium text-muted-foreground hover:border-primary/60 hover:text-foreground"
            >
              <LogIn className="h-3.5 w-3.5" /> Sign In (Optional)
            </Link>
          )}
          <div className="hidden items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground sm:flex">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary shadow-glow" />
            Streaming · Meaning-locked
          </div>
        </div>
      </header>

      {/* Explicit opt-in local draft import prompt (never silently uploads local browser drafts) */}
      {showImportPrompt && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-2.5 text-xs">
          <p className="text-foreground">
            You have a local draft saved in this browser. Import it to your private cloud account? Your local copy will remain untouched.
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" className="h-7 text-xs" disabled={savingCloud} onClick={handleSaveToCloud}>
              Import to Cloud
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={dismissImportPrompt}>
              Keep Local Only
            </Button>
          </div>
        </div>
      )}

      {/* Optimistic concurrency conflict resolution bar */}
      {syncState.status === "conflict" && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/10 px-4 py-2.5 text-xs">
          <span className="flex items-center gap-2 text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            {syncState.message}
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => void reloadFromCloud()}>
              <RefreshCw className="h-3 w-3" /> Reload Cloud Copy
            </Button>
            <Button size="sm" className="h-7 text-xs" onClick={() => void saveAsNewCopy()}>
              Save as New Copy
            </Button>
          </div>
        </div>
      )}

      {/* Cloud error / offline notice */}
      {(syncState.status === "error" || syncState.status === "offline") && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/70 px-4 py-2.5 text-xs text-muted-foreground">
          <span>{syncState.message}</span>
          {syncState.status === "error" && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleSaveToCloud}>
              Retry Save
            </Button>
          )}
        </div>
      )}

      {/* Mode selector */}
      <section className="mt-7">
        <div className="mb-3 flex items-end justify-between">
          <div>
            <h2 className="font-display text-base">Choose screenplay style</h2>
            <p className="text-xs text-muted-foreground">
              Output is always real industry-standard screenplay format. Style sets the tone.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {MODES.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`group relative flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-all ${
                  active
                    ? "border-primary/60 bg-primary/10 shadow-glow"
                    : "border-border/60 bg-card/40 backdrop-blur-md hover:border-border hover:bg-card/70"
                }`}
              >
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-md ${
                    active
                      ? "bg-gradient-primary text-primary-foreground"
                      : "bg-surface-elevated text-muted-foreground group-hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </div>
                <div className="text-[12.5px] font-medium leading-tight">
                  {m.label}
                </div>
                <div className="text-[10.5px] leading-snug text-muted-foreground">
                  {m.desc}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Progress */}
      {(isBusy || stage.kind === "done" || stage.kind === "error") && (
        <div className="mt-5 flex items-center gap-3 rounded-xl border border-border/60 bg-card/50 px-4 py-3 backdrop-blur-md">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15">
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
            ) : stage.kind === "done" ? (
              <Check className="h-3.5 w-3.5 text-primary" />
            ) : (
              <StopCircle className="h-3.5 w-3.5 text-destructive" />
            )}
          </div>
          <div className="flex-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">
                {stage.kind === "thinking"
                  ? "Reading meaning, tone & intent…"
                  : stage.kind === "streaming"
                    ? "Forging your professional script…"
                    : stage.kind === "done"
                      ? "Done · meaning preserved"
                      : stage.kind === "error"
                        ? stage.message
                        : ""}
              </span>
              {(isBusy || stage.kind === "done") && (
                <span className="tabular-nums text-muted-foreground">
                  {elapsed.toFixed(1)}s
                </span>
              )}
            </div>
            <Progress value={progressPct} className="mt-2 h-1" />
          </div>
        </div>
      )}

      {/* Editors */}
      <section
        ref={outputRef}
        className="mt-6 grid flex-1 gap-4 sm:gap-5 lg:gap-6 md:grid-cols-2 lg:grid-cols-3"
      >
        {/* Input */}
        <Glass>
          <PanelHeader
            eyebrow="Box 1 · Input"
            title="Rough Script Input"
            sub="Hinglish · broken English · raw notes — paste anything"
            right={
              <div className="flex items-center gap-2">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {inWords}w · {inChars} chars
                </span>
                {input && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setInput("");
                      setOutput("");
                      setHinglish("");
                      setStage({ kind: "idle" });
                    }}
                  >
                    <Trash2 className="mr-1 h-3 w-3" /> Clear
                  </Button>
                )}
              </div>
            }
          />
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Yahaan paste karo apna rough script ya idea...

Example:
"Aaj main aapko ek aisi story bataunga jo aapki life change kar degi. Ye kahani hai ek ladke ki jo bilkul zero se start kiya tha..."`}
            className="h-[clamp(320px,55vh,760px)] resize-none border-0 bg-transparent px-0 text-[14.5px] leading-relaxed shadow-none focus-visible:ring-0 sm:text-[15.5px]"
            spellCheck={false}
            autoComplete="off"
          />
          <div className="mt-3 flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
              ⌘/Ctrl + Enter to convert
            </span>
            {isBusy ? (
              <Button
                onClick={cancelConvert}
                size="lg"
                variant="secondary"
                className="font-medium"
              >
                <StopCircle className="mr-2 h-4 w-4" /> Stop
              </Button>
            ) : (
              <Button
                onClick={handleConvert}
                disabled={!input.trim()}
                size="lg"
                className="bg-gradient-primary font-medium text-primary-foreground shadow-glow hover:opacity-95"
              >
                <Sparkles className="mr-2 h-4 w-4" /> Generate Screenplay
              </Button>
            )}
          </div>
        </Glass>

        {/* Output */}
        <Glass accent>
          <PanelHeader
            eyebrow={`Box 2 · ${MODES.find((m) => m.id === mode)?.label}`}
            title="Professional English Script"
            sub="Industry format · simple English · meaning preserved"
            right={
              <div className="flex items-center gap-2">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {outWords}w
                </span>
                {output && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={copyOutput}
                    >
                      {copied ? (
                        <>
                          <Check className="mr-1 h-3 w-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1 h-3 w-3" /> Copy
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={downloadOutput}
                    >
                      <Download className="mr-1 h-3 w-3" /> .txt
                    </Button>
                  </>
                )}
              </div>
            }
          />
          {output ? (
            <pre className="h-[clamp(320px,55vh,760px)] overflow-auto whitespace-pre-wrap px-0 font-mono text-[13px] leading-[1.6] sm:text-[13.5px]">
              {output}
              {isBusy && (
                <span className="ml-0.5 inline-block h-4 w-1.5 -translate-y-0.5 animate-pulse bg-primary align-middle" />
              )}
            </pre>
          ) : (
            <div className="flex h-[clamp(320px,55vh,760px)] items-center justify-center text-center">
              <div className="max-w-xs space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/5">
                  <Sparkles className="h-5 w-5 text-primary" />
                </div>
                <p className="text-sm text-muted-foreground">
                  Your professionally formatted screenplay will stream here.
                </p>
                <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground/70">
                  Scene headings · action · dialogue · transitions
                </p>
              </div>
            </div>
          )}
        </Glass>

        {/* Meaning Version (auto-language) */}
        <Glass>
          <PanelHeader
            eyebrow={`Box 3 · ${LANG_META[detectedLang].label}`}
            title={`${LANG_META[detectedLang].label} Version`}
            sub={
              detectedLang === "urdu"
                ? "Same screenplay · natural Urdu · right-to-left"
                : detectedLang === "hindi"
                  ? "Same screenplay · clean Devanagari Hindi · easy to read"
                  : detectedLang === "english"
                    ? "Same screenplay · simple plain English · easy to read"
                    : "Same screenplay · natural Roman Hindi · easy to understand"
            }
            right={
              <div className="flex items-center gap-2">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {wordCount(hinglish)}w
                </span>
                {hinglish && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={copyHinglish}
                    >
                      {copiedHi ? (
                        <>
                          <Check className="mr-1 h-3 w-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1 h-3 w-3" /> Copy
                        </>
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={downloadHinglish}
                    >
                      <Download className="mr-1 h-3 w-3" /> .txt
                    </Button>
                  </>
                )}
              </div>
            }
          />
          {hinglish ? (
            <pre
              dir={LANG_META[detectedLang].rtl ? "rtl" : "ltr"}
              lang={
                detectedLang === "hindi"
                  ? "hi"
                  : detectedLang === "urdu"
                    ? "ur"
                    : "en"
              }
              className={`h-[clamp(320px,55vh,760px)] overflow-auto whitespace-pre-wrap px-0 ${
                detectedLang === "hindi" || detectedLang === "urdu"
                  ? "text-[15px] leading-[1.85] sm:text-[16px]"
                  : "font-mono text-[13px] leading-[1.6] sm:text-[13.5px]"
              } ${LANG_META[detectedLang].rtl ? "text-right" : ""}`}
              style={
                LANG_META[detectedLang].font
                  ? { fontFamily: LANG_META[detectedLang].font }
                  : undefined
              }
            >
              {hinglish}
              {hinglishBusy && (
                <span className="ml-0.5 inline-block h-4 w-1.5 -translate-y-0.5 animate-pulse bg-primary align-middle" />
              )}
            </pre>
          ) : (
            <div className="flex h-[clamp(320px,55vh,760px)] items-center justify-center text-center">
              <div className="max-w-xs space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/30 bg-primary/5">
                  {hinglishBusy ? (
                    <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  ) : (
                    <Sparkles className="h-5 w-5 text-primary" />
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {hinglishBusy
                    ? `Translating to natural ${LANG_META[detectedLang].label.replace(" Meaning", "")}…`
                    : "Meaning version will appear here automatically — in the same language you wrote your script."}
                </p>
                <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground/70">
                  Auto-detects Hinglish · Hindi · Urdu · English
                </p>
              </div>
            </div>
          )}
        </Glass>
      </section>

      {/* Premium export & download */}
      <ExportPanel
        englishScript={output}
        meaningScript={hinglish}
        meaningLang={detectedLang}
        mode={mode}
      />

      {/* Voice Studio */}
      <VoiceStudio
        englishScript={output}
        meaningScript={hinglish}
        meaningLang={detectedLang}
      />

      {/* Dubbing Studio */}
      <DubbingStudio englishScript={output} originalScript={input} />

      {/* Storyboard Studio */}
      <VisualStoryboard
        originalScript={input}
        englishScript={output}
        meaningScript={hinglish}
        meaningLang={detectedLang}
        userId={user?.id ?? null}
        cloudProjectId={user ? cloudProject?.id ?? null : null}
      />
      {/* Contact and support */}
      <footer className="mt-8 space-y-4 border-t border-border/40 py-5 text-xs text-muted-foreground">
        <section aria-labelledby="contact-heading" className="space-y-2">
          <h2 id="contact-heading" className="text-base font-semibold text-foreground">Contact / Support</h2>
          <p className="max-w-2xl leading-relaxed">Need help or facing an issue? Contact us directly through Instagram DM or email. We will be happy to help.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <a href="https://www.instagram.com/abdulxsamad0/" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">Instagram <span className="sr-only">(opens in a new tab)</span></a>
            <a href="mailto:aabidasamad07610761@gmail.com" className="break-all text-primary underline underline-offset-4">aabidasamad07610761@gmail.com</a>
          </div>
        </section>
        <div className="flex flex-col justify-between gap-2 sm:flex-row">
        <span>© ScriptForge · Built for creators</span>
        <span className="flex items-center gap-3">
          <span>Meaning-locked</span>
          <span className="h-1 w-1 rounded-full bg-muted-foreground/50" />
          <span>Tone-aware</span>
          <span className="h-1 w-1 rounded-full bg-muted-foreground/50" />
          <span>Optional cloud sync</span>
        </span>
        </div>
      </footer>

      {/* Floating Co-Writer trigger (mobile + desktop) */}
      {!chatOpen && (
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="group fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full border border-primary/40 bg-gradient-primary px-4 py-3 text-primary-foreground shadow-glow transition-all hover:scale-[1.03] hover:shadow-elevated"
          aria-label="Open Co-Writer"
        >
          <Bot className="h-5 w-5" />
          <span className="hidden text-sm font-medium sm:inline">Co-Writer</span>
        </button>
      )}

      {/* Floating Undo when there are revisions */}
      {history.length > 0 && !chatOpen && (
        <button
          type="button"
          onClick={handleUndo}
          className="fixed bottom-5 right-[calc(1.25rem+3.5rem)] z-40 flex items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-3 py-2.5 text-xs text-foreground shadow-elevated backdrop-blur-md transition-all hover:border-primary/60 sm:right-[calc(1.25rem+9rem)]"
          aria-label="Undo last script change"
        >
          <Undo2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Undo</span>
          <span className="rounded-full bg-primary/20 px-1.5 py-0.5 text-[9px] font-semibold text-primary">
            {history.length}
          </span>
        </button>
      )}

      <CoWriterChat
        open={chatOpen}
        onOpenChange={setChatOpen}
        script={output}
        mode={mode}
        lang={detectedLang}
        modeLabel={MODES.find((m) => m.id === mode)?.label || mode}
        onScriptUpdate={handleCoWriterUpdate}
        canUndo={history.length > 0}
        onUndo={handleUndo}
      />
    </div>
  );
}

/* ---------- Glass panel ---------- */

function Glass({
  children,
  accent,
}: {
  children: React.ReactNode;
  accent?: boolean;
}) {
  return (
    <div
      className={`relative flex min-w-0 flex-col rounded-2xl border border-border/60 bg-card/50 p-5 shadow-elevated backdrop-blur-xl transition-shadow duration-300 hover:shadow-glow sm:p-6 ${
        accent ? "bg-spotlight" : ""
      }`}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent"
        aria-hidden
      />
      {children}
    </div>
  );
}

function PanelHeader({
  eyebrow,
  title,
  sub,
  right,
}: {
  eyebrow: string;
  title: string;
  sub: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary/80">
          {eyebrow}
        </div>
        <h3 className="mt-1 truncate font-display text-base sm:text-lg">
          {title}
        </h3>
        <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
          {sub}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </div>
  );
}
