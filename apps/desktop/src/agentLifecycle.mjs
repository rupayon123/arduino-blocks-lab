import { execFile } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_AGENT_PORT = 47631;
export const DESKTOP_AGENT_ORIGIN = "abl://app";
export const AGENT_HEALTH_IDENTITY = "arduino-blocks-lab.local-agent";
export const AGENT_HEALTH_CONTRACT_VERSION = 1;
export const BUNDLED_ARDUINO_CLI_VERSION = "1.5.1";
export const BUNDLED_ARDUINO_CLI_COMMIT = "01f3d4f2b";
export const BUNDLED_ARDUINO_UNO_PROFILE = "arduino-cli-1.5.1/arduino-avr-1.8.8";
const NATIVE_UNO_TOOLCHAIN_PROFILE = "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11";
const DEFAULT_START_TIMEOUT_MS = 12_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const COMPILER_DIAGNOSTIC_TIMEOUT_MS = 75_000;

function assertAgentPort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Desktop local-agent port must be an integer from 1024 to 65535.");
  }
}

export function validateAgentHealthPayload(value, expectedPort) {
  assertAgentPort(expectedPort);
  const incompatible = (detail) => {
    throw new Error(`Incompatible local helper on port ${expectedPort}: ${detail}`);
  };
  if (!value || typeof value !== "object" || Array.isArray(value)) incompatible("health response is not an object.");
  if (value.ok !== true) incompatible("health status is not ready.");
  if (value.identity !== AGENT_HEALTH_IDENTITY) incompatible("agent identity does not match.");
  if (value.healthContractVersion !== AGENT_HEALTH_CONTRACT_VERSION) incompatible("health contract version does not match.");
  if (value.port !== expectedPort) incompatible("reported port does not match the requested port.");
  if (value.bindHost !== "127.0.0.1") incompatible("helper is not bound to exact IPv4 loopback.");
  if (value.pairingRequired !== true) incompatible("session pairing is not required.");
  if (value.uploadConfirmationRequired !== true) incompatible("one-time upload confirmation is not required.");
  if (
    !Array.isArray(value.allowedOrigins) ||
    value.allowedOrigins.some((origin) => typeof origin !== "string") ||
    !value.allowedOrigins.includes(DESKTOP_AGENT_ORIGIN)
  ) {
    incompatible("desktop renderer origin is not explicitly allowed.");
  }
  return value;
}

export function arduinoCliCandidates({
  resourcesPath,
  appPath,
  isPackaged,
  platform = process.platform,
  env = process.env
} = {}) {
  const executableName = platform === "win32" ? "arduino-cli.exe" : "arduino-cli";
  const candidates = [];

  if (isPackaged === true) {
    if (resourcesPath) {
      candidates.push(path.join(resourcesPath, "arduino-toolchain", "bin", executableName));
    }
    // A packaged app claims and signs one exact bundled CLI resource. Falling
    // back to an arbitrary PATH/Homebrew executable would make that claim
    // false and could silently change the compiler/upload boundary.
    return [...new Set(candidates)];
  }

  if (isPackaged === false && appPath) {
    candidates.push(path.join(appPath, "generated", "arduino-toolchain", "bin", executableName));
  } else if (resourcesPath) {
    candidates.push(path.join(resourcesPath, "arduino-toolchain", "bin", executableName));
  }
  if (env.ARDUINO_CLI_PATH && path.isAbsolute(env.ARDUINO_CLI_PATH)) {
    candidates.push(env.ARDUINO_CLI_PATH);
  }
  for (const directory of String(env.PATH ?? "").split(path.delimiter)) {
    if (directory && path.isAbsolute(directory)) candidates.push(path.join(directory, executableName));
  }
  if (platform === "darwin") {
    candidates.push("/opt/homebrew/bin/arduino-cli", "/usr/local/bin/arduino-cli");
  } else if (platform === "linux") {
    candidates.push("/usr/local/bin/arduino-cli", "/usr/bin/arduino-cli");
  }

  return [...new Set(candidates)];
}

export function validateArduinoCliIdentity(value, { exactBundled = false } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Arduino CLI identity response is not an object.");
  }
  const application = value.Application;
  const version = value.VersionString;
  const commit = value.Commit;
  if (
    application !== "arduino-cli" ||
    typeof version !== "string" || !version.trim() ||
    typeof commit !== "string" || !commit.trim()
  ) {
    throw new Error("Arduino CLI identity response is incomplete or belongs to another executable.");
  }
  if (
    exactBundled &&
    (version !== BUNDLED_ARDUINO_CLI_VERSION || commit !== BUNDLED_ARDUINO_CLI_COMMIT)
  ) {
    throw new Error(
      `Arduino CLI identity must be exact bundled ${BUNDLED_ARDUINO_CLI_VERSION}/${BUNDLED_ARDUINO_CLI_COMMIT}.`
    );
  }
  return { version, commit };
}

