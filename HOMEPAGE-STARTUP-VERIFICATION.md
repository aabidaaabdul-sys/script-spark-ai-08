# Homepage startup investigation — December 7, 2026

## Confirmed production root cause

`https://scriptcraft.dev/` returned HTTP 200 with an empty visible page. Chromium reported a CSP violation for an inline TanStack stream script, followed by `TypeError: Cannot set properties of undefined (setting 't')` in `assets/index-DlAEUsb5.js`.

The returned stream script contains three literal NULL characters in serialized route IDs. The server's CSP hash matches the raw response bytes. The HTML parser replaces those characters with U+FFFD before CSP checks, so that hash no longer matches. The blocked script does not initialize TanStack's hydration state; the subsequent bundle attempts to update missing state and throws. This is a startup serialization/hash mismatch, not evidence of a database failure, missing React import, or failed authentication redirect on the live deployment.

## Repair status

The current source already includes the underlying repair in `src/lib/html-script-security.ts`, invoked by `src/start.ts`: escape literal NULLs as JavaScript `\u0000` and normalize CR/CRLF before returning HTML and computing CSP hashes. The live response does not contain that repair. No further change to authentication, backend validation, CSP allowances, UI, or production data was made for this request.

Added a regression in `src/lib/html-script-security.test.ts` proving that the original stream's browser-parsed hash differs, the repaired hash matches, and repaired execution preserves the exact route IDs and hydration state.

## Actual verification

- Reproduced the live blank page and startup exception in headless Chromium.
- Fetched the actual production HTML and CSP. Applied the existing source repair in an isolated browser test; remapped **only hashes already trusted by the original production CSP**, retaining its other directives. No unsafe-inline, eval allowance, or new trust for injected scripts was added.
- Desktop 1280×1800 and mobile 390×844: the actual deployed application rendered, with zero JavaScript page errors. Entering text in the real rough-script editor succeeded in both viewports. Screenshots were inspected.
- A separately injected hosting inline script remained blocked by the original trust policy; it did not prevent application rendering in either check. This warning was not suppressed or misreported as a clean console.
- `bun test src/lib`: **86 passed, 1 skipped, 0 failed**, across 13 files. The opt-in live rate-limiter integration test was not executed; no production writes were used.
- December 8 rerun after intervening changes: **87 passed, 1 skipped, 1 failed** across 13 files. The failure is the replacement-backend environment consistency test: inherited legacy process settings take precedence over its replacement Worker fixture and strict validation rejects them. The isolated startup and environment suites pass **9/9**. The newer full-suite failure is not being reported as a pass.
- Automatic validation initially failed on conflicting backend settings; subsequent December 7 entries reported **build OK**, but a fresh browser check still returned HTTP 500 locally. After intervening configuration changes, the December 8 startup log again reports failure: the generated environment points at the legacy backend and the strict guard rejects it. A passing intermediate build did not establish successful startup. This is separate from the live HTTP-200/CSP root cause.
- No manual production build was run: this environment requires builds through its automatic validation harness. A successful release build and full current-source browser verification remain outstanding.

## Configuration blocker and next step

The owner confirmed **replacement backend** and supplied its public URL and publishable key on December 8. These public values are now centralized in `src/lib/public-backend-config.ts`; no private credentials were added. Build inputs and development bindings quarantine entire known legacy credential groups rather than accepting them or mixing their keys with replacement URLs. Outside managed preview, build validation still rejects legacy targets, other mismatched targets, and exposed private credentials. Generated environment/client files were not edited. No production data was changed.

### Final preview verification — December 8

- Latest automatic validation entries report **build OK**; local homepage returns **HTTP 200**.
- Desktop 1280×1800 and mobile 390×844: `/` redirects to the existing `/auth?next=%2F` page, which renders successfully with the Google button enabled and **zero JavaScript page errors**. No requests to the legacy backend were observed. Screenshots were inspected.
- Read-only `/auth/v1/settings` requests through the actual configured browser origin returned **HTTP 200**, with **Google enabled**, on both viewports. This verifies the supplied public key and browser connection, not a completed Google OAuth login.
- Unauthenticated `/api/convert` remains **HTTP 401**; authentication was not bypassed.
- Latest full regression run: **93 passed, 1 skipped, 0 failed** across 14 files. The environment consistency test now isolates and restores inherited process bindings, so it tests its Worker fixture rather than accidentally using host settings. The opt-in live limiter integration test remains skipped.
- Full authenticated editor/cloud operations and a separately executed production release build were not tested in this request. Privileged replacement-backend runtime credentials and production environment reconciliation remain deployment prerequisites; no privileged key was invented or taken from the legacy backend.

Current `/` also contains an authentication check, unlike the older deployed optional-sign-in workspace. That check was deliberately retained per this request's instruction not to disable authentication. The patched-deployment harness verifies the older deployed application only, not the current authenticated checkout or sign-in flow.

## Files changed for this request

- `src/lib/html-script-security.test.ts` — production-shaped startup regression.
- `roadmap.md` — scope and approval/configuration blockers.
- `AGENTS.md` — owner-confirmed replacement-backend authority and no legacy fallback.
- `HOMEPAGE-STARTUP-VERIFICATION.md` — this evidence and limitations report.
- `vite.config.ts` — managed preview build-source isolation and validated public defaults.
- `src/lib/build-env.ts`, `src/lib/build-env.test.ts` — whole-group isolation and strict production/private-key regression coverage.
- `src/lib/public-backend-config.ts` — owner-provided public replacement settings only.
- `src/lib/server-env.ts`, `src/lib/supabase-env.ts` — consistent public defaults and development-only legacy quarantine.
- `src/lib/supabase-env.test.ts`, `src/lib/api-security.test.ts` — public settings coverage and isolated environment fixtures.

The application repair files `src/lib/html-script-security.ts` and `src/start.ts` were inspected and exercised, but already contained the repair before this request.

## Release boundary

No deploy, publish, manual push, or production database mutation was performed. Preview startup is repaired and verified, but the live site remains unverified after deployment and cannot be called fixed in production. Deployment requires owner approval and valid replacement runtime settings, followed by a fresh live-domain browser check.