# Roadmap
- [x] Link Voice Studio line voiceovers to Dubbing Studio references; verified real generation, recorded-take preservation, playback, refresh recovery, mobile selector, and 15 passing regression tests
- [x] Visual Storyboard (scene analysis, character/location bibles, prompt editor, queue, PDF/ZIP/contact sheet, saved in browser)
- [x] Cinematic visual engine (quality modes, deeper analysis, inspection, auto-correction, versions, compare, PNG/JPG/WebP)
- [x] Scene inspection loading, validation, and API failure/recovery states
- [x] Phase 1: Optional sign-in (email + Google + Lovable), user profiles, PostgreSQL schema + RLS, private storage buckets, local-to-cloud migration & cloud saving
- [ ] Phase 1 follow-up: atomic saves, complete browser draft recovery, approval inspection, live privacy tests, and exact verification report
- [ ] Phase 2: Existing Dubbing Studio artifacts retained; further implementation and verification deferred until owner approval
- [ ] Phase 3: Existing OAuth/private MCP artifacts retained; further implementation and external verification deferred until owner approval; public stateless utilities preserved
- [ ] Phase 4: Analytics, scheduled orphan cleanup job, full backups, and security re-scan (later)

## Production audit — November 30, 2026
- [ ] Inventory and prioritized security findings report
- [ ] Google-only optional sign-in; preserve guest storage
- [ ] Strict parent ownership, OAuth grant enforcement, private storage and RPC privileges
- [ ] Shared atomic rate limiting: verified users, trusted guest IPs, fail-closed, concurrency and 429 tests
- [ ] Bounded API validation, timeouts, safe errors/logging, browser security headers
- [ ] Interrupted-output protection, atomic storyboard saves and honest upload state
- [ ] Contact footer with exact owner-provided links and message
- [ ] Dependency/history review, isolated privacy tests, application regression checks and final report
