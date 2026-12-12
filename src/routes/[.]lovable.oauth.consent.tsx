import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/.lovable/oauth/consent")({
  beforeLoad: () => { throw redirect({ to: "/", replace: true }); },
  head: () => ({ meta: [
    { title: "ScriptCraft Workspace — ScriptCraft" },
    { name: "description", content: "Open the ScriptCraft workspace without an account." },
    { property: "og:title", content: "ScriptCraft Workspace — ScriptCraft" },
    { property: "og:description", content: "Create screenplays, voiceovers and storyboards directly in your browser." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});
