# Security Summary

ScriptForge was audited across authentication, API authorization, Supabase Row Level Security, edge function protection, CSP/headers, Cloudflare Workers runtime configuration, and third-party dependencies.

## Key Security Improvements Applied
1. **Compulsory Authentication Across Studio & Paid AI APIs**:
   - The main studio route (`/`) now enforces verified Supabase user authentication before loading or rendering the workspace, redirecting unauthenticated visitors to `/auth?next=%2F`.
   - Removed optional-login controls, unauthenticated guest studio copy, and guest generation bypasses across `/api/*` (`/api/convert`, `/api/cowriter`, `/api/sb-analyze`, `/api/sb-image`, `/api/sb-inspect`, `/api/voice`) and Supabase Edge Functions (`supabase/functions/_shared/security.ts`).
   - All `/api/*` and Edge Function requests without a valid Supabase Bearer session token now fail immediately with HTTP `401 Unauthorized`.
   - Server-side rate limiting now fails closed (`503`) in production if the shared PostgreSQL atomic rate limiter (`SUPABASE_SERVICE_ROLE_KEY`) is unavailable, rather than falling back to per-isolate memory maps or `X-Forwarded-For` headers.
2. **Origin, Proxy Header & CORS Hardening**:
   - Disabled `trustForwardedHost` and `trustForwardedProto` on the MCP server and OAuth protected-resource metadata endpoints (`/.well-known/oauth-protected-resource`, `/mcp`) so untrusted `X-Forwarded-Host` headers behind Cloudflare Workers cannot spoof advertised resource origins.
   - Removed `X-Forwarded-Host` trust from `originAllowed()` in request origin validation.
   - Replaced the wildcard `*` CORS fallback in Supabase Edge Functions with an explicit production and Worker origin allow-list (`https://scriptcraft.dev`, `https://www.scriptcraft.dev`, `https://script-spark-ai-08.aabidaaabdul.workers.dev`, plus `ALLOWED_ORIGINS`).
3. **Cloudflare Workers Runtime & CSP Alignment**:
   - Added a universal server environment helper (`src/lib/server-env.ts`) checking both `process.env` and Cloudflare Worker `globalThis.__env__` bindings across server APIs, Supabase admin clients, and CSP header generation.
   - Updated CSP `connect-src` derivation and public browser Supabase hydration so runtime-configured `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` work cleanly without ever exposing `SUPABASE_SERVICE_ROLE_KEY`.
   - Aligned `wrangler.jsonc` (`script-spark-ai-08`) and `.lovable/mcp/manifest.json` (`gxmpbmxddvdxjwtdfrxv`) with the target production project.

## PoC Verification

Every security control implemented in code was verified with automated unit tests and headless browser checks:
- **Unauthenticated API Blocking**: Unit tests (`src/lib/api-security.test.ts`) and live server HTTP checks verified that unauthenticated `POST /api/convert` and `POST /api/sb-image` requests and malformed bearer tokens are rejected with HTTP `401`.
- **Origin & Proxy Spoofing Protection**: Unit tests verified `originAllowed()` rejects cross-origin requests attempting to spoof `X-Forwarded-Host`, and build inspection verified `mcp.ts` and `oauth-protected-resource.ts` regenerate with forwarded-host trust disabled.
- **Compulsory Frontend Login Enforcement**: Headless Chromium (`playwright-cli`) verified that unauthenticated navigation to `/` and `/projects` cleanly redirects to `/auth` without console errors, blank screens, or exposure of the studio workspace.
- **Residual External Dashboard Actions**: Completing live Google OAuth sign-in on production requires configuring the Google OAuth Client ID and Client Secret in Supabase Auth (`gxmpbmxddvdxjwtdfrxv`), authorizing `https://gxmpbmxddvdxjwtdfrxv.supabase.co/auth/v1/callback` in Google Cloud Console, setting Cloudflare Workers runtime secrets and build environment variables, and upgrading `zod` across major v3→v4 once MCP/form package peer constraints permit.
