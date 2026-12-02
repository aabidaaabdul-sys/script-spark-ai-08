import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { Shield, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

type OAuthAuthDetails = {
  client?: { id?: string; name?: string } | null;
  redirect_url?: string;
  redirect_to?: string;
};

type OAuthDecisionResult = {
  redirect_url?: string;
  redirect_to?: string;
};

type SupabaseOAuthNamespace = {
  getAuthorizationDetails: (id: string) => Promise<{ data: OAuthAuthDetails | null; error: Error | null }>;
  approveAuthorization: (id: string) => Promise<{ data: OAuthDecisionResult | null; error: Error | null }>;
  denyAuthorization: (id: string) => Promise<{ data: OAuthDecisionResult | null; error: Error | null }>;
};

function oauthApi(): SupabaseOAuthNamespace {
  const authAny = supabase.auth as unknown as { oauth?: SupabaseOAuthNamespace };
  if (!authAny.oauth) throw new Error("OAuth authorization client is unavailable in this SDK build.");
  return authAny.oauth;
}

const DEFAULT_SCOPES = ["project:read", "script:read", "storyboard:read"] as const;
const OPTIONAL_SCOPES = ["storyboard:write", "scene:inspect"] as const;

export const Route = createFileRoute("/.lovable/oauth/consent")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>) => ({
    authorization_id: typeof s["authorization_id"] === "string" ? s["authorization_id"] : "",
  }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) throw new Error("Missing authorization_id");
    const { data } = await supabase.auth.getUser();
    const next = location.pathname + location.searchStr;
    if (!data.user) throw redirect({ to: "/auth", search: { next } });
  },
  loader: async ({ location }) => {
    const authorizationId = new URLSearchParams(location.search).get("authorization_id") ?? "";
    if (!authorizationId) throw new Error("Missing authorization_id");
    const { data, error } = await oauthApi().getAuthorizationDetails(authorizationId);
    if (error) throw error;
    const immediate = data?.redirect_url ?? data?.redirect_to;
    if (immediate && !data?.client) throw redirect({ href: immediate });

    const { data: projects } = await supabase
      .from("projects")
      .select("id, title")
      .order("updated_at", { ascending: false })
      .limit(50);

    return { details: data, projects: projects ?? [] };
  },
  head: () => ({ meta: [
    { title: "Agent Consent — ScriptForge" }, { name: "description", content: "Approve specific projects and permissions for a connected assistant." },
    { property: "og:title", content: "Agent Consent — ScriptForge" }, { property: "og:description", content: "Control private project access." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: ConsentPage,
  errorComponent: ({ error }) => (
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

function ConsentPage() {
  const { details, projects } = Route.useLoaderData();
  const { authorization_id } = Route.useSearch();
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [scopes, setScopes] = useState<string[]>([...DEFAULT_SCOPES]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clientId = details?.client?.id ?? "oauth-client";
  const clientName = details?.client?.name ?? "External Client";

  const toggleProject = (id: string) =>
    setSelectedProjects((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const toggleScope = (sc: string) =>
    setScopes((prev) => (prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc]));

  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (!details?.client?.id) throw new Error("Verified client identity is missing.");
      if (approve && selectedProjects.length > 0 && scopes.length > 0) {
        const { data: userRes } = await supabase.auth.getUser();
        if (!userRes.user) throw new Error("Sign in again before approving access.");
        if (userRes.user) {
          for (const projectId of selectedProjects) {
            const { error: grantError } = await supabase.from("mcp_grants").upsert(
              {
                owner_id: userRes.user.id,
                oauth_client_id: clientId,
                client_name: clientName,
                project_id: projectId,
                scopes,
                revoked_at: null,
              },
              { onConflict: "owner_id,oauth_client_id,project_id" },
            );
            if (grantError) throw new Error("Project permissions could not be saved. Access was not approved.");
            await supabase.rpc("log_audit_event", {
              _actor: "user",
              _client_id: clientId,
              _action: "mcp_grant.approved",
              _project_id: projectId,
              _details: { client_name: clientName, scopes },
            });
          }
        }
      }

      const { data, error: decideErr } = approve
        ? await oauthApi().approveAuthorization(authorization_id)
        : await oauthApi().denyAuthorization(authorization_id);
      if (decideErr) {
        setBusy(false);
        setError("Authorization could not finish. Please retry.");
        return;
      }
      const target = data?.redirect_url ?? data?.redirect_to;
      if (!target) {
        setBusy(false);
        setError("No redirect returned by the authorization server.");
        return;
      }
      window.location.href = target;
    } catch (err) {
      setBusy(false);
      setError("Could not complete authorization. Please retry or deny this request.");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-spotlight px-4 py-10">
      <div className="w-full max-w-lg space-y-5 rounded-2xl border border-border/60 bg-card/90 p-6 shadow-elevated">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold text-foreground">
              Connect {clientName} to ScriptForge
            </h1>
            <p className="text-xs text-muted-foreground">
              Select which cloud projects and permissions {clientName} may access. You can revoke access anytime.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Authorized Projects</h2>
          {projects.length === 0 ? (
            <p className="rounded border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
              You have no saved cloud projects yet. You can still approve read-only helper access and grant projects later in Cloud Projects.
            </p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-y-auto">
              {projects.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded border border-border/50 bg-background/50 px-3 py-2 text-xs">
                  <input
                    type="checkbox"
                    checked={selectedProjects.includes(p.id)}
                    onChange={() => toggleProject(p.id)}
                  />
                  <span className="text-foreground">{p.title}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Permissions (least privilege by default)</h2>
          <div className="flex flex-wrap gap-1.5">
            {[...DEFAULT_SCOPES, ...OPTIONAL_SCOPES].map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => toggleScope(sc)}
                className={`rounded-full border px-2.5 py-1 text-xs ${
                  scopes.includes(sc) ? "border-primary bg-primary/15 text-foreground" : "border-border/50 text-muted-foreground"
                }`}
              >
                {sc}
              </button>
            ))}
          </div>
        </div>

        {error && <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="outline" disabled={busy} onClick={() => decide(false)}>
            Deny
          </Button>
          <Button disabled={busy} onClick={() => decide(true)}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Approve Access
          </Button>
        </div>
      </div>
    </main>
  );
}