import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { RotateCcw, Scissors, Trash2 } from "lucide-react";
import {
  DEFAULT_CLIP_EDITS,
  effectiveClipDurationMs,
  type AudioClip,
  type ClipEdits,
  type FrameRate,
} from "@/lib/dubbing-types";

export function ClipInspector({
  clip,
  frameRate,
  playheadMs,
  onUpdateEdits,
  onSplitAtPlayhead,
  onDeleteClip,
}: {
  clip: AudioClip | null;
  frameRate: FrameRate;
  playheadMs: number;
  onUpdateEdits: (patch: Partial<ClipEdits>, commitHistory?: boolean) => void;
  onSplitAtPlayhead: () => void;
  onDeleteClip: () => void;
}) {
  if (!clip) {
    return (
      <aside className="rounded-lg border border-border/60 bg-background/40 p-3 text-xs text-muted-foreground">
        <h3 className="mb-2 font-semibold uppercase tracking-wider text-muted-foreground">Clip Inspector</h3>
        Select a clip on the timeline to adjust timing, pitch, trims, fades, and gain. All edits are non-destructive — raw takes stay unchanged.
      </aside>
    );
  }

  const e = clip.edits;
  const effMs = effectiveClipDurationMs(clip.rawDurationMs, e);
  const frameMs = Math.round(1000 / frameRate);
  const canSplit = playheadMs > e.offsetMs + 120 && playheadMs < e.offsetMs + effMs - 120;

  return (
    <aside className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/40 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-foreground">{clip.label}</h3>
          <p className="font-mono text-[10px] text-muted-foreground">
            Raw {(clip.rawDurationMs / 1000).toFixed(2)}s → Eff {(effMs / 1000).toFixed(2)}s
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="outline"
            className="h-7 w-7"
            disabled={!canSplit}
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead"
            aria-label="Split clip at playhead"
          >
            <Scissors className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-destructive"
            onClick={onDeleteClip}
            title="Remove clip from timeline"
            aria-label="Remove clip from timeline"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Timing & Alignment */}
      <div className="space-y-2 border-t border-border/50 pt-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">Timing &amp; Sync</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-[10px]"
            onClick={() =>
              onUpdateEdits(
                {
                  trimStartMs: 0,
                  trimEndMs: 0,
                  padStartMs: 0,
                  padEndMs: 0,
                  timeStretch: 1,
                  playbackRate: 1,
                },
                true,
              )
            }
          >
            <RotateCcw className="h-3 w-3" /> Reset Timing
          </Button>
        </div>

        <div className="flex items-center justify-between gap-1">
          <span className="text-muted-foreground">Offset: {(e.offsetMs / 1000).toFixed(3)}s</span>
          <div className="flex gap-1">
            <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" onClick={() => onUpdateEdits({ offsetMs: Math.max(0, e.offsetMs - frameMs) }, true)}>
              -1f
            </Button>
            <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" onClick={() => onUpdateEdits({ offsetMs: Math.max(0, e.offsetMs - 10) }, true)}>
              -10ms
            </Button>
            <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" onClick={() => onUpdateEdits({ offsetMs: e.offsetMs + 10 }, true)}>
              +10ms
            </Button>
            <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" onClick={() => onUpdateEdits({ offsetMs: e.offsetMs + frameMs }, true)}>
              +1f
            </Button>
          </div>
        </div>

        <SliderRow
          label="Time-Stretch (keeps pitch)"
          valueText={`${e.timeStretch.toFixed(2)}×`}
          value={e.timeStretch}
          min={0.5}
          max={2}
          step={0.02}
          onChange={(v) => onUpdateEdits({ timeStretch: v }, false)}
          onCommit={() => onUpdateEdits({}, true)}
        />
        <SliderRow
          label="Playback Speed (changes pitch)"
          valueText={`${e.playbackRate.toFixed(2)}×`}
          value={e.playbackRate}
          min={0.5}
          max={2}
          step={0.02}
          onChange={(v) => onUpdateEdits({ playbackRate: v }, false)}
          onCommit={() => onUpdateEdits({}, true)}
        />
        <div className="grid grid-cols-2 gap-2">
          <SliderRow
            label="Trim In"
            valueText={`${Math.round(e.trimStartMs)}ms`}
            value={e.trimStartMs}
            min={0}
            max={Math.max(0, clip.rawDurationMs - e.trimEndMs - 100)}
            step={10}
            onChange={(v) => onUpdateEdits({ trimStartMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
          <SliderRow
            label="Trim Out"
            valueText={`${Math.round(e.trimEndMs)}ms`}
            value={e.trimEndMs}
            min={0}
            max={Math.max(0, clip.rawDurationMs - e.trimStartMs - 100)}
            step={10}
            onChange={(v) => onUpdateEdits({ trimEndMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <SliderRow
            label="Pad Start"
            valueText={`${e.padStartMs}ms`}
            value={e.padStartMs}
            min={0}
            max={2000}
            step={25}
            onChange={(v) => onUpdateEdits({ padStartMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
          <SliderRow
            label="Pad End"
            valueText={`${e.padEndMs}ms`}
            value={e.padEndMs}
            min={0}
            max={2000}
            step={25}
            onChange={(v) => onUpdateEdits({ padEndMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
        </div>
      </div>

      {/* Pitch (duration preserved) */}
      <div className="space-y-2 border-t border-border/50 pt-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">Pitch (keeps duration)</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-[10px]"
            onClick={() => onUpdateEdits({ pitchSemitones: 0, pitchCents: 0 }, true)}
          >
            <RotateCcw className="h-3 w-3" /> Reset
          </Button>
        </div>
        <SliderRow
          label="Semitones"
          valueText={`${e.pitchSemitones > 0 ? "+" : ""}${e.pitchSemitones} st`}
          value={e.pitchSemitones}
          min={-12}
          max={12}
          step={1}
          onChange={(v) => onUpdateEdits({ pitchSemitones: v }, false)}
          onCommit={() => onUpdateEdits({}, true)}
        />
        <SliderRow
          label="Fine Cents"
          valueText={`${e.pitchCents > 0 ? "+" : ""}${e.pitchCents} ct`}
          value={e.pitchCents}
          min={-50}
          max={50}
          step={5}
          onChange={(v) => onUpdateEdits({ pitchCents: v }, false)}
          onCommit={() => onUpdateEdits({}, true)}
        />
      </div>

      {/* Level, Fades, Normalize */}
      <div className="space-y-2 border-t border-border/50 pt-2">
        <span className="font-semibold uppercase tracking-wider text-[10px] text-muted-foreground">Level &amp; Fades</span>
        <SliderRow
          label="Clip Gain"
          valueText={`${e.gainDb > 0 ? "+" : ""}${e.gainDb.toFixed(1)} dB`}
          value={e.gainDb}
          min={-24}
          max={12}
          step={0.5}
          onChange={(v) => onUpdateEdits({ gainDb: v }, false)}
          onCommit={() => onUpdateEdits({}, true)}
        />
        <div className="grid grid-cols-2 gap-2">
          <SliderRow
            label="Fade In"
            valueText={`${e.fadeInMs}ms`}
            value={e.fadeInMs}
            min={0}
            max={1500}
            step={15}
            onChange={(v) => onUpdateEdits({ fadeInMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
          <SliderRow
            label="Fade Out"
            valueText={`${e.fadeOutMs}ms`}
            value={e.fadeOutMs}
            min={0}
            max={1500}
            step={15}
            onChange={(v) => onUpdateEdits({ fadeOutMs: v }, false)}
            onCommit={() => onUpdateEdits({}, true)}
          />
        </div>
        <div className="flex items-center justify-between pt-1">
          <label htmlFor="normalize-switch" className="text-muted-foreground">
            Normalize peak (-1 dBFS)
          </label>
          <Switch
            id="normalize-switch"
            checked={e.normalizePeakDb !== null}
            onCheckedChange={(on) =>
              onUpdateEdits({ normalizePeakDb: on ? -1 : DEFAULT_CLIP_EDITS.normalizePeakDb }, true)
            }
          />
        </div>
      </div>
    </aside>
  );
}

function SliderRow({
  label,
  valueText,
  value,
  min,
  max,
  step,
  onChange,
  onCommit,
}: {
  label: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  onCommit: () => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums text-foreground">{valueText}</span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => onChange(v[0] ?? value)}
        onValueCommit={onCommit}
        aria-label={label}
      />
    </div>
  );
}