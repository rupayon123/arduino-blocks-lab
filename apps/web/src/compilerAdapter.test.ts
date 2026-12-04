import { describe, expect, it, vi } from "vitest";
import {
  COMPILER_CONTRACT_VERSION,
  CompileFault,
  LocalAgentCompilerAdapter,
  compileFirmware,
  createCompileRequest,
  describeLocalAgentCompiler,
  sha256Text,
  validateCompileRequest,
  type CompileRequest,
  type CompilerAgentRpc,
  type CompilerAdapter,
  type FirmwareArtifact
} from "./compilerAdapter";

const blinkSource = `void setup() { pinMode(LED_BUILTIN, OUTPUT); }
void loop() { digitalWrite(LED_BUILTIN, HIGH); }`;

async function blinkRequest(overrides: Partial<CompileRequest> = {}): Promise<CompileRequest> {
  return {
    ...(await createCompileRequest({
      requestId: "compile-1",
      source: blinkSource,
      fqbn: "arduino:avr:uno",
      libraries: [],
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8"
    })),
    ...overrides
  };
}

function artifactFor(request: CompileRequest, overrides: Partial<FirmwareArtifact> = {}): FirmwareArtifact {
  return {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: request.requestId,
    format: "intel-hex",
    intelHex: ":020000000C945E\n:00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash: request.sourceHash,
      fqbn: request.fqbn,
      toolchainProfile: request.toolchainProfile,
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: Object.fromEntries(request.libraries.map((library) => [library.name, library.version]))
    },
    ...overrides
  };
}

function adapterReturning(artifact: FirmwareArtifact): CompilerAdapter {
  return {
    provider: { id: "test", kind: "local-agent", displayName: "Test compiler" },
    compile: vi.fn(async () => artifact)
  };
}

