import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { inspectNativeUnoToolchain, type NativeUnoToolchain, type NativeUnoToolchainConfig } from "./nativeUnoToolchain";
import { firmwareCompileRequestSchema, NATIVE_UNO_TOOLCHAIN_PROFILE, type FirmwareCompileRequest as RpcFirmwareCompileRequest } from "./rpcProtocol";

export const COMPILER_CONTRACT_VERSION = "1.0.0" as const;
export const SUPPORTED_FIRMWARE_FQBN = "arduino:avr:uno" as const;
export const COMPILER_EXEC_TIMEOUT_MS = 180_000;
export const COMPILER_EXEC_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const COMPILER_READINESS_TIMEOUT_MS = 12_000;
// The native readiness check builds the Uno core from a cold workspace.
const NATIVE_COMPILER_READINESS_TIMEOUT_MS = 60_000;
export const COMPILER_TERMINATION_GRACE_MS = 500;
export const COMPILER_KILL_SETTLE_MS = 250;
export const MAX_FIRMWARE_HEX_BYTES = 256 * 1024;
export const UNO_FLASH_BYTES = 32 * 1024;

export type FirmwareCompileRequest = RpcFirmwareCompileRequest;

export type CompileDiagnostic = {
  severity: "info" | "warning" | "error";
  message: string;
  code?: string;
  location?: { file: string; line: number; column?: number };
};

export type FirmwareArtifact = {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  requestId: string;
  format: "intel-hex";
  intelHex: string;
  diagnostics: CompileDiagnostic[];
  manifest: {
    sourceHash: string;
    fqbn: string;
    toolchainProfile: string;
    compiler: string;
    compilerVersion: string;
    core: string;
    coreVersion: string;
    libraryVersions: Record<string, string>;
  };
};

export type LocalCompilerCapabilities = {
  contractVersion: typeof COMPILER_CONTRACT_VERSION;
  targets: Array<{
    fqbn: typeof SUPPORTED_FIRMWARE_FQBN;
    toolchainProfile: string;
    compiler: string;
    compilerVersion: string;
    libraries: Array<{ name: string; version: string }>;
  }>;
};

export type CompilerBridgeErrorCode =
  | "INVALID_REQUEST"
  | "UNSUPPORTED_TARGET"
  | "UNSUPPORTED_LIBRARY"
  | "TOOLCHAIN_MISMATCH"
  | "COMPILER_UNAVAILABLE"
  | "COMPILER_TIMEOUT"
  | "COMPILER_OUTPUT_LIMIT"
  | "COMPILER_PROTOCOL_ERROR"
  | "COMPILE_ERROR"
  | "ARTIFACT_INVALID"
  | "REQUEST_CANCELLED";

export class CompilerBridgeError extends Error {
  constructor(
    readonly code: CompilerBridgeErrorCode,
    message: string,
    readonly statusCode: number,
    readonly retriable = false,
    options: { cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "CompilerBridgeError";
  }
}

export type CliRunOptions = {
  timeout: number;
  maxBuffer: number;
  signal?: AbortSignal;
};

export type CliRunner = (
  executable: string,
  args: readonly string[],
  options: CliRunOptions
) => Promise<{ stdout: string; stderr: string }>;

export type LocalCompilerBridgeOptions = {
  cliPath: string;
  nativeUno?: NativeUnoToolchainConfig;
  tempRoot?: string;
  run?: CliRunner;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

const VERSION_PATTERN = /^[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u;
const SAFE_TOOL_ID_PATTERN = /^[A-Za-z0-9_.+-]{1,80}$/u;
const SAFE_LIBRARY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,159}$/u;
const INTEL_HEX_RECORD_PATTERN = /^:[0-9A-Fa-f]+$/u;

const cliVersionSchema = z
  .object({
    Application: z.string().max(80),
    VersionString: z.string().max(80),
    Commit: z.string().max(80).optional()
  })
  .passthrough();

const cliCoreListSchema = z
  .object({
    platforms: z
      .array(
        z
          .object({
            id: z.string().max(128),
            installed_version: z.string().max(80).optional()
          })
          .passthrough()
      )
      .max(256)
  })
  .passthrough();

const cliLibraryListSchema = z
  .object({
    installed_libraries: z
      .array(
        z
          .object({
            library: z
              .object({
                name: z.string().max(160),
                version: z.string().max(80),
                location: z.string().max(64).optional()
              })
              .passthrough()
          })
          .passthrough()
      )
      .max(4096)
  })
  .passthrough();

const cliCompileResultSchema = z
  .object({
    compiler_out: z.string().max(COMPILER_EXEC_MAX_BUFFER_BYTES).optional().default(""),
    compiler_err: z.string().max(COMPILER_EXEC_MAX_BUFFER_BYTES).optional().default(""),
    success: z.boolean(),
    builder_result: z
      .object({
        used_libraries: z
          .array(
            z
              .object({
                name: z.string().max(160),
                version: z.string().max(80)
              })
              .passthrough()
          )
          .max(256)
          .optional(),
        board_platform: z
          .object({
            id: z.string().max(128),
            version: z.string().max(80)
          })
          .passthrough(),
        build_properties: z.array(z.string().max(32 * 1024)).max(4096)
      })
      .passthrough()
  })
  .passthrough();

type CliProcessError = Error & {
  code?: string | number;
  killed?: boolean;
  signal?: NodeJS.Signals;
  stdout?: string;
  stderr?: string;
};

function runWindowsTaskkill(pid: number, force: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      resolve(result);
    };
    let killer: ReturnType<typeof spawn>;
    try {
      killer = spawn("taskkill", ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])], {
        stdio: "ignore",
        windowsHide: true
      });
    } catch {
      finish(false);
      return;
    }
    killer.once("error", () => finish(false));
    killer.once("close", (code) => finish(code === 0));
    killer.unref();
    timeoutHandle = setTimeout(() => finish(false), COMPILER_KILL_SETTLE_MS);
  });
}

