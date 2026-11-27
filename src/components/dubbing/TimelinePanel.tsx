import { useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Check, Magnet, Sparkles, X, ZoomIn } from "lucide-react";
import {
  effectiveClipDurationMs,
  formatTimecode,
  snapTimeMs,
  type AudioClip,
  type AudioTrack,
  type FrameRate,
  type SnapMode,
  type TimelineMarker,
} from "@/lib/dubbing-types";
import type { AlignmentSuggestion } from "@/lib/audio/dsp";

function ClipWaveform({
  peaks,
  kind,
}: {
  peaks: number[];
  kind: "recorded" | "generated";
}) {
  const bars = peaks.length ? peaks : [0.2, 0.4, 0.3, 0.5, 0.25];
  return (
    <svg viewBox={`0 0 ${bars.length} 40`} preserveAspectRatio="none" className="h-full w-full pointer-events-none">
      {bars.map((p, idx) => {
        const h = Math.max(2, Math.round(p * 36));
        const y = Math.round((40 - h) / 2);
        return (
          <rect
            key={idx}
            x={idx}
            y={y}
            width={0.75}
            height={h}
            className={kind === "generated" ? "fill-primary/70" : "fill-foreground/75"}
          />
        );
      })}
    </svg>
  );
}

export function TimelinePanel({
  tracks,
  clips,
  markers,
  peaksByAsset,
  selectedClipId,
  onSelectClip,
  onUpdateClipEdits,
  playheadMs,
  onSeek,
  zoomPxPerSec,
  onZoomChange,
  frameRate,
  onFrameRateChange,
  snapMode,
  onSnapModeChange,
  showFrames,
  onToggleShowFrames,
  suggestion,
  onRequestAlign,
  onApplySuggestion,
  onDismissSuggestion,
  canSuggestAlign,
}: {
  tracks: AudioTrack[];
  clips: AudioClip[];
  markers: TimelineMarker[];
  peaksByAsset: Map<string, number[]>;
  selectedClipId: string | null;
  onSelectClip: (clipId: string) => void;
  onUpdateClipEdits: (clipId: string, patch: Partial<AudioClip["edits"]>, commitHistory?: boolean) => void;
  playheadMs: number;
  onSeek: (ms: number) => void;
  zoomPxPerSec: number;
  onZoomChange: (px: number) => void;
  frameRate: FrameRate;
  onFrameRateChange: (fps: FrameRate) => void;
  snapMode: SnapMode;
  onSnapModeChange: (mode: SnapMode) => void;
  showFrames: boolean;
  onToggleShowFrames: () => void;
  suggestion: AlignmentSuggestion | null;
  onRequestAlign: () => void;
  onApplySuggestion: () => void;
  onDismissSuggestion: () => void;
  canSuggestAlign: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    clipId: string;
    mode: "move" | "trim-left" | "trim-right";
    startX: number;
    origOffsetMs: number;
    origTrimStartMs: number;
    origTrimEndMs: number;
    rawDurationMs: number;
  } | null>(null);

  const maxEndMs = clips.reduce(
    (m, c) => Math.max(m, c.edits.offsetMs + effectiveClipDurationMs(c.rawDurationMs, c.edits)),
    10_000,
  );
  const totalMs = Math.max(12_000, maxEndMs + 3_000);
  const timelineWidth = Math.max(640, Math.round((totalMs / 1000) * zoomPxPerSec));

  const msToPx = useCallback((ms: number) => (ms / 1000) * zoomPxPerSec, [zoomPxPerSec]);
  const pxToMs = useCallback((px: number) => (px / zoomPxPerSec) * 1000, [zoomPxPerSec]);

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    onSeek(snapTimeMs(pxToMs(x), snapMode, frameRate, markers));
  };

  const startDrag = (e: React.PointerEvent, clip: AudioClip, mode: "move" | "trim-left" | "trim-right") => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSelectClip(clip.id);
    dragRef.current = {
      clipId: clip.id,
      mode,
      startX: e.clientX,
      origOffsetMs: clip.edits.offsetMs,
      origTrimStartMs: clip.edits.trimStartMs,
      origTrimEndMs: clip.edits.trimEndMs,
      rawDurationMs: clip.rawDurationMs,
    };
  };

  const onDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const deltaMs = pxToMs(e.clientX - d.startX);
    if (d.mode === "move") {
      const next = snapTimeMs(Math.max(0, d.origOffsetMs + deltaMs), snapMode, frameRate, markers);
      onUpdateClipEdits(d.clipId, { offsetMs: next }, false);
    } else if (d.mode === "trim-left") {
      const maxTrim = Math.max(0, d.rawDurationMs - d.origTrimEndMs - 80);
      const nextTrim = Math.max(0, Math.min(maxTrim, Math.round(d.origTrimStartMs + deltaMs)));
      const appliedDelta = nextTrim - d.origTrimStartMs;
      onUpdateClipEdits(
        d.clipId,
        { trimStartMs: nextTrim, offsetMs: Math.max(0, Math.round(d.origOffsetMs + appliedDelta)) },
        false,
      );
    } else {
      const maxTrim = Math.max(0, d.rawDurationMs - d.origTrimStartMs - 80);
      const nextTrim = Math.max(0, Math.min(maxTrim, Math.round(d.origTrimEndMs - deltaMs)));
      onUpdateClipEdits(d.clipId, { trimEndMs: nextTrim }, false);
    }
  };

  const endDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    onUpdateClipEdits(d.clipId, {}, true);
  };

  const secTicks: number[] = [];
  const stepSec = zoomPxPerSec >= 110 ? 1 : zoomPxPerSec >= 55 ? 2 : 5;
  for (let s = 0; s * 1000 <= totalMs; s += stepSec) secTicks.push(s * 1000);

  return (
    <section className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-background/40 p-3 min-w-0">
      {/* Timeline toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleShowFrames}
            className="rounded border border-border/60 bg-card px-2 py-1 font-mono text-xs tabular-nums text-primary hover:border-primary/60"
            title="Click to toggle milliseconds / frame timecode"
          >
            {formatTimecode(playheadMs, frameRate, showFrames)}
          </button>
          <Select value={String(frameRate)} onValueChange={(v) => onFrameRateChange(Number(v) as FrameRate)}>
            <SelectTrigger className="h-7 w-[78px] text-[11px]" aria-label="Frame rate">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="24" className="text-xs">24 fps</SelectItem>
              <SelectItem value="25" className="text-xs">25 fps</SelectItem>
              <SelectItem value="30" className="text-xs">30 fps</SelectItem>
            </SelectContent>
          </Select>
          <Select value={snapMode} onValueChange={(v) => onSnapModeChange(v as SnapMode)}>
            <SelectTrigger className="h-7 w-[136px] text-[11px]" aria-label="Snapping mode">
              <Magnet className="mr-1 h-3 w-3 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off" className="text-xs">Snap: Off</SelectItem>
              <SelectItem value="frame" className="text-xs">Snap: Frame</SelectItem>
              <SelectItem value="marker" className="text-xs">Snap: Marker</SelectItem>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[11px]"
            disabled={!canSuggestAlign}
            onClick={onRequestAlign}
            title="Analyze speech onset and duration against the generated reference line"
          >
            <Sparkles className="h-3 w-3 text-primary" /> Voice Timing Match
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <ZoomIn className="h-3.5 w-3.5 text-muted-foreground" />
          <Slider
            value={[zoomPxPerSec]}
            min={30}
            max={220}
            step={10}
            onValueChange={(v) => onZoomChange(v[0] ?? 90)}
            className="w-24"
            aria-label="Timeline zoom"
          />
        </div>
      </div>

      {/* Transparent alignment suggestion banner (never auto-applied) */}
      {suggestion && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/10 px-3 py-2 text-xs">
          <div className="space-y-0.5">
            <p className="font-medium text-foreground">
              Suggested alignment ({suggestion.confidence} confidence): offset {(suggestion.suggestedOffsetMs / 1000).toFixed(2)}s, trim lead {suggestion.suggestedTrimStartMs} ms, stretch {suggestion.suggestedTimeStretch.toFixed(2)}×
            </p>
            <p className="text-[11px] text-muted-foreground">{suggestion.reason}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="sm" className="h-7 gap-1 text-[11px]" onClick={onApplySuggestion}>
              <Check className="h-3 w-3" /> Apply
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={onDismissSuggestion}>
              <X className="h-3 w-3" /> Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Scrollable multi-track timeline */}
      <div ref={scrollRef} className="relative overflow-x-auto rounded-md border border-border/50 bg-card/60">
        <div style={{ width: timelineWidth }} className="relative select-none">
          {/* Time ruler */}
          <div
            onClick={handleRulerClick}
            className="relative h-7 cursor-pointer border-b border-border/60 bg-background/70"
            role="slider"
            aria-label="Timeline playhead ruler"
            aria-valuemin={0}
            aria-valuemax={totalMs}
            aria-valuenow={Math.round(playheadMs)}
          >
            {secTicks.map((ms) => (
              <div
                key={ms}
                style={{ left: msToPx(ms) }}
                className="absolute top-0 bottom-0 border-l border-border/50 pl-1 text-[10px] font-mono text-muted-foreground"
              >
                {formatTimecode(ms, frameRate, showFrames)}
              </div>
            ))}
            {markers.map((m) => (
              <div
                key={m.id}
                style={{ left: msToPx(m.timeMs) }}
                className="absolute top-0 bottom-0 border-l-2 border-primary/80 pl-1 text-[9px] font-medium text-primary"
                title={m.label}
              >
                {m.label.slice(0, 12)}
              </div>
            ))}
          </div>

          {/* Tracks */}
          {tracks.map((track) => {
            const trackClips = clips.filter((c) => c.trackId === track.id);
            return (
              <div
                key={track.id}
                onClick={handleRulerClick}
                className="relative h-20 border-b border-border/40 last:border-b-0"
              >
                <span className="pointer-events-none sticky left-2 top-1 z-10 inline-block rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {track.name} {track.mute ? "(Muted)" : track.solo ? "(Solo)" : ""}
                </span>
                {trackClips.map((clip) => {
                  const durMs = effectiveClipDurationMs(clip.rawDurationMs, clip.edits);
                  const left = msToPx(clip.edits.offsetMs);
                  const width = Math.max(24, msToPx(durMs));
                  const isSel = clip.id === selectedClipId;
                  const peaks = peaksByAsset.get(clip.assetKey) ?? [];
                  return (
                    <div
                      key={clip.id}
                      style={{ left, width }}
                      onPointerDown={(e) => startDrag(e, clip, "move")}
                      onPointerMove={onDragMove}
                      onPointerUp={endDrag}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectClip(clip.id);
                      }}
                      className={`absolute top-5 bottom-1.5 flex cursor-grab flex-col overflow-hidden rounded border transition-colors active:cursor-grabbing ${
                        isSel
                          ? "border-primary bg-primary/20 ring-1 ring-primary"
                          : clip.kind === "generated"
                            ? "border-primary/40 bg-primary/10"
                            : "border-border bg-secondary/70"
                      }`}
                    >
                      {/* Left trim handle */}
                      <div
                        onPointerDown={(e) => startDrag(e, clip, "trim-left")}
                        className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-primary/30 opacity-0 hover:opacity-100"
                        title="Drag to trim clip start"
                      />
                      <div className="truncate px-2 pt-0.5 text-[10px] font-medium text-foreground">
                        {clip.label}
                      </div>
                      <div className="flex-1 px-1 pb-0.5">
                        <ClipWaveform peaks={peaks} kind={clip.kind} />
                      </div>
                      {/* Right trim handle */}
                      <div
                        onPointerDown={(e) => startDrag(e, clip, "trim-right")}
                        className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-primary/30 opacity-0 hover:opacity-100"
                        title="Drag to trim clip end"
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Synchronized playhead */}
          <div
            style={{ left: msToPx(playheadMs) }}
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-primary shadow-glow"
          />
        </div>
      </div>
    </section>
  );
}