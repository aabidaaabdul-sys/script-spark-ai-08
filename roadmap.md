# Roadmap

## Gemini migration — December 23, 2026
- [x] Securely save GEMINI_API_KEY and verify Google model listing (HTTP 200); audit five app generation paths, private MCP inspection, and five legacy functions.
- [x] Implement centralized Gemini service, accurate errors, bounded retries/timeouts and complete-stream adapters; require schema fields for paired output.
- [x] Migrate Co-Writer, screenplay/translation and regeneration, storyboard analysis, inspection, image generation/editing, MCP and legacy sources.
- [ ] Run regression, live feature and desktop/mobile checks; review security and record exact results.
- [x] Remove unused OpenAI helper/tests and obsolete active model configuration; retain old secret because production and legacy deployments have not been updated.
- [ ] Production deployment awaits owner approval; do not publish automatically.

## Co-Writer and conversion recovery — December 22, 2026
- [x] Reproduce both failures in the workspace and production endpoints; direct OpenAI request confirms HTTP 429, insufficient_quota / credit_balance_exhausted. Request protection succeeds.
- [x] Distinguish exhausted provider credits from temporary throttling in both routes, and preserve safe translation errors instead of generic interruptions.
- [x] Verify regression tests (158 pass, one live-counter test skipped), automatic build OK and real-provider browser error recovery at desktop/mobile widths. Co-Writer returns billing HTTP 402; conversion emits a billing error without a completion marker. Drafts survive refresh; independent review clean. Credentials, providers/models and visitor limits unchanged.
- [ ] Successful generation is blocked until the owner restores OpenAI API credits or approves another provider; deployment awaits approval.

## Selected security repairs — December 19, 2026
- [x] Restrict active Voice Studio narration, character overrides and default voices to existing approved choices; validate final casting before any paid speech request. Guest workflow is unchanged.
- [x] Verify active voice selection repair: 147 tests passed, one live-counter test skipped; automatic build OK. Voice-resource finding marked fixed in source, with no deployment or production speech claim.
- [ ] Paid conversion, image generation, Co-Writer and storyboard analysis access: await an explicit owner decision before adding sign-in or removing guest generation; these selected findings remain active.
- [x] Remove caller language metadata from trusted conversion/Co-Writer prompts and prevent legacy assistant-role spoofing; restrict the legacy narrator endpoint to existing UI presets.
- [x] Verify selected repairs: 141 regression tests pass, one live-counter test skipped; automatic build OK and independent review found no issues. Six selected findings marked fixed in source; production generation and legacy deployment remain unverified.
- [x] Revocable MCP image access: list_storyboard_frames no longer returns signed links; get_storyboard_frame_image rechecks the project grant on every call and returns the image inline. Not deployed; live connected-client retrieval unverified.
- [ ] Deploy repaired legacy function sources only to the intended backend after owner approval; live legacy execution is not verified.

## Current technical audit — December 15, 2026
- [x] Complete owner-requested environment inventory: inspect all source readers, runtime secret names, local generated settings and deployment config; preserve valid OpenAI/admin credentials and dedicated HMAC configuration.
- [ ] Environment recovery: owner confirms replacement v2 counter SQL is NOT executed; live RPC remains 404/PGRST202. Await execution and six values. ElevenLabs replacement saved securely; voices-list check returns 401/missing_permissions, so enable its voices-read permission before considering another replacement. Text-to-speech remains unverified. Full generation remains blocked.
- [x] Complete initial source, live endpoint, provider authentication, database-location and security audit; guest desktop/mobile editing and refresh verified; 135 tests pass/1 skipped.
- [x] Remove credential-like values from the tracked environment example; actual credentials and repository history require separate review, not automatic rotation.
- [ ] Replacement infrastructure: approved v2 SQL awaits owner execution; production logs report counter_missing on all six generation endpoints. Replacement catalog/RLS/migration access is not available through the managed database tools. Public Data API root returns 401 despite auth-settings access returning 200; diagnose separately without replacing the public key prematurely.
- [ ] Provider recovery: ElevenLabs voices-read permission is missing; OpenAI authentication and both existing model metadata requests pass, but paid generation remains unverified until protection recovers.
- [ ] Reconcile private MCP/public utilities and cloud-data strategy while preserving the four projects/twelve script versions confirmed in the managed database; no migration or data transfer without approval.
- [ ] Resolve audit security findings and lint debt after prerequisite decisions; no findings ignored or marked fixed during this audit.

