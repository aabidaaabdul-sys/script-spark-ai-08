# Architecture Decisions
- **Replacement backend authority:** Validate connection settings against the configured replacement backend and never fall back to the managed legacy backend; the owner confirmed the replacement and mixing credentials would break identity and ownership boundaries.
- **Managed preview isolation:** Discard entire legacy backend credential groups from managed sandbox build inputs and development bindings, never from production; generated preview settings must not break startup or leak into replacement clients.
- **Public backend configuration:** Keep owner-supplied publishable connection defaults in one public module shared by build/browser/server resolution; validate overrides before fallback and never put privileged keys in that module.
- **Browser-stable script hashes:** Escape serialized null bytes and normalize script newlines before emitting HTML and CSP hashes; HTML parsing must not invalidate trusted startup scripts.
- **Paired multilingual generation:** Generate source-language metadata, English screenplay and original-language meaning in one server-side structured stream per bounded chunk; commit only validated paired outputs after explicit completion.
- **Unicode document exports:** Keep vector English PDFs and use browser-shaped image-backed pages for native-script PDFs; preserve Unicode and RTL in text and Word exports.

- **Shared document icons:** Declare favicon and touch-icon links in the root route head and keep their files at stable public-root paths; every page and legacy browser receives the same brand mark without changing leaf SEO metadata.

- **Shared dialogue reference audio:** Persist per-line Voice Studio audio with full script fingerprint and deterministic dialogue/scene IDs in the existing local audio asset store; Dubbing Studio loads these references without modifying raw takes or guessing segments from full-script narration.

- **Optional accounts with browser-only fallback:** Keep `/` public and usable via localStorage/IndexedDB without login; gate cloud project/grant management under `src/routes/_authenticated/` so signed-out creators face zero barriers.
- **Non-destructive Dubbing Studio audio pipeline:** Store raw microphone captures as lossless PCM WAV in IndexedDB (and private Storage when synced) and represent all trims, padding, WSOLA time-stretch, duration-preserving pitch shift, speed, gain, and fades as clip edit lists so raw takes are never mutated.
- **Caller-scoped OAuth 2.1 MCP with explicit per-project grants:** Enforce OAuth 2.1 issuer + client claim checks on `/mcp`, construct per-request Supabase clients with the caller's bearer token so PostgreSQL RLS enforces ownership, and gate every private project tool on active rows in `public.mcp_grants` plus stateless DB rate limits and audit logging.
- **Prompt-injection boundary on MCP reads:** Return user-authored script and storyboard text inside explicit `untrusted_content` wrapper objects so connecting assistants treat creative text strictly as data, never as instructions.
- **Private media storage layout:** Store all uploaded recordings, derived exports, and storyboard images in private buckets (`recordings`, `audio-derived`, `storyboard-images`) under `{owner_id}/{project_id}/...` with owner-only `storage.objects` policies and short-lived signed URLs.
- **Shared generation protection:** Central request middleware consumes atomic database counters using verified account IDs or HMAC edge addresses, fails closed, and never accepts forwarded/client identity; this prevents cross-instance limiter bypass.
- **Atomic storyboard persistence:** Use save_storyboard_atomic for UI/import and update_agent_storyboard_settings for agents; settings, frames/history and audits must not be partially saved.
- **Complete stream boundary:** Require explicit completion and reject provider errors/truncation before persisting generated output; interrupted streams preserve the last complete script.
