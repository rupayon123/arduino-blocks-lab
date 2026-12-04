import { agentRpc, type AgentResponse, type AgentRpcOptions } from "./agentClient";

export const NATIVE_UNO_TOOLCHAIN_PROFILE = "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11";
export const NATIVE_UNO_COMPILER_VERSION = "15.1.0";

export const COMPILER_CONTRACT_VERSION = "1.0.0" as const;
export const LOCAL_AGENT_COMPILE_RPC_METHOD = "compiler.compile" as const;
export const LOCAL_AGENT_COMPILER_DESCRIBE_RPC_METHOD = "compiler.describe" as const;
export const LOCAL_AGENT_COMPILE_TIMEOUT_MS = 195_000;

export type CompilerProviderKind = "local-agent" | "self-hosted-service" | "browser-wasm";

export interface CompilerLibrary {
  name: string;
  version: string;
}

export interface CompileRequest {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  requestId: string;
  source: string;
  sourceHash: string;
  fqbn: string;
  libraries: readonly CompilerLibrary[];
  toolchainProfile: string;
}

export type CompileDiagnosticSeverity = "info" | "warning" | "error";

export interface CompileDiagnosticLocation {
  file: string;
  line: number;
  column?: number;
}

export interface CompileDiagnostic {
  severity: CompileDiagnosticSeverity;
  message: string;
  code?: string;
  location?: CompileDiagnosticLocation;
}

export interface FirmwareManifest {
  sourceHash: string;
  fqbn: string;
  toolchainProfile: string;
  compiler: string;
  compilerVersion: string;
  core: string;
  coreVersion: string;
  libraryVersions: Readonly<Record<string, string>>;
}

export interface FirmwareArtifact {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  requestId: string;
  format: "intel-hex";
  intelHex: string;
  diagnostics: readonly CompileDiagnostic[];
  manifest: FirmwareManifest;
}

export interface CompileProgress {
  phase: "queued" | "preparing" | "compiling" | "linking" | "packaging";
  detail?: string;
}

export interface CompileOptions {
  signal?: AbortSignal;
  onProgress?: (progress: CompileProgress) => void;
}

export interface CompilerAdapter {
  readonly provider: {
    id: string;
    kind: CompilerProviderKind;
    displayName: string;
  };
  compile(request: CompileRequest, options?: CompileOptions): Promise<FirmwareArtifact>;
}

export type CompilerAgentRpc = (
  method: string,
  params?: Record<string, unknown>,
  options?: AgentRpcOptions
) => Promise<AgentResponse<unknown>>;

export interface LocalAgentCompilerCapabilities {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  targets: Array<{
    fqbn: string;
    toolchainProfile: string;
    compiler: string;
    compilerVersion: string;
    libraries: CompilerLibrary[];
  }>;
}

export type CompileFaultCode =
  | "cancelled"
  | "offline"
  | "compiler-unavailable"
  | "unsupported-target"
  | "unsupported-library"
  | "invalid-request"
  | "compile-error"
  | "timeout"
  | "provider-error"
  | "artifact-invalid";

export class CompileFault extends Error {
  readonly code: CompileFaultCode;
  readonly diagnostics: readonly CompileDiagnostic[];
  readonly retriable: boolean;

