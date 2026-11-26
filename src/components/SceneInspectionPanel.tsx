import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Square, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InspectState } from "@/lib/storyboard-inspection";
import type { InspectReport } from "@/lib/storyboard-types";

type Props = {
  inspectState?: InspectState;
  report?: InspectReport;
  hasImage: boolean;
  running: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onGenerateImage: () => void;
  onEditPrompt: () => void;
  onFixIssues: () => void;
};

export function SceneInspectionPanel({
  inspectState,
  report,
  hasImage,
  running,
  onRetry,
  onCancel,
  onDismiss,
  onGenerateImage,
  onEditPrompt,
  onFixIssues,
}: Props) {
  const [open, setOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const activeFailure =
    inspectState && (inspectState.status === "validation_error" || inspectState.status === "api_error")
      ? inspectState.failure
      : undefined;

  useEffect(() => {
    if (!activeFailure?.retryAfter) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const elapsed = Math.floor((Date.now() - activeFailure.at) / 1000);
      setSecondsLeft(Math.max(0, activeFailure.retryAfter! - elapsed));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [activeFailure?.at, activeFailure?.retryAfter]);

  const isLoading = inspectState?.status === "loading";
  const isValidationError = inspectState?.status === "validation_error";
  const isApiError = inspectState?.status === "api_error";
  const isCancelled = inspectState?.status === "cancelled";

  if (!isLoading && !activeFailure && !isCancelled && !report) return null;

  return (
    <div className="space-y-1.5">
      {isLoading && (
        <div role="status" aria-live="polite" className="rounded-md border border-primary/40 bg-primary/5 p-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-primary">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span>{inspectState.label}</span>
            </div>
            <Button size="sm" variant="ghost" onClick={onCancel} className="h-6 gap-1 px-1.5 text-[10px]">
              <Square className="h-2.5 w-2.5" /> Cancel
            </Button>
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">
            Checking characters, props, location, lighting, framing, and continuity against the screenplay.
          </p>
        </div>
      )}

      {activeFailure && (
        <div
          role="alert"
          className={`rounded-md border p-2 text-[11px] ${
            isValidationError
              ? "border-primary/50 bg-primary/10"
              : "border-destructive/50 bg-destructive/10"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              {isValidationError ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-primary" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" />
              )}
              <span className={isValidationError ? "text-primary" : "text-destructive"}>
                {activeFailure.title}
              </span>
              {activeFailure.status ? (
                <span className="rounded bg-background/70 px-1 py-0.5 font-mono text-[9px] text-muted-foreground">
                  HTTP {activeFailure.status}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss inspection error"
              onClick={onDismiss}
              className="rounded p-0.5 text-muted-foreground hover:bg-background/60 hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          <p className="mt-1 text-[11px] text-foreground">{activeFailure.message}</p>

          {activeFailure.details && activeFailure.details.length > 1 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-muted-foreground">
              {activeFailure.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}

          <p className="mt-1 text-[10px] text-muted-foreground">{activeFailure.recovery}</p>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {isValidationError && !hasImage && (
              <Button size="sm" variant="secondary" disabled={running} onClick={onGenerateImage} className="h-6 gap-1 px-2 text-[10px]">
                <Wand2 className="h-3 w-3" /> Generate image
              </Button>
            )}
            {isValidationError && hasImage && (
              <Button size="sm" variant="outline" disabled={running} onClick={onEditPrompt} className="h-6 gap-1 px-2 text-[10px]">
                Edit prompt
              </Button>
            )}
            {(activeFailure.retryable || isApiError) && (
              <Button
                size="sm"
                variant={activeFailure.retryable ? "secondary" : "outline"}
                disabled={running || secondsLeft > 0}
                onClick={onRetry}
                className="h-6 gap-1 px-2 text-[10px]"
              >
                <RefreshCw className="h-3 w-3" />
                {secondsLeft > 0 ? `Retry in ${secondsLeft}s` : "Retry inspection"}
              </Button>
            )}
            {isValidationError && hasImage && (
              <Button size="sm" variant="secondary" disabled={running} onClick={onRetry} className="h-6 gap-1 px-2 text-[10px]">
                <RefreshCw className="h-3 w-3" /> Re-check
              </Button>
            )}
          </div>
        </div>
      )}

      {isCancelled && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-[10px] text-muted-foreground">
          <span>Inspection cancelled.</span>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="outline" disabled={running} onClick={onRetry} className="h-6 px-2 text-[10px]">
              Inspect again
            </Button>
            <button
              type="button"
              aria-label="Dismiss cancelled notice"
              onClick={onDismiss}
              className="rounded p-0.5 hover:bg-background/60 hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {report && (
        <div className="rounded-md border border-border/50 p-1.5 text-[10px]">
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className={`flex w-full items-center gap-1 ${report.status === "approved" ? "text-primary" : "text-destructive"}`}
          >
            {report.status === "approved" ? <ShieldCheck className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
            <span>
              {activeFailure ? "Previous report · " : ""}
              {report.status === "approved"
                ? "Inspected · no issues"
                : report.status === "unresolved"
                  ? `Unresolved · ${report.issues.length} issue(s)`
                  : `${report.issues.length} issue(s) found`}
            </span>
            <span className="ml-auto text-muted-foreground">{open ? "Hide" : "Report"}</span>
          </button>
          {open && (
            <div className="mt-1.5 space-y-1.5">
              <ul className="space-y-0.5">
                {report.checks.map((c, i) => (
                  <li key={i} className="flex gap-1">
                    <span className={c.result === "issue" ? "text-destructive" : c.result === "pass" ? "text-primary" : "text-muted-foreground"}>
                      {c.result === "issue" ? "✕" : c.result === "pass" ? "✓" : "?"}
                    </span>
                    <span className="font-medium">{c.name}</span>
                    {c.note && <span className="text-muted-foreground">— {c.note}</span>}
                  </li>
                ))}
              </ul>
              {report.status !== "approved" && (
                <Button size="sm" variant="outline" disabled={running || !hasImage} onClick={onFixIssues} className="h-6 gap-1 px-2 text-[10px]">
                  <Sparkles className="h-3 w-3" /> Fix issues
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}