import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CompilerRequestCoordinator } from "./compilerRequestCoordinator";
import type { FirmwareArtifact, FirmwareCompileRequest } from "./compilerBridge";

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function request(requestId = "compile-1", source = "void setup() {}\nvoid loop() {}\n"): FirmwareCompileRequest {
  return {
    contractVersion: "1.0.0",
    requestId,
    source,
    sourceHash: sha256(source),
    fqbn: "arduino:avr:uno",
    libraries: [],
    toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8"
  };
}

function artifact(input: FirmwareCompileRequest): FirmwareArtifact {
  return {
    contractVersion: "1.0.0",
    requestId: input.requestId,
    format: "intel-hex",
    intelHex: ":020000000C945E\n:00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash: input.sourceHash,
      fqbn: input.fqbn,
      toolchainProfile: input.toolchainProfile,
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: {}
    }
  };
}

describe("session-scoped compiler request idempotency", () => {
  it("joins an in-flight request and caches its result without a second native invocation", async () => {
    const coordinator = new CompilerRequestCoordinator();
    const input = request();
    let finish!: (value: FirmwareArtifact) => void;
    const nativeCompile = vi.fn(
      () => new Promise<FirmwareArtifact>((resolve) => {
        finish = resolve;
      })
    );

    const first = coordinator.execute("session-a", input, {}, nativeCompile);
    const duplicate = coordinator.execute("session-a", input, {}, nativeCompile);
    await vi.waitFor(() => expect(nativeCompile).toHaveBeenCalledTimes(1));
    finish(artifact(input));

    await expect(Promise.all([first, duplicate])).resolves.toEqual([artifact(input), artifact(input)]);
    await expect(coordinator.execute("session-a", input, {}, nativeCompile)).resolves.toEqual(artifact(input));
    expect(nativeCompile).toHaveBeenCalledTimes(1);
  });

  it("rejects reuse of one session request ID for a different compile fingerprint", async () => {
    const coordinator = new CompilerRequestCoordinator();
    const original = request();
    const changed = request(original.requestId, "void setup() { pinMode(13, OUTPUT); }\nvoid loop() {}\n");
    let finish!: (value: FirmwareArtifact) => void;
    const nativeCompile = vi.fn(
      () => new Promise<FirmwareArtifact>((resolve) => {
        finish = resolve;
      })
    );

    const first = coordinator.execute("session-a", original, {}, nativeCompile);
    await vi.waitFor(() => expect(nativeCompile).toHaveBeenCalledTimes(1));
    await expect(coordinator.execute("session-a", changed, {}, nativeCompile)).rejects.toMatchObject({
      code: "INVALID_REQUEST",
      statusCode: 409
    });
    finish(artifact(original));
    await first;
    expect(nativeCompile).toHaveBeenCalledTimes(1);
  });

  it("keeps identical request IDs isolated between sessions", async () => {
    const coordinator = new CompilerRequestCoordinator();
    const input = request();
    const nativeCompile = vi.fn(async () => artifact(input));

    await Promise.all([
      coordinator.execute("session-a", input, {}, nativeCompile),
      coordinator.execute("session-b", input, {}, nativeCompile)
    ]);
    expect(nativeCompile).toHaveBeenCalledTimes(2);
  });

  it("bounds completed entries and expires cached artifacts", async () => {
    let now = 1_000;
    const coordinator = new CompilerRequestCoordinator({ maxEntries: 2, ttlMs: 50, clock: () => now });
    const nativeCompile = vi.fn(async (_signal: AbortSignal, input: FirmwareCompileRequest) => artifact(input));
    const execute = (input: FirmwareCompileRequest) =>
      coordinator.execute("session-a", input, {}, (signal) => nativeCompile(signal, input));

    await execute(request("compile-1"));
    now += 1;
    await execute(request("compile-2"));
    now += 1;
    await execute(request("compile-3"));
    await execute(request("compile-1"));
    expect(nativeCompile).toHaveBeenCalledTimes(4);

    now += 100;
    await execute(request("compile-1"));
    expect(nativeCompile).toHaveBeenCalledTimes(5);
  });

  it("lets one caller cancel without aborting an identical request still being awaited", async () => {
    const coordinator = new CompilerRequestCoordinator();
    const input = request();
    const firstController = new AbortController();
    let sharedSignal: AbortSignal | undefined;
    let finish!: (value: FirmwareArtifact) => void;
    const nativeCompile = vi.fn(
      (signal: AbortSignal) => new Promise<FirmwareArtifact>((resolve) => {
        sharedSignal = signal;
        finish = resolve;
      })
    );

    const first = coordinator.execute("session-a", input, { signal: firstController.signal }, nativeCompile);
    const second = coordinator.execute("session-a", input, {}, nativeCompile);
    await vi.waitFor(() => expect(nativeCompile).toHaveBeenCalledTimes(1));
    firstController.abort();
    await expect(first).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
    expect(sharedSignal?.aborted).toBe(false);
    finish(artifact(input));
    await expect(second).resolves.toEqual(artifact(input));
  });

  it("aborts the one shared native compile only after every joined waiter cancels", async () => {
    const coordinator = new CompilerRequestCoordinator();
    const input = request();
    const firstController = new AbortController();
    const secondController = new AbortController();
    let sharedSignal: AbortSignal | undefined;
    const nativeCompile = vi.fn(
      (signal: AbortSignal) =>
        new Promise<FirmwareArtifact>((_resolve, reject) => {
          sharedSignal = signal;
          signal.addEventListener("abort", () => reject(new Error("shared compile aborted")), { once: true });
        })
    );

    const first = coordinator.execute("session-a", input, { signal: firstController.signal }, nativeCompile);
    const second = coordinator.execute("session-a", input, { signal: secondController.signal }, nativeCompile);
    await vi.waitFor(() => expect(nativeCompile).toHaveBeenCalledTimes(1));

    firstController.abort();
    await expect(first).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
    expect(sharedSignal?.aborted).toBe(false);

    secondController.abort();
    await expect(second).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
    expect(sharedSignal?.aborted).toBe(true);
    expect(nativeCompile).toHaveBeenCalledTimes(1);
  });
});
