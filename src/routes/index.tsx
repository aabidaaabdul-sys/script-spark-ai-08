import { createFileRoute, redirect } from "@tanstack/react-router";
import { ScriptForgeWorkspace } from "@/components/ScriptForgeWorkspace";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      const next = location.pathname + location.searchStr;
      throw redirect({ to: "/auth", search: { next: next || "/" } });
    }
    return { user: data.user };
  },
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
