import { createFileRoute, redirect } from "@tanstack/react-router";
// Keep old bookmarks safe without exposing a password-management flow.
export const Route = createFileRoute("/reset-password")({
  beforeLoad: () => { throw redirect({ to: "/auth", search: { next: "/projects" }, replace: true }); },
  head: () => ({ meta: [
    { title: "Account Access — ScriptForge" },
    { name: "description", content: "Access your ScriptForge account with Google." },
    { property: "og:title", content: "Account Access — ScriptForge" },
    { property: "og:description", content: "Google sign-in for private projects." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
});
