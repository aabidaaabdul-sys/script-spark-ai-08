import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertCircle,
  Circle,
  Headphones,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
} from "lucide-react";
import {
  checkMicSupport,
  listAudioInputs,
  PcmMicRecorder,
  type AudioInputDevice,
  type RecordedTakeResult,
} from "@/lib/audio/recorder";

type RecorderState = "consent" | "opening" | "ready" | "recording" | "paused" | "error";

export function MicRecorder({
  activeLineLabel,
  onTakeRecorded,
  recordTriggerRef,
}: {
  activeLineLabel: string | null;
  onTakeRecorded: (take: RecordedTakeResult) => void;
  recordTriggerRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const [state, setState] = useState<RecorderState>("consent");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [devices, setDevices] = useState<AudioInputDevice[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [monitor, setMonitor] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState({ rms: 0, peak: 0, clipping: false });
  const [sampleRate, setSampleRate] = useState<number>(48000);

  const recorderRef = useRef<PcmMicRecorder | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const accumMsRef = useRef<number>(0);

  const stopLoops = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (timerRef.current !== null) clearInterval(timerRef.current);
    rafRef.current = null;
    timerRef.current = null;
  }, []);

  const startMeterLoop = useCallback(() => {
    const tick = () => {
      if (recorderRef.current) setLevel(recorderRef.current.getLevel());
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const enableMic = useCallback(
    async (selectedDevice?: string) => {
      const unsupported = checkMicSupport();
      if (unsupported) {
        setErrorMsg(unsupported.message);
        setState("error");
        return;
      }
      setState("opening");
      setErrorMsg(null);
      try {
        if (!recorderRef.current) recorderRef.current = new PcmMicRecorder();
        const sr = await recorderRef.current.open(selectedDevice || deviceId || undefined, monitor);
        setSampleRate(sr);
        const inputs = await listAudioInputs();
        setDevices(inputs);
        if (!selectedDevice && !deviceId && inputs[0]) setDeviceId(inputs[0].deviceId);
        setState("ready");
        stopLoops();
        startMeterLoop();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Unable to open microphone.");
        setState("error");
      }
    },
    [deviceId, monitor, startMeterLoop, stopLoops],
  );

  const startRecording = useCallback(() => {
    if (!recorderRef.current || state !== "ready") return;
    setErrorMsg(null);
    accumMsRef.current = 0;
    startedAtRef.current = performance.now();
    setElapsedMs(0);
    recorderRef.current.start();
    setState("recording");
    timerRef.current = window.setInterval(() => {
      setElapsedMs(accumMsRef.current + (performance.now() - startedAtRef.current));
    }, 50);
  }, [state]);

  const pauseRecording = useCallback(() => {
    if (!recorderRef.current || state !== "recording") return;
    recorderRef.current.pause();
    accumMsRef.current += performance.now() - startedAtRef.current;
    if (timerRef.current !== null) clearInterval(timerRef.current);
    setElapsedMs(accumMsRef.current);
    setState("paused");
  }, [state]);

  const resumeRecording = useCallback(() => {
    if (!recorderRef.current || state !== "paused") return;
    startedAtRef.current = performance.now();
    recorderRef.current.resume();
    setState("recording");
    timerRef.current = window.setInterval(() => {
      setElapsedMs(accumMsRef.current + (performance.now() - startedAtRef.current));
    }, 50);
  }, [state]);

  const stopRecording = useCallback(() => {
    if (!recorderRef.current || (state !== "recording" && state !== "paused")) return;
    if (timerRef.current !== null) clearInterval(timerRef.current);
    try {
      const take = recorderRef.current.stop();
      setElapsedMs(0);
      setState("ready");
      onTakeRecorded(take);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Recording failed.");
      setElapsedMs(0);
      setState("ready");
    }
  }, [onTakeRecorded, state]);

  const retake = useCallback(() => {
    if (!recorderRef.current) return;
    if (timerRef.current !== null) clearInterval(timerRef.current);
    try {
      recorderRef.current.stop();
    } catch {
      // Discard partial take cleanly
    }
    accumMsRef.current = 0;
    startedAtRef.current = performance.now();
    setElapsedMs(0);
    setErrorMsg(null);
    recorderRef.current.start();
    setState("recording");
    timerRef.current = window.setInterval(() => {
      setElapsedMs(accumMsRef.current + (performance.now() - startedAtRef.current));
    }, 50);
  }, []);

  useEffect(() => {
    if (!recordTriggerRef) return;
    recordTriggerRef.current = () => {
      if (state === "ready") startRecording();
      else if (state === "recording" || state === "paused") stopRecording();
    };
    return () => {
      recordTriggerRef.current = null;
    };
  }, [recordTriggerRef, startRecording, state, stopRecording]);

  useEffect(() => {
    recorderRef.current?.setMonitor(monitor);
  }, [monitor]);

  useEffect(() => {
    return () => {
      stopLoops();
      recorderRef.current?.close();
    };
  }, [stopLoops]);

  const secStr = `${String(Math.floor(elapsedMs / 60000)).padStart(2, "0")}:${String(
    Math.floor((elapsedMs % 60000) / 1000),
  ).padStart(2, "0")}.${String(Math.floor((elapsedMs % 1000) / 100))}`;
  const meterPct = Math.min(100, Math.round(Math.pow(level.rms, 0.55) * 140));

  if (state === "consent") {
    return (
      <div className="rounded-lg border border-border/60 bg-background/50 p-3 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div className="text-xs text-muted-foreground space-y-1">
            <p className="font-medium text-foreground">Microphone privacy &amp; consent</p>
            <p>
              Audio is captured locally as lossless WAV in your browser only after you click Allow.
              Nothing is recorded or uploaded without your action.
            </p>
          </div>
        </div>
        <Button size="sm" onClick={() => enableMic()} className="w-full gap-1.5">
          <Mic className="h-3.5 w-3.5" /> Allow Microphone &amp; Arm Recorder
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border/60 bg-background/50 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          {state === "recording" ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-destructive">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-destructive" /> REC
            </span>
          ) : state === "paused" ? (
            <span className="font-medium text-primary">PAUSED</span>
          ) : (
            <span className="font-medium text-foreground">Mic Armed · {(sampleRate / 1000).toFixed(1)} kHz WAV</span>
          )}
          <span className="font-mono text-xs tabular-nums text-muted-foreground">{secStr}</span>
        </div>
        {devices.length > 0 && (
          <Select
            value={deviceId}
            onValueChange={(v) => {
              setDeviceId(v);
              void enableMic(v);
            }}
            disabled={state === "recording" || state === "paused"}
          >
            <SelectTrigger className="h-7 w-[170px] text-[11px]" aria-label="Microphone device">
              <SelectValue placeholder="Microphone" />
            </SelectTrigger>
            <SelectContent>
              {devices.map((d) => (
                <SelectItem key={d.deviceId} value={d.deviceId} className="text-xs">
                  {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Input level meter */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <span>Input level{activeLineLabel ? ` · ${activeLineLabel}` : ""}</span>
          <span className={level.clipping ? "font-semibold text-destructive" : ""}>
            {level.clipping ? "CLIPPING" : `${Math.round(meterPct)}%`}
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={meterPct} aria-valuemin={0} aria-valuemax={100} aria-label="Microphone input level">
          <div
            className={`h-full transition-[width] duration-75 ${level.clipping ? "bg-destructive" : "bg-primary"}`}
            style={{ width: `${meterPct}%` }}
          />
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="flex-1 space-y-1">
            <p>{errorMsg}</p>
            {state === "error" && (
              <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => enableMic()}>
                <RefreshCw className="mr-1 h-3 w-3" /> Retry microphone
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {state === "ready" && (
          <Button size="sm" variant="destructive" onClick={startRecording} disabled={!activeLineLabel} className="gap-1.5">
            <Circle className="h-3 w-3 fill-current" /> Record Take (R)
          </Button>
        )}
        {state === "recording" && (
          <>
            <Button size="sm" variant="secondary" onClick={pauseRecording} className="gap-1">
              <Pause className="h-3 w-3" /> Pause
            </Button>
            <Button size="sm" variant="default" onClick={stopRecording} className="gap-1">
              <Square className="h-3 w-3 fill-current" /> Stop &amp; Save
            </Button>
            <Button size="sm" variant="outline" onClick={retake} className="gap-1">
              <RotateCcw className="h-3 w-3" /> Retake
            </Button>
          </>
        )}
        {state === "paused" && (
          <>
            <Button size="sm" variant="destructive" onClick={resumeRecording} className="gap-1">
              <Play className="h-3 w-3" /> Resume
            </Button>
            <Button size="sm" variant="default" onClick={stopRecording} className="gap-1">
              <Square className="h-3 w-3 fill-current" /> Stop &amp; Save
            </Button>
            <Button size="sm" variant="outline" onClick={retake} className="gap-1">
              <RotateCcw className="h-3 w-3" /> Retake
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant={monitor ? "secondary" : "ghost"}
          onClick={() => setMonitor((m) => !m)}
          title="Use headphones before enabling live monitoring to prevent feedback"
          className="ml-auto h-7 gap-1 text-[11px]"
        >
          <Headphones className="h-3 w-3" /> {monitor ? "Monitor On" : "Monitor Off"}
        </Button>
      </div>
    </div>
  );
}