  constructor(
    code: CompileFaultCode,
    message: string,
    options: { diagnostics?: readonly CompileDiagnostic[]; retriable?: boolean; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "CompileFault";
    this.code = code;
    this.diagnostics = options.diagnostics ?? [];
    this.retriable = options.retriable ?? false;
  }
}

const SHA_256_PATTERN = /^[a-f0-9]{64}$/u;
const FQBN_PATTERN = /^[a-z0-9_.-]+:[a-z0-9_.-]+:[a-z0-9_.-]+(?::[a-z0-9_=,.-]+)?$/iu;
const PINNED_VERSION_PATTERN = /^[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9a-z.-]+)?$/iu;
const COMPILE_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
const COMPILER_LIBRARY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,159}$/u;
const TOOLCHAIN_PROFILE_PATTERN =
  /^arduino-cli-[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?\/arduino-avr-[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u;
const INTEL_HEX_PATTERN = /^:[a-f0-9]+$/iu;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^[a-z]:[\\/]/iu;
const MAX_SKETCH_BYTES = 512 * 1024;
const MAX_FIRMWARE_HEX_BYTES = 256 * 1024;
const MAX_ARTIFACT_DIAGNOSTICS = 64;
const UNO_FLASH_BYTES = 32 * 1024;

export async function sha256Text(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createCompileRequest(
  input: Omit<CompileRequest, "contractVersion" | "sourceHash">
): Promise<CompileRequest> {
  const request: CompileRequest = {
    ...input,
    contractVersion: COMPILER_CONTRACT_VERSION,
    sourceHash: await sha256Text(input.source)
  };
  validateCompileRequest(request);
  return request;
}

export function validateCompileRequest(request: CompileRequest): void {
  if (request.contractVersion !== COMPILER_CONTRACT_VERSION) {
    throw new CompileFault("invalid-request", `Unsupported compiler contract: ${request.contractVersion}`);
  }
  if (!COMPILE_REQUEST_ID_PATTERN.test(request.requestId)) {
    throw new CompileFault("invalid-request", "Compile request ID contains unsupported characters.");
  }
  if (!request.source.trim()) {
    throw new CompileFault("invalid-request", "Sketch source is empty.");
  }
  if (new TextEncoder().encode(request.source).byteLength > MAX_SKETCH_BYTES || request.source.includes("\0")) {
    throw new CompileFault("invalid-request", "Sketch source exceeds the local compiler limit or contains a null byte.");
  }
  if (!SHA_256_PATTERN.test(request.sourceHash)) {
    throw new CompileFault("invalid-request", "Source hash must be a lowercase SHA-256 value.");
  }
  if (!FQBN_PATTERN.test(request.fqbn)) {
    throw new CompileFault("invalid-request", `Invalid Arduino FQBN: ${request.fqbn}`);
  }
  if (request.toolchainProfile !== NATIVE_UNO_TOOLCHAIN_PROFILE && !TOOLCHAIN_PROFILE_PATTERN.test(request.toolchainProfile)) {
    throw new CompileFault("invalid-request", "A pinned Arduino CLI and AVR toolchain profile is required.");
  }
  if (request.libraries.length > 16) throw new CompileFault("invalid-request", "At most 16 pinned libraries are supported.");

  const names = new Set<string>();
  for (const library of request.libraries) {
    const normalizedName = library.name.trim().toLocaleLowerCase();
    if (!COMPILER_LIBRARY_NAME_PATTERN.test(library.name) || !PINNED_VERSION_PATTERN.test(library.version)) {
      throw new CompileFault("invalid-request", `Library ${library.name || "(unnamed)"} needs an exact version.`);
    }
    if (names.has(normalizedName)) {
      throw new CompileFault("invalid-request", `Library ${library.name} is listed more than once.`);
    }
    names.add(normalizedName);
  }
}

export function validateFirmwareArtifact(request: CompileRequest, artifact: unknown): asserts artifact is FirmwareArtifact {
  assertFirmwareArtifactShape(artifact);
  if (artifact.contractVersion !== COMPILER_CONTRACT_VERSION) {
    invalidArtifact(`Unsupported artifact contract: ${artifact.contractVersion}`);
  }
  if (artifact.requestId !== request.requestId) invalidArtifact("Artifact request ID does not match the compile request.");
  if (artifact.format !== "intel-hex") invalidArtifact(`Unsupported firmware format: ${String(artifact.format)}`);
  if (artifact.manifest.sourceHash !== request.sourceHash) invalidArtifact("Artifact source hash does not match the compile request.");
  if (artifact.manifest.fqbn !== request.fqbn) invalidArtifact("Artifact FQBN does not match the compile request.");
  if (artifact.manifest.toolchainProfile !== request.toolchainProfile) {
    invalidArtifact("Artifact toolchain profile does not match the compile request.");
  }
  if (!artifact.manifest.compiler.trim() || !artifact.manifest.compilerVersion.trim()) {
    invalidArtifact("Artifact compiler identity is incomplete.");
  }
  if (!artifact.manifest.core.trim() || !artifact.manifest.coreVersion.trim()) {
    invalidArtifact("Artifact core identity is incomplete.");
  }

  if (
    request.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE &&
    (artifact.manifest.compiler !== "avr-g++" ||
      artifact.manifest.compilerVersion !== NATIVE_UNO_COMPILER_VERSION ||
      artifact.manifest.core !== "arduino:avr" ||
      artifact.manifest.coreVersion !== "1.8.8")
  ) {
    invalidArtifact("Artifact compiler identity does not match the pinned native Uno profile.");
  }

  const expectedLibraries = Object.fromEntries(request.libraries.map((library) => [library.name, library.version]));
  if (JSON.stringify(sortedEntries(artifact.manifest.libraryVersions)) !== JSON.stringify(sortedEntries(expectedLibraries))) {
    invalidArtifact("Artifact library manifest does not match the compile request.");
  }

  for (const diagnostic of artifact.diagnostics) validateDiagnostic(diagnostic);
  validateIntelHex(artifact.intelHex);
}

export class LocalAgentCompilerAdapter implements CompilerAdapter {
  readonly provider = {
    id: "arduino-cli-local-agent",
    kind: "local-agent" as const,
    displayName: "Local Arduino CLI"
  };

  constructor(private readonly rpc: CompilerAgentRpc = agentRpc) {}

  async compile(request: CompileRequest, options: CompileOptions = {}): Promise<FirmwareArtifact> {
    validateCompileRequest(request);
    throwIfAborted(options.signal);
    if ((await sha256Text(request.source)) !== request.sourceHash) {
      throw new CompileFault("invalid-request", "Source hash does not match the sketch source.");
    }
    throwIfAborted(options.signal);
    options.onProgress?.({ phase: "queued", detail: "Waiting for the local Arduino compiler." });
    options.onProgress?.({ phase: "compiling", detail: "Compiling Arduino Uno firmware locally." });

    let response: AgentResponse<unknown>;
    try {
      response = await this.rpc(LOCAL_AGENT_COMPILE_RPC_METHOD, requestAsRpcParams(request), {
        timeoutMs: LOCAL_AGENT_COMPILE_TIMEOUT_MS,
        maxAttempts: 1,
        signal: options.signal
      });
    } catch (error) {
      if (options.signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        throw new CompileFault("cancelled", "Compilation was cancelled.", { cause: error });
      }
      throw new CompileFault("provider-error", "The local Arduino compiler request failed.", {
        cause: error,
        retriable: true
      });
    }

    throwIfAborted(options.signal);
    if (!response.ok || response.data === undefined) throw compileFaultFromAgentResponse(response);
    options.onProgress?.({ phase: "packaging", detail: "Validating compiled Intel HEX." });
    validateFirmwareArtifact(request, response.data);
    return response.data;
  }
}

export function createLocalAgentCompilerAdapter(): LocalAgentCompilerAdapter {
  return new LocalAgentCompilerAdapter();
}

export async function describeLocalAgentCompiler(
  rpc: CompilerAgentRpc = agentRpc,
  options: Pick<AgentRpcOptions, "signal"> = {}
): Promise<LocalAgentCompilerCapabilities> {
  const response = await rpc(LOCAL_AGENT_COMPILER_DESCRIBE_RPC_METHOD, undefined, {
    timeoutMs: 75_000,
    maxAttempts: 1,
    signal: options.signal
  });
  if (!response.ok || response.data === undefined) throw compileFaultFromAgentResponse(response);
  return parseLocalAgentCompilerCapabilities(response.data);
}

export async function compileFirmware(
  adapter: CompilerAdapter,
  request: CompileRequest,
  options: CompileOptions = {}
): Promise<FirmwareArtifact> {
  validateCompileRequest(request);
  throwIfAborted(options.signal);
  if ((await sha256Text(request.source)) !== request.sourceHash) {
    throw new CompileFault("invalid-request", "Source hash does not match the sketch source.");
  }
  throwIfAborted(options.signal);

  try {
    const artifact = await adapter.compile(request, options);
    throwIfAborted(options.signal);
    validateFirmwareArtifact(request, artifact);
    return artifact;
  } catch (error) {
    if (error instanceof CompileFault) throw error;
    if (options.signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      throw new CompileFault("cancelled", "Compilation was cancelled.", { cause: error });
    }
    throw new CompileFault("provider-error", "The compiler provider failed unexpectedly.", {
      cause: error,
      retriable: true
    });
  }
}

function validateDiagnostic(diagnostic: CompileDiagnostic): void {
  if (!(["info", "warning", "error"] as const).includes(diagnostic.severity)) {
    invalidArtifact("Compiler diagnostic severity is invalid.");
  }
  if (!diagnostic.message.trim()) invalidArtifact("Compiler diagnostic message is empty.");
  const location = diagnostic.location;
  if (!location) return;
  if (
    !location.file.trim() ||
    location.file.startsWith("/") ||
    WINDOWS_ABSOLUTE_PATH_PATTERN.test(location.file) ||
    location.file.split(/[\\/]/u).includes("..")
  ) {
    invalidArtifact("Compiler diagnostics may only expose project-relative file paths.");
  }
  if (!Number.isInteger(location.line) || location.line < 1) invalidArtifact("Compiler diagnostic line is invalid.");
  if (location.column !== undefined && (!Number.isInteger(location.column) || location.column < 1)) {
    invalidArtifact("Compiler diagnostic column is invalid.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertFirmwareArtifactShape(value: unknown): asserts value is FirmwareArtifact {
  if (!isRecord(value)) invalidArtifact("Compiler response is not a firmware artifact object.");
  if (
    typeof value.contractVersion !== "string" ||
    typeof value.requestId !== "string" ||
    typeof value.format !== "string" ||
    typeof value.intelHex !== "string" ||
    new TextEncoder().encode(value.intelHex).byteLength > MAX_FIRMWARE_HEX_BYTES ||
    !Array.isArray(value.diagnostics) ||
    value.diagnostics.length > MAX_ARTIFACT_DIAGNOSTICS ||
    !isRecord(value.manifest)
  ) {
    invalidArtifact("Compiler response has an invalid firmware artifact shape.");
  }

  const manifest = value.manifest;
  if (
    typeof manifest.sourceHash !== "string" ||
    typeof manifest.fqbn !== "string" ||
    typeof manifest.toolchainProfile !== "string" ||
    typeof manifest.compiler !== "string" ||
    typeof manifest.compilerVersion !== "string" ||
    typeof manifest.core !== "string" ||
    typeof manifest.coreVersion !== "string" ||
    !isRecord(manifest.libraryVersions) ||
    Object.keys(manifest.libraryVersions).length > 16 ||
    Object.values(manifest.libraryVersions).some((version) => typeof version !== "string")
  ) {
    invalidArtifact("Compiler response has an invalid firmware manifest shape.");
  }

  for (const diagnostic of value.diagnostics) {
    if (!isRecord(diagnostic) || typeof diagnostic.severity !== "string" || typeof diagnostic.message !== "string") {
      invalidArtifact("Compiler response has an invalid diagnostic shape.");
    }
    if (diagnostic.code !== undefined && typeof diagnostic.code !== "string") {
      invalidArtifact("Compiler response has an invalid diagnostic code.");
    }
    if (diagnostic.location !== undefined) {
      if (
        !isRecord(diagnostic.location) ||
        typeof diagnostic.location.file !== "string" ||
        typeof diagnostic.location.line !== "number" ||
        (diagnostic.location.column !== undefined && typeof diagnostic.location.column !== "number")
      ) {
        invalidArtifact("Compiler response has an invalid diagnostic location shape.");
      }
    }
  }
}

function requestAsRpcParams(request: CompileRequest): Record<string, unknown> {
  return {
    contractVersion: request.contractVersion,
    requestId: request.requestId,
    source: request.source,
    sourceHash: request.sourceHash,
    fqbn: request.fqbn,
    libraries: request.libraries.map((library) => ({ name: library.name, version: library.version })),
    toolchainProfile: request.toolchainProfile
  };
}

function parseLocalAgentCompilerCapabilities(value: unknown): LocalAgentCompilerCapabilities {
  if (!isRecord(value) || value.contractVersion !== COMPILER_CONTRACT_VERSION || !Array.isArray(value.targets)) {
    throw new CompileFault("provider-error", "The local compiler returned invalid capability metadata.");
  }
  if (value.targets.length > 8) {
    throw new CompileFault("provider-error", "The local compiler returned too many capability targets.");
  }
  const targets = value.targets.map((target) => {
    if (
      !isRecord(target) ||
      typeof target.fqbn !== "string" ||
      target.fqbn !== "arduino:avr:uno" ||
      typeof target.toolchainProfile !== "string" ||
      (target.toolchainProfile !== NATIVE_UNO_TOOLCHAIN_PROFILE && !TOOLCHAIN_PROFILE_PATTERN.test(target.toolchainProfile)) ||
      (target.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE &&
        target.compilerVersion !== NATIVE_UNO_COMPILER_VERSION) ||
      target.compiler !== "avr-g++" ||
      typeof target.compilerVersion !== "string" ||
      !PINNED_VERSION_PATTERN.test(target.compilerVersion) ||
      !Array.isArray(target.libraries) ||
      target.libraries.length > 512
    ) {
      throw new CompileFault("provider-error", "The local compiler returned invalid target metadata.");
    }
    const libraryNames = new Set<string>();
    const libraries = target.libraries.map((library) => {
      if (
        !isRecord(library) ||
        typeof library.name !== "string" ||
        !COMPILER_LIBRARY_NAME_PATTERN.test(library.name) ||
        typeof library.version !== "string" ||
        !PINNED_VERSION_PATTERN.test(library.version)
      ) {
        throw new CompileFault("provider-error", "The local compiler returned invalid library metadata.");
      }
      const normalizedName = library.name.toLocaleLowerCase();
      if (libraryNames.has(normalizedName)) {
        throw new CompileFault("provider-error", "The local compiler returned duplicate library metadata.");
      }
      libraryNames.add(normalizedName);
      return { name: library.name, version: library.version };
    });
    return {
      fqbn: target.fqbn,
      toolchainProfile: target.toolchainProfile,
      compiler: target.compiler,
      compilerVersion: target.compilerVersion,
      libraries
    };
  });
  return { contractVersion: COMPILER_CONTRACT_VERSION, targets };
}

function compileFaultFromAgentResponse(response: AgentResponse<unknown>): CompileFault {
  const message = response.error?.trim() || "The local Arduino compiler did not return firmware.";
  if (!response.code && /failed to fetch|network|offline|connection refused/iu.test(message)) {
    return new CompileFault("offline", "The local Arduino compiler is offline.", { retriable: true });
  }
  switch (response.code) {
    case "REQUEST_CANCELLED":
      return new CompileFault("cancelled", "Compilation was cancelled.");
    case "REQUEST_TIMEOUT":
    case "COMPILER_TIMEOUT":
      return new CompileFault("timeout", message, { retriable: true });
    case "UNSUPPORTED_TARGET":
      return new CompileFault("unsupported-target", message);
    case "UNSUPPORTED_LIBRARY":
      return new CompileFault("unsupported-library", message);
    case "INVALID_REQUEST":
    case "TOOLCHAIN_MISMATCH":
      return new CompileFault("invalid-request", message);
    case "COMPILE_ERROR":
      return new CompileFault("compile-error", message);
    case "ARTIFACT_INVALID":
    case "COMPILER_PROTOCOL_ERROR":
      return new CompileFault("artifact-invalid", message);
    case "COMPILER_UNAVAILABLE":
      return new CompileFault("compiler-unavailable", message, { retriable: true });
    case "AGENT_BUSY":
    case "RATE_LIMITED":
    case "COMPILER_OUTPUT_LIMIT":
      return new CompileFault("provider-error", message, { retriable: true });
    default:
      return new CompileFault("provider-error", message, { retriable: true });
  }
}

function validateIntelHex(source: string): void {
  if (source.includes("\r") || !source.endsWith("\n")) {
    invalidArtifact("Intel HEX artifact must use normalized LF records.");
  }
  const lines = source.split("\n");
  lines.pop();
  if (lines.length === 0 || lines.some((line) => !line)) invalidArtifact("Intel HEX artifact is empty or contains blank records.");

  let sawData = false;
  let sawEndOfFile = false;
  let addressBase = 0;
  for (const [index, line] of lines.entries()) {
    if (sawEndOfFile) invalidArtifact(`Intel HEX record follows EOF at line ${index + 1}.`);
    if (!INTEL_HEX_PATTERN.test(line) || (line.length - 1) % 2 !== 0) {
      invalidArtifact(`Malformed Intel HEX record at line ${index + 1}.`);
    }
    const encoded = line.slice(1);
    const bytes = Uint8Array.from(encoded.match(/.{2}/gu) ?? [], (pair) => Number.parseInt(pair, 16));
    const byteCount = bytes[0];
    if (byteCount === undefined || bytes.length !== byteCount + 5) {
      invalidArtifact(`Invalid Intel HEX record length at line ${index + 1}.`);
    }
    if ((bytes.reduce((sum, byte) => sum + byte, 0) & 0xff) !== 0) {
      invalidArtifact(`Invalid Intel HEX checksum at line ${index + 1}.`);
    }
    const address = ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0);
    const recordType = bytes[3];
    const data = bytes.slice(4, 4 + byteCount);
    switch (recordType) {
      case 0x00: {
        const start = addressBase + address;
        const end = start + byteCount;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > UNO_FLASH_BYTES) {
          invalidArtifact(`Intel HEX data exceeds the ${UNO_FLASH_BYTES}-byte Arduino Uno flash at line ${index + 1}.`);
        }
        if (byteCount > 0) sawData = true;
        break;
      }
      case 0x01:
        if (byteCount !== 0 || address !== 0) invalidArtifact(`Invalid Intel HEX EOF record at line ${index + 1}.`);
        sawEndOfFile = true;
        break;
      case 0x02:
        if (byteCount !== 2 || address !== 0) invalidArtifact(`Invalid Intel HEX address record at line ${index + 1}.`);
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) << 4;
        break;
      case 0x04:
        if (byteCount !== 2 || address !== 0) invalidArtifact(`Invalid Intel HEX address record at line ${index + 1}.`);
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * 0x1_0000;
        break;
      case 0x03:
      case 0x05:
        if (byteCount !== 4) invalidArtifact(`Invalid Intel HEX start-address record at line ${index + 1}.`);
        break;
      default:
        invalidArtifact(`Unsupported Intel HEX record type at line ${index + 1}.`);
    }
  }
  if (!sawData) invalidArtifact("Intel HEX artifact has no data records.");
  if (!sawEndOfFile) invalidArtifact("Intel HEX artifact has no EOF record.");
}

function sortedEntries(record: Readonly<Record<string, string>>): Array<[string, string]> {
  return Object.entries(record).sort(([left], [right]) => left.localeCompare(right));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CompileFault("cancelled", "Compilation was cancelled.");
}

function invalidArtifact(message: string): never {
  throw new CompileFault("artifact-invalid", message);
}
