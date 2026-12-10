import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import { cleanOAuthCallbackUrl, oauthCallbackError, OAUTH_ATTEMPT_KEY, pendingOAuthDestination } from "@/lib/auth-safety";
import { useAuth } from "@/hooks/useAuth";
import { getSupabaseConfigIssue, isSupabaseConfigured, supabase } from "@/lib/backend-client";

const PENDING_NEXT_KEY = "scriptforge.oauth.next";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>) => ({ next: oauthReturnPath(s["next"]) }),
  head: () => ({
    meta: [
      { title: "Sign In — ScriptForge" },
      { name: "description", content: "Sign in with Google to access ScriptForge Studio and private cloud projects." },
      { property: "og:title", content: "Sign In — ScriptForge" },
      { property: "og:description", content: "Authenticate with Google to access your private ScriptForge studio." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cloudConfigured = isSupabaseConfigured();
  const configIssue = getSupabaseConfigIssue();

  // Detect OAuth PKCE callback (?code=...) or OAuth error returned in query/hash
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const oauthErr = oauthCallbackError(window.location.search, window.location.hash);
    if (oauthErr) {
      setError(oauthErr);
      setBusy(false);
      window.history.replaceState(null, "", cleanOAuthCallbackUrl(window.location.href));
      try { sessionStorage.removeItem(OAUTH_ATTEMPT_KEY); sessionStorage.removeItem(PENDING_NEXT_KEY); } catch { /* Storage can be blocked. */ }
      return;
    }
    if (searchParams.has("code")) {
      if (!loading && !user) {
        setBusy(false);
        setError((prev) => prev ?? "Google sign-in could not finish verifying your session. Please try again.");
        window.history.replaceState(null, "", cleanOAuthCallbackUrl(window.location.href));
        try { sessionStorage.removeItem(OAUTH_ATTEMPT_KEY); sessionStorage.removeItem(PENDING_NEXT_KEY); } catch { /* Storage can be blocked. */ }
      } else if (loading) {
        setBusy(true);
      }
    }
  }, [loading, user]);

  useEffect(() => {
    if (loading || !user) return;
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(OAUTH_ATTEMPT_KEY);
      sessionStorage.removeItem(OAUTH_ATTEMPT_KEY);
      sessionStorage.removeItem(PENDING_NEXT_KEY);
    } catch {
      /* ignore */
    }
    window.history.replaceState(null, "", cleanOAuthCallbackUrl(window.location.href));
    const dest = stored ? pendingOAuthDestination(stored) : next;
    void navigate({ to: dest as never, replace: true });
  }, [loading, navigate, next, user]);

  async function signIn() {
    if (!cloudConfigured) {
      setError(
        configIssue ??
          "Authentication service is not configured in this deployment. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY before signing in.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      try {
        sessionStorage.setItem(PENDING_NEXT_KEY, next);
        sessionStorage.setItem(OAUTH_ATTEMPT_KEY, JSON.stringify({ next, startedAt: Date.now() }));
      } catch {
        /* ignore */
      }
      const { data, error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth`,
        },
      });
      if (oauthError) throw oauthError;
      if (!data?.url) {
        setError("Google sign-in did not return a valid authorization redirect.");
        setBusy(false);
      }
    } catch (err) {
      setError("Google sign-in could not finish. Please retry.");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-spotlight px-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-lg border border-border/60 bg-card/90 p-6 shadow-elevated">
        {user && (
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" />
            Continue to studio
          </Link>
        )}
        <h1 className="font-display text-2xl font-semibold text-foreground">Sign in to ScriptForge</h1>
        <p className="text-sm text-muted-foreground">
          Sign in with your Google account to access screenplay generation, voiceovers, dubbing, storyboards, and private cloud projects.
        </p>
        <Button
          variant="outline"
          disabled={busy || loading || !cloudConfigured}
          onClick={signIn}
          className="google-sign-in w-full gap-2.5"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
              <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
            </svg>
          )}
          Continue with Google
        </Button>
        {!cloudConfigured && (
          <p role="status" className="text-xs text-amber-400">
            {configIssue ??
              "Authentication service is not configured in this deployment. Configure Supabase project environment variables before signing in."}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <Link to="/" className="absolute bottom-8 text-sm text-muted-foreground underline">Continue locally</Link>
    </main>
  );
}
