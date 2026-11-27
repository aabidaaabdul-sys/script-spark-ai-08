import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Check, Loader2, Play, Trash2, Volume2 } from "lucide-react";
import type { DialogueLineItem, RecordingTake, TakeStatus } from "@/lib/dubbing-types";

export function DialogueSidebar({
  lines,
  sceneFilter,
  onSceneFilterChange,
  activeLineId,
  onSelectLine,
  takes,
  onSelectTake,
  onUpdateTake,
  onDeleteTake,
  onPreviewTake,
  onGenerateReference,
  generatingLineId,
  hasReferenceForLine,
}: {
  lines: DialogueLineItem[];
  sceneFilter: string;
  onSceneFilterChange: (sceneId: string) => void;
  activeLineId: string | null;
  onSelectLine: (id: string) => void;
  takes: RecordingTake[];
  onSelectTake: (take: RecordingTake) => void;
  onUpdateTake: (takeId: string, patch: Partial<Pick<RecordingTake, "performerLabel" | "notes" | "status">>) => void;
  onDeleteTake: (takeId: string) => void;
  onPreviewTake: (take: RecordingTake) => void;
  onGenerateReference: (line: DialogueLineItem) => void;
  generatingLineId: string | null;
  hasReferenceForLine: (lineId: string) => boolean;
}) {
  const scenes = Array.from(
    new Map(lines.map((l) => [l.sceneId, { id: l.sceneId, num: l.sceneNumber, heading: l.sceneHeading }])).values(),
  );
  const visibleLines = sceneFilter === "all" ? lines : lines.filter((l) => l.sceneId === sceneFilter);
  const activeLine = lines.find((l) => l.id === activeLineId) ?? null;
  const lineTakes = takes.filter((t) => t.dialogueLineId === activeLineId).sort((a, b) => a.takeNo - b.takeNo);

  return (
    <aside className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Dialogue Lines ({visibleLines.length})
        </h3>
        {scenes.length > 1 && (
          <Select value={sceneFilter} onValueChange={onSceneFilterChange}>
            <SelectTrigger className="h-7 w-[145px] text-[11px]" aria-label="Filter by scene">
              <SelectValue placeholder="All scenes" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">All scenes</SelectItem>
              {scenes.map((s) => (
                <SelectItem key={s.id} value={s.id} className="text-xs">
                  Sc {s.num}: {s.heading.slice(0, 22)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {visibleLines.length === 0 ? (
        <p className="rounded-md border border-dashed border-border/60 p-4 text-center text-xs text-muted-foreground">
          No scenes detected yet. Generate or paste a script above to populate screenplay dialogue lines.
        </p>
      ) : (
        <div className="max-h-[260px] space-y-1.5 overflow-y-auto pr-1">
          {visibleLines.map((line) => {
            const count = takes.filter((t) => t.dialogueLineId === line.id).length;
            const isSel = line.id === activeLineId;
            const hasRef = hasReferenceForLine(line.id);
            return (
              <button
                key={line.id}
                type="button"
                onClick={() => onSelectLine(line.id)}
                className={`w-full rounded-md border p-2 text-left transition-colors ${
                  isSel
                    ? "border-primary/70 bg-primary/10"
                    : "border-border/40 bg-card/40 hover:border-border"
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                  <span className="font-semibold text-primary">
                    Sc {line.sceneNumber} · {line.character}
                  </span>
                  <span className="tabular-nums">
                    {hasRef ? "Ref · " : ""}
                    {count} {count === 1 ? "take" : "takes"}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs text-foreground/90">{line.text}</p>
              </button>
            );
          })}
        </div>
      )}

      {activeLine && (
        <div className="space-y-2 border-t border-border/50 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Takes · {activeLine.character}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 text-[11px]"
              disabled={generatingLineId === activeLine.id}
              onClick={() => onGenerateReference(activeLine)}
            >
              {generatingLineId === activeLine.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Volume2 className="h-3 w-3" />
              )}
              {hasReferenceForLine(activeLine.id) ? "Regen Ref Voice" : "Gen Ref Voice"}
            </Button>
          </div>

          {lineTakes.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No voice recording available for this line yet. Arm the mic and press Record.
            </p>
          ) : (
            <div className="max-h-[210px] space-y-2 overflow-y-auto pr-1">
              {lineTakes.map((t) => (
                <div
                  key={t.id}
                  className={`rounded-md border p-2 text-xs space-y-1.5 ${
                    t.status === "selected"
                      ? "border-primary/60 bg-primary/10"
                      : "border-border/50 bg-card/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onSelectTake(t)}
                      className="flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
                    >
                      {t.status === "selected" && <Check className="h-3 w-3 text-primary" />}
                      <span>Take {t.takeNo}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {(t.durationMs / 1000).toFixed(2)}s
                      </span>
                    </button>
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => onPreviewTake(t)} aria-label={`Play take ${t.takeNo}`}>
                        <Play className="h-3 w-3" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive" onClick={() => onDeleteTake(t.id)} aria-label={`Delete take ${t.takeNo}`}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      value={t.performerLabel}
                      onChange={(e) => onUpdateTake(t.id, { performerLabel: e.target.value.slice(0, 40) })}
                      placeholder="Performer"
                      aria-label="Performer label"
                      className="h-6 text-[11px]"
                    />
                    <Select
                      value={t.status}
                      onValueChange={(v) => onUpdateTake(t.id, { status: v as TakeStatus })}
                    >
                      <SelectTrigger className="h-6 text-[11px]" aria-label="Take status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="draft" className="text-xs">Draft</SelectItem>
                        <SelectItem value="selected" className="text-xs">Selected</SelectItem>
                        <SelectItem value="rejected" className="text-xs">Rejected</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Input
                    value={t.notes}
                    onChange={(e) => onUpdateTake(t.id, { notes: e.target.value.slice(0, 140) })}
                    placeholder="Take notes (delivery, emotion)…"
                    aria-label="Take notes"
                    className="h-6 text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}