async function probeArduinoCli(candidate, { exactBundled = false } = {}) {
  const result = await execFileAsync(candidate, ["version", "--format", "json"], {
    encoding: "utf8",
    timeout: 5_000,
    maxBuffer: 128 * 1024,
    windowsHide: true
  });
  let payload;
  try {
    payload = JSON.parse(String(result.stdout || ""));
  } catch {
    throw new Error("Arduino CLI identity response is not valid JSON.");
  }
  return validateArduinoCliIdentity(payload, { exactBundled });
}

export async function discoverArduinoCli({ candidates, probe = probeArduinoCli, exactBundled = false } = {}) {
  for (const candidate of candidates ?? arduinoCliCandidates()) {
    try {
      return { path: candidate, version: await probe(candidate, { exactBundled }) };
    } catch {
      // Discovery is intentionally exhaustive. Diagnostics name the blocker
      // only after every explicit and conventional install path has failed.
    }
  }
  return undefined;
}

async function fetchJson(fetchImpl, url, options = {}, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      const error = new Error(payload?.error || `${response.status} ${response.statusText}`.trim());
      error.code = payload?.code;
      throw error;
    }
    return payload;
  } finally {
    clearTimeout(timeout);
  }
}

async function inspectAgentHealth(baseUrl, expectedPort, fetchImpl, timeoutMs = 1_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(`${baseUrl}/health`, { signal: controller.signal });
  } catch (error) {
    return { status: "unavailable", error };
  } finally {
    clearTimeout(timeout);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { status: "incompatible", error: new Error(`Incompatible local helper on port ${expectedPort}: health response is not JSON.`) };
  }
  if (!response.ok) {
    return {
      status: "incompatible",
      error: new Error(`Incompatible local helper on port ${expectedPort}: health endpoint returned HTTP ${response.status}.`)
    };
  }
  try {
    return { status: "compatible", health: validateAgentHealthPayload(payload, expectedPort) };
  } catch (error) {
    return { status: "incompatible", error };
  }
}

async function pairedRpc(baseUrl, token, method, fetchImpl) {
  return fetchJson(fetchImpl, `${baseUrl}/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: DESKTOP_AGENT_ORIGIN,
      "X-ABL-Session": token
    },
    body: JSON.stringify({ method, params: {} })
  }, method === "compiler.describe" ? COMPILER_DIAGNOSTIC_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS);
}

function portFromBaseUrl(baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Desktop local-agent URL must be an exact IPv4 loopback HTTP origin.");
  }
  const port = Number(parsed.port);
  assertAgentPort(port);
  return port;
}

export async function collectAgentDiagnostics({
  baseUrl,
  expectedPort,
  expectedCliPath,
  exactBundledCli = false,
  verifyCompiler = true,
  fetchImpl = fetch
} = {}) {
  let port;
  try {
    port = expectedPort ?? portFromBaseUrl(baseUrl);
  } catch (error) {
    return {
      agentReady: false,
      cliReady: false,
      compilerReady: false,
      agentError: error instanceof Error ? error.message : String(error)
    };
  }
  const health = await inspectAgentHealth(baseUrl, port, fetchImpl);
  if (health.status !== "compatible") {
    return {
      agentReady: false,
      cliReady: false,
      compilerReady: false,
      agentError: health.status === "incompatible"
        ? health.error instanceof Error ? health.error.message : String(health.error)
        : `The local helper did not answer at ${baseUrl}.`
    };
  }

  try {
    const session = await fetchJson(fetchImpl, `${baseUrl}/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: DESKTOP_AGENT_ORIGIN
      },
      body: JSON.stringify({ client: "desktop-diagnostics" })
    });
    const token = session?.data?.token;
    if (typeof token !== "string" || !token) throw new Error("The local helper did not issue a desktop session.");

    const status = await pairedRpc(baseUrl, token, "agent.status", fetchImpl);
    const cliReady = status?.data?.available === true;
    if (!cliReady) {
      return {
        agentReady: true,
        cliReady: false,
        compilerReady: false,
        cliPath: status?.data?.cli,
        cliError: status?.data?.error || "Arduino CLI is not installed or is not executable."
      };
    }
    if (exactBundledCli) {
      if (!expectedCliPath || status?.data?.cli !== expectedCliPath) {
        return {
          agentReady: true,
          cliReady: false,
          compilerReady: false,
          cliPath: status?.data?.cli,
          cliError: "The helper is not using the exact bundled Arduino CLI path. Close the conflicting helper and reopen the app."
        };
      }
      try {
        validateArduinoCliIdentity(status?.data?.version, { exactBundled: true });
      } catch (error) {
        return {
          agentReady: true,
          cliReady: false,
          compilerReady: false,
          cliPath: status?.data?.cli,
          cliError: error instanceof Error ? error.message : String(error)
        };
      }
    }

    if (!verifyCompiler) {
      return {
        agentReady: true,
        cliReady: true,
        compilerReady: false,
        compilerDeferred: true,
        cliPath: status?.data?.cli,
        cliVersion: status?.data?.version
      };
    }

    try {
      const compiler = await pairedRpc(baseUrl, token, "compiler.describe", fetchImpl);
      const exactUnoTarget = Array.isArray(compiler?.data?.targets)
        ? compiler.data.targets.find(
            (target) =>
              target?.fqbn === "arduino:avr:uno" &&
              (target?.toolchainProfile === BUNDLED_ARDUINO_UNO_PROFILE ||
                (target?.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE &&
                  target?.compiler === "avr-g++" && target?.compilerVersion === "15.1.0"))
          )
        : undefined;
      if (!exactUnoTarget) {
        return {
          agentReady: true,
          cliReady: true,
          compilerReady: false,
          cliPath: status?.data?.cli,
          cliVersion: status?.data?.version,
          compilerError: `compiler.describe did not prove the exact Arduino Uno profile ${BUNDLED_ARDUINO_UNO_PROFILE}.`,
          compiler: compiler?.data
        };
      }
      return {
        agentReady: true,
        cliReady: true,
        compilerReady: true,
        cliPath: status?.data?.cli,
        cliVersion: status?.data?.version,
        toolchainProfile: exactUnoTarget.toolchainProfile,
        compiler: compiler?.data
      };
    } catch (error) {
      return {
        agentReady: true,
        cliReady: true,
        compilerReady: false,
        cliPath: status?.data?.cli,
        cliVersion: status?.data?.version,
        compilerError: error instanceof Error ? error.message : String(error),
        compilerErrorCode: error?.code
      };
    }
  } catch (error) {
    return {
      agentReady: true,
      cliReady: false,
      compilerReady: false,
      agentError: error instanceof Error ? error.message : String(error)
    };
  }
}

