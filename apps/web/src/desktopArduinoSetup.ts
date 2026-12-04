import {
  agentRpc,
  type AgentResponse,
  type AgentRpcOptions
} from "./agentClient";
import {
  describeLocalAgentCompiler,
  NATIVE_UNO_TOOLCHAIN_PROFILE,
  type CompilerAgentRpc,
  type CompilerLibrary,
  type LocalAgentCompilerCapabilities
} from "./compilerAdapter";

export const DESKTOP_ARDUINO_CLI_VERSION = "1.5.1" as const;
export const DESKTOP_UNO_CORE_VERSION = "1.8.8" as const;
export const DESKTOP_UNO_FQBN = "arduino:avr:uno" as const;
export const DESKTOP_UNO_CORE = "arduino:avr" as const;
export const DESKTOP_SETUP_RPC_TIMEOUT_MS = 300_000;

type SetupRpc = (
  method: string,
  params?: Record<string, unknown>,
  options?: AgentRpcOptions
) => Promise<AgentResponse<unknown>>;

type DescribeCompiler = (rpc: CompilerAgentRpc) => Promise<LocalAgentCompilerCapabilities>;

type PrepareDesktopArduinoUnoInput = {
  installCore: boolean;
  libraries: readonly CompilerLibrary[];
  rpc?: SetupRpc;
  describe?: DescribeCompiler;
};

const setupRpcOptions = {
  timeoutMs: DESKTOP_SETUP_RPC_TIMEOUT_MS,
  maxAttempts: 1
} as const;

export function isDesktopAppUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return (
      url.protocol === "abl:" &&
      url.hostname === "app" &&
      url.host === "app" &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

async function requireMutation(
  rpc: SetupRpc,
  method: string,
  params?: Record<string, unknown>
): Promise<void> {
  const response = await rpc(method, params, setupRpcOptions);
  if (!response.ok) {
    throw new Error(response.error?.trim() || `${method} did not complete.`);
  }
}

export function hasExactDesktopArduinoUnoProfile(
  capabilities: LocalAgentCompilerCapabilities | null | undefined
): boolean {
  const expectedProfile = `arduino-cli-${DESKTOP_ARDUINO_CLI_VERSION}/arduino-avr-${DESKTOP_UNO_CORE_VERSION}`;
  return Boolean(
    capabilities?.targets.some(
      (candidate) => candidate.fqbn === DESKTOP_UNO_FQBN &&
        (candidate.toolchainProfile === expectedProfile || candidate.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE)
    )
  );
}

export function hasExactDesktopArduinoLibraries(
  capabilities: LocalAgentCompilerCapabilities | null | undefined,
  libraries: readonly CompilerLibrary[]
): boolean {
  const target = capabilities?.targets.find((candidate) => candidate.fqbn === DESKTOP_UNO_FQBN);
  if (!target) return false;
  const installed = new Map(
    target.libraries.map((library) => [library.name.trim().toLocaleLowerCase(), library.version])
  );
  return libraries.every(
    (library) => installed.get(library.name.trim().toLocaleLowerCase()) === library.version
  );
}

function requireExactReadiness(
  capabilities: LocalAgentCompilerCapabilities,
  libraries: readonly CompilerLibrary[]
): void {
  const expectedProfile = `arduino-cli-${DESKTOP_ARDUINO_CLI_VERSION}/arduino-avr-${DESKTOP_UNO_CORE_VERSION}`;
  const target = capabilities.targets.find((candidate) => candidate.fqbn === DESKTOP_UNO_FQBN);
  if (!target || !hasExactDesktopArduinoUnoProfile(capabilities)) {
    throw new Error(`compiler.describe did not prove the exact ${expectedProfile} Arduino Uno profile.`);
  }

  if (!hasExactDesktopArduinoLibraries(capabilities, libraries)) {
    const missing = libraries.find((library) => {
      const installed = target.libraries.find(
        (candidate) => candidate.name.trim().toLocaleLowerCase() === library.name.trim().toLocaleLowerCase()
      );
      return installed?.version !== library.version;
    });
    throw new Error(`compiler.describe did not prove ${missing?.name ?? "the requested library"}@${missing?.version ?? "version"}.`);
  }
}

export async function prepareDesktopArduinoUno({
  installCore,
  libraries,
  rpc = agentRpc,
  describe = (compilerRpc) => describeLocalAgentCompiler(compilerRpc)
}: PrepareDesktopArduinoUnoInput): Promise<LocalAgentCompilerCapabilities> {
  if (installCore) {
    await requireMutation(rpc, "indexes.update");
    await requireMutation(rpc, "cores.install", {
      core: DESKTOP_UNO_CORE,
      version: DESKTOP_UNO_CORE_VERSION
    });
  }

  if (libraries.length > 0) {
    await requireMutation(rpc, "libraries.install", {
      libraries: libraries.map((library) => `${library.name}@${library.version}`)
    });
  }

  const capabilities = await describe(rpc);
  requireExactReadiness(capabilities, libraries);
  return capabilities;
}