async function signalCompilerProcessTree(
  child: ReturnType<typeof spawn>,
  force: boolean
): Promise<void> {
  const pid = child.pid;
  if (!pid) return;
  const signal: NodeJS.Signals = force ? "SIGKILL" : "SIGTERM";
  if (process.platform === "win32") {
    const killedTree = await runWindowsTaskkill(pid, force);
    if (killedTree) return;
    try {
      child.kill(signal);
    } catch {
      // The root process may already have exited. The bounded caller still
      // settles after the escalation window.
    }
    return;
  }

  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
    try {
      child.kill(signal);
    } catch {
      // Preserve the original group-signal failure and settle boundedly.
    }
  }
}

function posixCompilerProcessTreeExists(pid: number | undefined): boolean {
  if (!pid || process.platform === "win32") return true;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function abortedProcessError(): CliProcessError {
  return Object.assign(new Error("Arduino CLI execution was aborted."), {
    name: "AbortError",
    code: "ABORT_ERR",
    killed: true,
    signal: "SIGTERM" as const
  });
}

function timedOutProcessError(timeout: number): CliProcessError {
  return Object.assign(new Error(`Arduino CLI execution timed out after ${timeout} ms.`), {
    code: "ETIMEDOUT",
    killed: true,
    signal: "SIGTERM" as const
  });
}

function outputLimitProcessError(): CliProcessError {
  return Object.assign(new Error("Arduino CLI exceeded the configured output buffer."), {
    code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
    killed: true,
    signal: "SIGTERM" as const
  });
}

/**
 * Runs Arduino CLI in its own POSIX process group, or under a Windows taskkill
 * tree boundary, so aborts and timeouts cannot leave compiler descendants
 * running. Termination is graceful first and escalates after a fixed bound.
 */
export function runCliProcess(executable: string, args: readonly string[], options: CliRunOptions) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(abortedProcessError());
      return;
    }

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executable, [...args], {
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });
    } catch (error) {
      reject(error);
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let closed = false;
    let terminationError: CliProcessError | undefined;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let escalationHandle: ReturnType<typeof setTimeout> | undefined;
    let killSettleHandle: ReturnType<typeof setTimeout> | undefined;

    const stdout = () => Buffer.concat(stdoutChunks).toString("utf8");
    const stderr = () => Buffer.concat(stderrChunks).toString("utf8");
    const enrich = (error: CliProcessError) => {
      error.stdout = stdout();
      error.stderr = stderr();
      return error;
    };
    const cleanup = () => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (escalationHandle) clearTimeout(escalationHandle);
      if (killSettleHandle) clearTimeout(killSettleHandle);
      options.signal?.removeEventListener("abort", abort);
    };
    const finishTermination = () => {
      if (settled || !terminationError) return;
      settled = true;
      cleanup();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      reject(enrich(terminationError));
    };
    const maybeFinishGracefully = () => {
      if (closed && process.platform !== "win32" && !posixCompilerProcessTreeExists(child.pid)) {
        finishTermination();
      }
    };
    const beginTermination = (error: CliProcessError) => {
      if (settled || terminationError) return;
      terminationError = error;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      void signalCompilerProcessTree(child, false).then(maybeFinishGracefully);
      escalationHandle = setTimeout(() => {
        void signalCompilerProcessTree(child, true).then(maybeFinishGracefully);
        killSettleHandle = setTimeout(finishTermination, COMPILER_KILL_SETTLE_MS);
      }, COMPILER_TERMINATION_GRACE_MS);
    };
    const appendOutput = (chunk: Buffer | string, stream: "stdout" | "stderr") => {
      if (settled || terminationError) return;
      const encoded = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const chunks = stream === "stdout" ? stdoutChunks : stderrChunks;
      const currentBytes = stream === "stdout" ? stdoutBytes : stderrBytes;
      const remaining = Math.max(0, options.maxBuffer - currentBytes);
      if (encoded.byteLength > remaining) {
        if (remaining > 0) chunks.push(encoded.subarray(0, remaining));
        if (stream === "stdout") stdoutBytes = options.maxBuffer;
        else stderrBytes = options.maxBuffer;
        beginTermination(outputLimitProcessError());
        return;
      }
      chunks.push(encoded);
      if (stream === "stdout") stdoutBytes += encoded.byteLength;
      else stderrBytes += encoded.byteLength;
    };
    const abort = () => beginTermination(abortedProcessError());

    child.stdout?.on("data", (chunk: Buffer) => appendOutput(chunk, "stdout"));
    child.stderr?.on("data", (chunk: Buffer) => appendOutput(chunk, "stderr"));
    child.once("error", (error) => {
      if (settled) return;
      if (terminationError) {
        closed = true;
        maybeFinishGracefully();
        return;
      }
      settled = true;
      cleanup();
      reject(enrich(error as CliProcessError));
    });
    child.once("close", (code, signal) => {
      closed = true;
      if (settled) return;
      if (terminationError) {
        maybeFinishGracefully();
        return;
      }
      settled = true;
      cleanup();
      if (code === 0) {
        resolve({ stdout: stdout(), stderr: stderr() });
        return;
      }
      reject(
        enrich(
          Object.assign(new Error(`Arduino CLI exited with code ${String(code)}.`), {
            code: code ?? undefined,
            killed: false,
            signal: signal ?? undefined
          })
        )
      );
    });

    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    timeoutHandle = setTimeout(() => beginTermination(timedOutProcessError(options.timeout)), options.timeout);
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new CompilerBridgeError("REQUEST_CANCELLED", "Firmware compilation was cancelled.", 408, false);
  }
}

