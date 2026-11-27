import { createFileRoute } from "@tanstack/react-router";
import { ScriptForgeWorkspace } from "@/components/ScriptForgeWorkspace";
import { ErrorBoundary } from "@/components/ErrorBoundary";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      {
        title:
          "ScriptForge — Rough Hinglish to Professional English Scripts",
      },
      {
        name: "description",
        content:
          "Convert rough Hinglish or broken English into polished screenplays, voiceovers, dubbed audio, and visual storyboards.",
      },
      { property: "og:title", content: "ScriptForge" },
      {
        property: "og:description",
        content:
          "Convert rough Hinglish into cinematic English screenplays, dubbed audio, and visual storyboards.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="relative min-h-screen bg-spotlight">
      <ErrorBoundary>
        <ScriptForgeWorkspace />
      </ErrorBoundary>
    </div>
  );
}
