import { AGENT_URL, agentRpc, type AgentResponse, type AgentRpcOptions } from "./agentClient";
import {
  COMPILER_CONTRACT_VERSION,
  NATIVE_UNO_TOOLCHAIN_PROFILE,
  sha256Text,
  validateCompileRequest,
  validateFirmwareArtifact,
  type CompileRequest,
  type FirmwareArtifact
} from "./compilerAdapter";

export const LOCAL_AGENT_FIRMWARE_UPLOAD_RPC_METHOD = "firmware.upload" as const;
export const LOCAL_AGENT_FIRMWARE_UPLOAD_TIMEOUT_MS = 195_000;

export type FirmwareUploadInput = {
  source: string;
  artifact: FirmwareArtifact;
  artifactHash: string;
  port: string;
};

export type FirmwareUploadReceipt = {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  requestId: string;
  uploaded: true;
  verified: true;
  artifactHash: string;
  manifestHash: string;
  sourceHash: string;
  fqbn: "arduino:avr:uno";
  port: string;
  toolchainProfile: string;
};

export type FirmwareUploadOptions = {
  signal?: AbortSignal;
};

export type FirmwareUploadAgentRpc = (
  method: string,
  params?: Record<string, unknown>,
  options?: AgentRpcOptions
) => Promise<AgentResponse<unknown>>;

export type UploadFaultCode =
  | "cancelled"
  | "confirmation-required"
  | "offline"
  | "invalid-request"
  | "artifact-invalid"
  | "unsupported-target"
  | "toolchain-mismatch"
  | "upload-failed"
  | "timeout"
  | "receipt-invalid"
  | "provider-error";

export class UploadFault extends Error {
  constructor(
    readonly code: UploadFaultCode,
    message: string,
    readonly options: {
      retriable?: boolean;
      confirmationUrl?: string;
      expiresAt?: number;
      cause?: unknown;
    } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "UploadFault";
  }

  get retriable() {
    return this.options.retriable ?? false;
  }

  get confirmationUrl() {
    return this.options.confirmationUrl;
  }

  get expiresAt() {
    return this.options.expiresAt;
  }
}

const SHA_256_PATTERN = /^[a-f0-9]{64}$/u;
const SAFE_PORT_PATTERN = /^[^\s\-\u0000-\u001f\u007f][^\u0000-\u001f\u007f]{0,255}$/u;
const CONFIRMATION_PATH_PATTERN = /^\/confirm\/[A-Za-z0-9_-]{24}$/u;
const RECEIPT_KEYS = [
  "artifactHash",
  "contractVersion",
  "fqbn",
  "manifestHash",
  "port",
  "requestId",
  "sourceHash",
  "toolchainProfile",
  "uploaded",
  "verified"
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new UploadFault("cancelled", "Firmware upload was cancelled before it started.");
}

function safeConfirmationUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (
      url.origin !== AGENT_URL ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !CONFIRMATION_PATH_PATTERN.test(url.pathname)
    ) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

async function validateInput(input: FirmwareUploadInput): Promise<{ request: CompileRequest; manifestHash: string }> {
  if (!SAFE_PORT_PATTERN.test(input.port) || input.port.trim() !== input.port) {
    throw new UploadFault("invalid-request", "Choose one bounded Arduino USB port before uploading.");
  }
  if (!SHA_256_PATTERN.test(input.artifactHash)) {
    throw new UploadFault("artifact-invalid", "Firmware SHA-256 must be a lowercase digest.");
  }
  if (input.artifact.manifest.fqbn !== "arduino:avr:uno") {
    throw new UploadFault("unsupported-target", "Exact firmware upload currently supports Arduino Uno only.");
  }

  const libraries = Object.entries(input.artifact.manifest.libraryVersions).map(([name, version]) => ({ name, version }));
  const compileRequest: CompileRequest = {
    contractVersion: input.artifact.contractVersion,
    requestId: input.artifact.requestId,
    source: input.source,
    sourceHash: input.artifact.manifest.sourceHash,
    fqbn: input.artifact.manifest.fqbn,
    libraries,
    toolchainProfile: input.artifact.manifest.toolchainProfile
  };
  try {
    validateCompileRequest(compileRequest);
  } catch (error) {
    throw new UploadFault("artifact-invalid", "The firmware artifact no longer matches a valid compile request.", { cause: error });
  }
  if ((await sha256Text(input.source)) !== compileRequest.sourceHash) {
    throw new UploadFault("artifact-invalid", "The generated Arduino source changed after this firmware was compiled.");
  }
  try {
    validateFirmwareArtifact(compileRequest, input.artifact);
  } catch (error) {
    throw new UploadFault("artifact-invalid", "The firmware artifact failed validation before upload.", { cause: error });
  }
  if ((await sha256Text(input.artifact.intelHex)) !== input.artifactHash) {
    throw new UploadFault("artifact-invalid", "The firmware SHA-256 does not match the exact simulated Intel HEX.");
  }

  const profileCoreVersion = compileRequest.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE
    ? "1.8.8"
    : /\/arduino-avr-([^/]+)$/u.exec(compileRequest.toolchainProfile)?.[1];
  if (
    input.artifact.manifest.compiler !== "avr-g++" ||
    input.artifact.manifest.core !== "arduino:avr" ||
    input.artifact.manifest.coreVersion !== profileCoreVersion
  ) {
    throw new UploadFault("artifact-invalid", "The firmware compiler and AVR core identities are inconsistent.");
  }
  return { request: compileRequest, manifestHash: await firmwareManifestHash(input.artifact) };
}