function parseJsonOutput<T>(schema: z.ZodType<T>, stdout: string, label: string): T {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch (error) {
    throw new CompilerBridgeError(
      "COMPILER_PROTOCOL_ERROR",
      `Arduino CLI returned invalid structured ${label} output.`,
      502,
      false,
      { cause: error }
    );
  }

  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", `Arduino CLI returned incomplete ${label} metadata.`, 502);
  }
  return parsed.data;
}

function mapCliFailure(error: unknown, failureCode: "COMPILER_UNAVAILABLE" | "COMPILE_ERROR", signal?: AbortSignal): never {
  if (signal?.aborted || (error instanceof Error && (error as Error & { code?: string }).code === "ABORT_ERR")) {
    throw new CompilerBridgeError("REQUEST_CANCELLED", "Firmware compilation was cancelled.", 408, false, { cause: error });
  }

  const processError = error as Error & { code?: string | number; killed?: boolean; signal?: string };
  if (processError?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    throw new CompilerBridgeError(
      "COMPILER_OUTPUT_LIMIT",
      "Arduino CLI exceeded the local compiler output limit.",
      502,
      false,
      { cause: error }
    );
  }
  if (processError?.killed || processError?.signal) {
    throw new CompilerBridgeError("COMPILER_TIMEOUT", "Arduino CLI exceeded the local compilation timeout.", 504, true, {
      cause: error
    });
  }
  if (failureCode === "COMPILE_ERROR") {
    throw new CompilerBridgeError("COMPILE_ERROR", "Arduino CLI could not compile this sketch for Arduino Uno.", 422, false, {
      cause: error
    });
  }
  throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The pinned local Arduino CLI toolchain is unavailable.", 503, true, {
    cause: error
  });
}

function propertyMap(properties: readonly string[]) {
  const result = new Map<string, string>();
  for (const property of properties) {
    const separator = property.indexOf("=");
    if (separator < 1) continue;
    result.set(property.slice(0, separator), property.slice(separator + 1));
  }
  return result;
}

