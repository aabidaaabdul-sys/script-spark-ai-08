import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanOAuthCallbackUrl,
  oauthCallbackError,
  OAUTH_ATTEMPT_TTL,
  pendingOAuthDestination,
} from "./auth-safety";
import { oauthReturnPath } from "./oauth-return-path";
import { requireConfiguredBackend } from "./backend-client";
import { serverErrorCategory, reportSwallowedServerError } from "./server-error-diagnostics";

describe("authentication safety", () => {
  it("keeps valid same-origin destinations", () => {
    assert.equal(
      pendingOAuthDestination(JSON.stringify({ next: "/projects", startedAt: 1000 }), 2000),
      "/projects",
    );
  });
  it("expires interrupted sign-in attempts after ten minutes", () => {
    assert.equal(OAUTH_ATTEMPT_TTL, 600000);
    assert.equal(
      pendingOAuthDestination(JSON.stringify({ next: "/projects", startedAt: 1000 }), 601001),
      "/",
    );
  });
  it("rejects forged future attempt timestamps", () => {
    assert.equal(
      pendingOAuthDestination(JSON.stringify({ next: "/projects", startedAt: 3000 }), 2000),
      "/",
    );
  });
  it("rejects external and backslash login redirects", () => {
    for (const value of [
      "https://attacker.example",
      "//attacker.example",
      "/\\attacker.example",
      "/\nattacker.example",
    ])
      assert.equal(oauthReturnPath(value), "/");
  });
  it("never displays provider error payloads", () => {
    const result = oauthCallbackError(
      "?error=server_error&error_description=private-provider-payload",
      "",
    );
    assert.ok(result);
    assert.equal(result.includes("private-provider-payload"), false);
  });
  it("removes callback codes and tokens without changing the local destination", () => {
    assert.equal(
      cleanOAuthCallbackUrl(
        "https://scriptcraft.dev/auth?next=%2Fprojects&code=private-code#access_token=private-token&refresh_token=private-refresh",
      ),
      "/auth?next=%2Fprojects",
    );
  });
  it("throws rather than falling back to a mock authentication client", () => {
    assert.throws(
      () => requireConfiguredBackend(false),
      /Authentication configuration is unavailable/,
    );
    assert.doesNotThrow(() => requireConfiguredBackend(true));
  });
  it("categorizes backend conflicts without exposing their values", () => {
    assert.equal(
      serverErrorCategory(new Error("Blocked retired Supabase project private-value")),
      "retired_backend_configuration",
    );
  });
  it("diagnosing a framework failure preserves its status and body", async () => {
    const text = '{"status":500,"unhandled":true,"message":"HTTPError"}';
    const response = new Response(text, {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
    await reportSwallowedServerError(response, "test-correlation");
    assert.equal(response.status, 500);
    assert.equal(await response.text(), text);
  });
});