- [x] Provide the owner-requested narrowly scoped replacement counter SQL and instructions; isolated PGlite checks pass installation, private access, argument validation, 3 admissions/9 denials and repeat-run preservation. Live recovery waits for the owner to apply it.
- [x] Verify the owner-approved protection publication: December 14 checks confirm deployed diagnostics report `counter_missing` for all six endpoints, which remain HTTP 503.
- [x] Replace the rejected owner admin credential through the approved secure form: replacement schema access now returns 200; actual counter call confirms `counter_missing`.
- [ ] Production generation protection: code repair is published, 135 passing tests/1 skipped and automatic build OK; owner must apply the supplied private counter SQL on the replacement backend before live generation and independent concurrency/429 verification; see GENERATION-PROTECTION-REPORT.md.
- [ ] Restore guest-only workflow: remove interactive authentication, retain private cloud data, use secure guest generation limits, verify desktop/mobile and legacy URLs.
- [x] Superseded by owner-requested authentication removal. Previous production authentication repair: live `/auth` 500 reproduced before OAuth; original exception absent from available logs. Added privacy-safe diagnostics, strict client facade, callback/profile-race safeguards and restored guest tools; 110 tests passed/1 skipped, automatic build OK. Blocked on observable production exception, real replacement sessions/schema/data backup, full lint and production-equivalent release checks. No deployment or data writes; see AUTHENTICATION-REPAIR-REPORT.md.
- [x] Verify only the four selected paid-generation security findings: existing server authentication confirmed, 25 regression tests passed, all 12 live-preview missing/malformed/forged credential requests returned 401, automatic build OK, and all four scanner findings marked fixed. No deployment or other finding changes.
- [x] Apply owner-provided replacement backend public URL/key; real read-only auth settings returned 200 with Google enabled. No deployment or data writes.
- [x] Restore preview startup by isolating platform-generated legacy backend configuration; automatic build OK, desktop/mobile sign-in renders without page errors, unauthenticated generation remains 401; 93 tests passed, 1 skipped.
- [ ] Production blank screen: live CSP/NULL-byte root cause reproduced; existing source repair verified. Awaiting deployment approval and fresh live verification; see HOMEPAGE-STARTUP-VERIFICATION.md.
- [x] Reconcile replacement-backend public configuration (owner confirmed December 8); preserve strict production target validation and existing authentication without editing generated files.
- [ ] Fix the production homepage startup error; reproduce CSP failure, regression-test the repair, and verify without bypassing browser security.
- [ ] Upgrade multilingual input detection, English screenplay generation, and original-language meaning while preserving existing tools and security.
- [ ] Run real generation checks in nine language cases, regression tests, responsive checks, and document verification and release status.
- [x] Restore the existing brand favicon in SVG, multi-size ICO, 32px PNG, and 180px Apple formats; verified document links, MIME types, browser decoding, unchanged SEO metadata, and successful build.
- [x] Verify published icon URLs on scriptcraft.dev; all four return 200 with correct image MIME types and exact deployed bytes, decode in desktop/mobile Chromium, and have server-rendered document links; a separate live-homepage runtime error was observed and left outside this favicon-only scope.
- [x] Link Voice Studio line voiceovers to Dubbing Studio references; verified real generation, recorded-take preservation, playback, refresh recovery, mobile selector, and 15 passing regression tests
- [x] Visual Storyboard (scene analysis, character/location bibles, prompt editor, queue, PDF/ZIP/contact sheet, saved in browser)
- [x] Cinematic visual engine (quality modes, deeper analysis, inspection, auto-correction, versions, compare, PNG/JPG/WebP)
- [x] Scene inspection loading, validation, and API failure/recovery states
- [x] Phase 1: Optional Google sign-in, user profiles, PostgreSQL schema + RLS, private storage buckets, local-to-cloud migration & cloud saving
- [ ] Phase 1 follow-up: atomic saves, complete browser draft recovery, approval inspection, live privacy tests, and exact verification report
- [ ] Phase 2: Existing Dubbing Studio artifacts retained; further implementation and verification deferred until owner approval
- [ ] Phase 3: Existing OAuth/private MCP artifacts retained; further implementation and external verification deferred until owner approval; public stateless utilities preserved
- [ ] Phase 4: Analytics, scheduled orphan cleanup job, full backups, and security re-scan (later)

## Production audit — November 30, 2026
- [x] Inventory and prioritized security findings report
- [x] Google-only optional sign-in; preserve guest storage
- [ ] Strict parent ownership, OAuth grant enforcement, private storage and RPC privileges
- [x] Shared atomic limits, verified-user/guest concurrency and 429 tests; production edge provenance and counter cleanup remain release gates
- [x] Bounded API validation, timeouts, safe errors/logging, browser security headers
- [x] Interrupted-output protection, atomic storyboard saves and honest upload state
- [x] Contact footer with exact owner-provided links and message
- [ ] Dependency/history review, isolated privacy tests, application regression checks and final report

## Open release gates
- [ ] Tested dependency major/tooling upgrades (remaining high advisories)
- [ ] Production edge provenance/CSP/OAuth and forwarding-header contract (requires authorized deployment verification)
- [ ] Complete live two-user RLS/storage and external OAuth revocation/conflict tests (requires isolated accounts/client)
- [ ] Bounded shared-counter cleanup and global spend protection
