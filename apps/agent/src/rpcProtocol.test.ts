import { describe, expect, it } from "vitest";
import {
  MAX_FIRMWARE_UPLOAD_HEX_BYTES,
  MAX_SERIAL_WRITE_BYTES,
  MAX_SKETCH_BYTES,
  RpcValidationError,
  confirmationDecisionSchema,
  parseRpcRequest
} from "./rpcProtocol";

const firmwareCompileParams = {
  contractVersion: "1.0.0",
  requestId: "compile-uno-blink-1",
  source: "void setup() {}\nvoid loop() {}\n",
  sourceHash: "a".repeat(64),
  fqbn: "arduino:avr:uno",
  libraries: [{ name: "Servo", version: "1.2.2" }],
  toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8"
};

const firmwareUploadParams = {
  contractVersion: "1.0.0",
  port: "/dev/cu.usbmodem101",
  artifactHash: "b".repeat(64),
  sourceHash: firmwareCompileParams.sourceHash,
  fqbn: firmwareCompileParams.fqbn,
  toolchainProfile: firmwareCompileParams.toolchainProfile,
  artifact: {
    contractVersion: "1.0.0",
    requestId: firmwareCompileParams.requestId,
    format: "intel-hex",
    intelHex: ":020000000C945E\n:00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash: firmwareCompileParams.sourceHash,
      fqbn: firmwareCompileParams.fqbn,
      toolchainProfile: firmwareCompileParams.toolchainProfile,
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: { Servo: "1.2.2" }
    }
  }
};

