#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { boardPortStatus, parseDetectedPorts, portMatchesTarget } from "../apps/web/src/detectedPorts.ts";

const cli = process.env.ARDUINO_CLI_PATH || "arduino-cli";
const port = Number(process.env.ABL_AGENT_PORT ?? 47631);
const agentBase = `http://127.0.0.1:${port}`;
const uno = "arduino:avr:uno";
const rpcTimeoutMs = 45_000;
let sessionToken = "";

function fail(message) {
  console.error(`FAIL: ${message}`);
}

function ok(message) {
  console.log(`OK: ${message}`);
}

function formatCliTroubleshootHint(message) {
  if (message.includes("invalid path creating config dir") || message.includes("operation not permitted")) {
    return "Hint: set ARDUINO_CLI_PATH or ARDUINO_DATA_DIR/ARDUINO_USER_DIR to a writable folder and rerun preflight.";
  }
  return "Next: install Arduino CLI and rerun this command.";
}

async function checkUrl(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return response.ok;
  } catch {
    return false;
  }
}

function runTool(program, args) {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 5000
  });

  if (result.error) {
    if (process.platform === "darwin" && process.arch === "arm64" && result.error.errno === -86) {
      throw new Error("The installed executable is incompatible with this Apple Silicon Mac.");
    }
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `Tool exited with status ${result.status}`);
  }

  return result.stdout || result.stderr || "";
}

function checkUnoUploader(status, compilerProfile) {
  const nativeProfile = compilerProfile?.includes("/native-avr-gcc-");
  if (status || nativeProfile) {
    if (status?.kind !== "native-avrdude" || status.integrity !== "verified") {
      throw new Error("The helper has not verified the pinned native AVRDUDE files.");
    }
    if (status.startup !== "ready" || typeof status.version !== "string" || !status.version) {
      throw new Error("The paired helper has not verified native AVRDUDE startup.");
    }
    if (compilerProfile && !nativeProfile) {
      throw new Error("The helper's uploader and compiler profiles disagree.");
    }
    return `native AVRDUDE ${status.version}`;
  }

  const board = JSON.parse(runTool(cli, ["board", "details", "--fqbn", uno, "--show-properties=expanded", "--json"]));
  const pathPrefix = "runtime.tools.avrdude.path=";
  const uploaderRoot = board.build_properties?.find((property) => property.startsWith(pathPrefix))?.slice(pathPrefix.length);
  if (!uploaderRoot || !isAbsolute(uploaderRoot)) {
    throw new Error("Arduino CLI did not resolve the Uno uploader path.");
  }
  const executable = process.platform === "win32" ? "avrdude.exe" : "avrdude";
  const version = runTool(join(uploaderRoot, "bin", executable), ["--version"]);
  if (!/^avrdude\b/im.test(version)) throw new Error("The Uno uploader did not report an AVRDUDE version.");
  return version.trim().split("\n")[0];
}

async function postRpc(method, params = {}) {
  if (!sessionToken) {
    const sessionResponse = await fetch(`${agentBase}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: "preflight" }),
      signal: AbortSignal.timeout(5000)
    });
    const sessionPayload = await sessionResponse.json();
    if (!sessionResponse.ok || !sessionPayload.ok || typeof sessionPayload.data?.token !== "string") {
      throw new Error(sessionPayload.error || `Agent pairing failed ${sessionResponse.status} ${sessionResponse.statusText}`);
    }
    sessionToken = sessionPayload.data.token;
  }

  const response = await fetch(`${agentBase}/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ABL-Session": sessionToken },
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(method === "compiler.describe" ? 75_000 : rpcTimeoutMs)
  });

  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `${method} returned HTTP ${response.status}`);
  }
  return payload;
}

function toTableRow(left, right) {
  const cleanLeft = String(left).padEnd(30, " ");
  return `${cleanLeft} ${right}`;
}

