import { describe, expect, it, vi } from "vitest";
import {
  LocalAgentFirmwareUploader,
  UploadFault,
  type FirmwareUploadAgentRpc,
  type FirmwareUploadReceipt
} from "./firmwareUploadAdapter";
import { createCompileRequest, sha256Text, type FirmwareArtifact } from "./compilerAdapter";

const source = "void setup() {}\nvoid loop() {}\n";
const intelHex = ":020000000C945E\n:00000001FF\n";

async function fixture() {
  const request = await createCompileRequest({
    requestId: "compile-uno-blink-1",
    source,
    fqbn: "arduino:avr:uno",
    libraries: [{ name: "Servo", version: "1.3.0" }],
    toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8"
  });
  const artifact: FirmwareArtifact = {
    contractVersion: "1.0.0",
    requestId: request.requestId,
    format: "intel-hex",
    intelHex,
    diagnostics: [],
    manifest: {
      sourceHash: request.sourceHash,
      fqbn: request.fqbn,
      toolchainProfile: request.toolchainProfile,
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: { Servo: "1.3.0" }
    }
  };
  const artifactHash = await sha256Text(intelHex);
  const receipt: FirmwareUploadReceipt = {
    contractVersion: "1.0.0",
    requestId: request.requestId,
    uploaded: true,
    verified: true,
    artifactHash,
    manifestHash: await sha256Text(
      JSON.stringify({
        sourceHash: artifact.manifest.sourceHash,
        fqbn: artifact.manifest.fqbn,
        toolchainProfile: artifact.manifest.toolchainProfile,
        compiler: artifact.manifest.compiler,
        compilerVersion: artifact.manifest.compilerVersion,
        core: artifact.manifest.core,
        coreVersion: artifact.manifest.coreVersion,
        libraryVersions: { Servo: "1.3.0" }
      })
    ),
    sourceHash: request.sourceHash,
    fqbn: "arduino:avr:uno",
    port: "/dev/cu.usbmodem101",
    toolchainProfile: request.toolchainProfile
  };
  return { request, artifact, artifactHash, receipt };
}

describe("exact firmware upload web adapter", () => {
  it("validates source and artifact identities, sends no source bytes, and disables RPC retry", async () => {
    const { request, artifact, artifactHash, receipt } = await fixture();
    const rpc = vi.fn<FirmwareUploadAgentRpc>(async () => ({ ok: true, method: "firmware.upload", data: receipt }));
    const uploader = new LocalAgentFirmwareUploader(rpc);
    const controller = new AbortController();

    await expect(
      uploader.upload({ source, artifact, artifactHash, port: receipt.port }, { signal: controller.signal })
    ).resolves.toEqual(receipt);

    expect(rpc).toHaveBeenCalledWith(
      "firmware.upload",
      {
        contractVersion: "1.0.0",
        port: receipt.port,
        artifactHash,
        sourceHash: request.sourceHash,
        fqbn: request.fqbn,
        toolchainProfile: request.toolchainProfile,
        artifact
      },
      expect.objectContaining({ maxAttempts: 1, signal: controller.signal })
    );
    expect(JSON.stringify(rpc.mock.calls[0]?.[1])).not.toContain(source);
  });

  it("rejects stale source, substituted hash, and non-Uno artifacts before RPC", async () => {
    const { artifact, artifactHash } = await fixture();
    const rpc = vi.fn<FirmwareUploadAgentRpc>();
    const uploader = new LocalAgentFirmwareUploader(rpc);
    await expect(uploader.upload({ source: `${source}// changed`, artifact, artifactHash, port: "COM3" })).rejects.toMatchObject({
      code: "artifact-invalid"
    });
    await expect(uploader.upload({ source, artifact, artifactHash: "0".repeat(64), port: "COM3" })).rejects.toMatchObject({
      code: "artifact-invalid"
    });
    const nonUno: FirmwareArtifact = { ...artifact, manifest: { ...artifact.manifest, fqbn: "arduino:avr:nano" } };
    await expect(uploader.upload({ source, artifact: nonUno, artifactHash, port: "COM3" })).rejects.toBeInstanceOf(UploadFault);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("surfaces confirmation without retry and rejects a substituted receipt", async () => {
    const { artifact, artifactHash, receipt } = await fixture();
    const confirmationRpc = vi.fn<FirmwareUploadAgentRpc>(async () => ({
      ok: false,
      method: "firmware.upload",
      code: "CONFIRMATION_REQUIRED",
      error: "Approve this upload.",
      confirmationUrl: "http://127.0.0.1:47631/confirm/abcdefghijklmnopqrstuvwx",
      expiresAt: 1234
    }));
    const uploader = new LocalAgentFirmwareUploader(confirmationRpc);
    await expect(uploader.upload({ source, artifact, artifactHash, port: receipt.port })).rejects.toMatchObject({
      code: "confirmation-required",
      confirmationUrl: "http://127.0.0.1:47631/confirm/abcdefghijklmnopqrstuvwx",
      expiresAt: 1234,
      retriable: false
    });
    expect(confirmationRpc).toHaveBeenCalledTimes(1);
    expect(confirmationRpc.mock.calls[0]?.[2]).toMatchObject({ maxAttempts: 1 });

    const substitutedRpc = vi.fn<FirmwareUploadAgentRpc>(async () => ({
      ok: true,
      data: { ...receipt, artifactHash: "0".repeat(64) }
    }));
    await expect(
      new LocalAgentFirmwareUploader(substitutedRpc).upload({ source, artifact, artifactHash, port: receipt.port })
    ).rejects.toMatchObject({ code: "receipt-invalid" });
  });
});
