import { createFileRoute } from "@tanstack/react-router";
import { ScriptForgeWorkspace } from "@/components/ScriptForgeWorkspace";
import { ErrorBoundary } from "@/components/ErrorBoundary";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      {
        title:
          "ScriptForge — Multilingual English Screenplay Studio",
      },
      {
        name: "description",
        content:
          "Turn rough scripts in your language into professional English screenplays with original-language meaning, voiceovers, dubbing and visual storyboards.",
      },
      { property: "og:title", content: "ScriptForge — Multilingual Screenplay Studio" },
      {
        property: "og:description",
        content:
          "Create cinematic English screenplays and natural original-language meaning from multilingual story ideas, with voice, dubbing and storyboard tools.",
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
