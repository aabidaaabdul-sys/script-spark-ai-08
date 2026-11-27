import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Lock, Mail, Sparkles, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import { useAuth } from "@/hooks/useAuth";

const PENDING_NEXT_KEY = "scriptforge.oauth.next";

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>) => ({
    next: oauthReturnPath(s["next"]),
  }),
  head: () => ({
    meta: [
      { title: "Sign In — ScriptForge" },
      { name: "description", content: "Optional sign-in to sync scripts, storyboards, and dubbing sessions privately to the cloud." },
      { property: "og:title", content: "Sign In — ScriptForge" },
      { property: "og:description", content: "Sync projects privately to the cloud and manage connected agent access." },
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

  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Redirect once signed in (consuming saved OAuth next path if present)
  useEffect(() => {
    if (loading || !user) return;
    const stored = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(PENDING_NEXT_KEY) : null;
    if (stored) sessionStorage.removeItem(PENDING_NEXT_KEY);
    const dest = next !== "/" ? next : oauthReturnPath(stored ?? "/projects");
    void navigate({ to: dest as never, replace: true });
  }, [loading, navigate, next, user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Enter your email address.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "forgot") {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(trimmedEmail, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (resetErr) throw resetErr;
        setNotice("Password reset link sent. Check your email inbox.");
      } else if (mode === "signup") {
        if (password.length < 8) {
          setError("Choose a password of at least 8 characters.");
          setBusy(false);
          return;
        }
        const redirectTarget = new URL(next === "/" ? "/projects" : next, window.location.origin).href;
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: redirectTarget,
            data: displayName.trim() ? { full_name: displayName.trim().slice(0, 60) } : undefined,
          },
        });
        if (signUpErr) throw signUpErr;
        if (!data.session) {
          setNotice("Account created. Check your email and click the confirmation link to sign in.");
        } else {
          toast.success("Welcome to ScriptForge!");
          await navigate({ to: (next === "/" ? "/projects" : next) as never, replace: true });
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (signInErr) throw signInErr;
        toast.success("Signed in");
        await navigate({ to: (next === "/" ? "/projects" : next) as never, replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleSocial = async (provider: "google" | "lovable") => {
    setError(null);
    setBusy(true);
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.setItem(PENDING_NEXT_KEY, next === "/" ? "/projects" : next);
      }
      const res = await lovable.auth.signInWithOAuth(provider, {
        redirect_uri: `${window.location.origin}/auth`,
      });
      if (res && "error" in res && res.error) {
        throw res.error;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not sign in with ${provider}.`);
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-spotlight px-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-border/60 bg-card/90 p-6 shadow-elevated backdrop-blur-xl">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to studio
          </Link>
          <span className="text-[11px] text-muted-foreground">Optional account</span>
        </div>

        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-foreground">
            {mode === "signin" ? "Sign in to ScriptForge" : mode === "signup" ? "Create your account" : "Reset password"}
          </h1>
          <p className="text-xs text-muted-foreground">
            Signing in enables private cloud saving across devices and authorized external tool access. You can always stay signed out to work browser-only.
          </p>
        </div>

        {mode !== "forgot" && (
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => handleSocial("google")} className="w-full text-xs">
              Continue with Google
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => handleSocial("lovable")} className="w-full gap-1 text-xs">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Lovable
            </Button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "signup" && (
            <div className="space-y-1">
              <label htmlFor="auth-name" className="text-xs text-muted-foreground">Display name</label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="auth-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                  className="pl-9"
                />
              </div>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="auth-email" className="text-xs text-muted-foreground">Email</label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="pl-9"
              />
            </div>
          </div>
          {mode !== "forgot" && (
            <div className="space-y-1">
              <label htmlFor="auth-password" className="text-xs text-muted-foreground">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="pl-9"
                />
              </div>
            </div>
          )}

          {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">{error}</p>}
          {notice && <p role="status" className="rounded-md border border-primary/40 bg-primary/10 p-2.5 text-xs text-foreground">{notice}</p>}

          <Button type="submit" disabled={busy} className="w-full">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {mode === "signin" ? "Sign In" : mode === "signup" ? "Create Account" : "Send Reset Link"}
          </Button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3 text-xs text-muted-foreground">
          {mode === "signin" ? (
            <>
              <button type="button" onClick={() => { setMode("signup"); setError(null); setNotice(null); }} className="hover:text-foreground">
                Need an account? Sign up
              </button>
              <button type="button" onClick={() => { setMode("forgot"); setError(null); setNotice(null); }} className="hover:text-foreground">
                Forgot password?
              </button>
            </>
          ) : (
            <button type="button" onClick={() => { setMode("signin"); setError(null); setNotice(null); }} className="hover:text-foreground">
              Back to sign in
            </button>
          )}
        </div>
      </div>
    </main>
  );
}