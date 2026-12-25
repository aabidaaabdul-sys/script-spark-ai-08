> Historical audit: provider details below predate the owner-approved Gemini migration. Current generation reads GEMINI_API_KEY with Gemini task-specific models; consult GEMINI-MIGRATION-REPORT.md for current verification. Production has not yet been updated.

# ScriptCraft production security audit

Updated: December 3, 2026. Status: HARDENING VERIFIED IN PART; RELEASE NOT APPROVED.

## Initial prioritized findings (before hardening)

### Critical
- Dependency scanner reports vulnerable versions in the stale npm lockfile; manifest/installed versions differ. Validate the actual dependency graph and regenerate the authoritative lockfile before release.

### High
- OAuth JWTs have the authenticated database role: owner-only RLS does not restrict them to consented projects or prevent grant management through the Data API. Tool-level checks alone are insufficient.
- Audio/session/export/grant policies check owner_id but not every parent foreign key; secondary storyboard/asset/version references can link across owners.
- Storyboard sync deletes all frames before a separate insert; failure loses the prior cloud snapshot.
- Failed/cancelled conversion and meaning streams can become “complete” after the busy flag clears and overwrite prior complete output.
- Anonymous paid generation routes lack a shared application abuse limit and execution deadline.

### Medium
- Provider response bodies and exception objects are logged; several error paths echo provider details to users.
- JSON is read before byte limits; voice IDs are unbounded URL segments and image validation trusts declared MIME.
- Consent preselects a project and ignores grant write errors.
- Broad PUBLIC/anon execution privileges exist on application helpers and security-definer RPCs.
- Upload readiness and cleanup ignore database/storage write errors.
- No application-wide browser security headers were configured.

### Low
- Email/password, recovery and Lovable login UI contradict the requested Google-only policy.
- Cloud project deletion has no confirmation; some account UI exposes unnecessary internal identifiers.

### Informational
- All 18 public application tables have RLS enabled; three media buckets are private with MIME/size restrictions. Basic security scan returned no findings; deeper scan started against the pre-edit revision.
- Root app is public and local-first. Six generation APIs are intentionally guest-accessible; cloud data uses verified identity/RLS. No app admin route or role-management interface found.
- Existing atomic workspace save uses SECURITY INVOKER, owner checks, an advisory creation lock, idempotency keys, version checks and a transaction.
- Private MCP and public stateless helpers already exist; shared endpoint OAuth needs review to preserve unauthenticated helpers.
- Existing environment file is tracked but generated; never edit generated configuration. Pattern scan across reachable commit diffs found no private credential pattern; this is not proof against every secret format. A provider key was previously pasted in chat and should be rotated by its owner.

## Inventory
- Content: /, /auth, /projects, /reset-password, /.lovable/oauth/consent. API: /api/convert, /api/cowriter, /api/sb-analyze, /api/sb-image, /api/sb-inspect, /api/voice. MCP: /mcp and /.well-known/oauth-protected-resource.
- Tables: profiles, projects, script_versions, scenes, dialogue_lines, project_settings, storyboards, storyboard_frames, storyboard_settings_history, assets, dubbing_sessions, recording_takes, audio_tracks, audio_clips, export_jobs, mcp_grants, mcp_rate_limits, audit_events.
- RPC/helpers: save_workspace_atomic, consume_mcp_rate_limit, log_audit_event, user_owns_project, user_owns_script_version, user_owns_scene, user_owns_storyboard, storage_path_owned_by_user, handle_new_user, set_updated_at.
- Private buckets: recordings (50 MiB), audio-derived (50 MiB), storyboard-images (15 MiB).
- Integrations: managed Google auth/OAuth, cloud Postgres/private storage, model gateway with OpenAI fallback, ElevenLabs, browser IndexedDB/audio capture/DSP/export, MCP SDK and WebMCP. No custom app createServerFn found.
- Secret dependencies (names only): ELEVENLABS_API_KEY, LOVABLE_API_KEY, OPENAI_API_KEY, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY/ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL. Optional configuration: IMAGE_PROVIDER, IMAGE_MODEL; public VITE_SUPABASE_* configuration.

## Verification and remaining release gates
Results will be recorded only after execution. Do not publish until unresolved high risks and live production checks are closed.


