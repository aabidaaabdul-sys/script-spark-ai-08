# ScriptForge — Staged Architecture Plan & Milestone Tracker

## Confirmed Owner Architecture Decisions

- **Project saving & authentication: OPTIONAL.** Signed-out visitors continue using ScriptForge with zero login barrier using browser-local storage (`localStorage` + `IndexedDB`). Cloud sync, cross-device persistence, and private agent access require explicit opt-in sign-in.
- **User profiles:** Enabled (`public.profiles` with `display_name` and `avatar_url`, auto-created on signup via trigger).
- **MCP connection:** PRIVATE OAuth 2.1 connection with explicit per-project consent, narrow scopes, optimistic concurrency, rate limits, and revocation. The three existing stateless public utility helpers remain public; private project data is never publicly exposed.
- **Local draft migration safety:** Signed-out local drafts are never silently uploaded on sign-in. Users receive an explicit import prompt, and local browser copies remain untouched.
- **Secrets:** Never store API keys (ElevenLabs, model keys, service-role keys) in the database or client bundles.

---

## Phase 1 — Foundation (PostgreSQL Schema, Private Storage, Optional Auth & Cloud Autosave)

**Status: Implemented; production audit verification incomplete (see SECURITY-AUDIT.md)**

- [x] **Optional Auth & Profiles**
  - Public `/` workspace works signed-out with zero network calls to private user tables.
  - Minimal optional sign-in entry point (`/auth`) supporting Google only, with `/reset-password` safely redirecting to Google access and `/projects` profile editor.
  - Clean 4-step sign-out hygiene (cancel queries, clear cache, sign out, replace route).
- [x] **PostgreSQL Schema & Migrations**
  - `drizzle/migrations/0000_scriptcraft_phase1_dubbing_mcp_schema.sql` — Core tables (`profiles`, `projects`, `script_versions`, `scenes`, `dialogue_lines`, `storyboards`, `storyboard_frames`, `storyboard_settings_history`, `assets`, plus prepared schema for subsequent phases), UUID PKs, FKs, timestamps, `set_updated_at()` triggers, indexes, and version columns.
  - `drizzle/migrations/0001_phase1_foundation_hardening.sql` — Added `public.project_settings`, `projects.client_idempotency_key` unique index (duplicate creation prevention), `script_versions.is_complete` / `generation_status` / `parent_version_id`, and `SECURITY DEFINER` parent-FK ownership helpers (`user_owns_project`, `user_owns_script_version`, `user_owns_scene`, `user_owns_storyboard`, `storage_path_owned_by_user`).
  - `drizzle/migrations/0002_script_versions_allow_revision.sql` — Extended `script_versions.kind` check constraint to support `'original'`, `'structured'`, `'meaning'`, and `'revision'` without losing original source.
  - `drizzle/migrations/0003_revoke_anon_private_tables.sql` — Revoked anonymous SQL table privileges from all private tables for defense-in-depth alongside RLS.
- [x] **Row-Level Security & Private Storage**
  - RLS enabled on all user-owned tables with explicit `authenticated` / `service_role` GRANTs and zero `anon` policies.
  - Child-table policies enforce BOTH `owner_id = auth.uid()` AND verified parent FK ownership.
  - Private bucket `storyboard-images` (plus `recordings` and `audio-derived` provisioned earlier) with MIME allowlists and size limits; `storage.objects` policies verify BOTH `auth.uid()` AND an owned `public.projects.id` in `{owner_id}/{project_id}/...`.
  - Private media served only via short-lived signed URLs after ownership verification.
- [x] **Autosave, Cloud Sync & Storyboard Adapter**
  - `src/lib/cloud-sync-engine.ts` + `src/hooks/useCloudAutosave.ts` — Signed-out zero-network guard, debounced cloud autosave for linked projects, complete-output-only guard (blocks partial streaming/translation saves), capped exponential backoff retries, idempotency key deduplication, online/offline status & auto-retry, optimistic concurrency conflict resolution bar (Reload Cloud Copy vs Save as New Copy), and explicit opt-in local draft import prompt.
  - `src/lib/storyboard-cloud-adapter.ts` + `src/components/VisualStoryboard.tsx` — Preserves local IndexedDB storyboard & exports for signed-out users; syncs storyboard settings (with history), frame metadata, and binary images to private `storyboard-images` Storage for signed-in users.
- [x] **Phase 1 Automated & Live Verification**
  - Unit & schema tests (`src/lib/phase1-sync.test.ts`), live PostgreSQL cross-user RLS & storage-path denial verification, and browser end-to-end checks for signed-out local mode, sign-in opt-in, import prompt, cloud autosave, reload persistence, and conflict handling.

---

## Phase 2 — Professional Dubbing Studio

**Status: Scaffolded in prior iteration; awaiting owner Phase 2 review & sign-off**

- [x] Browser PCM WAV recording, device selection, meter/timer, pause/resume/retake (`src/lib/audio/*`, `src/components/dubbing/*`).
- [x] Non-destructive clip edit list, WSOLA time-stretch, duration-preserving pitch shift, alignment suggestions, mixer, WAV export.
- [ ] Dedicated Phase 2 physical-microphone QA & cloud take sync verification pass (next stage after Phase 1 sign-off).

---

## Phase 3 — Private OAuth 2.1 MCP Server

**Status: Scaffolded in prior iteration; awaiting owner Phase 3 review & publish**

- [x] OAuth 2.1 server configuration, `/mcp` Streamable HTTP transport, per-project `mcp_grants` consent/revocation UI, 11 private tools + 3 public stateless tools, untrusted-content wrappers, rate limits, and audit log.
- [ ] Live external OAuth client handshake & publish verification pass (after Phase 1/2 sign-off).

---

## Phase 4 — Analytics, Scheduled Orphan Cleanup, Backups & Security Review

**Status: Not started (scheduled for final stage)**

- [ ] Usage analytics & cost visibility.
- [ ] Scheduled orphan asset cleanup job.
- [ ] Automated backup verification & full security scan closure.

## Production audit checkpoint — December 3, 2026
- [x] Applied ownership/OAuth restriction and atomic-limiter/storyboard migrations 0005–0008.
- [x] Google-only optional access, support footer, safe stream recovery and atomic storyboard import.
- [x] 54 regression checks plus live guest/user concurrency and cloud save/refresh verification.
- [ ] Remaining high dependencies, deployed edge/CSP/OAuth contract, full two-user privacy matrix and counter cleanup; release not approved.
- [ ] Publish only after owner approval and closure of release blockers.
