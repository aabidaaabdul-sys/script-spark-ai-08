import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyInspectApiError,
  MAX_INSPECT_IMAGE_CHARS,
  validateInspectionInput,
  validateInspectReport,
} from "./storyboard-inspection";

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const VALID_SCENE = {
  heading: "INT. OFFICE - NIGHT",
  description: "Maya sits alone at a desk under a single lamp.",
  keyMoment: "Maya opens the locked drawer.",
  location: "Small office with one desk",
};

describe("validateInspectionInput", () => {
  it("passes for valid PNG data URL and scene context", () => {
    const res = validateInspectionInput({ image: VALID_PNG, scene: VALID_SCENE });
    assert.equal(res.ok, true);
  });

  it("fails with clear validation error when image is missing", () => {
    const res = validateInspectionInput({ image: undefined, scene: VALID_SCENE });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.failure.code, "validation");
      assert.equal(res.failure.retryable, false);
      assert.match(res.failure.title, /Image required/);
    }
  });

  it("fails when image format is unsupported or oversized", () => {
    const badFormat = validateInspectionInput({ image: "data:image/gif;base64,R0lGODlh", scene: VALID_SCENE });
    assert.equal(badFormat.ok, false);

    const oversized = validateInspectionInput({
      image: `data:image/png;base64,${"A".repeat(MAX_INSPECT_IMAGE_CHARS + 10)}`,
      scene: VALID_SCENE,
    });
    assert.equal(oversized.ok, false);
    if (!oversized.ok) {
      assert.equal(oversized.failure.details?.some((d) => d.includes("too large")), true);
    }
  });

  it("fails when scene context is completely empty", () => {
    const res = validateInspectionInput({
      image: VALID_PNG,
      scene: { heading: "  ", description: "", keyMoment: "", location: "" },
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.failure.code, "validation");
      assert.equal(res.failure.details?.some((d) => d.includes("heading")), true);
    }
  });
});

describe("validateInspectReport", () => {
  it("rejects empty checks instead of approving silently", () => {
    const res = validateInspectReport({ status: "approved", checks: [], issues: [], fixType: "none", correction: "" });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.failure.code, "invalid_response");
      assert.equal(res.failure.retryable, true);
    }
  });

  it("accepts valid inspection report", () => {
    const res = validateInspectReport({
      status: "needs_fix",
      checks: [{ name: "Character count", result: "issue", note: "Extra person in background" }],
      issues: ["Extra person in background"],
      fixType: "edit",
      correction: "Remove the extra person on the right.",
      model: "gemini-3.5-flash-lite",
      at: 123,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.report.status, "needs_fix");
      assert.equal(res.report.checks.length, 1);
    }
  });
});

describe("classifyInspectApiError", () => {
  it("classifies 429 rate limit as retryable with Retry-After seconds", () => {
    const f = classifyInspectApiError(429, { error: "Slow down", code: "rate_limited" }, 15);
    assert.equal(f.code, "rate_limited");
    assert.equal(f.retryable, true);
    assert.equal(f.retryAfter, 15);
    assert.match(f.recovery, /15 seconds/);
  });

  it("classifies 402 credits and 403 access denied as non-retryable", () => {
    const c = classifyInspectApiError(402, { error: "No credits left" });
    assert.equal(c.code, "credits_exhausted");
    assert.equal(c.retryable, false);

    const d = classifyInspectApiError(403, { error: "Refused by policy" });
    assert.equal(d.code, "access_denied");
    assert.equal(d.retryable, false);
  });

  it("classifies network (status 0) and 502 upstream errors as retryable", () => {
    assert.equal(classifyInspectApiError(0).retryable, true);
    assert.equal(classifyInspectApiError(0).code, "network");
    assert.equal(classifyInspectApiError(502).retryable, true);
    assert.equal(classifyInspectApiError(502).code, "upstream");
  });
});