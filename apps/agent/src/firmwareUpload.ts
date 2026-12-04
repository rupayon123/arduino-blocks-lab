import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COMPILER_CONTRACT_VERSION,
  normalizeIntelHex,
  type LocalCompilerCapabilities
} from "./compilerBridge";
import type { NativeUnoUploader } from "./nativeUnoUploader";
import {
  firmwareUploadRequestSchema,
  NATIVE_UNO_COMPILER_VERSION,
  NATIVE_UNO_TOOLCHAIN_PROFILE,
  STOCK_TOOLCHAIN_PROFILE_PATTERN,
  type FirmwareUploadRequest
} from "./rpcProtocol";

export const FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS = 180_000;
export const FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
export const SUPPORTED_FIRMWARE_UPLOAD_FQBN = "arduino:avr:uno" as const;

export type { FirmwareUploadRequest };

export type FirmwareUploadReceipt = {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  requestId: string;
  uploaded: true;
  verified: true;
  artifactHash: string;
  manifestHash: string;
  sourceHash: string;
  fqbn: typeof SUPPORTED_FIRMWARE_UPLOAD_FQBN;
  port: string;
  toolchainProfile: string;
};

export type FirmwareUploadErrorCode =
  | "INVALID_REQUEST"
  | "UNSUPPORTED_TARGET"
  | "ARTIFACT_INVALID"
  | "TOOLCHAIN_MISMATCH"
  | "UPLOAD_UNAVAILABLE"
  | "UPLOAD_TIMEOUT"
  | "UPLOAD_OUTPUT_LIMIT"
  | "UPLOAD_FAILED"
  | "UPLOAD_WORKSPACE_ERROR"
  | "REQUEST_CANCELLED";

export class FirmwareUploadError extends Error {
  constructor(
    readonly code: FirmwareUploadErrorCode,
    message: string,
    readonly statusCode: number,
    readonly retriable = false,
    options: { cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "FirmwareUploadError";
  }
}

export type FirmwareUploadCliRunOptions = {
  timeout: number;
  maxBuffer: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
};

export type FirmwareUploadCliRunner = (
  executable: string,
  args: readonly string[],
  options: FirmwareUploadCliRunOptions
) => Promise<{ stdout: string; stderr: string }>;

export type FirmwareUploadCapabilitiesReader = (options?: {
  signal?: AbortSignal;
}) => Promise<LocalCompilerCapabilities>;

export type LocalFirmwareUploaderOptions = {
  cliPath: string;
  tempRoot?: string;
  run?: FirmwareUploadCliRunner;
  describeCapabilities: FirmwareUploadCapabilitiesReader;
  resolveNativeUploader?: () => Promise<NativeUnoUploader>;
  checkNativePort?: (port: string) => Promise<boolean>;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

function defaultCliRunner(executable: string, args: readonly string[], options: FirmwareUploadCliRunOptions) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    execFile(
      executable,
      [...args],
      {
        encoding: "utf8",
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        signal: options.signal,
        env: options.env,
        windowsHide: true,
        killSignal: "SIGTERM"
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      }
    );
  });
}

async function isNativeSerialDevice(port: string): Promise<boolean> {
  return lstat(port).then((info) => info.isCharacterDevice(), () => false);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function firmwareManifestHash(artifact: FirmwareUploadRequest["artifact"]) {
  const libraryVersions = Object.fromEntries(
    Object.entries(artifact.manifest.libraryVersions).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  );
  return sha256(
    JSON.stringify({
      sourceHash: artifact.manifest.sourceHash,
      fqbn: artifact.manifest.fqbn,
      toolchainProfile: artifact.manifest.toolchainProfile,
      compiler: artifact.manifest.compiler,
      compilerVersion: artifact.manifest.compilerVersion,
      core: artifact.manifest.core,
      coreVersion: artifact.manifest.coreVersion,
      libraryVersions
    })
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new FirmwareUploadError("REQUEST_CANCELLED", "Firmware upload was cancelled before the board was changed.", 408);
  }
}

export function validateFirmwareUploadRequest(input: unknown): FirmwareUploadRequest {
  const parsed = firmwareUploadRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new FirmwareUploadError("INVALID_REQUEST", "The exact firmware upload request is invalid.", 400);
  }
  const request = parsed.data;
  if (request.fqbn !== SUPPORTED_FIRMWARE_UPLOAD_FQBN || request.artifact.manifest.fqbn !== SUPPORTED_FIRMWARE_UPLOAD_FQBN) {
    throw new FirmwareUploadError("UNSUPPORTED_TARGET", "Exact firmware upload currently supports Arduino Uno only.", 422);
  }
  if (request.artifact.contractVersion !== request.contractVersion || request.artifact.format !== "intel-hex") {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware artifact contract metadata is invalid.", 400);
  }
  if (request.artifact.manifest.sourceHash !== request.sourceHash) {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware artifact source identity does not match the upload request.", 400);
  }
  if (
    request.artifact.manifest.fqbn !== request.fqbn ||
    request.artifact.manifest.toolchainProfile !== request.toolchainProfile
  ) {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware target metadata does not match the upload request.", 400);
  }

  const nativeUno = request.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE;
  if (nativeUno && !/^\/dev\/(?:cu|tty)\.[A-Za-z0-9_.-]+$/u.test(request.port)) {
    throw new FirmwareUploadError("INVALID_REQUEST", "Native Uno upload requires a local macOS serial device port.", 400);
  }
  const coreVersion = nativeUno ? "1.8.8" : STOCK_TOOLCHAIN_PROFILE_PATTERN.exec(request.toolchainProfile)?.[2];
  if (
    request.artifact.manifest.compiler !== "avr-g++" ||
    request.artifact.manifest.core !== "arduino:avr" ||
    request.artifact.manifest.coreVersion !== coreVersion ||
    (nativeUno && request.artifact.manifest.compilerVersion !== NATIVE_UNO_COMPILER_VERSION)
  ) {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware compiler or AVR core identity is inconsistent.", 400);
  }

  let normalizedHex: string;
  try {
    normalizedHex = normalizeIntelHex(request.artifact.intelHex);
  } catch (error) {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware Intel HEX failed validation.", 400, false, { cause: error });
  }
  if (normalizedHex !== request.artifact.intelHex || sha256(normalizedHex) !== request.artifactHash) {
    throw new FirmwareUploadError("ARTIFACT_INVALID", "Firmware artifact SHA-256 does not match the validated Intel HEX.", 400);
  }
  return request;
}