describe("strict agent RPC protocol", () => {
  it("accepts known methods with bounded, method-specific parameters", () => {
    expect(parseRpcRequest({ method: "boards.search", params: { query: "Arduino Uno" } })).toEqual({
      method: "boards.search",
      params: { query: "Arduino Uno" }
    });
    expect(
      parseRpcRequest({
        method: "sketch.upload",
        params: { code: "void setup() {}", fqbn: "arduino:avr:uno", port: "/dev/cu.usbmodem101" }
      })
    ).toMatchObject({ method: "sketch.upload" });
    expect(parseRpcRequest({ method: "compiler.compile", params: firmwareCompileParams })).toEqual({
      method: "compiler.compile",
      params: firmwareCompileParams
    });
    expect(parseRpcRequest({ method: "compiler.describe" })).toEqual({ method: "compiler.describe", params: {} });
    expect(parseRpcRequest({ method: "libraries.install", params: { libraries: ["Servo@1.3.0"] } })).toEqual({
      method: "libraries.install",
      params: { libraries: ["Servo@1.3.0"] }
    });
    expect(parseRpcRequest({ method: "firmware.upload", params: firmwareUploadParams })).toEqual({
      method: "firmware.upload",
      params: firmwareUploadParams
    });
  });

  it("rejects unknown methods and extra envelope or parameter keys", () => {
    expect(() => parseRpcRequest({ method: "shell.exec", params: { command: "rm -rf /" } })).toThrow(RpcValidationError);
    expect(() => parseRpcRequest({ method: "agent.status", extra: true })).toThrow("only a method");
    expect(() => parseRpcRequest({ method: "agent.status", params: { surprise: true } })).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "cores.install", params: { core: "arduino:avr", force: true } })).toThrow("Invalid parameters");
  });

  it("accepts an exact optional core version and rejects floating or malformed pins", () => {
    expect(parseRpcRequest({
      method: "cores.install",
      params: { core: "arduino:avr", version: "1.8.8" }
    })).toEqual({
      method: "cores.install",
      params: { core: "arduino:avr", version: "1.8.8" }
    });

    expect(() => parseRpcRequest({ method: "cores.install", params: { core: "arduino:avr", version: "latest" } }))
      .toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "cores.install", params: { core: "arduino:avr", version: "--help" } }))
      .toThrow("Invalid parameters");
  });

  it("rejects option injection, controls, and malformed CLI identifiers", () => {
    expect(() => parseRpcRequest({ method: "boards.search", params: { query: "--format json" } })).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "cores.install", params: { core: "--help" } })).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "serial.open", params: { port: "--config" } })).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({ method: "sketch.compile", params: { code: "", fqbn: "arduino avr uno\n--help" } })
    ).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "sketch.compile", params: { code: "void setup() {}\0", fqbn: "arduino:avr:uno" } })).toThrow(
      "Invalid parameters"
    );
  });

  it("enforces sketch, serial, list, and numeric size limits", () => {
    expect(() =>
      parseRpcRequest({ method: "sketch.compile", params: { code: "x".repeat(MAX_SKETCH_BYTES + 1), fqbn: "arduino:avr:uno" } })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({ method: "serial.write", params: { port: "COM3", data: "x".repeat(MAX_SERIAL_WRITE_BYTES + 1) } })
    ).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "serial.write", params: { port: "COM3", data: "🙂".repeat(2000) } })).toThrow(
      "Invalid parameters"
    );
    expect(() => parseRpcRequest({ method: "libraries.install", params: { libraries: Array(33).fill("Servo") } })).toThrow(
      "Invalid parameters"
    );
    expect(() => parseRpcRequest({ method: "serial.open", params: { port: "COM3", baudRate: 99 } })).toThrow("Invalid parameters");
  });

  it("requires exact Name@version specs for explicit library installation", () => {
    expect(() => parseRpcRequest({ method: "libraries.install", params: { libraries: ["Servo"] } })).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "libraries.install", params: { libraries: ["Servo@latest"] } })).toThrow("Invalid parameters");
    expect(() => parseRpcRequest({ method: "libraries.install", params: { libraries: ["Servo@1.3.0", "servo@1.3.0"] } })).toThrow(
      "Invalid parameters"
    );
  });

  it("strictly bounds the versioned compiler request and requires exact library pins", () => {
    expect(() =>
      parseRpcRequest({ method: "compiler.compile", params: { ...firmwareCompileParams, surprise: true } })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "compiler.compile",
        params: { ...firmwareCompileParams, libraries: [{ name: "Servo", version: "latest" }] }
      })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "compiler.compile",
        params: { ...firmwareCompileParams, source: "x".repeat(MAX_SKETCH_BYTES + 1) }
      })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "compiler.compile",
        params: { ...firmwareCompileParams, requestId: "../../host-path" }
      })
    ).toThrow("Invalid parameters");
  });

  it("strictly bounds exact firmware upload artifacts and rejects extra or malformed fields", () => {
    expect(() =>
      parseRpcRequest({ method: "firmware.upload", params: { ...firmwareUploadParams, surprise: true } })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "firmware.upload",
        params: { ...firmwareUploadParams, port: "--upload-field" }
      })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "firmware.upload",
        params: { ...firmwareUploadParams, artifactHash: "ABC" }
      })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "firmware.upload",
        params: {
          ...firmwareUploadParams,
          artifact: { ...firmwareUploadParams.artifact, intelHex: "x".repeat(MAX_FIRMWARE_UPLOAD_HEX_BYTES + 1) }
        }
      })
    ).toThrow("Invalid parameters");
    expect(() =>
      parseRpcRequest({
        method: "firmware.upload",
        params: {
          ...firmwareUploadParams,
          artifact: {
            ...firmwareUploadParams.artifact,
            manifest: { ...firmwareUploadParams.artifact.manifest, libraryVersions: { Servo: "latest" } }
          }
        }
      })
    ).toThrow("Invalid parameters");
  });

  it("requires the local-page review token for an upload confirmation decision", () => {
    expect(
      confirmationDecisionSchema.safeParse({ decision: "approve", reviewToken: "r".repeat(43) }).success
    ).toBe(true);
    expect(confirmationDecisionSchema.safeParse({ decision: "approve" }).success).toBe(false);
    expect(confirmationDecisionSchema.safeParse({ decision: "approve", reviewToken: "short", extra: true }).success).toBe(false);
  });
});