export function describeHardwareReadiness(diagnostics) {
  if (!diagnostics?.agentReady) {
    return {
      kind: "blocked",
      title: "Hardware helper could not start",
      message: "Virtual Arduino simulation is ready, but real-board compile and upload are unavailable.",
      detail: diagnostics?.agentError || "Reopen the app, then use Hardware Setup Status from the application menu."
    };
  }
  if (!diagnostics.cliReady) {
    return {
      kind: "blocked",
      title: "Bundled Arduino tools need repair",
      message: "Virtual Arduino simulation is ready. The bundled Arduino CLI could not start.",
      detail: [
        "The desktop app includes Arduino CLI 1.5.1 and starts its secure local helper automatically; no repository clone, Node.js installation, npm command, or Terminal window is required.",
        "Reinstall this desktop build to restore its verified Arduino CLI resource.",
        diagnostics.cliError ? `Diagnostic: ${diagnostics.cliError}` : undefined
      ].filter(Boolean).join("\n\n")
    };
  }
  if (!diagnostics.compilerReady) {
    return {
      kind: "setup",
      title: "Uno toolchain setup is needed",
      message: "Arduino CLI was found, but the exact Uno compiler profile is not ready yet.",
      detail: [
        "Open Hardware setup in Test or Upload to check the Arduino AVR core and project libraries. Then run Hardware Setup Status again.",
        "The stock Uno compiler is Intel-only. On Apple Silicon, use the native profile or Rosetta where macOS supports it.",
        diagnostics.compilerError ? `Diagnostic: ${diagnostics.compilerError}` : undefined
      ].filter(Boolean).join("\n\n")
    };
  }
  return {
    kind: "ready",
    title: "Uno compiler ready",
    message: "Compiled firmware is available in Test. For a physical transfer, check the upload tool and USB board in Upload.",
    detail: diagnostics.toolchainProfile
      ? `Verified compiler profile: ${diagnostics.toolchainProfile}`
      : "Open Test to compile and run the virtual Uno."
  };
}

async function waitForAgent(baseUrl, expectedPort, fetchImpl, wait, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  do {
    const health = await inspectAgentHealth(baseUrl, expectedPort, fetchImpl);
    if (health.status === "compatible") return true;
    if (health.status === "incompatible") throw health.error;
    await wait(100);
  } while (Date.now() < deadline);
  return false;
}

function defaultWait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitWithTimeout(promise, timeoutMs) {
  let timeout;
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("The bundled helper did not bind its loopback port in time.")),
          timeoutMs
        );
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function bundledAgentEntry({ appPath, resourcesPath, isPackaged }) {
  return isPackaged
    ? path.join(resourcesPath, "agent-runtime", "agent.mjs")
    : path.join(appPath, "generated", "agent-runtime", "agent.mjs");
}

