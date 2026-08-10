import { createConnection } from "node:net";

const RUN_ID_PATTERN = /^[0-9a-f]{32}$/u;
const LOOPBACK_HOST = "127.0.0.1";

function validatePort(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Desktop smoke helper port must be an integer from 1024 to 65535.");
  }
  return port;
}

function stdoutLines(stdout) {
  if (typeof stdout !== "string") {
    throw new Error("Desktop smoke stdout must be a string.");
  }
  return stdout.split(/\r?\n/u);
}

function requireSingleMatchingLine(lines, predicate, description) {
  const matches = lines.filter(predicate);
  if (matches.length !== 1) {
    throw new Error(`Desktop smoke is missing one exact ${description}; found ${matches.length}.`);
  }
  return matches[0];
}

function validatePositiveInteger(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function loopbackConnectionIsRefused(port, connectTimeoutMs) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: LOOPBACK_HOST, port });
    let settled = false;
    const timeout = setTimeout(() => finish(false), connectTimeoutMs);

    function finish(refused) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.destroy();
      resolve(refused);
    }

    socket.once("connect", () => finish(false));
    socket.once("error", (error) => finish(error?.code === "ECONNREFUSED"));
  });
}

export function validateSmokeRunId(value) {
  if (typeof value !== "string" || !RUN_ID_PATTERN.test(value)) {
    throw new Error("Desktop smoke run ID must be exactly 32 lowercase hexadecimal characters.");
  }
  return value;
}

export function createShutdownReceipt({ runId, port } = {}) {
  validateSmokeRunId(runId);
  validatePort(port);
  return `ABL_DESKTOP_SMOKE_SHUTDOWN_READY run=${runId} port=${port} helper=stopped window=destroyed`;
}

export async function completeOwnedSmokeShutdown({
  localAgent,
  mainWindow,
  runId,
  port,
  emit = console.log
} = {}) {
  if (localAgent?.source !== "bundled" || localAgent.owned !== true || typeof localAgent.stop !== "function") {
    throw new Error("Packaged smoke can only stop its owned bundled helper.");
  }
  if (
    !mainWindow ||
    typeof mainWindow.destroy !== "function" ||
    typeof mainWindow.isDestroyed !== "function"
  ) {
    throw new Error("Packaged smoke requires a controllable BrowserWindow.");
  }
  if (typeof emit !== "function") {
    throw new Error("Packaged smoke receipt emitter must be a function.");
  }

  await localAgent.stop();
  mainWindow.destroy();
  if (!mainWindow.isDestroyed()) {
    throw new Error("Packaged smoke could not prove that its BrowserWindow was destroyed.");
  }
  const receipt = createShutdownReceipt({ runId, port });
  emit(receipt);
  return receipt;
}

export function validateFunctionalSmokeEvidence({ stdout, port, requireCompiler = false } = {}) {
  validatePort(port);
  if (typeof requireCompiler !== "boolean") {
    throw new Error("Desktop smoke requireCompiler must be a boolean.");
  }
  const lines = stdoutLines(stdout);

  const agentLine = requireSingleMatchingLine(
    lines,
    (line) => line.startsWith("ABL_DESKTOP_AGENT_OK "),
    "bundled-helper marker"
  );
  const expectedAgentLine = requireCompiler
    ? `ABL_DESKTOP_AGENT_OK source=bundled health=ready cli=ready compiler=ready port=${port}`
    : new RegExp(`^ABL_DESKTOP_AGENT_OK source=bundled health=ready cli=ready compiler=(?:ready|blocked) port=${port}$`, "u");
  if (
    typeof expectedAgentLine === "string"
      ? agentLine !== expectedAgentLine
      : !expectedAgentLine.test(agentLine)
  ) {
    throw new Error(
      requireCompiler
        ? "Desktop smoke bundled-helper marker did not prove the required compiler readiness."
        : "Desktop smoke bundled-helper marker did not prove the isolated bundled helper."
    );
  }

  requireSingleMatchingLine(
    lines,
    (line) => new RegExp(
      `^ABL_DESKTOP_SMOKE_OK Arduino Blocks Lab abl://app/index\\.html\\?agentPort=${port} root-text=[1-9][0-9]*$`,
      "u"
    ).test(line),
    "renderer boot marker"
  );
  requireSingleMatchingLine(
    lines,
    (line) => /^ABL_DESKTOP_GENERATED_CODE_OK language=Arduino-C\+\+ editor=[1-9][0-9]*x[1-9][0-9]* worker-factory=local-configured remote-executable=0$/u.test(line),
    "generated-code marker"
  );
  requireSingleMatchingLine(
    lines,
    (line) => line === `ABL_DESKTOP_RENDERER_AGENT_OK port=${port} identity=arduino-blocks-lab.local-agent contract=1 rpc=agent.health`,
    "renderer-agent marker"
  );

  return {
    bundledAgent: true,
    generatedCode: true,
    rendererAgent: true,
    rendererBoot: true,
    compiler: requireCompiler ? "verified" : "not-required"
  };
}

export function validateShutdownReceipt({ stdout, runId, port } = {}) {
  const expected = createShutdownReceipt({ runId, port });
  return requireSingleMatchingLine(
    stdoutLines(stdout),
    (line) => line === expected,
    "shutdown receipt"
  );
}

export async function waitForStableClosedPort({
  port,
  consecutiveRefusals = 3,
  maxAttempts = 30,
  intervalMs = 100,
  connectTimeoutMs = 250
} = {}) {
  validatePort(port);
  validatePositiveInteger(consecutiveRefusals, "consecutiveRefusals");
  validatePositiveInteger(maxAttempts, "maxAttempts");
  validatePositiveInteger(connectTimeoutMs, "connectTimeoutMs");
  if (!Number.isInteger(intervalMs) || intervalMs < 0) {
    throw new Error("intervalMs must be a non-negative integer.");
  }

  let stableRefusals = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (await loopbackConnectionIsRefused(port, connectTimeoutMs)) {
      stableRefusals += 1;
      if (stableRefusals >= consecutiveRefusals) return true;
    } else {
      stableRefusals = 0;
    }
    if (attempt + 1 < maxAttempts && intervalMs > 0) await wait(intervalMs);
  }
  return false;
}

export function validateSmokeOutcome({
  stdout,
  runId,
  port,
  requireCompiler = false,
  exitCode,
  signal,
  portClosed,
  timedOut = false,
  forcedByHarness = false
} = {}) {
  validateFunctionalSmokeEvidence({ stdout, port, requireCompiler });
  const shutdownReceipt = validateShutdownReceipt({ stdout, runId, port });

  if (timedOut) {
    throw new Error("Packaged desktop smoke timed out; cleanup cannot turn a timeout into a pass.");
  }
  if (portClosed !== true) {
    throw new Error("Packaged desktop smoke did not prove the helper port was stable and closed.");
  }

  if (signal === "SIGKILL") {
    if (forcedByHarness !== true) {
      throw new Error("Packaged desktop smoke received SIGKILL that was not initiated by the smoke harness.");
    }
    return {
      ok: true,
      forcedFixtureReap: true,
      exitMode: "forced-smoke-fixture",
      shutdownReceipt
    };
  }
  if (signal) {
    throw new Error(`Packaged desktop smoke ended from unexpected signal ${signal}.`);
  }
  if (exitCode !== 0) {
    throw new Error(`Packaged desktop smoke failed with exit ${String(exitCode)}.`);
  }

  return {
    ok: true,
    forcedFixtureReap: false,
    exitMode: "natural",
    shutdownReceipt
  };
}