function compilerIdentity(properties: readonly string[], nativeUno?: NativeUnoToolchain) {
  const values = propertyMap(properties);
  const compiler = values.get("compiler.cpp.cmd");
  if (!compiler || !SAFE_TOOL_ID_PATTERN.test(compiler)) {
    throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI did not identify the AVR C++ compiler.", 502);
  }

  if (nativeUno) {
    if (
      compiler !== "avr-g++" ||
      values.get("compiler.path") !== nativeUno.gccBin ||
      values.get("runtime.tools.ctags.path") !== nativeUno.ctagsDir
    ) {
      throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI did not select the pinned native Uno tools.", 502);
    }
    return { compiler, compilerVersion: nativeUno.compilerVersion };
  }

  const selectedPath = values.get("runtime.tools.avr-gcc.path");
  const versions = [...values.entries()]
    .map(([key, value]) => ({ match: /^runtime\.tools\.avr-gcc-([0-9A-Za-z.+_-]+)\.path$/u.exec(key), value }))
    .filter(
      (entry): entry is { match: RegExpExecArray; value: string } =>
        Boolean(entry.match && (!selectedPath || entry.value === selectedPath))
    )
    .map((entry) => entry.match[1])
    .filter((version): version is string => Boolean(version && SAFE_TOOL_ID_PATTERN.test(version)));
  const uniqueVersions = [...new Set(versions)];
  if (uniqueVersions.length !== 1) {
    throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI did not identify one pinned AVR compiler version.", 502);
  }

  return { compiler, compilerVersion: uniqueVersions[0] as string };
}

function selectedLibraryVersions(
  requestedLibraries: FirmwareCompileRequest["libraries"],
  usedLibraries: ReadonlyArray<{ name: string; version: string; location?: string }> | undefined
): Record<string, string> {
  if (requestedLibraries.length > 0 && usedLibraries === undefined) {
    throw new CompilerBridgeError(
      "COMPILER_PROTOCOL_ERROR",
      "Arduino CLI did not report the libraries selected for this build.",
      502
    );
  }

  const selected = new Map<string, { name: string; version: string; location?: string }>();
  for (const library of usedLibraries ?? []) {
    if (!SAFE_LIBRARY_NAME_PATTERN.test(library.name) || !VERSION_PATTERN.test(library.version)) {
      throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI returned invalid selected-library metadata.", 502);
    }
    const key = library.name.toLowerCase();
    if (selected.has(key)) {
      throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI returned duplicate selected-library metadata.", 502);
    }
    selected.set(key, library);
  }

  const versions: Record<string, string> = {};
  const requestedNames = new Set<string>();
  for (const requested of requestedLibraries) {
    const key = requested.name.toLowerCase();
    requestedNames.add(key);
    const actual = selected.get(key);
    if (!actual || actual.version !== requested.version) {
      throw new CompilerBridgeError(
        "TOOLCHAIN_MISMATCH",
        `Arduino CLI did not select the pinned library ${requested.name}@${requested.version}.`,
        409
      );
    }
    versions[requested.name] = actual.version;
  }

  const selectedUnpinnedLibrary = [...selected.entries()].some(
    ([name, library]) =>
      !requestedNames.has(name) && library.location !== "platform" && library.location !== "platform_builtin"
  );
  if (selectedUnpinnedLibrary) {
    throw new CompilerBridgeError(
      "TOOLCHAIN_MISMATCH",
      "Arduino CLI selected an external library that was not included in the exact requested pins.",
      409
    );
  }
  return versions;
}

function validateIntelHexRecord(line: string, lineNumber: number) {
  if (!INTEL_HEX_RECORD_PATTERN.test(line) || (line.length - 1) % 2 !== 0) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", `Compiled Intel HEX record ${lineNumber} is malformed.`, 502);
  }
  const encoded = line.slice(1);
  const pairs = encoded.match(/.{2}/gu) ?? [];
  const bytes = pairs.map((pair) => Number.parseInt(pair, 16));
  const byteCount = bytes[0];
  if (byteCount === undefined || bytes.length !== byteCount + 5) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", `Compiled Intel HEX record ${lineNumber} has an invalid length.`, 502);
  }
  if ((bytes.reduce((sum, byte) => sum + byte, 0) & 0xff) !== 0) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", `Compiled Intel HEX record ${lineNumber} has an invalid checksum.`, 502);
  }
  return {
    byteCount,
    address: ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0),
    recordType: bytes[3],
    data: bytes.slice(4, 4 + byteCount)
  };
}