export async function startLocalAgent({
  appPath,
  resourcesPath,
  isPackaged,
  port = DEFAULT_AGENT_PORT,
  env = process.env,
  fetchImpl = fetch,
  discoverCli,
  verifyCompiler = true,
  importModule = (url) => import(url),
  wait = defaultWait,
  startTimeoutMs = DEFAULT_START_TIMEOUT_MS
} = {}) {
  assertAgentPort(port);
  const baseUrl = `http://127.0.0.1:${port}`;
  const cliCandidates = arduinoCliCandidates({ resourcesPath, appPath, isPackaged, env });
  const packagedCliPath = isPackaged ? cliCandidates[0] : undefined;
  if (isPackaged && (!packagedCliPath || !path.isAbsolute(packagedCliPath))) {
    return {
      source: "failed",
      owned: false,
      baseUrl,
      diagnostics: {
        agentReady: false,
        cliReady: false,
        compilerReady: false,
        agentError: "The packaged Arduino CLI resource path is missing or invalid. Reinstall this desktop build."
      },
      stop: async () => {}
    };
  }
  const existingHealth = await inspectAgentHealth(baseUrl, port, fetchImpl, 700);
  if (existingHealth.status === "compatible") {
    const diagnostics = await collectAgentDiagnostics({
      baseUrl,
      expectedPort: port,
      expectedCliPath: packagedCliPath,
      exactBundledCli: isPackaged === true,
      verifyCompiler,
      fetchImpl
    });
    if (isPackaged && !diagnostics.cliReady) {
      return {
        source: "failed",
        owned: false,
        baseUrl,
        diagnostics: {
          ...diagnostics,
          agentReady: false,
          agentError: diagnostics.cliError || "An incompatible helper already owns the desktop port."
        },
        stop: async () => {}
      };
    }
    return {
      source: "existing",
      owned: false,
      baseUrl,
      diagnostics,
      stop: async () => {}
    };
  }
  if (existingHealth.status === "incompatible") {
    return {
      source: "failed",
      owned: false,
      baseUrl,
      diagnostics: {
        agentReady: false,
        cliReady: false,
        compilerReady: false,
        agentError: existingHealth.error instanceof Error ? existingHealth.error.message : String(existingHealth.error)
      },
      stop: async () => {}
    };
  }

  const cliDiscovery = await (discoverCli
    ? discoverCli()
    : discoverArduinoCli({ candidates: cliCandidates, exactBundled: isPackaged === true }));
  if (isPackaged && packagedCliPath) {
    // Pin the bundled helper to the signed resource even when its identity
    // probe fails. This prevents the helper's own default from searching PATH;
    // agent.status then reports the bundled resource as unavailable/repairable.
    env.ARDUINO_CLI_PATH = packagedCliPath;
    env.ABL_EXPECTED_ARDUINO_CLI_VERSION = BUNDLED_ARDUINO_CLI_VERSION;
    env.ABL_EXPECTED_ARDUINO_CLI_COMMIT = BUNDLED_ARDUINO_CLI_COMMIT;
  } else if (cliDiscovery?.path) {
    env.ARDUINO_CLI_PATH = cliDiscovery.path;
  }
  env.ABL_AGENT_PORT = String(port);

  let imported;
  try {
    const entryPath = bundledAgentEntry({ appPath, resourcesPath, isPackaged });
    imported = await importModule(`${pathToFileURL(entryPath).href}?desktop=${Date.now()}`);
    if (imported.agentReady && typeof imported.agentReady.then === "function") {
      await waitWithTimeout(imported.agentReady, startTimeoutMs);
    }
    if (!(await waitForAgent(baseUrl, port, fetchImpl, wait, startTimeoutMs))) {
      throw new Error(`The bundled helper did not answer at ${baseUrl}.`);
    }
    const diagnostics = await collectAgentDiagnostics({
      baseUrl,
      expectedPort: port,
      expectedCliPath: packagedCliPath,
      exactBundledCli: isPackaged === true,
      verifyCompiler,
      fetchImpl
    });
    return {
      source: "bundled",
      owned: true,
      baseUrl,
      cliDiscovery,
      diagnostics,
      stop: typeof imported.stopAgent === "function" ? () => imported.stopAgent() : async () => {}
    };
  } catch (error) {
    if (typeof imported?.stopAgent === "function") {
      try {
        await imported.stopAgent();
      } catch {
        // Preserve the startup failure as the user-facing diagnostic.
      }
    }
    return {
      source: "failed",
      owned: false,
      baseUrl,
      cliDiscovery,
      diagnostics: {
        agentReady: false,
        cliReady: Boolean(cliDiscovery),
        compilerReady: false,
        agentError: error instanceof Error ? error.message : String(error)
      },
      stop: async () => {}
    };
  }
}
