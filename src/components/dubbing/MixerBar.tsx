import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { AlertTriangle, Download, Loader2, Pause, Play, Redo2, Square, Undo2, Volume2, X } from "lucide-react";
import type { AudioTrack, ExportScope, PreviewMode, SampleRate } from "@/lib/dubbing-types";
import type { WavBitDepth } from "@/lib/audio/wav";

export function MixerBar({
  tracks,
  onUpdateTrack,
  masterGainDb,
  onMasterGainChange,
  previewMode,
  onPreviewModeChange,
  playing,
  renderingPreview,
  onPlayPause,
  onStop,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  lastPeakDb,
  clipping,
  onExport,
  exportState,
  onCancelExport,
}: {
  tracks: AudioTrack[];
  onUpdateTrack: (trackId: string, patch: Partial<AudioTrack>) => void;
  masterGainDb: number;
  onMasterGainChange: (db: number) => void;
  previewMode: PreviewMode;
  onPreviewModeChange: (m: PreviewMode) => void;
  playing: boolean;
  renderingPreview: boolean;
  onPlayPause: () => void;
  onStop: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  lastPeakDb: number | null;
  clipping: boolean;
  onExport: (opts: { scope: ExportScope; sampleRate: SampleRate; bitDepth: WavBitDepth }) => void;
  exportState: { busy: boolean; pct: number; stage: string; error: string | null; url: string | null; filename: string };
  onCancelExport: () => void;
}) {
  const [scope, setScope] = useState<ExportScope>("project");
  const [sampleRate, setSampleRate] = useState<SampleRate>(48000);
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(16);

  return (
    <div className="space-y-2.5 rounded-lg border border-border/60 bg-background/50 p-3">
      {/* Transport + Preview Mode + Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={onPlayPause} disabled={renderingPreview} className="gap-1.5">
            {renderingPreview ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : playing ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {playing ? "Pause" : "Play"}
          </Button>
          <Button size="sm" variant="outline" onClick={onStop} aria-label="Stop playback">
            <Square className="h-3.5 w-3.5" />
          </Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" disabled={!canUndo} onClick={onUndo} aria-label="Undo edit">
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" disabled={!canRedo} onClick={onRedo} aria-label="Redo edit">
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* 3 Preview Modes */}
        <div className="flex items-center rounded-md border border-border/60 bg-card p-0.5 text-[11px]" role="radiogroup" aria-label="Preview mode">
          {(
            [
              { id: "generated", label: "Generated Voice" },
              { id: "recording", label: "My Recording" },
              { id: "mix", label: "Final Mix" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={previewMode === m.id}
              onClick={() => onPreviewModeChange(m.id)}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                previewMode === m.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* Master + Export */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
            <Slider
              value={[masterGainDb]}
              min={-24}
              max={12}
              step={0.5}
              onValueChange={(v) => onMasterGainChange(v[0] ?? 0)}
              className="w-20"
              aria-label="Master volume"
            />
            <span className="w-12 font-mono text-[11px] tabular-nums text-muted-foreground">
              {masterGainDb > 0 ? "+" : ""}{masterGainDb.toFixed(1)}dB
            </span>
          </div>
          {clipping && (
            <span className="inline-flex items-center gap-1 rounded bg-destructive/20 px-2 py-0.5 text-[11px] font-medium text-destructive">
              <AlertTriangle className="h-3 w-3" /> Clipping ({lastPeakDb?.toFixed(1)} dB)
            </span>
          )}

          <Dialog>
            <DialogTrigger asChild>
              <Button size="sm" variant="default" className="gap-1.5">
                <Download className="h-3.5 w-3.5" /> Export Final Dubbing
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Export Final Dubbing (Lossless WAV)</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <p className="text-muted-foreground">
                  Renders your non-destructive edits, WSOLA timing, pitch shifts, fades, and track mix into broadcast-grade PCM WAV. Raw takes remain untouched.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Scope</label>
                    <Select value={scope} onValueChange={(v) => setScope(v as ExportScope)}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="line">Current Line</SelectItem>
                        <SelectItem value="scene">Current Scene</SelectItem>
                        <SelectItem value="project">Full Project</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Sample Rate</label>
                    <Select value={String(sampleRate)} onValueChange={(v) => setSampleRate(Number(v) as SampleRate)}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="44100">44.1 kHz</SelectItem>
                        <SelectItem value="48000">48 kHz</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Bit Depth</label>
                    <Select value={String(bitDepth)} onValueChange={(v) => setBitDepth(Number(v) as WavBitDepth)}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="16">16-bit PCM</SelectItem>
                        <SelectItem value="24">24-bit PCM</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {exportState.busy && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span>{exportState.stage}</span>
                      <span className="font-mono">{exportState.pct}%</span>
                    </div>
                    <Progress value={exportState.pct} className="h-2" />
                  </div>
                )}

                {exportState.error && (
                  <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                    {exportState.error}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  {exportState.busy ? (
                    <Button size="sm" variant="outline" onClick={onCancelExport} className="gap-1">
                      <X className="h-3.5 w-3.5" /> Cancel
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => onExport({ scope, sampleRate, bitDepth })} className="gap-1.5">
                      <Download className="h-3.5 w-3.5" /> {exportState.error ? "Retry Export" : "Render WAV"}
                    </Button>
                  )}
                  {exportState.url && !exportState.busy && (
                    <a
                      href={exportState.url}
                      download={exportState.filename}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-secondary px-3 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
                    >
                      <Download className="h-3.5 w-3.5" /> Save {exportState.filename}
                    </a>
                  )}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Per-track mixer strip */}
      <div className="grid grid-cols-1 gap-2 border-t border-border/50 pt-2 sm:grid-cols-2 lg:grid-cols-3">
        {tracks.map((trk) => (
          <div key={trk.id} className="flex items-center gap-2 rounded border border-border/40 bg-card/50 px-2.5 py-1.5 text-[11px]">
            <span className="min-w-[92px] truncate font-medium text-foreground">{trk.name}</span>
            <Button
              size="sm"
              variant={trk.mute ? "destructive" : "outline"}
              className="h-6 px-1.5 text-[10px]"
              onClick={() => onUpdateTrack(trk.id, { mute: !trk.mute })}
              aria-label={`Mute ${trk.name}`}
            >
              M
            </Button>
            <Button
              size="sm"
              variant={trk.solo ? "default" : "outline"}
              className="h-6 px-1.5 text-[10px]"
              onClick={() => onUpdateTrack(trk.id, { solo: !trk.solo })}
              aria-label={`Solo ${trk.name}`}
            >
              S
            </Button>
            <Slider
              value={[trk.gainDb]}
              min={-24}
              max={12}
              step={0.5}
              onValueChange={(v) => onUpdateTrack(trk.id, { gainDb: v[0] ?? 0 })}
              className="flex-1"
              aria-label={`${trk.name} volume`}
            />
            <span className="w-10 text-right font-mono tabular-nums text-muted-foreground">
              {trk.gainDb > 0 ? "+" : ""}{trk.gainDb.toFixed(0)}dB
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}