export function normalizeIntelHex(source: string): string {
  const normalized = source.replace(/\r\n?/gu, "\n");
  if (Buffer.byteLength(normalized, "utf8") > MAX_FIRMWARE_HEX_BYTES) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX exceeds the Arduino Uno artifact limit.", 502);
  }
  const lines = normalized.split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length === 0 || lines.some((line) => line.length === 0)) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX is empty or contains blank records.", 502);
  }

  let sawData = false;
  let sawEof = false;
  let addressBase = 0;
  for (const [index, line] of lines.entries()) {
    if (sawEof) {
      throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX contains records after EOF.", 502);
    }
    const { byteCount, address, recordType, data } = validateIntelHexRecord(line, index + 1);
    switch (recordType) {
      case 0x00: {
        const start = addressBase + address;
        const end = start + byteCount;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > UNO_FLASH_BYTES) {
          throw new CompilerBridgeError(
            "ARTIFACT_INVALID",
            `Compiled Intel HEX data at record ${index + 1} exceeds the Arduino Uno flash (${UNO_FLASH_BYTES} bytes).`,
            502
          );
        }
        if (byteCount > 0) sawData = true;
        break;
      }
      case 0x01:
        if (byteCount !== 0 || address !== 0) {
          throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX has an invalid EOF record.", 502);
        }
        sawEof = true;
        break;
      case 0x02:
        if (byteCount !== 2 || address !== 0) {
          throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX has an invalid address record.", 502);
        }
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) << 4;
        break;
      case 0x04:
        if (byteCount !== 2 || address !== 0) {
          throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX has an invalid address record.", 502);
        }
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * 0x1_0000;
        break;
      case 0x03:
      case 0x05:
        if (byteCount !== 4) {
          throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX has an invalid start-address record.", 502);
        }
        break;
      default:
        throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX contains an unsupported record type.", 502);
    }
  }
  if (!sawData || !sawEof) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX must contain data and one EOF record.", 502);
  }
  return `${lines.join("\n")}\n`;
}

async function readRegularFirmwareHex(hexPath: string): Promise<string> {
  const pathMetadata = await lstat(hexPath);
  if (pathMetadata.isSymbolicLink() || !pathMetadata.isFile() || pathMetadata.size < 1 || pathMetadata.size > MAX_FIRMWARE_HEX_BYTES) {
    throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX has an invalid file type or size.", 502);
  }

  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  const file = await open(hexPath, fsConstants.O_RDONLY | noFollow);
  try {
    const openedMetadata = await file.stat();
    if (
      !openedMetadata.isFile() ||
      openedMetadata.dev !== pathMetadata.dev ||
      openedMetadata.ino !== pathMetadata.ino ||
      openedMetadata.size < 1 ||
      openedMetadata.size > MAX_FIRMWARE_HEX_BYTES
    ) {
      throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX changed before it could be opened safely.", 502);
    }

    const contents = await file.readFile();
    const finalMetadata = await file.stat();
    if (
      finalMetadata.size !== openedMetadata.size ||
      contents.byteLength !== openedMetadata.size ||
      contents.byteLength > MAX_FIRMWARE_HEX_BYTES
    ) {
      throw new CompilerBridgeError("ARTIFACT_INVALID", "Compiled Intel HEX changed while it was being read.", 502);
    }
    return contents.toString("utf8");
  } finally {
    await file.close();
  }
}

export class LocalCompilerBridge {
  private readonly cliPath: string;
  private readonly nativeUno?: NativeUnoToolchainConfig;
  private readonly tempRoot: string;
  private readonly run: CliRunner;
  private readonly timeoutMs: number;
  private readonly maxOutputBytes: number;