function mapUploadFailure(error: unknown, native: boolean, signal?: AbortSignal): never {
  const tool = native ? "Native AVRDUDE" : "Arduino CLI";
  if (signal?.aborted || (error instanceof Error && (error as Error & { code?: string }).code === "ABORT_ERR")) {
    throw new FirmwareUploadError(
      "REQUEST_CANCELLED",
      "Firmware upload was interrupted; check the board before trying again.",
      408,
      false,
      { cause: error }
    );
  }
  const processError = error as Error & { code?: string | number; killed?: boolean; signal?: string };
  if (processError?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    throw new FirmwareUploadError("UPLOAD_OUTPUT_LIMIT", `${tool} exceeded the bounded upload output limit.`, 502, false, {
      cause: error
    });
  }
  if (processError?.killed || (!native && processError?.signal)) {
    throw new FirmwareUploadError(
      "UPLOAD_TIMEOUT",
      `${tool} upload timed out; check the board before trying again.`,
      504,
      false,
      { cause: error }
    );
  }
  if (processError?.code === "ENOENT") {
    throw new FirmwareUploadError("UPLOAD_UNAVAILABLE", `${tool} is unavailable for firmware upload.`, 503, false, {
      cause: error
    });
  }
  throw new FirmwareUploadError(
    "UPLOAD_FAILED",
    `${tool} could not verify the exact firmware upload. Check the board and cable before trying again.`,
    502,
    false,
    { cause: error }
  );
}

export class LocalFirmwareUploader {
  private readonly cliPath: string;
  private readonly tempRoot: string;
  private readonly run: FirmwareUploadCliRunner;
  private readonly describeCapabilities: FirmwareUploadCapabilitiesReader;
  private readonly resolveNativeUploader?: () => Promise<NativeUnoUploader>;
  private readonly checkNativePort: (port: string) => Promise<boolean>;
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;

