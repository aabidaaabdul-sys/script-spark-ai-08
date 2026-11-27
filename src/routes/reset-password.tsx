import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Reset Password — ScriptForge" },
      { name: "description", content: "Set a new password for your ScriptForge account." },
      { property: "og:title", content: "Reset Password — ScriptForge" },
      { property: "og:description", content: "Choose a new password for your account." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const hashStr = typeof window !== "undefined" ? window.location.hash : "";
    if (hashStr.includes("type=recovery")) {
      setReady(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) setReady(true);
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    const { error: updateErr } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateErr) {
      setError(updateErr.message);
      return;
    }
    toast.success("Password updated.");
    await navigate({ to: "/projects", replace: true });
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-spotlight px-4 py-10">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border/60 bg-card/90 p-6 shadow-elevated">
        <h1 className="font-display text-2xl font-semibold text-foreground">Set a new password</h1>
        {!ready ? (
          <div className="space-y-3 text-xs text-muted-foreground">
            <p>Open the password reset link from your email to continue.</p>
            <Link to="/auth" search={{ next: "/projects" }} className="text-primary hover:underline">Return to sign in</Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="new-pw" className="text-xs text-muted-foreground">New password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input id="new-pw" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="pl-9" />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="confirm-pw" className="text-xs text-muted-foreground">Confirm new password</label>
              <Input id="confirm-pw" type="password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {error && <p role="alert" className="rounded border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
            <Button type="submit" disabled={busy} className="w-full">
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Update Password
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}