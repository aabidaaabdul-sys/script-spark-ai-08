# Authentication repair: diagnosis and release status

## Confirmed production failure

- Both `GET https://scriptcraft.dev/` and `GET https://scriptcraft.dev/auth` returned HTTP 500 with `{"status":500,"unhandled":true,"message":"HTTPError"}`.
- The published app address returned the same `/auth` failure. The favicon returned 200 and `/api/convert` returned 405 for a GET request, so this is not a universal missing application bundle or a Google token-exchange error.
- Production `/auth` rendered no Google button. The failure occurs **before Google OAuth begins**.
- Published runtime logs contain the framework error envelope and failed-request entries, but **no original exception or stack trace**. The exact underlying production exception is not established. It would be incorrect to claim a confirmed root-cause repair.
- Existing source has configuration-validation throws in request processing and the root loader; these are candidate failure paths, not proven production causes. Validation remains intact.

## Authoritative backend checks

- Source configuration and intercepted browser authorization use only the owner-selected replacement backend.
- Its public authentication settings returned 200 with Google enabled.
- A read-only authorization-initiation request returned 302 to Google.
- Actual preview button initiation contained PKCE `s256`, a challenge of at least 43 characters, and a same-origin public `/auth` callback. The outbound browser request was intercepted for inspection: **this is not a completed Google sign-in test**.
- The production page never renders far enough to inspect its effective browser configuration; production runtime binding values are not available through the provided log tools.
- The secret-name inventory contains no replacement server privileged connection credential. This is not proof of all production bindings, but authenticated generation's shared-counter configuration remains a release dependency. No private credential was printed, requested from managed Cloud, or put in code.
- Read-only anonymous requests for `projects`, `script_versions`, `profiles`, `assets`, and `mcp_grants` on the replacement backend returned 404/PGRST205: these tables are unavailable in its exposed schema cache. This does not establish whether they are absent, unexposed, or otherwise inaccessible. **Ownership/RLS and cross-user privacy cannot be verified from these results.**

## Changes implemented

- Added a strict application client facade that throws before callers can use the generated no-op authentication fallback. Generated integration files are unchanged.
- Restored local-only guest access at both the homepage route and the workspace's independent sign-in gate; protected cloud pages and paid generation still require verified authentication.
- Tightened backend URL validation to the exact configured HTTPS origin; reject foreign hosts, credentials, paths, query strings, and fragments.
- Added a timestamped, ten-minute sign-in destination record, same-origin destination validation, generic callback error messages, and callback code/token removal after verification or failure.
- Deferred profile/database work outside the authentication callback lock; invalidate stale profile results and pending identity work after identity changes or logout.
- Preserved existing query cancellation, protected-cache clearing, backend sign-out, and replacement navigation; also clear pending OAuth state. Browser drafts are never removed by logout.
- Routed cloud persistence, generation token attachment, consent screens, and the protected-route gate through the strict client facade.
- Unified private-agent request configuration with the validated server resolver and made issuer configuration use the public target constant rather than environment reads during module initialization.
- Added lazy server-entry, request, and root-render diagnostics using fixed categories and correlation identifiers only. Do not log raw errors, tokens, URLs, scripts, or provider payloads. Preserve error status/body; no fake successful error page. The root-render error screen is not claimed as a root-cause fix.

## Rule and sibling-path review

**Rule:** signing in must always use the same approved backend; guests must retain local tools; private cloud data and paid requests require a verified session.

| Place | Code reviewed / outcome |
| --- | --- |
| Homepage and workspace | Removed two independent guest-blocking gates; guest draft persistence exercised in browser. |
| Sign-in and callback | Existing PKCE retained; safe destination/error/callback handling added; initiation and interrupted callbacks exercised. |
| Root loader and request handling | Strict backend checks retained; fixed-category diagnostics added. Production exception remains unknown. |
| Root identity/profile/logout | Auth callback lock and stale profile races addressed; real refresh/logout require a real replacement session and remain unverified. |
| Cloud projects and profile | Client facade applied; private-route redirect exercised; no project modification performed. |
| Cloud autosave/import and storyboard storage | Existing identity-scoped saves, atomic functions, and local-copy preservation reviewed; client facade applied; real cloud writes deliberately not performed. |
| All six paid generation endpoints | Existing server identity verification retained; 18 missing/malformed/forged-session requests returned 401. |
| Standard and compatibility agent consent screens | Existing verified-session and per-project consent code reviewed; client facade applied. External client authorization/revocation remains unverified. |
| Private agent client/issuer/guards | Shared target resolver applied; verified bearer and grant/rate-limit checks reviewed. External client flow remains unverified. |
| Existing migration ownership/persistence functions | Ownership, restricted agent policies, atomic persistence and private-counter permissions reviewed in source; nothing applied to either database. |
| Legacy password-reset bookmark | Existing redirect to Google account access reviewed; no password system introduced. |

