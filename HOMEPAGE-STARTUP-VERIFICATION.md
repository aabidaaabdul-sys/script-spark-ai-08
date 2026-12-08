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

The owner confirmed **replacement backend** on December 8. The latest `vite.config.ts` rejects the legacy target in the generated environment before startup; runtime validation also rejects conflicting settings. The available secret-name inventory contains no replacement-backend connection settings. Its public publishable key has been requested. Disabling target validation, fabricating credentials, or editing generated environment/client files would be unsafe and was not done. Configuration reconciliation and full current-source verification remain blocked on valid replacement connection settings. No production data was changed.

Current `/` also contains an authentication check, unlike the older deployed optional-sign-in workspace. That check was deliberately retained per this request's instruction not to disable authentication. The patched-deployment harness verifies the older deployed application only, not the current authenticated checkout or sign-in flow.

## Files changed for this request

- `src/lib/html-script-security.test.ts` — production-shaped startup regression.
- `roadmap.md` — scope and approval/configuration blockers.
- `AGENTS.md` — owner-confirmed replacement-backend authority and no legacy fallback.
- `HOMEPAGE-STARTUP-VERIFICATION.md` — this evidence and limitations report.

The application repair files `src/lib/html-script-security.ts` and `src/start.ts` were inspected and exercised, but already contained the repair before this request.

## Release boundary

No deploy, publish, manual push, or production database mutation was performed. The live site remains unverified after deployment and cannot be called fixed in production. After the backend conflict is resolved and a successful automatic build is obtained, deployment requires owner approval, followed by a fresh live-domain browser check.