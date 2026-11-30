# ScriptCraft production security audit

Date: November 30, 2026. Status: IN PROGRESS; not a release approval.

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
