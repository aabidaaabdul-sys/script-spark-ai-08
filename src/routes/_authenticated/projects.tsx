import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeft,
  CloudUpload,
  FolderKanban,
  Loader2,
  LogOut,
  Shield,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { cleanupOrphanAssets, importLocalWorkspaceToCloud, type CloudProjectRow } from "@/lib/cloud-sync";

const ALL_SCOPES = [
  { id: "project:read", label: "Read project overview" },
  { id: "script:read", label: "Read scripts & scenes" },
  { id: "storyboard:read", label: "Read storyboard" },
  { id: "storyboard:write", label: "Update storyboard settings" },
  { id: "scene:inspect", label: "Run scene inspection" },
] as const;

type GrantRow = {
  id: string;
  oauth_client_id: string;
  client_name: string;
  project_id: string;
  scopes: string[];
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type AuditRow = {
  id: string;
  actor: string;
  client_id: string | null;
  action: string;
  project_id: string | null;
  created_at: string;
};

export const Route = createFileRoute("/_authenticated/projects")({
  head: () => ({
    meta: [
      { title: "Cloud Projects & Connected Agents — ScriptForge" },
      { name: "description", content: "Manage private cloud projects, your profile, and external agent permissions." },
      { property: "og:title", content: "Cloud Projects — ScriptForge" },
      { property: "og:description", content: "Manage private cloud projects, profile details, and connected agent grants." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CloudProjectsPage,
});

function CloudProjectsPage() {
  const { user, profile, refreshProfile, signOut } = useAuth();
  const [projects, setProjects] = useState<CloudProjectRow[]>([]);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const [displayName, setDisplayName] = useState(profile?.display_name ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url ?? "");
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    setDisplayName(profile?.display_name ?? "");
    setAvatarUrl(profile?.avatar_url ?? "");
  }, [profile]);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [pRes, gRes, aRes] = await Promise.all([
      supabase.from("projects").select("id, title, language, mode, version, updated_at").order("updated_at", { ascending: false }).limit(50),
      supabase.from("mcp_grants").select("id, oauth_client_id, client_name, project_id, scopes, expires_at, revoked_at, created_at").order("created_at", { ascending: false }).limit(50),
      supabase.from("audit_events").select("id, actor, client_id, action, project_id, created_at").order("created_at", { ascending: false }).limit(25),
    ]);
    setProjects(pRes.data ?? []);
    setGrants(gRes.data ?? []);
    setAudits(aRes.data ?? []);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingProfile(true);
    const cleanAvatar = avatarUrl.trim();
    if (cleanAvatar && !/^https?:\/\//i.test(cleanAvatar)) {
      toast.error("Avatar URL must start with http:// or https://");
      setSavingProfile(false);
      return;
    }
    const { error } = await supabase
      .from("profiles")
      .upsert({ id: user.id, display_name: displayName.trim().slice(0, 60), avatar_url: cleanAvatar || null });
    setSavingProfile(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refreshProfile();
    toast.success("Profile updated.");
  };

  const handleImportLocal = async () => {
    if (!user) return;
    setImporting(true);
    try {
      const res = await importLocalWorkspaceToCloud(user.id);
      toast.success(`Imported browser draft to cloud (${res.importedFrames} storyboard frames). Local copy kept safe.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    if (!window.confirm("Delete this cloud project? Your browser copy is not removed.")) return;
    const { error } = await supabase.from("projects").delete().eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setProjects((p) => p.filter((x) => x.id !== id));
    toast.success("Cloud project deleted.");
  };

  const handleToggleScope = async (grant: GrantRow, scopeId: string) => {
    const has = grant.scopes.includes(scopeId);
    const nextScopes = has ? grant.scopes.filter((s) => s !== scopeId) : [...grant.scopes, scopeId];
    if (nextScopes.length === 0) {
      toast.error("Keep at least one permission or revoke access.");
      return;
    }
    const { error } = await supabase.from("mcp_grants").update({ scopes: nextScopes }).eq("id", grant.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await supabase.rpc("log_audit_event", {
      _actor: "user",
      _client_id: grant.oauth_client_id,
      _action: "mcp_grant.update_scopes",
      _project_id: grant.project_id,
      _details: { scopes: nextScopes },
    });
    await loadAll();
    toast.success("Permissions updated.");
  };

  const handleRevokeGrant = async (grant: GrantRow) => {
    const { error } = await supabase
      .from("mcp_grants")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", grant.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await supabase.rpc("log_audit_event", {
      _actor: "user",
      _client_id: grant.oauth_client_id,
      _action: "mcp_grant.revoked",
      _project_id: grant.project_id,
      _details: {},
    });
    await loadAll();
    toast.success("Agent access revoked.");
  };

  const handleCleanupOrphans = async () => {
    if (!user) return;
    setCleaning(true);
    try {
      const count = await cleanupOrphanAssets(user.id);
      toast.success(count ? `Removed ${count} stale storage file(s).` : "No stale files found.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cleanup failed.");
    } finally {
      setCleaning(false);
    }
  };

  const projectMap = new Map(projects.map((p) => [p.id, p.title]));

  return (
    <main className="min-h-screen bg-spotlight px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-card/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Studio
            </Link>
            <div>
              <h1 className="font-display text-2xl font-semibold text-foreground">Cloud Projects &amp; Access</h1>
              <p className="text-xs text-muted-foreground">{user?.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleCleanupOrphans} disabled={cleaning} className="text-xs">
              {cleaning && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Clean Orphan Storage
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void signOut().catch((err) => {
                  toast.error(err instanceof Error ? err.message : "Sign-out could not finish.");
                });
              }}
              className="gap-1.5 text-xs"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </Button>
          </div>
        </header>

        {/* Profile */}
        <section className="rounded-xl border border-border/60 bg-card/80 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <UserIcon className="h-4 w-4 text-primary" /> Account Profile
          </div>
          <form onSubmit={handleSaveProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
            <div className="space-y-1">
              <label htmlFor="prof-name" className="text-xs text-muted-foreground">Display Name</label>
              <Input id="prof-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Your display name" />
            </div>
            <div className="space-y-1">
              <label htmlFor="prof-avatar" className="text-xs text-muted-foreground">Avatar Image URL (optional)</label>
              <Input id="prof-avatar" value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://…" />
            </div>
            <Button type="submit" size="sm" disabled={savingProfile}>
              {savingProfile && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} Save Profile
            </Button>
          </form>
        </section>

        {/* Cloud Projects */}
        <section className="rounded-xl border border-border/60 bg-card/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <FolderKanban className="h-4 w-4 text-primary" /> Saved Cloud Projects ({projects.length})
            </div>
            <Button size="sm" onClick={handleImportLocal} disabled={importing} className="gap-1.5 text-xs">
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5" />}
              Import Browser Draft to Cloud
            </Button>
          </div>
          {loading ? (
            <p className="text-xs text-muted-foreground">Loading projects…</p>
          ) : projects.length === 0 ? (
            <p className="rounded border border-dashed border-border/60 p-4 text-center text-xs text-muted-foreground">
              No cloud projects yet. Import your browser draft or save from the main studio.
            </p>
          ) : (
            <div className="divide-y divide-border/50">
              {projects.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <p className="font-medium text-foreground">{p.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      Mode: {p.mode} · v{p.version} · Updated {new Date(p.updated_at).toLocaleString()}
                    </p>
                  </div>
                  <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => handleDeleteProject(p.id)} aria-label={`Delete ${p.title}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Connected Agents & Per-Project Grants */}
        <section className="rounded-xl border border-border/60 bg-card/80 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Shield className="h-4 w-4 text-primary" /> Connected External Tools &amp; Project Grants
          </div>
          <p className="text-xs text-muted-foreground">
            External assistants can only access projects you explicitly approve below. Revoke or narrow permissions at any time.
          </p>
          {grants.length === 0 ? (
            <p className="rounded border border-dashed border-border/60 p-4 text-center text-xs text-muted-foreground">
              No external clients connected yet. When an assistant connects via OAuth, you choose which projects and scopes to share.
            </p>
          ) : (
            <div className="space-y-3">
              {grants.map((g) => (
                <div key={g.id} className="rounded-lg border border-border/50 bg-background/50 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-foreground">
                        {g.client_name || "Connected assistant"} → {projectMap.get(g.project_id) ?? "Unavailable project"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {g.revoked_at ? `Revoked ${new Date(g.revoked_at).toLocaleString()}` : g.expires_at ? `Expires ${new Date(g.expires_at).toLocaleString()}` : "Active"}
                      </p>
                    </div>
                    {!g.revoked_at && (
                      <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => handleRevokeGrant(g)}>
                        Revoke Access
                      </Button>
                    )}
                  </div>
                  {!g.revoked_at && (
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_SCOPES.map((sc) => {
                        const active = g.scopes.includes(sc.id);
                        return (
                          <button
                            key={sc.id}
                            type="button"
                            onClick={() => handleToggleScope(g, sc.id)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                              active
                                ? "border-primary bg-primary/15 text-foreground"
                                : "border-border/50 text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {sc.id}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent Audit Trail */}
        {audits.length > 0 && (
          <section className="rounded-xl border border-border/60 bg-card/80 p-4 space-y-2">
            <h2 className="text-sm font-semibold text-foreground">Recent Activity Audit Log</h2>
            <div className="max-h-52 overflow-y-auto divide-y divide-border/40 text-xs">
              {audits.map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>
                    <span className="font-mono text-primary">{ev.action}</span>{" "}
                    <span className="text-muted-foreground">by {ev.actor}</span>
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {new Date(ev.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}