  constructor(options: LocalCompilerBridgeOptions) {
    if (!options.cliPath || options.cliPath.length > 4096 || options.cliPath.includes("\0")) {
      throw new Error("Arduino CLI path is invalid.");
    }
    this.cliPath = options.cliPath;
    this.nativeUno = options.nativeUno;
    this.tempRoot = options.tempRoot ?? tmpdir();
    this.run = options.run ?? runCliProcess;
    this.timeoutMs = options.timeoutMs ?? COMPILER_EXEC_TIMEOUT_MS;
    this.maxOutputBytes = options.maxOutputBytes ?? COMPILER_EXEC_MAX_BUFFER_BYTES;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > COMPILER_EXEC_TIMEOUT_MS) {
      throw new Error("Compiler timeout is outside the supported bound.");
    }
    if (!Number.isInteger(this.maxOutputBytes) || this.maxOutputBytes < 1024 || this.maxOutputBytes > COMPILER_EXEC_MAX_BUFFER_BYTES) {
      throw new Error("Compiler output limit is outside the supported bound.");
    }
  }

  async describeCapabilities(options: { signal?: AbortSignal; verifyExecutable?: boolean } = {}): Promise<LocalCompilerCapabilities> {
    const installed = await this.inspectInstalledToolchain(options.signal);
    const [libraries, compiler] = await Promise.all([
      this.listInstalledLibraries(SUPPORTED_FIRMWARE_FQBN, options.signal),
      this.inspectCompilerIdentity(
        SUPPORTED_FIRMWARE_FQBN,
        installed.coreVersion,
        installed.nativeUno,
        options.signal,
        options.verifyExecutable !== false
      )
    ]);
    return {
      contractVersion: COMPILER_CONTRACT_VERSION,
      targets: [
        {
          fqbn: SUPPORTED_FIRMWARE_FQBN,
          toolchainProfile: installed.profile,
          compiler: compiler.compiler,
          compilerVersion: compiler.compilerVersion,
          libraries
        }
      ]
    };
  }

  async compile(input: FirmwareCompileRequest, options: { signal?: AbortSignal } = {}): Promise<FirmwareArtifact> {
    const parsed = firmwareCompileRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new CompilerBridgeError("INVALID_REQUEST", "The versioned firmware compile request is invalid.", 400);
    }
    const request = parsed.data;
    throwIfAborted(options.signal);
    if (request.fqbn !== SUPPORTED_FIRMWARE_FQBN) {
      throw new CompilerBridgeError("UNSUPPORTED_TARGET", "Compiled firmware currently supports Arduino Uno only.", 422);
    }
    if (createHash("sha256").update(request.source).digest("hex") !== request.sourceHash) {
      throw new CompilerBridgeError("INVALID_REQUEST", "Source hash does not match the sketch source.", 400);
    }

    const installedToolchain = await this.inspectInstalledToolchain(options.signal);
    const actualProfile = installedToolchain.profile;
    if (request.toolchainProfile !== actualProfile) {
      throw new CompilerBridgeError(
        "TOOLCHAIN_MISMATCH",
        "The requested compiler profile does not match the installed Arduino CLI and AVR core.",
        409
      );
    }

    if (request.libraries.length > 0) {
      const installedLibraries = await this.listInstalledLibraries(request.fqbn, options.signal);
      for (const requestedLibrary of request.libraries) {
        const installed = installedLibraries.find(
          (entry) =>
            entry.name.toLocaleLowerCase() === requestedLibrary.name.toLocaleLowerCase() && entry.version === requestedLibrary.version
        );
        if (!installed) {
          throw new CompilerBridgeError(
            "UNSUPPORTED_LIBRARY",
            `Pinned library ${requestedLibrary.name}@${requestedLibrary.version} is not installed for Arduino Uno.`,
            422
          );
        }
      }
    }

    let requestRoot: string;
    try {
      requestRoot = await mkdtemp(join(this.tempRoot, "abl-compiler-"));
    } catch (error) {
      throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The local compiler workspace could not be created.", 503, false, {
        cause: error
      });
    }
    const sketchDir = join(requestRoot, "Firmware");
    const buildDir = join(requestRoot, "build");
    const outputDir = join(requestRoot, "output");
    const sourcePath = join(sketchDir, "Firmware.ino");
    let primaryError: unknown;
    try {
      await Promise.all([
        mkdir(sketchDir, { recursive: true, mode: 0o700 }),
        mkdir(buildDir, { recursive: true, mode: 0o700 }),
        mkdir(outputDir, { recursive: true, mode: 0o700 })
      ]);
      await writeFile(sourcePath, request.source, { encoding: "utf8", mode: 0o600 });
      throwIfAborted(options.signal);

      const compileResult = await this.runJson(
        [
          "compile",
          "--fqbn",
          request.fqbn,
          "--clean",
          ...(installedToolchain.nativeUno?.buildArguments ?? []),
          "--build-path",
          buildDir,
          "--output-dir",
          outputDir,
          "--json",
          sketchDir
        ],
        cliCompileResultSchema,
        "compile result",
        "COMPILE_ERROR",
        options.signal
      );
      if (!compileResult.success) {
        throw new CompilerBridgeError("COMPILE_ERROR", "Arduino CLI could not compile this sketch for Arduino Uno.", 422);
      }
      if (
        compileResult.builder_result.board_platform.id !== "arduino:avr" ||
        compileResult.builder_result.board_platform.version !== installedToolchain.coreVersion
      ) {
        throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI compiled with an unexpected board core.", 502);
      }
      const libraryVersions = selectedLibraryVersions(request.libraries, compileResult.builder_result.used_libraries);

      const hexPath = join(outputDir, "Firmware.ino.hex");
      let hex: string;
      try {
        hex = await readRegularFirmwareHex(hexPath);
      } catch (error) {
        if (error instanceof CompilerBridgeError) throw error;
        throw new CompilerBridgeError("ARTIFACT_INVALID", "Arduino CLI did not produce the expected Intel HEX artifact.", 502, false, {
          cause: error
        });
      }

      const intelHex = normalizeIntelHex(hex);
      const compiler = compilerIdentity(compileResult.builder_result.build_properties, installedToolchain.nativeUno);
      throwIfAborted(options.signal);
      return {
        contractVersion: COMPILER_CONTRACT_VERSION,
        requestId: request.requestId,
        format: "intel-hex",
        intelHex,
        diagnostics: [],
        manifest: {
          sourceHash: request.sourceHash,
          fqbn: request.fqbn,
          toolchainProfile: actualProfile,
          compiler: compiler.compiler,
          compilerVersion: compiler.compilerVersion,
          core: compileResult.builder_result.board_platform.id,
          coreVersion: compileResult.builder_result.board_platform.version,
          libraryVersions
        }
      };
    } catch (error) {
      primaryError = error;
      if (error instanceof CompilerBridgeError && error.code === "COMPILE_ERROR") {
        await this.inspectCompilerIdentity(request.fqbn, installedToolchain.coreVersion, installedToolchain.nativeUno, options.signal, true);
      }
      if (error instanceof CompilerBridgeError) throw error;
      throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The local compiler workspace operation failed.", 503, false, {
        cause: error
      });
    } finally {
      try {
        await rm(requestRoot, { recursive: true, force: true });
      } catch (error) {
        if (!primaryError) {
          throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The local compiler workspace could not be removed safely.", 500, false, {
            cause: error
          });
        }
      }
    }
  }

  private async inspectInstalledToolchain(signal?: AbortSignal) {
    const cliVersionResult = await this.runJson(
      ["version", "--format", "json"],
      cliVersionSchema,
      "version",
      "COMPILER_UNAVAILABLE",
      signal
    );
    if (cliVersionResult.Application !== "arduino-cli" || !VERSION_PATTERN.test(cliVersionResult.VersionString)) {
      throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "The local executable is not a supported Arduino CLI build.", 502);
    }

    const coreList = await this.runJson(
      ["core", "list", "--format", "json"],
      cliCoreListSchema,
      "core list",
      "COMPILER_UNAVAILABLE",
      signal
    );
    const installedCore = coreList.platforms.find((platform) => platform.id === "arduino:avr" && platform.installed_version);
    if (!installedCore?.installed_version || !VERSION_PATTERN.test(installedCore.installed_version)) {
      throw new CompilerBridgeError(
        "TOOLCHAIN_MISMATCH",
        "The Arduino AVR core is missing. Prepare Arduino Uno support from Upload, then check the compiler again. Quick Preview is still available.",
        409
      );
    }
    let nativeUno: NativeUnoToolchain | undefined;
    if (this.nativeUno) {
      if (
        cliVersionResult.VersionString !== "1.5.1" ||
        cliVersionResult.Commit !== "01f3d4f2b" ||
        installedCore.installed_version !== "1.8.8"
      ) {
        throw new CompilerBridgeError("TOOLCHAIN_MISMATCH", "The native Uno pilot requires Arduino CLI 1.5.1 (01f3d4f2b) and AVR core 1.8.8.", 409);
      }
      try {
        nativeUno = await inspectNativeUnoToolchain(this.nativeUno, this.run, signal);
      } catch (error) {
        throwIfAborted(signal);
        throw new CompilerBridgeError(
          "COMPILER_UNAVAILABLE",
          "The pinned native Uno compiler or Ctags could not be verified. Check the helper's local toolchain configuration.",
          503,
          false,
          { cause: error }
        );
      }
    }

    return {
      nativeUno,
      coreVersion: installedCore.installed_version,
      profile: nativeUno ? NATIVE_UNO_TOOLCHAIN_PROFILE : `arduino-cli-${cliVersionResult.VersionString}/arduino-avr-${installedCore.installed_version}`
    };
  }

  private async listInstalledLibraries(fqbn: string, signal?: AbortSignal) {
    const libraryList = await this.runJson(
      ["lib", "list", "--all", "--fqbn", fqbn, "--format", "json"],
      cliLibraryListSchema,
      "library list",
      "COMPILER_UNAVAILABLE",
      signal
    );
    const libraries = new Map<string, { name: string; version: string }>();
    for (const entry of libraryList.installed_libraries) {
      if (!SAFE_LIBRARY_NAME_PATTERN.test(entry.library.name) || !VERSION_PATTERN.test(entry.library.version)) continue;
      const key = entry.library.name.toLocaleLowerCase();
      if (!libraries.has(key)) libraries.set(key, { name: entry.library.name, version: entry.library.version });
    }
    if (libraries.size > 512) {
      throw new CompilerBridgeError("COMPILER_OUTPUT_LIMIT", "Installed library metadata exceeds the local compiler limit.", 502);
    }
    return [...libraries.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  private async inspectCompilerIdentity(
    fqbn: string,
    expectedCoreVersion: string,
    nativeUno: NativeUnoToolchain | undefined,
    signal: AbortSignal | undefined,
    verifyExecutable: boolean
  ) {
    let requestRoot: string;
    try {
      requestRoot = await mkdtemp(join(this.tempRoot, "abl-compiler-profile-"));
    } catch (error) {
      throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The compiler profile workspace could not be created.", 503, false, {
        cause: error
      });
    }
    const sketchDir = join(requestRoot, "Probe");
    const buildDir = join(requestRoot, "build");
    const outputDir = join(requestRoot, "output");
    let primaryError: unknown;
    try {
      await Promise.all([
        mkdir(sketchDir, { recursive: true, mode: 0o700 }),
        mkdir(buildDir, { recursive: true, mode: 0o700 }),
        mkdir(outputDir, { recursive: true, mode: 0o700 })
      ]);
      await writeFile(join(sketchDir, "Probe.ino"), "void setup() {}\nvoid loop() {}\n", { encoding: "utf8", mode: 0o600 });
      const properties = await this.runJson(
        [
          "compile",
          "--fqbn",
          fqbn,
          ...(verifyExecutable ? ["--clean"] : ["--show-properties=expanded"]),
          ...(nativeUno?.buildArguments ?? []),
          "--build-path",
          buildDir,
          "--output-dir",
          outputDir,
          "--json",
          sketchDir
        ],
        cliCompileResultSchema,
        "compiler properties",
        "COMPILER_UNAVAILABLE",
        signal,
        Math.min(this.timeoutMs, nativeUno ? NATIVE_COMPILER_READINESS_TIMEOUT_MS : COMPILER_READINESS_TIMEOUT_MS)
      );
      if (!properties.success && verifyExecutable) {
        throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The Arduino Uno compiler could not build its setup check.", 503, true);
      }
      if (
        !properties.success ||
        properties.builder_result.board_platform.id !== "arduino:avr" ||
        properties.builder_result.board_platform.version !== expectedCoreVersion
      ) {
        throw new CompilerBridgeError("COMPILER_PROTOCOL_ERROR", "Arduino CLI returned an unexpected compiler profile.", 502);
      }
      return compilerIdentity(properties.builder_result.build_properties, nativeUno);
    } catch (error) {
      primaryError = error;
      if (error instanceof CompilerBridgeError) {
        if (verifyExecutable && ["COMPILER_UNAVAILABLE", "COMPILER_TIMEOUT"].includes(error.code)) {
          const recovery = nativeUno
            ? "Check that the helper's pinned native AVR GCC and Ctags are installed and runnable."
            : process.platform === "darwin" && process.arch === "arm64"
            ? "Check that the AVR toolchain is installed and macOS can run its Intel compiler (Rosetta)."
            : "Check that the Arduino AVR core and its compiler are installed and runnable.";
          throw new CompilerBridgeError(
            "COMPILER_UNAVAILABLE",
            `The Arduino Uno compiler could not build its setup check. ${recovery} Then check the compiler again. Quick Preview is still available.`,
            503,
            true,
            { cause: error }
          );
        }
        throw error;
      }
      throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The installed compiler identity could not be inspected.", 503, false, {
        cause: error
      });
    } finally {
      try {
        await rm(requestRoot, { recursive: true, force: true });
      } catch (error) {
        if (!primaryError) {
          throw new CompilerBridgeError("COMPILER_UNAVAILABLE", "The compiler profile workspace could not be removed safely.", 500, false, {
            cause: error
          });
        }
      }
    }
  }

  private async runJson<T>(
    args: readonly string[],
    schema: z.ZodType<T>,
    label: string,
    failureCode: "COMPILER_UNAVAILABLE" | "COMPILE_ERROR",
    signal?: AbortSignal,
    timeout = this.timeoutMs
  ): Promise<T> {
    throwIfAborted(signal);
    let result: { stdout: string; stderr: string };
    try {
      result = await this.run(this.cliPath, args, {
        timeout,
        maxBuffer: this.maxOutputBytes,
        signal
      });
    } catch (error) {
      mapCliFailure(error, failureCode, signal);
    }
    throwIfAborted(signal);
    return parseJsonOutput(schema, result!.stdout, label);
  }
}
