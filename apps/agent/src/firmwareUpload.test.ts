import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES,
  FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS,
  FirmwareUploadError,
  LocalFirmwareUploader,
  firmwareManifestHash,
  type FirmwareUploadRequest
} from "./firmwareUpload";

const validHex = ":020000000C945E\n:00000001FF\n";
const cleanupRoots: string[] = [];

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function request(overrides: Partial<FirmwareUploadRequest> = {}): FirmwareUploadRequest {
  const sourceHash = "a".repeat(64);
  const artifactHash = sha256(validHex);
  return {
    contractVersion: "1.0.0",
    port: "/dev/cu.usbmodem101",
    artifactHash,
    sourceHash,
    fqbn: "arduino:avr:uno",
    toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
    artifact: {
      contractVersion: "1.0.0",
      requestId: "compile-uno-blink-1",
      format: "intel-hex",
      intelHex: validHex,
      diagnostics: [],
      manifest: {
        sourceHash,
        fqbn: "arduino:avr:uno",
        toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
        compiler: "avr-g++",
        compilerVersion: "7.3.0-atmel3.6.1-arduino7",
        core: "arduino:avr",
        coreVersion: "1.8.8",
        libraryVersions: { Servo: "1.3.0" }
      }
    },
    ...overrides
  };
}

function capabilities(
  profile = "arduino-cli-1.5.1/arduino-avr-1.8.8",
  compilerVersion = "7.3.0-atmel3.6.1-arduino7"
) {
  return {
    contractVersion: "1.0.0" as const,
    targets: [
      {
        fqbn: "arduino:avr:uno" as const,
        toolchainProfile: profile,
        compiler: "avr-g++",
        compilerVersion,
        libraries: [{ name: "Servo", version: "1.3.0" }]
      }
    ]
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("exact firmware artifact uploader", () => {
  it("writes the validated HEX privately, invokes one exact upload command, cleans up, and returns a path-free receipt", async () => {
    const root = await mkdtemp(join(tmpdir(), "abl-firmware-upload-test-"));
    cleanupRoots.push(root);
    let uploadedPath = "";
    const run = vi.fn(async (_file: string, args: readonly string[], options: { timeout: number; maxBuffer: number }) => {
      expect(options).toMatchObject({
        timeout: FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS,
        maxBuffer: FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES
      });
      uploadedPath = args[args.indexOf("-i") + 1] ?? "";
      expect(await readFile(uploadedPath, "utf8")).toBe(validHex);
      return { stdout: "Upload verified.", stderr: "" };
    });
    const describeCapabilities = vi.fn(async () => capabilities());
    const uploader = new LocalFirmwareUploader({ cliPath: "arduino-cli", tempRoot: root, run, describeCapabilities });
    const input = request();

    const receipt = await uploader.upload(input);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(
      "arduino-cli",
      ["upload", "-p", input.port, "--fqbn", "arduino:avr:uno", "-i", uploadedPath, "--verify"],
      expect.objectContaining({ timeout: FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS, maxBuffer: FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES })
    );
    expect(describeCapabilities).toHaveBeenCalledTimes(1);
    expect(receipt).toEqual({
      contractVersion: "1.0.0",
      requestId: input.artifact.requestId,
      uploaded: true,
      verified: true,
      artifactHash: input.artifactHash,
      manifestHash: firmwareManifestHash(input.artifact),
      sourceHash: input.sourceHash,
      fqbn: "arduino:avr:uno",
      port: input.port,
      toolchainProfile: input.toolchainProfile
    });
    expect(JSON.stringify(receipt)).not.toContain(root);
    await expect(access(uploadedPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects substituted hashes, sources, manifests, targets, or corrupt HEX before native upload", async () => {
    const run = vi.fn();
    const describeCapabilities = vi.fn(async () => capabilities());
    const uploader = new LocalFirmwareUploader({ cliPath: "arduino-cli", run, describeCapabilities });
    const valid = request();
    const invalidInputs: FirmwareUploadRequest[] = [
      request({ artifactHash: "0".repeat(64) }),
      request({ sourceHash: "b".repeat(64) }),
      request({ fqbn: "arduino:avr:nano" }),
      request({ toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.7" }),
      request({ artifact: { ...valid.artifact, intelHex: ":020000000C945F\n:00000001FF\n" } }),
      request({
        artifact: {
          ...valid.artifact,
          manifest: { ...valid.artifact.manifest, coreVersion: "1.8.7" }
        }
      })
    ];

    for (const input of invalidInputs) {
      await expect(uploader.upload(input)).rejects.toBeInstanceOf(FirmwareUploadError);
    }
    expect(run).not.toHaveBeenCalled();
    expect(describeCapabilities).not.toHaveBeenCalled();
  });

  it("canonically binds compiler and every pinned library version into the manifest hash", () => {
    const input = request();
    const baseHash = firmwareManifestHash(input.artifact);
    expect(
      firmwareManifestHash({
        ...input.artifact,
        manifest: { ...input.artifact.manifest, compilerVersion: "99.99.99" }
      })
    ).not.toBe(baseHash);
    expect(
      firmwareManifestHash({
        ...input.artifact,
        manifest: { ...input.artifact.manifest, libraryVersions: { Servo: "1.3.1" } }
      })
    ).not.toBe(baseHash);
  });

  it("refuses a changed installed toolchain or missing exact library without invoking upload", async () => {
    const run = vi.fn();
    const mismatchedProfile = new LocalFirmwareUploader({
      cliPath: "arduino-cli",
      run,
      describeCapabilities: async () => capabilities("arduino-cli-1.5.1/arduino-avr-1.8.7")
    });
    await expect(mismatchedProfile.upload(request())).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });

    const missingLibrary = new LocalFirmwareUploader({
      cliPath: "arduino-cli",
      run,
      describeCapabilities: async () => ({ ...capabilities(), targets: [{ ...capabilities().targets[0]!, libraries: [] }] })
    });
    await expect(missingLibrary.upload(request())).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });

    const changedCompiler = new LocalFirmwareUploader({
      cliPath: "arduino-cli",
      run,
      describeCapabilities: async () => capabilities(undefined, "99.99.99")
    });
    await expect(changedCompiler.upload(request())).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });
    expect(run).not.toHaveBeenCalled();
  });

  it("bounds the native process, classifies termination, cleans up, and never retries upload", async () => {
    const killed = Object.assign(new Error("terminated with /private/secret/path"), { killed: true, signal: "SIGTERM" });
    const run = vi.fn(async () => {
      throw killed;
    });
    const uploader = new LocalFirmwareUploader({
      cliPath: "arduino-cli",
      run,
      describeCapabilities: async () => capabilities()
    });

    await expect(uploader.upload(request())).rejects.toEqual(
      expect.objectContaining<Partial<FirmwareUploadError>>({ code: "UPLOAD_TIMEOUT", retriable: false })
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("returns a verified receipt when cancellation races after a successful native upload", async () => {
    const controller = new AbortController();
    const uploader = new LocalFirmwareUploader({
      cliPath: "arduino-cli",
      describeCapabilities: async () => capabilities(),
      run: async () => {
        controller.abort();
        return { stdout: "Upload verified.", stderr: "" };
      }
    });

    await expect(uploader.upload(request(), { signal: controller.signal })).resolves.toMatchObject({
      uploaded: true,
      verified: true
    });
  });
});
