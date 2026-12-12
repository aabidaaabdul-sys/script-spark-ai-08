import { createFileRoute, redirect } from "@tanstack/react-router";

// Cloud rows stay private and untouched; guest work remains in the existing workspace.
export const Route = createFileRoute("/projects")({
  beforeLoad: () => { throw redirect({ to: "/", replace: true }); },
  head: () => ({ meta: [
    { title: "Projects — ScriptCraft" },
    { name: "description", content: "Continue your browser-saved ScriptCraft project." },
    { property: "og:title", content: "Projects — ScriptCraft" },
    { property: "og:description", content: "Resume your local screenplay, voice and storyboard work." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});
