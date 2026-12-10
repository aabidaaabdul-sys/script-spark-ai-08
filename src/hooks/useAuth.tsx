import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { isSupabaseConfigured, supabase } from "@/lib/backend-client";
import { OAUTH_ATTEMPT_KEY } from "@/lib/auth-safety";

export type UserProfile = {
  id: string;
  display_name: string;
  avatar_url: string | null;
};

type AuthContextValue = {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  profile: null,
  loading: true,
  refreshProfile: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [identityVersion] = useState(() => ({ current: 0 }));

  const loadProfile = useCallback(async (uid: string) => {
    if (!isSupabaseConfigured()) return;
    const version = identityVersion.current;
    const { data } = await supabase
      .from("profiles")
      .select("id, display_name, avatar_url")
      .eq("id", uid)
      .maybeSingle();
    if (version === identityVersion.current) setProfile(data ?? null);
  }, [identityVersion]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    await loadProfile(user.id);
  }, [loadProfile, user]);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setUser(null);
      setProfile(null);
      setLoading(false);
      return;
    }
    let active = true;
    let transition = 0;
    // Re-validate session against auth server on mount
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!active || transition !== 0) return;
        const u = data.user ?? null;
        setUser(u);
        if (u) void loadProfile(u.id);
        else setProfile(null);
        setLoading(false);
      })
      .catch(() => {
        if (active && transition === 0) setLoading(false);
      });

    // Single root identity-transition subscriber (filtered to avoid TOKEN_REFRESHED/INITIAL_SESSION churn)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      transition += 1;
      identityVersion.current += 1;
      const version = identityVersion.current;
      const u = session?.user ?? null;
      setUser(u);
      setProfile(null);
      setLoading(false);
      // Auth callbacks run under the SDK lock. Defer database calls until it releases.
      setTimeout(() => {
        if (!active || version !== identityVersion.current) return;
        if (u) void loadProfile(u.id).catch(() => {});
        if (event === "SIGNED_OUT") queryClient.clear();
        void router.invalidate();
        if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
      }, 0);
    });

    return () => {
      active = false;
      identityVersion.current += 1;
      subscription.unsubscribe();
    };
  }, [identityVersion, loadProfile, queryClient, router]);

  const signOut = useCallback(async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    identityVersion.current += 1;
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error("Sign-out could not finish. Please retry.");
    try {
      sessionStorage.removeItem("scriptforge.cloudProject.v1");
      sessionStorage.removeItem("scriptforge.oauth.next");
      sessionStorage.removeItem(OAUTH_ATTEMPT_KEY);
    } catch {
      /* ignore */
    }
    setUser(null);
    setProfile(null);
    await router.navigate({ to: "/auth", search: { next: "/" }, replace: true });
  }, [identityVersion, queryClient, router]);

  return (
    <AuthContext.Provider value={{ user, profile, loading, refreshProfile, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}