export async function firmwareManifestHash(artifact: FirmwareArtifact) {
  const libraryVersions = Object.fromEntries(
    Object.entries(artifact.manifest.libraryVersions).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  );
  return sha256Text(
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

function validateReceipt(
  input: FirmwareUploadInput,
  request: CompileRequest,
  manifestHash: string,
  value: unknown
): FirmwareUploadReceipt {
  if (!isRecord(value) || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(RECEIPT_KEYS)) {
    throw new UploadFault("receipt-invalid", "The local agent returned an invalid firmware upload receipt.");
  }
  if (
    value.contractVersion !== COMPILER_CONTRACT_VERSION ||
    value.requestId !== input.artifact.requestId ||
    value.uploaded !== true ||
    value.verified !== true ||
    value.artifactHash !== input.artifactHash ||
    value.manifestHash !== manifestHash ||
    value.sourceHash !== request.sourceHash ||
    value.fqbn !== "arduino:avr:uno" ||
    value.port !== input.port ||
    value.toolchainProfile !== request.toolchainProfile
  ) {
    throw new UploadFault("receipt-invalid", "The local agent receipt does not identify the requested firmware, board, and port.");
  }
  return value as FirmwareUploadReceipt;
}

function faultFromAgentResponse(response: AgentResponse<unknown>): UploadFault {
  const message = response.error?.trim() || "The local Arduino agent did not upload firmware.";
  if (response.code === "CONFIRMATION_REQUIRED") {
    const confirmationUrl = safeConfirmationUrl(response.confirmationUrl);
    if (!confirmationUrl || typeof response.expiresAt !== "number" || !Number.isFinite(response.expiresAt)) {
      return new UploadFault("provider-error", "The local agent returned an invalid upload confirmation challenge.");
    }
    return new UploadFault("confirmation-required", message, {
      confirmationUrl,
      expiresAt: response.expiresAt,
      retriable: false
    });
  }
  switch (response.code) {
    case "REQUEST_CANCELLED":
      return new UploadFault("cancelled", message);
    case "UNSUPPORTED_TARGET":
      return new UploadFault("unsupported-target", message);
    case "INVALID_REQUEST":
      return new UploadFault("invalid-request", message);
    case "ARTIFACT_INVALID":
      return new UploadFault("artifact-invalid", message);
    case "TOOLCHAIN_MISMATCH":
      return new UploadFault("toolchain-mismatch", message);
    case "UPLOAD_TIMEOUT":
    case "REQUEST_TIMEOUT":
      return new UploadFault("timeout", message);
    case "UPLOAD_FAILED":
    case "UPLOAD_OUTPUT_LIMIT":
    case "UPLOAD_WORKSPACE_ERROR":
      return new UploadFault("upload-failed", message);
    case "UPLOAD_UNAVAILABLE":
      return new UploadFault("offline", message);
    case "AGENT_BUSY":
    case "RATE_LIMITED":
      return new UploadFault("provider-error", message, { retriable: true });
    default:
      return new UploadFault("provider-error", message);
  }
}

export class LocalAgentFirmwareUploader {
  constructor(private readonly rpc: FirmwareUploadAgentRpc = agentRpc) {}

  async upload(input: FirmwareUploadInput, options: FirmwareUploadOptions = {}): Promise<FirmwareUploadReceipt> {
    throwIfCancelled(options.signal);
    const { request, manifestHash } = await validateInput(input);
    throwIfCancelled(options.signal);

    let response: AgentResponse<unknown>;
    try {
      response = await this.rpc(
        LOCAL_AGENT_FIRMWARE_UPLOAD_RPC_METHOD,
        {
          contractVersion: COMPILER_CONTRACT_VERSION,
          port: input.port,
          artifactHash: input.artifactHash,
          sourceHash: request.sourceHash,
          fqbn: request.fqbn,
          toolchainProfile: request.toolchainProfile,
          artifact: input.artifact
        },
        {
          timeoutMs: LOCAL_AGENT_FIRMWARE_UPLOAD_TIMEOUT_MS,
          maxAttempts: 1,
          signal: options.signal
        }
      );
    } catch (error) {
      if (options.signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        throw new UploadFault("cancelled", "Firmware upload was cancelled; check the board before trying again.", { cause: error });
      }
      throw new UploadFault("provider-error", "The local Arduino upload request failed; check the board before trying again.", {
        cause: error
      });
    }

    if (!response.ok || response.data === undefined) throw faultFromAgentResponse(response);
    return validateReceipt(input, request, manifestHash, response.data);
  }
}

export function createLocalAgentFirmwareUploader() {
  return new LocalAgentFirmwareUploader();
}

export function uploadFirmwareArtifact(input: FirmwareUploadInput, options: FirmwareUploadOptions = {}) {
  return createLocalAgentFirmwareUploader().upload(input, options);
}
