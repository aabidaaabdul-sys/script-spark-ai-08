import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { oauthApi, OAuthConsentView } from "@/components/OAuthConsentView";

// Compatibility alias for existing OAuth consent path links.
export const Route = createFileRoute("/.lovable/oauth/consent")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>) => ({
    authorization_id: typeof s["authorization_id"] === "string" ? s["authorization_id"] : "",
  }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) return;
    const { data } = await supabase.auth.getUser();
    const next = location.pathname + location.searchStr;
    if (!data.user) throw redirect({ to: "/auth", search: { next } });
  },
  loader: async ({ location }) => {
    const authorizationId = new URLSearchParams(location.search).get("authorization_id") ?? "";
    if (!authorizationId)
      return { details: null, projects: [], missingAuthorizationId: true as const };
    const { data, error } = await oauthApi().getAuthorizationDetails(authorizationId);
    if (error) throw error;
    const immediate = data?.redirect_url ?? data?.redirect_to;
    if (immediate && !data?.client) throw redirect({ href: immediate });

    const { data: projects } = await supabase
      .from("projects")
      .select("id, title")
      .order("updated_at", { ascending: false })
      .limit(50);

    return { details: data, projects: projects ?? [], missingAuthorizationId: false as const };
  },
  head: () => ({
    meta: [
      { title: "Agent Consent — ScriptForge" },
      {
        name: "description",
        content: "Approve specific projects and permissions for a connected assistant.",
      },
      { property: "og:title", content: "Agent Consent — ScriptForge" },
      { property: "og:description", content: "Control private project access." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: function LegacyConsentPage() {
    const data = Route.useLoaderData();
    const { authorization_id } = Route.useSearch();
    if (data.missingAuthorizationId || !data.details) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-spotlight px-4">
          <div className="max-w-md rounded-xl border border-destructive/40 bg-card p-6 text-sm">
            <h1 className="font-semibold text-foreground">Authorization request failed</h1>
            <p className="mt-2 text-xs text-muted-foreground">
              This authorization request is missing or expired. Please start a new connection.
            </p>
          </div>
        </main>
      );
    }
    return (
      <OAuthConsentView
        details={data.details}
        projects={data.projects}
        authorizationId={authorization_id}
      />
    );
  },
  errorComponent: () => (
    <main className="flex min-h-screen items-center justify-center bg-spotlight px-4">
      <div className="max-w-md rounded-xl border border-destructive/40 bg-card p-6 text-sm">
        <h1 className="font-semibold text-foreground">Authorization request failed</h1>
        <p className="mt-2 text-xs text-muted-foreground">
          This authorization request is unavailable or expired. Please start a new connection.
        </p>
      </div>
    </main>
  ),
});
