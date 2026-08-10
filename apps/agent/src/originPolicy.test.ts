import { describe, expect, it } from "vitest";
import { allowedOriginList, createAgentOriginPolicy, isAllowedOrigin, validateAgentWebAppUrl } from "./originPolicy";

describe("agent origin policy", () => {
  it("allows the exact public app and local development origins", () => {
    expect(isAllowedOrigin("https://rupayon123.github.io")).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4173")).toBe(true);
  });

  it("allows only the exact privileged desktop application origin", () => {
    const policy = createAgentOriginPolicy();

    expect(policy.isAllowedOrigin("abl://app")).toBe(true);
    expect(policy.sessionScope("abl://app")).toBe("abl://app");
    expect(policy.allowedOriginList()).toContain("abl://app");

    expect(policy.isAllowedOrigin("abl://app/")).toBe(false);
    expect(policy.isAllowedOrigin("abl://app/index.html")).toBe(false);
    expect(policy.isAllowedOrigin("abl://other")).toBe(false);
    expect(policy.isAllowedOrigin("abl://app.evil.example")).toBe(false);
    expect(policy.isAllowedOrigin("other://app")).toBe(false);
  });

  it("allows local non-browser tooling and the same-origin status page", () => {
    expect(isAllowedOrigin(undefined, "127.0.0.1:47631")).toBe(true);
    expect(isAllowedOrigin(undefined, "localhost:47631")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:47631", "127.0.0.1:47631")).toBe(true);
  });

  it("blocks malformed origins and non-browser tools from remote hosts", () => {
    expect(isAllowedOrigin(undefined, "198.51.100.17:47631")).toBe(false);
    expect(isAllowedOrigin(undefined, "example.com:127.0.0.1")).toBe(false);
    expect(isAllowedOrigin(undefined, "attacker@127.0.0.1:47631")).toBe(false);
    expect(isAllowedOrigin("null")).toBe(false);
    expect(isAllowedOrigin("https://rupayon123.github.io/arduino-blocks-lab/")).toBe(false);
    expect(isAllowedOrigin("https://rupayon123.github.io/")).toBe(false);
  });

  it("blocks unrelated and lookalike browser origins", () => {
    expect(isAllowedOrigin("https://example.com")).toBe(false);
    expect(isAllowedOrigin("http://evil.localhost:5173")).toBe(false);
    expect(isAllowedOrigin("https://rupayon123.github.io.evil.example")).toBe(false);
  });

  it("adds exact configured HTTPS production origins without removing the public app", () => {
    const policy = createAgentOriginPolicy({ agentPort: 49152, configuredOrigins: "https://lab.example.com, http://localhost:3000" });
    expect(policy.isAllowedOrigin("https://lab.example.com")).toBe(true);
    expect(policy.isAllowedOrigin("http://localhost:3000")).toBe(true);
    expect(policy.isAllowedOrigin("https://rupayon123.github.io")).toBe(true);
    expect(policy.isAllowedOrigin("http://127.0.0.1:49152")).toBe(true);
  });

  it("rejects unsafe or ambiguous configured origins", () => {
    expect(() => createAgentOriginPolicy({ configuredOrigins: "http://example.com" })).toThrow("HTTPS origins");
    expect(() => createAgentOriginPolicy({ configuredOrigins: "https://example.com/app" })).toThrow("exact origins");
    expect(() => createAgentOriginPolicy({ configuredOrigins: "https://user@example.com" })).toThrow("exact origins");
    expect(() => createAgentOriginPolicy({ configuredOrigins: "not-an-origin" })).toThrow("Invalid");
  });

  it("has a visible default allowlist for the agent landing page and docs", () => {
    expect(allowedOriginList()).toContain("https://rupayon123.github.io");
    expect(allowedOriginList()).toContain("abl://app");
  });

  it("allows safe status-page links and rejects executable or credentialed links", () => {
    expect(validateAgentWebAppUrl("https://rupayon123.github.io/arduino-blocks-lab/")).toBe(
      "https://rupayon123.github.io/arduino-blocks-lab/"
    );
    expect(validateAgentWebAppUrl("http://localhost:5173/")).toBe("http://localhost:5173/");
    expect(() => validateAgentWebAppUrl("javascript:alert(1)")).toThrow("must use HTTPS");
    expect(() => validateAgentWebAppUrl("https://user:secret@example.com/")).toThrow("credentials");
  });
});
