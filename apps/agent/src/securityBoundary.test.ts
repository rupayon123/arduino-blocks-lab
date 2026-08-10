import { describe, expect, it } from "vitest";
import {
  AgentSessionStore,
  FixedWindowRateLimiter,
  UploadConfirmationStore,
  firmwareUploadActionDigest,
  sessionTokenFromHeader,
  sessionTokenFromWebSocketProtocols,
  uploadActionDigest
} from "./securityBoundary";

function deterministicRandom() {
  let value = 1;
  return (size: number) => Buffer.alloc(size, value++);
}

describe("ephemeral agent sessions", () => {
  it("issues random-looking, origin-scoped, expiring tokens", () => {
    let now = 1000;
    const sessions = new AgentSessionStore(() => now, deterministicRandom(), 5000);
    const issued = sessions.issue("https://rupayon123.github.io", "web");

    expect(issued.token).toHaveLength(43);
    expect(sessions.authenticate(issued.token, "https://rupayon123.github.io")?.client).toBe("web");
    expect(sessions.authenticate(issued.token, "https://evil.example")).toBeUndefined();

    now += 5001;
    expect(sessions.authenticate(issued.token, "https://rupayon123.github.io")).toBeUndefined();
  });

  it("rejects malformed headers and extracts the WebSocket session protocol", () => {
    const token = Buffer.alloc(32, 7).toString("base64url");
    expect(sessionTokenFromHeader(token)).toBe(token);
    expect(sessionTokenFromHeader("../../secret")).toBeUndefined();
    expect(sessionTokenFromWebSocketProtocols(`abl-v1, abl-session.${token}`)).toBe(token);
    expect(sessionTokenFromWebSocketProtocols("abl-v1")).toBeUndefined();
  });
});

describe("one-time upload confirmation", () => {
  it("binds approval to the exact session, board, port, name, and code", () => {
    const confirmations = new UploadConfirmationStore(() => 1000, deterministicRandom());
    const action = uploadActionDigest({ sessionId: "session-a", port: "COM3", fqbn: "arduino:avr:uno", sketchName: "Blink", code: "A" });
    const summary = { method: "sketch.upload" as const, sketchName: "Blink", board: "arduino:avr:uno", port: "COM3" };

    const first = confirmations.check("session-a", action, summary);
    expect(first.authorized).toBe(false);
    if (first.authorized) throw new Error("Expected a pending confirmation.");
    expect(confirmations.decide(first.confirmation.id, "approve", first.confirmation.reviewToken)?.denied).toBe(false);
    expect(confirmations.check("session-a", action, summary)).toEqual({ authorized: true });
    expect(confirmations.check("session-a", action, summary).authorized).toBe(false);

    const changedCode = uploadActionDigest({
      sessionId: "session-a",
      port: "COM3",
      fqbn: "arduino:avr:uno",
      sketchName: "Blink",
      code: "B"
    });
    expect(changedCode).not.toBe(action);
    expect(
      uploadActionDigest({
        sessionId: "session-a",
        port: "COM3",
        fqbn: "arduino:avr:uno",
        sketchName: "Blink",
        code: "A",
        libraries: ["Servo"]
      })
    ).not.toBe(action);
  });

  it("expires approvals and supports an explicit denial", () => {
    let now = 1000;
    const confirmations = new UploadConfirmationStore(() => now, deterministicRandom(), 5000);
    const summary = { method: "sketch.upload" as const, sketchName: "Blink", board: "arduino:avr:uno", port: "COM3" };
    const first = confirmations.check("session-a", "digest-a", summary);
    if (first.authorized) throw new Error("Expected a pending confirmation.");
    expect(confirmations.decide(first.confirmation.id, "deny", first.confirmation.reviewToken)?.denied).toBe(true);
    expect(confirmations.get(first.confirmation.id)).toBeUndefined();

    const second = confirmations.check("session-a", "digest-a", summary);
    if (second.authorized) throw new Error("Expected a pending confirmation.");
    confirmations.decide(second.confirmation.id, "approve", second.confirmation.reviewToken);
    now += 5001;
    expect(confirmations.check("session-a", "digest-a", summary).authorized).toBe(false);
  });

  it("binds exact-artifact approval to its firmware hash, source, profile, board, port, and session", () => {
    const base = {
      sessionId: "session-a",
      port: "/dev/cu.usbmodem101",
      fqbn: "arduino:avr:uno",
      requestId: "compile-uno-blink-1",
      artifactHash: "a".repeat(64),
      sourceHash: "b".repeat(64),
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8"
    };
    const manifestHash = "e".repeat(64);
    const digest = firmwareUploadActionDigest({ ...base, manifestHash });

    for (const changed of [
      { artifactHash: "c".repeat(64) },
      { sourceHash: "d".repeat(64) },
      { toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.7" },
      { fqbn: "arduino:avr:nano" },
      { port: "COM4" },
      { sessionId: "session-b" }
    ]) {
      expect(firmwareUploadActionDigest({ ...base, manifestHash, ...changed })).not.toBe(digest);
    }
    expect(firmwareUploadActionDigest({ ...base, manifestHash: "f".repeat(64) })).not.toBe(digest);

    const confirmations = new UploadConfirmationStore(() => 1000, deterministicRandom());
    const summary = {
      method: "firmware.upload" as const,
      sketchName: base.requestId,
      board: base.fqbn,
      port: base.port,
      artifactHash: base.artifactHash
    };
    const first = confirmations.check(base.sessionId, digest, summary);
    if (first.authorized) throw new Error("Expected a pending confirmation.");
    expect(confirmations.decide(first.confirmation.id, "approve", "x".repeat(43))).toBeUndefined();
    expect(confirmations.get(first.confirmation.id)?.state).toBe("pending");
    confirmations.decide(first.confirmation.id, "approve", first.confirmation.reviewToken);
    expect(confirmations.check(base.sessionId, digest, summary)).toEqual({ authorized: true });
    expect(confirmations.check(base.sessionId, digest, summary).authorized).toBe(false);
  });
});

describe("fixed-window rate limiter", () => {
  it("blocks bursts with a clear retry time and resets after the window", () => {
    const limiter = new FixedWindowRateLimiter(2, 1000);
    expect(limiter.check("origin", 0).allowed).toBe(true);
    expect(limiter.check("origin", 1).allowed).toBe(true);
    expect(limiter.check("origin", 2)).toMatchObject({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.check("origin", 1000).allowed).toBe(true);
  });
});
