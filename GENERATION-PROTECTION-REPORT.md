# Generation protection verification — updated December 14, 2026

## Result
Code repair is published and regression checks are complete; production recovery is not complete. The owner-approved credential replacement is accepted. Live logs now identify `counter_missing` on all six generation endpoints, each returning HTTP 503. No migrations or project-data changes were made.

## December 14 live verification and SQL handoff
- Actual published POST requests to all six endpoints return HTTP 503, with deployed `generation_protection_unavailable` logs naming `counter_missing` for each. The published guard reaches the counter dependency, so its preceding address and HMAC checks pass for these requests.
- Replacement backend schema access returns HTTP 200 and lists neither `request_rate_limits` nor `consume_shared_rate_limit`. The direct RPC call also confirms `counter_missing`.
- Provided a standalone, transaction-wrapped SQL repair for the owner to run only on the replacement backend. It creates only the private counter table, expiry index and service-role-only function; preflight stops if either counter object exists. No project or account objects are touched.
- Isolated PGlite verification passes SQL installation, all six grants/RLS checks, anon/authenticated access denial, runtime service-role requirement, seven invalid/null argument cases, 3 admissions/9 denials, retry bounds, capped count, subject/bucket isolation and repeat-run rollback preserving existing rows. PGlite serializes calls: independent PostgreSQL concurrency is not verified.
- `bun test src/lib` remains 135 passed, 1 skipped, 0 failed; latest automatic build/type check is OK. No SQL has been applied to the replacement backend by this agent.

## Confirmed findings
- Production `POST /api/convert` reproduces the protection-unavailable response. Published logs show HTTP 503 and elapsed time 0 ms, but the deployed catch block does not identify the failed dependency. The exact first failing dependency in that deployed request cannot be established without updated production diagnostics.
- Current source already does **not** require `request.cf`; older tests incorrectly expected that requirement. The installed Nitro Cloudflare adapter obtains its `request.ip` from `cf-connecting-ip`. It does not provide a reason to trust arbitrary `x-forwarded-for` or `x-real-ip` values.
- `SCRIPTCRAFT_SUPABASE_ADMIN_KEY` and `RATE_LIMIT_HMAC_KEY` exist in the secret store. A direct, read-only request to the replacement backend schema endpoint using the saved admin credential returns HTTP 401, both with API-key-only headers and with SDK-style headers. No response bodies or credentials were logged.
- The repaired guard's actual counter call reports `counter_auth` on all six preview generation endpoints. A production-mode guard invocation also fails closed. This independently confirms that the saved credential cannot currently authenticate counter requests against the replacement backend; it does not prove which dependency the older published code fails on first.
- After secure credential replacement, the replacement schema endpoint returns HTTP 200. Its schema does not list `consume_shared_rate_limit`, and an actual call reports `counter_missing`. The credential issue is resolved; the missing replacement counter is now independently confirmed.

## Changes
- `src/lib/api-security.server.ts`: retain origin/method/content-type/size validation and minute/day limits; use dedicated replacement counter helper; report only fixed dependency categories, a fixed endpoint, and random correlation ID; keep HTTP 503 and no-store on protection failure.
- `src/lib/generation-protection.server.ts`: server-only admin resolution prefers the owner-specific secret and binds it exclusively to the configured replacement backend. Generic service-role fallback still requires strict replacement URL validation. Retain domain-separated HMAC, atomic RPC and eight-second timeout; distinguish missing HMAC/admin secrets, invalid backend configuration, counter authentication, permission, missing RPC, timeout, service, and malformed response failures. Never access projects or browser code.
- `src/lib/request-security.ts`: accept validated ingress `cf-connecting-ip` without requiring `request.cf`; canonicalize IPv4/IPv6 to prevent equivalent spellings splitting limits; reject malformed, multi-valued and scoped addresses. Never use forwarded lists or caller identifiers as a fallback.
- `src/lib/api-security.test.ts`, `src/lib/request-security.test.ts`, `src/lib/generation-protection.test.ts`: correct obsolete provenance expectations and cover all six guest endpoints, missing dependencies, malformed counter results, safe diagnostics, address normalization, and fail-closed behavior.
- `AGENTS.md`, `roadmap.md`, `GENERATION-PROTECTION-REPORT.md`: architecture rule, remaining work and verification record.

## Checks
- `bun test src/lib`: **135 passed, 1 skipped, 0 failed** across 17 files. The opt-in live counter-concurrency test remains skipped; the injected 12-request/3-admission/9-HTTP-429 regression passes, but is not a live database concurrency proof.
- Latest automatic build/type check after source edits: **build OK**.
- Actual preview HTTP requests to `/api/convert`, `/api/cowriter`, `/api/sb-analyze`, `/api/sb-image`, `/api/sb-inspect`, `/api/voice`: all HTTP 503, each with safe `counter_auth` diagnostics. Protection has not been bypassed.
- Actual published HTTP requests to all six endpoints: all HTTP 503. Successful generation is not verified or claimed.

## Remaining requirements
1. Credential replacement is complete and accepted. No credential should be pasted into chat.
2. Owner applies the supplied SQL to install the missing replacement-backend counter. No remote schema changes have been made. Do not weaken RLS or use the legacy backend.
3. Publication and production dependency diagnostics are verified. Public docs do not guarantee forwarded-header overwrite semantics; never add arbitrary forwarded-header fallback. Production must remain behind trusted ingress without direct-origin access.
4. Verify successful protection and actual screenplay generation, then other generation endpoints and live counter concurrency/HTTP 429. Provider availability can only be checked after protection succeeds.

Secrets updated in preview reach the published runtime at the next publish. Existing project tables and browser-local drafts are untouched.