## Applied hardening and exact migrations
- `0005_production_ownership_and_oauth_boundaries`: child FK-owner validation triggers, OAuth-specific restrictive read/write policies, private storage OAuth boundaries, revoke public/anonymous RPC execution.
- `0006_shared_atomic_limits_and_storyboard_save`: service-only atomic shared request counters, cloud-write limits, server-selected MCP limits, transactional storyboard save and agent settings/history/audit update.
- `0007_production_agent_write_and_audit_guard`: deny direct agent storyboard updates; validate allowed settings in database; bind audit and inspection quotas to verified caller/project.
- `0008_shared_limiter_explicit_private_permissions`: explicitly revoke inherited anon/authenticated access to both limiter tables. No new public bucket.
- Paid request controls cover convert, cowriter, storyboard analysis/image/inspection and voice. Authenticated identity is verified through auth.getUser; guest identity uses HMAC of edge address, only when runtime edge metadata exists. Forwarded IP and client user IDs are ignored. Missing protection dependencies fail closed with 503.
- Request bodies are byte-bounded with a 15-second read deadline; generation has bounded provider deadlines. Stream errors/truncation and missing completion retain prior completed output.
- Storyboard sync and explicit import use the atomic RPC. Missing images and >80 frames fail visibly rather than silently discarding cloud content. Raw/local assets remain unchanged.
- Optional Google-only UI, legacy password route redirect, checked sign-out, explicit project deletion confirmation, exact Contact / Support footer.
- Security headers: nosniff, referrer policy, permissions policy, HTTPS HSTS, no-store for private/API pages; hash-based script CSP (report-only during development). Production CSP is not yet deployment-verified.

## Verification executed
- Regression suite: **54 passed, 1 opt-in integration test skipped** (`bun test src/lib/*.test.ts src/lib/mcp/*.test.ts`).
- Live guest concurrency integration separately passed: **12 concurrent requests, 3 admitted (invalid-body HTTP 400), 9 HTTP 429**; random X-User-Id/X-Forwarded-For did not create separate buckets.
- Live signed-in concurrency: **12 requests, 10 admitted (HTTP 400), 2 HTTP 429** using a temporary account.
- Browser: signed-in save reached Synced v1; project read back through /projects and survived refresh; Google-only control, no password field; mobile 390px width showed no horizontal overflow; no page runtime errors.
- Prior browser request checks: forged bearer 401, cross-origin 403, invalid voice and conversion 400; headers present.
- Preview's latest automatic build passed. Focused lint is rerun after formatting fixes; the entire pre-existing codebase lint was not certified.
- Dependency updates within declared ranges: cross-spawn, ws, source-map-js, fflate, DOMPurify, browserslist, baseline-browser-mapping, nanoid, lodash. Authoritative bun text lockfile retained. No dependency overrides used.

## Remaining release blockers / limitations
1. **High dependency advisories remain**: pinned Cloudflare tooling pulls sharp 0.34.5, undici 7.24.4 and a pinned ws; application Zod 3.25.76 needs a tested major-version upgrade. Compatible recursive updates cannot change excluded ranges. Do not call this dependency graph clean.
2. **Production guest provenance and CSP**: confirm the deployed request preserves edge metadata and controlled cf-connecting-ip, HTTPS headers, hydration and OAuth. Without provenance guest generation returns 503 safely. No deployment or publish was performed.
3. **Live multi-user/OAuth privacy matrix**: cross-user child-link rejection, private storage access denial, real OAuth issuer/client token shape, revocation/expiry and stale setting conflicts need a dedicated completed live run. Existing schema assertions are not substitutes.
4. **Shared counter retention**: expires_at/index exist, but global counter pruning has not been implemented. Address event-driven bounded cleanup before sustained public traffic; no scheduled automation was added.
5. **Cost ceiling**: per-IP/user limits reduce abuse but do not impose a global provider spending ceiling or prevent distributed-IP abuse. Guest generation intentionally remains available; the existing paid-endpoint scan findings are retained, not ignored or declared eliminated.
6. **Deployment tooling**: generated MCP handler trusts forwarded host/protocol; verify the production proxy strips caller-spoofed forwarding headers before relying on discovery URLs.
7. **External services**: end-to-end Google redirect, provider billing/failure cases, physical microphone tests and backup restoration remain unverified in this pass. Rotate the provider key previously pasted in chat.

No irreversible deployment setting change, public bucket, RLS weakening, backup/analytics automation, or publishing was performed. Existing public stateless MCP utility definitions remain unchanged. No manual dashboard action is needed for migrations already applied; release requires closure of the above gates, not a publish click.