async function run() {
  console.log(`Arduino Blocks Lab hardware preflight (port ${port})`);
  console.log("----------------------------------------");

  let cliVersion;
  try {
    cliVersion = runTool(cli, ["version"]).trim().split("\n")[0] || "Version available";
    ok(`arduino-cli detected at \"${cli}\"`);
    ok(`arduino-cli reports: ${cliVersion}`);
  } catch (error) {
    fail(`arduino-cli not available: ${error instanceof Error ? error.message : String(error)}`);
    console.log(formatCliTroubleshootHint(String(error instanceof Error ? error.message : String(error))));
    return 1;
  }

  const healthOk = await checkUrl(`${agentBase}/health`);
  if (!healthOk) {
    fail(`agent not reachable at ${agentBase}`);
    console.log("Next: start the helper with npm run agent and keep it running.");
    return 1;
  }
  ok(`agent reachable at ${agentBase}`);

  const status = await postRpc("agent.status");
  const detail = status.data;
  if (!detail?.available) {
    fail(`agent is online but Arduino CLI status is not available: ${detail?.error ?? "unknown"}`);
    console.log("Next: restart agent after installing CLI and try again.");
    return 1;
  }
  ok(`agent + CLI handshake ok (${detail.cli})`);

  const boards = await postRpc("boards.detect");
  const ports = parseDetectedPorts(boards.data);
  const unoPorts = ports.filter((device) => device.protocol === "serial" && portMatchesTarget(device, uno));
  ok(`board detection returned ${ports.length} port entr${ports.length === 1 ? "y" : "ies"}`);

  const indexResult = await postRpc("indexes.list");
  const urls = indexResult.data?.urls;
  if (Array.isArray(urls)) {
    console.log(toTableRow("Board manager URLs", `${urls.length} configured`));
    if (urls.length > 0) {
      for (const indexUrl of urls) {
        console.log(`  - ${indexUrl}`);
      }
    }
  } else {
    console.log(toTableRow("Board manager URLs", "available but unreadable"));
  }

  console.log("----------------------------------------");
  console.log("Result summary:");

  if (unoPorts.length === 0) {
    console.log(`INFO: No recognized USB Uno. ${boardPortStatus(ports, "", uno)}`);
    console.log("Next: connect an Arduino Uno with a USB data cable, then run preflight again.");
  } else {
    for (const device of unoPorts) {
      ok(`recognized Uno at ${device.address} (${device.label})`);
    }
    if (unoPorts.length > 1) {
      console.log("INFO: Several Unos are connected. Choose the intended USB port in Upload.");
    }
  }

  let compilerProfile;
  try {
    const { data } = await postRpc("compiler.describe");
    const targets = Array.isArray(data?.targets) ? data.targets : [];
    const target = targets.find((entry) => entry?.fqbn === uno);
    if (!target?.toolchainProfile || !target.compiler || !target.compilerVersion) {
      throw new Error("the helper did not return a verified Uno compiler profile");
    }
    ok(`Uno compiler passed its setup build (${target.compiler} ${target.compilerVersion} via ${target.toolchainProfile})`);
    compilerProfile = target.toolchainProfile;
  } catch (error) {
    console.log(`INFO: Uno compiler is unavailable. ${error instanceof Error ? error.message : String(error)}`);
    console.log("Next: open Hardware setup, then check the Uno compiler again.");
  }

  let uploaderReady = false;
  try {
    ok(`Uno upload tool starts (${checkUnoUploader(detail.unoUploader, compilerProfile)})`);
    uploaderReady = true;
  } catch (error) {
    console.log(`INFO: Uno upload tool is unavailable. ${error instanceof Error ? error.message.trim() : String(error)}`);
    console.log("Next: check Uno hardware support in Hardware setup.");
  }

  if (unoPorts.length > 0 && compilerProfile && uploaderReady) {
    console.log("READY_FOR_REAL_UPLOAD_TEST=1");
  }
  return 0;
}

run()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    fail(`preflight crashed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
