import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertValidSupabaseTarget,
  extractSupabaseProjectRef,
  findForbiddenClientSecretEnv,
  resolvePublicSupabaseConfig,
  TARGET_SUPABASE_PROJECT_ID,
  TARGET_SUPABASE_URL,
  quarantinePreviewSources,
} from "./supabase-env";
import { publicBackendConfig } from "./public-backend-config";

describe("Supabase environment guard and build/runtime resolution", () => {
  it("rejects arbitrary HTTPS hosts even when they contain no backend project reference", () => {
    assert.equal(resolvePublicSupabaseConfig({ buildUrl: "https://attacker.example" }).configured, false);
  });
  it("rejects backend URLs with user information, paths, queries, or fragments", () => {
    for (const url of [`https://user@gxmpbmxddvdxjwtdfrxv.supabase.co`, `${TARGET_SUPABASE_URL}/auth/v1`, `${TARGET_SUPABASE_URL}?key=anything`, `${TARGET_SUPABASE_URL}#anything`]) {
      assert.equal(resolvePublicSupabaseConfig({ runtimeUrl: url }).configured, false);
    }
  });
  it("quarantines generated legacy URLs and credentials without rejecting replacement sources", () => {
    const sources = { buildUrl: "https://qtynrzsmfauvxxnqfmgg.supabase.co", buildKey: "legacy-public-fixture", runtimeUrl: TARGET_SUPABASE_URL, runtimeKey: "replacement-public-fixture" };
    assert.deepEqual(quarantinePreviewSources(sources, true), { runtimeUrl: TARGET_SUPABASE_URL, runtimeKey: "replacement-public-fixture" });
    assert.deepEqual(quarantinePreviewSources(sources, false), sources);
  });
  it("extracts project refs from bare IDs and Supabase URLs", () => {
    assert.equal(extractSupabaseProjectRef(TARGET_SUPABASE_PROJECT_ID), TARGET_SUPABASE_PROJECT_ID);
    assert.equal(extractSupabaseProjectRef(TARGET_SUPABASE_URL), TARGET_SUPABASE_PROJECT_ID);
    assert.equal(
      extractSupabaseProjectRef("https://qtynrzsmfauvxxnqfmgg.supabase.co/auth/v1"),
      "qtynrzsmfauvxxnqfmgg",
    );
    assert.equal(extractSupabaseProjectRef("  "), undefined);
  });

  it("blocks the retired qtynrzsmfauvxxnqfmgg project everywhere and reports the source", () => {
    const blockedCases = [
      { buildUrl: "https://qtynrzsmfauvxxnqfmgg.supabase.co", runtimeKey: "sb_publishable_test" },
      { buildProjectId: "qtynrzsmfauvxxnqfmgg", buildUrl: TARGET_SUPABASE_URL, buildKey: "sb_publishable_test" },
      { runtimeUrl: "https://qtynrzsmfauvxxnqfmgg.supabase.co", runtimeKey: "sb_publishable_test" },
      { runtimeProjectId: "qtynrzsmfauvxxnqfmgg", runtimeUrl: TARGET_SUPABASE_URL, runtimeKey: "sb_publishable_test" },
      { hydratedUrl: "https://qtynrzsmfauvxxnqfmgg.supabase.co", hydratedKey: "sb_publishable_test" },
    ];

    for (const input of blockedCases) {
      const resolved = resolvePublicSupabaseConfig(input);
      assert.equal(resolved.configured, false);
      assert.equal(resolved.blockedLegacy, true);
      assert.match(resolved.issue ?? "", /qtynrzsmfauvxxnqfmgg/);
    }

    assert.throws(
      () =>
        assertValidSupabaseTarget([
          {
            name: "VITE_SUPABASE_PROJECT_ID",
            value: "qtynrzsmfauvxxnqfmgg",
            kind: "projectId",
            source: 'Cloudflare Workers Builds "Build variables and secrets"',
          },
        ]),
      /Blocked retired Supabase project "qtynrzsmfauvxxnqfmgg" in VITE_SUPABASE_PROJECT_ID \(source: Cloudflare Workers Builds "Build variables and secrets"\)/,
    );
  });

  it("rejects mismatched non-target Supabase projects and non-HTTPS URLs", () => {
    assert.throws(
      () =>
        assertValidSupabaseTarget([
          { name: "VITE_SUPABASE_URL", value: "https://otherproject123456.supabase.co", kind: "url" },
        ]),
      /Unexpected Supabase project "otherproject123456"/,
    );
    assert.throws(
      () =>
        assertValidSupabaseTarget([
          { name: "SUPABASE_URL", value: "http://gxmpbmxddvdxjwtdfrxv.supabase.co", kind: "url" },
        ]),
      /must use HTTPS/,
    );
  });

  it("blocks private credentials and secret prefixes in VITE_* client variables", () => {
    assert.match(
      findForbiddenClientSecretEnv({ VITE_SUPABASE_SERVICE_ROLE_KEY: "anything" }) ?? "",
      /Forbidden private credential variable "VITE_SUPABASE_SERVICE_ROLE_KEY"/,
    );
    assert.match(
      findForbiddenClientSecretEnv({ VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_not_allowed" }) ?? "",
      /Forbidden private credential format/,
    );
    assert.match(
      findForbiddenClientSecretEnv({ VITE_SUPABASE_DB: "postgresql://user:pass@host/db" }) ?? "",
      /Forbidden private credential format/,
    );
    assert.equal(
      findForbiddenClientSecretEnv({
        VITE_SUPABASE_PROJECT_ID: TARGET_SUPABASE_PROJECT_ID,
        VITE_SUPABASE_URL: TARGET_SUPABASE_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_only",
        SUPABASE_SERVICE_ROLE_KEY: "sb_secret_server_only",
      }),
      null,
    );
  });

  it("prefers valid build-time VITE_* settings and supports Worker runtime fallback", () => {
    const fromBuild = resolvePublicSupabaseConfig({
      buildProjectId: TARGET_SUPABASE_PROJECT_ID,
      buildUrl: TARGET_SUPABASE_URL,
      buildKey: "sb_publishable_build_placeholder",
      runtimeUrl: TARGET_SUPABASE_URL,
      runtimeKey: "sb_publishable_runtime_placeholder",
    });
    assert.equal(fromBuild.configured, true);
    assert.equal(fromBuild.blockedLegacy, false);
    assert.equal(fromBuild.source, "build");
    assert.equal(fromBuild.url, TARGET_SUPABASE_URL);
    assert.equal(fromBuild.key, "sb_publishable_build_placeholder");

    const fromRuntime = resolvePublicSupabaseConfig({
      runtimeUrl: TARGET_SUPABASE_URL,
      runtimeKey: "sb_publishable_runtime_placeholder",
    });
    assert.equal(fromRuntime.configured, true);
    assert.equal(fromRuntime.blockedLegacy, false);
    assert.equal(fromRuntime.source, "runtime");
    assert.equal(fromRuntime.projectId, TARGET_SUPABASE_PROJECT_ID);
    assert.equal(fromRuntime.key, "sb_publishable_runtime_placeholder");
  });

  it("uses the owner's real public replacement key when generated settings are absent", () => {
    const incomplete = resolvePublicSupabaseConfig({
      buildProjectId: TARGET_SUPABASE_PROJECT_ID,
      buildUrl: TARGET_SUPABASE_URL,
    });
    assert.equal(incomplete.configured, true);
    assert.equal(incomplete.blockedLegacy, false);
    assert.deepEqual(incomplete.missingFields, []);
    assert.equal(incomplete.key, "sb_publishable_Z8P4GXBeh-MLp2cE5k7TGA_LSTTo2Aj");
    assert.equal(incomplete.url, "https://gxmpbmxddvdxjwtdfrxv.supabase.co");
    assert.equal(publicBackendConfig.projectId, TARGET_SUPABASE_PROJECT_ID);
  });
});