describe("compiler adapter contract", () => {
  it("creates deterministic SHA-256 source identities", async () => {
    expect(await sha256Text("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect((await blinkRequest()).sourceHash).toHaveLength(64);
  });

  it("accepts a provider-neutral artifact whose manifest matches the request", async () => {
    const request = await blinkRequest();
    const adapter = adapterReturning(artifactFor(request));

    await expect(compileFirmware(adapter, request)).resolves.toEqual(artifactFor(request));
    expect(adapter.compile).toHaveBeenCalledWith(request, {});
  });

  it("rejects unpinned libraries before invoking a provider", async () => {
    const request = await blinkRequest({ libraries: [{ name: "Servo", version: "latest" }] });
    const adapter = adapterReturning(artifactFor(request));

    await expect(compileFirmware(adapter, request)).rejects.toMatchObject({ code: "invalid-request" });
    expect(adapter.compile).not.toHaveBeenCalled();
  });

  it("rejects a source hash that was copied from different source", async () => {
    const request = await blinkRequest({ sourceHash: "0".repeat(64) });
    const adapter = adapterReturning(artifactFor(request));

    await expect(compileFirmware(adapter, request)).rejects.toMatchObject({ code: "invalid-request" });
    expect(adapter.compile).not.toHaveBeenCalled();
  });

  it("cancels before provider work begins", async () => {
    const request = await blinkRequest();
    const adapter = adapterReturning(artifactFor(request));
    const controller = new AbortController();
    controller.abort();

    await expect(compileFirmware(adapter, request, { signal: controller.signal })).rejects.toMatchObject({ code: "cancelled" });
    expect(adapter.compile).not.toHaveBeenCalled();
  });

  it("rejects stale or substituted firmware", async () => {
    const request = await blinkRequest();
    const adapter = adapterReturning(
      artifactFor(request, { manifest: { ...artifactFor(request).manifest, sourceHash: "0".repeat(64) } })
    );

    await expect(compileFirmware(adapter, request)).rejects.toMatchObject({ code: "artifact-invalid" });
  });

  it("rejects corrupt Intel HEX and host filesystem paths in diagnostics", async () => {
    const request = await blinkRequest();
    const corrupt = adapterReturning(artifactFor(request, { intelHex: ":020000000C945F\n:00000001FF\n" }));
    await expect(compileFirmware(corrupt, request)).rejects.toMatchObject({ code: "artifact-invalid" });

    const leaking = adapterReturning(
      artifactFor(request, {
        diagnostics: [{ severity: "error", message: "bad", location: { file: "/tmp/secret/Sketch.ino", line: 1 } }]
      })
    );
    await expect(compileFirmware(leaking, request)).rejects.toMatchObject({ code: "artifact-invalid" });

    const nonNormalized = adapterReturning(
      artifactFor(request, { intelHex: ":020000000C945E\r\n:00000001FF\r\n" })
    );
    await expect(compileFirmware(nonNormalized, request)).rejects.toMatchObject({ code: "artifact-invalid" });

    for (const intelHex of [
      ":01800000007F\n:00000001FF\n",
      ":027FFF00000080\n:00000001FF\n",
      ":020000020800F4\n:0100000000FF\n:00000001FF\n",
      ":020000040001F9\n:0100000000FF\n:00000001FF\n"
    ]) {
      const outsideUnoFlash = adapterReturning(artifactFor(request, { intelHex }));
      await expect(compileFirmware(outsideUnoFlash, request)).rejects.toMatchObject({ code: "artifact-invalid" });
    }
  });

  it("maps unknown provider failures to a structured retriable fault", async () => {
    const request = await blinkRequest();
    const adapter: CompilerAdapter = {
      provider: { id: "test", kind: "self-hosted-service", displayName: "Test compiler" },
      compile: async () => {
        throw new Error("socket closed");
      }
    };

    await expect(compileFirmware(adapter, request)).rejects.toEqual(
      expect.objectContaining<Partial<CompileFault>>({ code: "provider-error", retriable: true })
    );
  });

  it("rejects mismatched contract versions", async () => {
    const request = await blinkRequest({ contractVersion: "2.0.0" as typeof COMPILER_CONTRACT_VERSION });
    expect(() => validateCompileRequest(request)).toThrow("Unsupported compiler contract");
  });
});

describe("local-agent compiler adapter", () => {
  it("discovers the installed profile and exact library pins without host metadata", async () => {
    const rpc = vi.fn<CompilerAgentRpc>(async () => ({
      ok: true,
      data: {
        contractVersion: "1.0.0",
        targets: [
          {
            fqbn: "arduino:avr:uno",
            toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
            compiler: "avr-g++",
            compilerVersion: "7.3.0-atmel3.6.1-arduino7",
            libraries: [{ name: "Servo", version: "1.2.2" }]
          }
        ]
      }
    }));

    await expect(describeLocalAgentCompiler(rpc)).resolves.toMatchObject({
      targets: [{ fqbn: "arduino:avr:uno", libraries: [{ name: "Servo", version: "1.2.2" }] }]
    });
    expect(rpc).toHaveBeenCalledWith("compiler.describe", undefined, expect.objectContaining({ maxAttempts: 1 }));
  });

  it("sends the exact versioned request through agentRpc without retrying native compilation", async () => {
    const request = await blinkRequest();
    const artifact = artifactFor(request);
    const rpc = vi.fn<CompilerAgentRpc>(async () => ({ ok: true, method: "compiler.compile", data: artifact }));
    const adapter = new LocalAgentCompilerAdapter(rpc);
    const controller = new AbortController();
    const progress = vi.fn();

    await expect(adapter.compile(request, { signal: controller.signal, onProgress: progress })).resolves.toEqual(artifact);
    expect(rpc).toHaveBeenCalledWith(
      "compiler.compile",
      request,
      expect.objectContaining({ signal: controller.signal, maxAttempts: 1 })
    );
    expect(progress).toHaveBeenCalledWith({ phase: "queued", detail: "Waiting for the local Arduino compiler." });
    expect(progress).toHaveBeenLastCalledWith({ phase: "packaging", detail: "Validating compiled Intel HEX." });
  });

  it("validates source identity and returned artifact even when called directly", async () => {
    const request = await blinkRequest({ sourceHash: "0".repeat(64) });
    const rpc = vi.fn<CompilerAgentRpc>();
    const adapter = new LocalAgentCompilerAdapter(rpc);

    await expect(adapter.compile(request)).rejects.toMatchObject({ code: "invalid-request" });
    expect(rpc).not.toHaveBeenCalled();

    const validRequest = await blinkRequest();
    const malformedRpc = vi.fn<CompilerAgentRpc>(async () => ({ ok: true, data: { requestId: validRequest.requestId } }));
    await expect(new LocalAgentCompilerAdapter(malformedRpc).compile(validRequest)).rejects.toMatchObject({ code: "artifact-invalid" });
  });

  it("maps bounded agent failures and cancellation to public compile faults", async () => {
    const request = await blinkRequest();
    const unsupported = vi.fn<CompilerAgentRpc>(async () => ({
      ok: false,
      code: "UNSUPPORTED_LIBRARY",
      error: "A requested pinned library is not installed."
    }));
    await expect(new LocalAgentCompilerAdapter(unsupported).compile(request)).rejects.toMatchObject({
      code: "unsupported-library",
      retriable: false
    });

    const cancelled = vi.fn<CompilerAgentRpc>(async () => ({ ok: false, code: "REQUEST_CANCELLED", error: "Cancelled." }));
    await expect(new LocalAgentCompilerAdapter(cancelled).compile(request)).rejects.toMatchObject({ code: "cancelled" });
  });
});