  constructor(options: LocalFirmwareUploaderOptions) {
    if (!options.cliPath || options.cliPath.length > 4096 || options.cliPath.includes("\0")) {
      throw new Error("Arduino CLI path is invalid.");
    }
    this.cliPath = options.cliPath;
    this.tempRoot = options.tempRoot ?? tmpdir();
    this.run = options.run ?? defaultCliRunner;
    this.describeCapabilities = options.describeCapabilities;
    this.resolveNativeUploader = options.resolveNativeUploader;
    this.checkNativePort = options.checkNativePort ?? isNativeSerialDevice;
    this.timeoutMs = options.timeoutMs ?? FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS;
    this.maxOutputBytes = options.maxOutputBytes ?? FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > FIRMWARE_UPLOAD_EXEC_TIMEOUT_MS) {
      throw new Error("Firmware upload timeout is outside the supported bound.");
    }
    if (
      !Number.isInteger(this.maxOutputBytes) ||
      this.maxOutputBytes < 1024 ||
      this.maxOutputBytes > FIRMWARE_UPLOAD_EXEC_MAX_BUFFER_BYTES
    ) {
      throw new Error("Firmware upload output limit is outside the supported bound.");
    }
  }

  async upload(input: FirmwareUploadRequest, options: { signal?: AbortSignal } = {}): Promise<FirmwareUploadReceipt> {
    const request = validateFirmwareUploadRequest(input);
    throwIfAborted(options.signal);

    let capabilities: LocalCompilerCapabilities;
    try {
      capabilities = await this.describeCapabilities({ signal: options.signal });
    } catch (error) {
      if (options.signal?.aborted) throwIfAborted(options.signal);
      throw new FirmwareUploadError(
        "UPLOAD_UNAVAILABLE",
        "The installed Arduino upload toolchain could not be verified.",
        503,
        false,
        { cause: error }
      );
    }
    const target = capabilities.targets.find((candidate) => candidate.fqbn === SUPPORTED_FIRMWARE_UPLOAD_FQBN);
    const exactLibrariesAvailable = Object.entries(request.artifact.manifest.libraryVersions).every(([name, version]) =>
      target?.libraries.some((candidate) => candidate.name.toLocaleLowerCase() === name.toLocaleLowerCase() && candidate.version === version)
    );
    if (
      capabilities.contractVersion !== COMPILER_CONTRACT_VERSION ||
      target?.toolchainProfile !== request.toolchainProfile ||
      target?.compiler !== request.artifact.manifest.compiler ||
      target?.compilerVersion !== request.artifact.manifest.compilerVersion ||
      !exactLibrariesAvailable
    ) {
      throw new FirmwareUploadError(
        "TOOLCHAIN_MISMATCH",
        "The installed Arduino CLI, AVR compiler/core, or pinned libraries no longer match this firmware artifact.",
        409
      );
    }
    throwIfAborted(options.signal);

    let nativeUploader: NativeUnoUploader | undefined;
    if (request.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE) {
      try {
        nativeUploader = await this.resolveNativeUploader?.();
        if (!nativeUploader) throw new Error("The native uploader is not configured.");
      } catch (error) {
        throwIfAborted(options.signal);
        throw new FirmwareUploadError(
          "UPLOAD_UNAVAILABLE",
          "The pinned native Uno uploader is unavailable. Check the helper's AVRDUDE pilot setup.",
          503,
          false,
          { cause: error }
        );
      }
      throwIfAborted(options.signal);
    }

    let requestRoot: string;
    try {
      requestRoot = await mkdtemp(join(this.tempRoot, "abl-firmware-upload-"));
    } catch (error) {
      throw new FirmwareUploadError("UPLOAD_WORKSPACE_ERROR", "The private firmware upload workspace could not be created.", 500, false, {
        cause: error
      });
    }
    const hexPath = join(requestRoot, "Firmware.ino.hex");
    let primaryError: unknown;
    try {
      await writeFile(hexPath, request.artifact.intelHex, { encoding: "utf8", mode: 0o600 });
      throwIfAborted(options.signal);
      if (nativeUploader) {
        if (hexPath.includes(":")) {
          throw new FirmwareUploadError("UPLOAD_WORKSPACE_ERROR", "The native upload workspace path cannot contain a colon.", 500);
        }
        if (!(await this.checkNativePort(request.port))) {
          throw new FirmwareUploadError(
            "UPLOAD_UNAVAILABLE",
            "The approved serial device is no longer present. Reconnect it and check the selected port.",
            503
          );
        }
        throwIfAborted(options.signal);
      }
      const processOptions = { timeout: this.timeoutMs, maxBuffer: this.maxOutputBytes, signal: options.signal };
      try {
        if (nativeUploader) {
          // Match the Uno core's serial bootloader recipe. AVRDUDE verifies writes by default.
          await this.run(
            nativeUploader.executable,
            [
              "-N", "-C", nativeUploader.config, "-p", "m328p", "-c", "arduino",
              "-P", request.port, "-b", "115200", "-D", "-U", `flash:w:${hexPath}:i`
            ],
            { ...processOptions, env: nativeUploader.env }
          );
        } else {
          await this.run(
            this.cliPath,
            ["upload", "-p", request.port, "--fqbn", SUPPORTED_FIRMWARE_UPLOAD_FQBN, "-i", hexPath, "--verify"],
            processOptions
          );
        }
      } catch (error) {
        mapUploadFailure(error, Boolean(nativeUploader), options.signal);
      }
      return {
        contractVersion: COMPILER_CONTRACT_VERSION,
        requestId: request.artifact.requestId,
        uploaded: true,
        verified: true,
        artifactHash: request.artifactHash,
        manifestHash: firmwareManifestHash(request.artifact),
        sourceHash: request.sourceHash,
        fqbn: SUPPORTED_FIRMWARE_UPLOAD_FQBN,
        port: request.port,
        toolchainProfile: request.toolchainProfile
      };
    } catch (error) {
      primaryError = error;
      if (error instanceof FirmwareUploadError) throw error;
      throw new FirmwareUploadError("UPLOAD_WORKSPACE_ERROR", "The private firmware upload workspace failed.", 500, false, {
        cause: error
      });
    } finally {
      try {
        await rm(requestRoot, { recursive: true, force: true });
      } catch (error) {
        if (!primaryError) {
          throw new FirmwareUploadError(
            "UPLOAD_WORKSPACE_ERROR",
            "Firmware upload finished, but the private workspace could not be removed. Do not retry automatically.",
            500,
            false,
            { cause: error }
          );
        }
      }
    }
  }
}
