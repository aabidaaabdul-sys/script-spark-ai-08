import { parseGenerationEvent } from "@/lib/generation-event";
import { parseMultilingualEvent } from "@/lib/multilingual-stream";
import { INPUT_LANGUAGES, LANGUAGE_STORAGE_KEY, restoreLanguage, languageLabel, isRtlLanguage, type ScriptLanguage } from "@/lib/script-language";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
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
  LogOut,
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

export function ScriptForgeWorkspace() {
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [hinglish, setHinglish] = useState("");
  const [hinglishBusy, setHinglishBusy] = useState(false);
  const [detectedLang, setDetectedLang] = useState("unknown");
  const [languageInfo, setLanguageInfo] = useState<ScriptLanguage | null>(null);
  const [previewLanguage, setPreviewLanguage] = useState<ScriptLanguage | null>(null);
  const [inputLanguage, setInputLanguage] = useState("auto");
  const [customLanguage, setCustomLanguage] = useState("");
  const [languageNotice, setLanguageNotice] = useState("");
  const [meaningError, setMeaningError] = useState("");
  const shownLanguage = previewLanguage ?? languageInfo;
  const meaningRtl = shownLanguage?.rtl ?? isRtlLanguage(detectedLang);
  const originalLanguage = shownLanguage?.originalLanguage ?? (detectedLang === "unknown" ? "Not detected yet" : languageLabel(detectedLang));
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
      const savedLanguage = restoreLanguage(localStorage);
      if (savedLanguage) { setLanguageInfo(savedLanguage); setDetectedLang(savedLanguage.originalLanguage.toLowerCase()); }
      setInputLanguage(localStorage.getItem("scriptforge.inputLanguage.v1") ?? "auto");
      setCustomLanguage(localStorage.getItem("scriptforge.customLanguage.v1") ?? "");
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
        localStorage.setItem("scriptforge.inputLanguage.v1", inputLanguage);
        localStorage.setItem("scriptforge.customLanguage.v1", customLanguage);
        if (!hinglishBusy && stage.kind !== "thinking" && stage.kind !== "streaming" && languageInfo) localStorage.setItem(LANGUAGE_STORAGE_KEY, JSON.stringify(languageInfo));
      } catch { toast.error("Could not save in this browser. Download a copy before closing this page."); }
    }, 400);
    return () => clearTimeout(t);
  }, [draftLoaded, input, output, hinglish, mode, stage.kind, hinglishBusy, inputLanguage, customLanguage, languageInfo]);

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

  const regenerateMeaning = useCallback(
    async (englishScript: string, targetLanguage: string) => {
      if (!englishScript.trim()) return;
      if (targetLanguage === "unknown") { setMeaningError("Select the original language to regenerate its meaning."); return; }
      setMeaningError("");
      hinglishAbortRef.current?.abort();
      const ctrl = new AbortController();
      hinglishAbortRef.current = ctrl;
      const previousMeaning = hinglish;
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
          body: JSON.stringify({ script: englishScript, output: "meaning", inputLanguage: languageLabel(targetLanguage) }),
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
          setMeaningError("Meaning could not be regenerated for the edited screenplay. The previous meaning is shown below and may be out of date.");
          toast.error("Meaning translation could not finish. Your previous version is safe.");
        }
      } finally {
        if (rafId != null) cancelAnimationFrame(rafId);
        if (completed) flush(); else { pending = ""; setHinglish(previousMeaning); }
        setHinglishBusy(false);
      }
    },
    [hinglish],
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
      if (next.trim()) regenerateMeaning(next, detectedLang);
      else setHinglish("");
    },
    [detectedLang, regenerateMeaning],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1];
      setOutput(prev);
      if (prev.trim()) regenerateMeaning(prev, detectedLang);
      else setHinglish("");
      toast.success("Reverted to previous version");
      return h.slice(0, -1);
    });
  }, [detectedLang, regenerateMeaning]);

  const handleConvert = useCallback(async () => {
    if (stage.kind === "thinking" || stage.kind === "streaming" || hinglishBusy) return;
    if (!input.trim()) { toast.error("Paste or type your rough script first."); return; }
    const selectedLanguage = inputLanguage === "Other" ? customLanguage.trim() : inputLanguage;
    if (!selectedLanguage) { toast.error("Enter your original language."); return; }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const previousOutput = output;
    const previousMeaning = hinglish;
    let completed = false;
    setLanguageNotice("");
    setMeaningError("");
    setPreviewLanguage(null);
    setOutput("");
    setHinglish("");
    startedAtRef.current = Date.now();
    setElapsed(0);
    setStage({ kind: "thinking" });
    let finalResult: { screenplay: string; meaning: string; language: ScriptLanguage } | null = null;
    let sawDone = false;
    try {
      const res = await generationFetch("/api/convert", {
        method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: input, mode, output: "paired", inputLanguage: selectedLanguage }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Conversion could not finish.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith("data: ")) continue;
          const event = parseMultilingualEvent(line.slice(6).trim());
          if (event.type === "error") {
            if (event.language) setLanguageNotice("Language detection is uncertain. Select your input language and generate again.");
            throw new Error(event.message);
          }
          if (event.type === "preview") {
            if (event.language) setPreviewLanguage(event.language);
            if (event.screenplay !== undefined) setOutput(event.screenplay);
            if (event.meaning !== undefined) setHinglish(event.meaning);
            setStage({ kind: "streaming", chars: (event.screenplay?.length ?? 0) + (event.meaning?.length ?? 0) });
          }
          if (event.type === "delta") {
            if (event.language) setPreviewLanguage(event.language);
            if (event.screenplay) setOutput((previous) => previous + event.screenplay);
            if (event.meaning) setHinglish((previous) => previous + event.meaning);
            setStage((previous) => ({ kind: "streaming", chars: (previous.kind === "streaming" ? previous.chars : 0) + (event.screenplay?.length ?? 0) + (event.meaning?.length ?? 0) }));
          }
          if (event.type === "result") finalResult = event;
          if (event.type === "warning") setLanguageNotice(event.message);
          if (event.type === "done") sawDone = true;
        }
      }
      if (!sawDone || !finalResult || ctrl.signal.aborted) throw new Error("Generation interrupted. Both previous outputs have been preserved.");
      setOutput(finalResult.screenplay);
      setHinglish(finalResult.meaning);
      setLanguageInfo(finalResult.language);
      setDetectedLang(finalResult.language.originalLanguage.toLowerCase());
      setHistory([]);
      completed = true;
      setStage({ kind: "done" });
      toast.success(`Screenplay and original-language meaning completed in ${((Date.now() - startedAtRef.current) / 1000).toFixed(1)}s`);
    } catch (err) {
      if (ctrl.signal.aborted) setStage({ kind: "idle" });
      else {
        const message = err instanceof Error ? err.message : "Conversion failed. Please retry.";
        setStage({ kind: "error", message });
        toast.error(message);
      }
    } finally {
      setPreviewLanguage(null);
      if (!completed) { setOutput(previousOutput); setHinglish(previousMeaning); }
    }
  }, [input, mode, output, hinglish, inputLanguage, customLanguage, stage.kind, hinglishBusy]);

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
      toast.success("Original-language meaning copied");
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
    a.download = `scriptforge-${mode}-${detectedLang}-meaning.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [hinglish, mode, detectedLang]);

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
  const { user, profile, loading: authLoading, signOut } = useAuth();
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
      setDetectedLang(snap.language.toLowerCase());
      setLanguageInfo(null);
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

  if (authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-spotlight px-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>Verifying session…</span>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-spotlight px-4">
        <div className="w-full max-w-md space-y-4 rounded-xl border border-border/60 bg-card/90 p-6 text-center shadow-elevated">
          <h1 className="font-display text-xl font-semibold text-foreground">Authentication Required</h1>
          <p className="text-sm text-muted-foreground">
            Sign in with your Google account to access ScriptForge Studio.
          </p>
          <Link
            to="/auth"
            search={{ next: "/" }}
            className="inline-flex h-9 items-center justify-center rounded-md bg-gradient-primary px-4 text-sm font-medium text-primary-foreground shadow-glow hover:opacity-95"
          >
            Sign in to continue
          </Link>
        </div>
      </main>
    );
  }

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
              Your story, in any language → cinematic English screenplay.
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
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void signOut().catch((err) => {
                toast.error(err instanceof Error ? err.message : "Sign-out could not finish.");
              });
            }}
            className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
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
            sub="Write in any language. We'll transform it into English."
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
                    disabled={isBusy || hinglishBusy}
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
          <div className="mb-3 space-y-2">
            <Select value={inputLanguage} onValueChange={setInputLanguage} disabled={isBusy}>
              <SelectTrigger aria-label="Input Language" className="w-full text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Input Language: Auto Detect</SelectItem>
                {INPUT_LANGUAGES.map((language) => <SelectItem key={language} value={language}>{language}</SelectItem>)}
              </SelectContent>
            </Select>
            {inputLanguage === "Other" && <Input aria-label="Original language name" value={customLanguage} onChange={(event) => setCustomLanguage(event.target.value)} maxLength={80} placeholder="Original language name" disabled={isBusy} />}
            {languageNotice && <p role="status" className="break-words text-xs text-muted-foreground">{languageNotice}</p>}
          </div>
          <Textarea
            aria-label="Rough Script Input"
            dir="auto"
            value={input}
            disabled={isBusy}
            maxLength={2_000_000}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste your story, rough script, dialogue, or scene ideas here. Any language is supported."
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
            title="Professional English Screenplay"
            sub="Your story transformed into cinematic English screenplay format."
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
            <pre aria-label="Professional English Screenplay" lang="en" dir="ltr" className="h-[clamp(320px,55vh,760px)] overflow-auto whitespace-pre-wrap break-words px-0 font-mono text-[13px] leading-[1.6] sm:text-[13.5px]">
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
            eyebrow={`Box 3 · Original Language: ${originalLanguage}${shownLanguage?.mixed ? " · Mixed" : ""}`}
            title="Original Language Meaning"
            sub="Understand your screenplay in the same language you originally wrote in."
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
          {meaningError && <p role="alert" className="mb-3 break-words text-xs text-destructive">{meaningError}</p>}
          {hinglish ? (
            <pre
              aria-label="Original Language Meaning"
              dir={meaningRtl ? "rtl" : "ltr"}
              lang={shownLanguage?.code}
              className={`h-[clamp(320px,55vh,760px)] overflow-auto whitespace-pre-wrap break-words px-0 font-sans text-[15px] leading-[1.85] ${meaningRtl ? "text-right" : ""}`}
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
                    ? `Generating meaning in ${originalLanguage}…`
                    : "Meaning version will appear here automatically — in the same language you wrote your script."}
                </p>
                <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground/70">
                  Original language · natural meaning · cultural context
                </p>
              </div>
            </div>
          )}
        </Glass>
      </section>

      {/* Premium export & download */}
      <ExportPanel
        englishScript={isBusy ? "" : output}
        meaningScript={isBusy || hinglishBusy ? "" : hinglish}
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
          <span>Private cloud sync</span>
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
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-primary/80">
          {eyebrow}
        </div>
        <h3 className="mt-1 break-words font-display text-base sm:text-lg">
          {title}
        </h3>
        <p className="mt-0.5 break-words text-[11.5px] text-muted-foreground">
          {sub}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </div>
  );
}