## Actual checks

- `bun test src/lib`: **110 passed, 1 skipped, 0 failed**, across 15 files. Skipped: opt-in live shared-limiter concurrency test.
- Automatic preview build/type checks: newest observed entry **build OK** after changes. Earlier temporary missing-import errors were corrected.
- `bunx eslint src`: **failed**, 6,275 errors and 9 warnings; dominated by existing project-wide formatting debt (6,253 auto-fixable issues at the time). No whole-app formatting rewrite was performed.
- Focused authentication substantive lint with formatting rule disabled: **0 errors, 1 existing-style fast-refresh warning**. This is not a clean full-project lint result.
- Mobile preview (393 × 697): guest editor visible; entered draft persisted after reload; `/projects` redirected to `/auth`; cancelled/interrupted callbacks produced safe errors and removed callback material; Google button generated correct replacement-target PKCE request; 18 unauthorized generation requests returned 401; **0 page errors**.
- Backend settings and Google authorization initiation were checked directly as described above.
- **Not executed successfully:** completed Google sign-in, real callback/session creation, real refresh/expiration, real logout, two-user access isolation, signed-in generation, production Worker execution after changes, or newly deployed production verification.
- No independent manual production build/typecheck was run: the platform supplies automatic build/type validation. A production-equivalent runtime check is still needed before release.

## Data preservation and configuration dependencies

- No database writes, deletes, migrations, storage cleanup, or authentication-provider setting changes were made.
- The owner's four projects and twelve script versions were not read or altered. Their counts and backup status could not be independently verified against the replacement backend.
- Do not initialize/migrate the replacement database until the existing records' location and verified backup are established and an approved migration plan exists.
- Actual replacement-backend redirect allowlist, Google callback configuration, privileged shared-counter configuration, live RLS/storage schema, and a real test session remain prerequisites.
- No session-cookie architecture migration or MFA enrollment flow was added. The existing browser SDK still owns persistent/refreshing sessions; secure cookie and MFA behavior require a separately verified design if requested for this identity owner.
- Existing per-user API limits remain. No application-owned server login endpoint exists; provider-level login limits were not reconfigured or verified.

## Release boundary

**Not deployed. Not approved for release. Production HTTP 500 is not claimed fixed.**

The original failure needs observable diagnostics from a production-equivalent run or an explicitly authorized diagnostic deployment. The current checks do not satisfy a successful full production-build/lint/real-auth release gate, so ordinary deployment approval should not be requested as if the work were complete.

## Files changed

- `src/lib/auth-safety.ts`, `src/lib/auth-safety.test.ts`
- `src/lib/backend-client.ts`
- `src/lib/server-error-diagnostics.ts`, `src/server.ts`
- `src/lib/supabase-env.ts`, `src/lib/supabase-env.test.ts`
- `src/lib/mcp/index.ts`, `src/lib/mcp/supabase.ts`
- `src/lib/cloud-sync.ts`, `src/lib/storyboard-cloud-adapter.ts`, `src/lib/generation-fetch.ts`
- `src/hooks/useAuth.tsx`
- `src/components/ScriptForgeWorkspace.tsx`, `src/components/OAuthConsentView.tsx`
- `src/routes/index.tsx`, `src/routes/auth.tsx`, `src/routes/__root.tsx`
- `src/routes/_authenticated/route.tsx`, `src/routes/_authenticated/projects.tsx`
- `src/routes/oauth.consent.tsx`, `src/routes/[.]lovable.oauth.consent.tsx`
- `src/start.ts`, `vite.config.ts`
- `AGENTS.md`, `roadmap.md`, this report