import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isolateBuildBackendEnv } from "./build-env";
import { TARGET_SUPABASE_PROJECT_ID, TARGET_SUPABASE_URL } from "./supabase-env";

describe("managed preview backend isolation", () => {
  const legacy = {
    VITE_SUPABASE_PROJECT_ID: "qtynrzsmfauvxxnqfmgg",
    VITE_SUPABASE_URL: "https://qtynrzsmfauvxxnqfmgg.supabase.co",
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_legacy_fixture",
    SUPABASE_URL: "https://qtynrzsmfauvxxnqfmgg.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "server-only-fixture",
  };
  it("removes legacy URLs and their paired credentials only in managed preview", () => {
    assert.deepEqual(isolateBuildBackendEnv(legacy, true), {});
    assert.equal(legacy.SUPABASE_SERVICE_ROLE_KEY, "server-only-fixture");
  });
  it("still rejects legacy configuration outside managed preview", () => {
    assert.throws(() => isolateBuildBackendEnv(legacy, false), /Blocked retired/);
  });
  it("retains valid replacement credentials and unrelated configuration", () => {
    const input = { VITE_SUPABASE_PROJECT_ID: TARGET_SUPABASE_PROJECT_ID, VITE_SUPABASE_URL: TARGET_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_replacement_fixture", OTHER: "preserved" };
    assert.deepEqual(isolateBuildBackendEnv(input, true), input);
  });
  it("never tolerates arbitrary mismatched targets or exposed secrets in preview", () => {
    assert.throws(() => isolateBuildBackendEnv({ VITE_SUPABASE_URL: "https://otherproject123456.supabase.co" }, true), /Unexpected Supabase/);
    assert.throws(() => isolateBuildBackendEnv({ ...legacy, VITE_SUPABASE_SERVICE_ROLE_KEY: "private-fixture" }, true), /Forbidden private/);
  });
});