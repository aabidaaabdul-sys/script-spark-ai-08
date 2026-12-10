import { useEffect, useState } from "react";
import { Outlet, Link, createRootRoute, HeadContent, Scripts, type ErrorComponentProps } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { AuthProvider } from "@/hooks/useAuth";
import { hydratePublicSupabaseConfig } from "@/lib/backend-client";
import { getServerEnv } from "@/lib/server-env";
import { resolvePublicSupabaseConfig } from "@/lib/supabase-env";
import { reportServerError } from "@/lib/server-error-diagnostics";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  loader: () => {
    const isServer = typeof window === "undefined";
    const resolved = resolvePublicSupabaseConfig({
      buildUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
      buildProjectId: import.meta.env.VITE_SUPABASE_PROJECT_ID as string | undefined,
      buildKey:
        (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
        (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined),
      runtimeUrl: isServer ? getServerEnv("SUPABASE_URL") || getServerEnv("VITE_SUPABASE_URL") : undefined,
      runtimeProjectId: isServer
        ? getServerEnv("SUPABASE_PROJECT_ID") || getServerEnv("VITE_SUPABASE_PROJECT_ID")
        : undefined,
      runtimeKey: isServer
        ? getServerEnv("SUPABASE_PUBLISHABLE_KEY") ||
          getServerEnv("SUPABASE_ANON_KEY") ||
          getServerEnv("VITE_SUPABASE_PUBLISHABLE_KEY") ||
          getServerEnv("VITE_SUPABASE_ANON_KEY")
        : undefined,
    });
    if (!resolved.configured && isServer) {
      reportServerError(new Error(resolved.issue ?? ""), "root_public_configuration", crypto.randomUUID());
      throw new Error(resolved.issue ?? "Blocked legacy Supabase project reference.");
    }
    if (resolved.url && resolved.key) {
      hydratePublicSupabaseConfig({ url: resolved.url, key: resolved.key });
    }
    return { publicUrl: resolved.url ?? "", publicKey: resolved.key ?? "" };
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#090e12" },
      { name: "color-scheme", content: "dark" },
      { title: "ScriptForge — Screenplay, Voice, Dubbing & Storyboard Studio" },
      { name: "description", content: "Transform rough scripts into cinematic English screenplays with voice narration, dubbing studio, and visual storyboards." },
      { property: "og:title", content: "ScriptForge" },
      { property: "og:description", content: "Transform rough scripts into cinematic English screenplays with voice narration, dubbing studio, and visual storyboards." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/x-icon", sizes: "16x16 32x32 48x48", href: "/favicon.ico" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
      { rel: "icon", type: "image/svg+xml", sizes: "any", href: "/favicon.svg" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Noto+Sans+Devanagari:wght@400;500;600&family=Noto+Nastaliq+Urdu:wght@400;500;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: RootErrorComponent,
});

function RootErrorComponent({ error, reset }: ErrorComponentProps) {
  useEffect(() => { reportServerError(error, "root_render", crypto.randomUUID()); }, [error]);
  return <main className="flex min-h-screen items-center justify-center bg-background px-4"><div className="max-w-md space-y-4 text-center"><h1 className="font-display text-2xl text-foreground">ScriptCraft could not load</h1><p className="text-muted-foreground">Please retry. Your saved work has not been changed.</p><Button onClick={reset}>Try again</Button></div></main>;
}

function serializePublicConfig(publicUrl?: string, publicKey?: string): string | null {
  if (!publicUrl || !publicKey) return null;
  return JSON.stringify({ url: publicUrl, key: publicKey })
    .replace(/\0/g, "\\u0000")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function RootShell({ children }: { children: React.ReactNode }) {
  const data = Route.useLoaderData();
  const serializedConfig = serializePublicConfig(data?.publicUrl, data?.publicKey);
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {serializedConfig ? (
          <script
            id="scriptforge-public-config"
            type="application/json"
            dangerouslySetInnerHTML={{ __html: serializedConfig }}
          />
        ) : null}
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const [queryClient] = useState(() => new QueryClient());
  const data = Route.useLoaderData();
  if (data?.publicUrl && data?.publicKey) {
    hydratePublicSupabaseConfig({ url: data.publicUrl, key: data.publicKey });
  }
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Outlet />
        <Toaster theme="dark" position="top-center" />
      </AuthProvider>
    </QueryClientProvider>
  );
}
