import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { extractFile, listPackage } from "@electron/asar";
import {
  createShutdownReceipt,
  validateSmokeOutcome,
  waitForStableClosedPort
} from "../src/smokeProtocol.mjs";
import {
  ARDUINO_CLI_RELEASE,
  expectedArduinoToolchainManifest
} from "./arduinoToolchain.mjs";

if (process.platform !== "darwin") {
  throw new Error("The current desktop smoke script verifies the macOS package produced by this first desktop target.");
}

const requestedPackage = path.resolve(
  process.argv[2] ?? path.join("out", "Arduino Blocks Lab-darwin-arm64")
);
const desktopRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let extractedPackageRoot;
let smokeProfile;
let packageRoot = requestedPackage;
if (requestedPackage.endsWith(".zip")) {
  extractedPackageRoot = await mkdtemp(path.join(tmpdir(), "abl-desktop-zip-smoke-"));
  try {
    runChecked("/usr/bin/ditto", ["-x", "-k", requestedPackage, extractedPackageRoot], "Desktop ZIP extraction");
  } catch (error) {
    await rm(extractedPackageRoot, { recursive: true, force: true });
    throw error;
  }
  packageRoot = extractedPackageRoot;
}
const appRoot = path.join(packageRoot, "Arduino Blocks Lab.app");
const contentsRoot = path.join(appRoot, "Contents");
const resourcesRoot = path.join(contentsRoot, "Resources");
const executable = path.join(contentsRoot, "MacOS", "Arduino Blocks Lab");
const appAsarPath = path.join(resourcesRoot, "app.asar");

function runChecked(command, args, description) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `${description} failed with exit ${result.status}. ${(result.stderr || result.stdout).trim()}`
    );
  }
  return result;
}

async function assertTextFile(filePath, requiredText) {
  const contents = await readFile(filePath, "utf8");
  for (const text of requiredText) {
    if (!contents.includes(text)) {
      throw new Error(`${filePath} is missing required text: ${text}`);
    }
  }
  return Buffer.byteLength(contents);
}

async function assertMissingPath(filePath) {
  try {
    await stat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  throw new Error(`${filePath} must not exist in the packaged source-provenance contract.`);
}

async function fileSha256(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function unusedLoopbackPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  const port = typeof address === "object" && address ? address.port : undefined;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  if (!port) throw new Error("Could not reserve an isolated loopback port for the bundled-agent smoke test.");
  return port;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function createChildExitTracker(child) {
  let settled = false;
  let outcome;
  const promise = new Promise((resolve) => {
    const settle = (value) => {
      if (settled) return;
      settled = true;
      outcome = value;
      resolve(value);
    };
    child.once("error", (error) => settle({ exitCode: null, signal: null, error }));
    child.once("exit", (exitCode, signal) => settle({ exitCode, signal, error: undefined }));
  });
  return { promise, getOutcome: () => outcome };
}

async function waitForOutputMarker({ child, readOutput, marker, timeoutMs }) {
  await new Promise((resolve, reject) => {
    let timeout;
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout.off("data", inspect);
      child.off("close", onClose);
      child.off("error", onError);
    };
    const succeed = () => {
      cleanup();
      resolve();
    };
    const fail = (error) => {
      cleanup();
      reject(error);
    };
    const inspect = () => {
      if (readOutput().includes(marker)) succeed();
    };
    const onClose = (exitCode, signal) => {
      if (readOutput().includes(marker)) succeed();
      else fail(new Error(`Packaged app exited before its shutdown receipt (exit=${exitCode}, signal=${signal ?? "none"}).`));
    };
    const onError = (error) => fail(error);

    child.stdout.on("data", inspect);
    child.once("close", onClose);
    child.once("error", onError);
    timeout = setTimeout(
      () => fail(new Error(`Packaged app smoke timed out before its shutdown receipt after ${timeoutMs}ms.`)),
      timeoutMs
    );
    inspect();
  });
}

async function waitForExit(exitPromise, timeoutMs) {
  return Promise.race([
    exitPromise,
    wait(timeoutMs).then(() => undefined)
  ]);
}

function killOwnedFixtureGroup(child) {
  if (!child?.pid) return false;
  try {
    process.kill(-child.pid, "SIGKILL");
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

try {

const projectLicenseBytes = await assertTextFile(path.join(resourcesRoot, "ARDUINO_BLOCKS_LAB_LICENSE"), [
  "MIT License",
  "Copyright (c) 2026 Rupayon Haldar"
]);
const projectNoticeBytes = await assertTextFile(path.join(resourcesRoot, "THIRD_PARTY_NOTICES.md"), [
  "AVR8js 0.21.0",
  "Wokwi Elements 1.9.2",
  "Arduino CLI 1.5.1 (macOS ARM64 desktop)"
]);
const electronLicenseBytes = await assertTextFile(path.join(resourcesRoot, "LICENSE"), [
  "Copyright (c) Electron contributors"
]);
const chromiumNoticesPath = path.join(resourcesRoot, "LICENSES.chromium.html");
const chromiumNoticesBytes = (await stat(chromiumNoticesPath)).size;
if (chromiumNoticesBytes < 1_000_000) {
  throw new Error(`${chromiumNoticesPath} is unexpectedly small (${chromiumNoticesBytes} bytes).`);
}

if (!extractedPackageRoot) {
  await assertTextFile(path.join(packageRoot, "LICENSE"), ["Copyright (c) Electron contributors"]);
  const unpackedChromiumNoticesBytes = (await stat(path.join(packageRoot, "LICENSES.chromium.html"))).size;
  if (unpackedChromiumNoticesBytes !== chromiumNoticesBytes) {
    throw new Error("Packaged and unpacked Chromium notice payloads do not match.");
  }
}

const agentRuntimeRoot = path.join(resourcesRoot, "agent-runtime");
const agentEntry = path.join(agentRuntimeRoot, "agent.mjs");
const agentBytes = await readFile(agentEntry);
const agentManifest = JSON.parse(await readFile(path.join(agentRuntimeRoot, "runtime-manifest.json"), "utf8"));
const agentHash = createHash("sha256").update(agentBytes).digest("hex");
if (agentManifest.contract !== "abl-desktop-agent-runtime-v1" || agentManifest.entry !== "agent.mjs") {
  throw new Error("Packaged local-agent runtime has an unexpected manifest contract.");
}
if (agentManifest.sha256 !== agentHash) {
  throw new Error("Packaged local-agent bytes do not match their build manifest.");
}
if (
  agentManifest.bundledArduinoToolchain?.contract !== ARDUINO_CLI_RELEASE.contract ||
  agentManifest.bundledArduinoToolchain?.version !== ARDUINO_CLI_RELEASE.version ||
  agentManifest.bundledArduinoToolchain?.manifest !== "../arduino-toolchain/toolchain-manifest.json"
) {
  throw new Error("Packaged local-agent runtime does not reference the exact separately inventoried Arduino CLI resource.");
}
const agentLicenseBytes = await assertTextFile(path.join(agentRuntimeRoot, "THIRD_PARTY_LICENSES.agent.txt"), [
  "express@",
  "cors@",
  "ws@",
  "zod@",
  "Arduino CLI 1.5.1 is bundled as a separately inventoried desktop resource",
  "That snapshot does not vendor the Go dependency source closure and public redistribution compliance has not been reviewed."
]);

const toolchainRoot = path.join(resourcesRoot, "arduino-toolchain");
const toolchainManifest = JSON.parse(
  await readFile(path.join(toolchainRoot, "toolchain-manifest.json"), "utf8")
);
const expectedToolchainManifest = expectedArduinoToolchainManifest();
if (JSON.stringify(toolchainManifest) !== JSON.stringify(expectedToolchainManifest)) {
  throw new Error("Packaged Arduino CLI resource has an unexpected release or source-provenance manifest.");
}
const toolchainExecutable = path.join(toolchainRoot, toolchainManifest.executable);
const toolchainExecutableStat = await stat(toolchainExecutable);
if (!toolchainExecutableStat.isFile() || (toolchainExecutableStat.mode & 0o111) === 0) {
  throw new Error("Packaged Arduino CLI resource is missing an executable entry point.");
}
const packagedCliSha256 = await fileSha256(toolchainExecutable);
const toolchainLicensePath = path.join(toolchainRoot, toolchainManifest.licenseFile);
const toolchainSourcePath = path.join(toolchainRoot, toolchainManifest.upstreamSourceSnapshot.file);
if (await fileSha256(toolchainLicensePath) !== toolchainManifest.licenseSha256) {
  throw new Error("Packaged Arduino CLI GPL-3.0 license does not match its verified upstream digest.");
}
if (await fileSha256(toolchainSourcePath) !== toolchainManifest.upstreamSourceSnapshot.sha256) {
  throw new Error("Packaged Arduino CLI upstream tag source snapshot does not match its verified digest.");
}
const toolchainSourceBytes = (await stat(toolchainSourcePath)).size;
if (toolchainSourceBytes < 1_000_000) {
  throw new Error(`Packaged Arduino CLI upstream tag source snapshot is unexpectedly small (${toolchainSourceBytes} bytes).`);
}
const sourceProvenanceBytes = await assertTextFile(path.join(toolchainRoot, "SOURCE_PROVENANCE.md"), [
  ARDUINO_CLI_RELEASE.sourceFile,
  ARDUINO_CLI_RELEASE.sourceSha256,
  ARDUINO_CLI_RELEASE.sourceUrl,
  "Scope: upstream tag only",
  "go.mod",
  "go.sum",
  "The Go dependency source closure is not bundled",
  "not certified as a complete GPL Corresponding Source bundle",
  "Public redistribution compliance has not been reviewed"
]);
const sourceProvenanceText = await readFile(path.join(toolchainRoot, "SOURCE_PROVENANCE.md"), "utf8");
if (/complete corresponding source/iu.test(sourceProvenanceText)) {
  throw new Error("Packaged Arduino CLI provenance contains a source-completeness claim forbidden by contract v2.");
}
await assertMissingPath(path.join(toolchainRoot, "SOURCE_OFFER.md"));
const packagedCliVersion = JSON.parse(
  runChecked(toolchainExecutable, ["version", "--format", "json"], "Packaged Arduino CLI version probe").stdout
);
if (
  packagedCliVersion.Application !== ARDUINO_CLI_RELEASE.name ||
  packagedCliVersion.VersionString !== ARDUINO_CLI_RELEASE.version ||
  packagedCliVersion.Commit !== ARDUINO_CLI_RELEASE.commit
) {
  throw new Error("Packaged Arduino CLI executable does not report its pinned version and commit.");
}
const packagedCliFileType = runChecked(
  "/usr/bin/file",
  [toolchainExecutable],
  "Packaged Arduino CLI architecture inspection"
).stdout;
if (!/Mach-O 64-bit executable arm64/u.test(packagedCliFileType)) {
  throw new Error(`Packaged Arduino CLI is not a native ARM64 Mach-O executable: ${packagedCliFileType.trim()}`);
}
runChecked(
  "/usr/bin/codesign",
  ["--verify", "--strict", "--verbose=2", toolchainExecutable],
  "Packaged Arduino CLI signature verification"
);

const asarFiles = listPackage(appAsarPath, { isPack: false }).map((file) => file.replace(/^\/+/, ""));
const requiredMonacoAssetPatterns = {
  editorComponent: /^renderer\/assets\/LocalCodeEditor-[A-Za-z0-9_-]+\.js$/u,
  editorApi: /^renderer\/assets\/editor\.api-[A-Za-z0-9_-]+\.js$/u,
  editorWorker: /^renderer\/assets\/editor\.worker-[A-Za-z0-9_-]+\.js$/u,
  cppLanguage: /^renderer\/assets\/cpp-[A-Za-z0-9_-]+\.js$/u
};
const packagedMonacoAssets = Object.fromEntries(
  Object.entries(requiredMonacoAssetPatterns).map(([name, pattern]) => {
    const matches = asarFiles.filter((file) => pattern.test(file));
    if (matches.length !== 1) {
      throw new Error(`Packaged app must contain exactly one ${name} asset, found ${matches.length}.`);
    }
    return [name, matches[0]];
  })
);
const editorComponentBytes = extractFile(appAsarPath, packagedMonacoAssets.editorComponent);
const editorComponentText = editorComponentBytes.toString("utf8");
if (
  !editorComponentText.includes("./editor.api-") ||
  !editorComponentText.includes("editor.worker-") ||
  !editorComponentText.includes("./cpp-")
) {
  throw new Error("Packaged local code editor does not reference its bundled API, worker, and C++ language assets.");
}
if (/https?:\/\//iu.test(editorComponentText)) {
  throw new Error("Packaged local code editor contains a remote HTTP(S) dependency.");
}

const rendererLicenseRoot = path.join(resourcesRoot, "renderer-licenses");
const rendererLicensePath = path.join(rendererLicenseRoot, "THIRD_PARTY_LICENSES.renderer.txt");
const rendererLicenseBytes = await readFile(rendererLicensePath);
const rendererLicenseText = rendererLicenseBytes.toString("utf8");
const rendererLicenseManifest = JSON.parse(
  await readFile(path.join(rendererLicenseRoot, "renderer-license-manifest.json"), "utf8")
);
const rendererLicenseHash = createHash("sha256").update(rendererLicenseBytes).digest("hex");
if (
  rendererLicenseManifest.contract !== "abl-desktop-renderer-licenses-v1" ||
  rendererLicenseManifest.inventoryFile !== "THIRD_PARTY_LICENSES.renderer.txt"
) {
  throw new Error("Packaged renderer license inventory has an unexpected manifest contract.");
}
if (
  rendererLicenseManifest.inventoryBytes !== rendererLicenseBytes.length ||
  rendererLicenseManifest.inventorySha256 !== rendererLicenseHash
) {
  throw new Error("Packaged renderer license inventory bytes do not match their manifest.");
}
if (rendererLicenseBytes.length < 20_000 || rendererLicenseManifest.moduleCount < 1) {
  throw new Error(
    `Packaged renderer license inventory is unexpectedly incomplete (${rendererLicenseBytes.length} bytes, ${rendererLicenseManifest.moduleCount} modules).`
  );
}
if (rendererLicenseManifest.bundledArduinoToolchain !== false) {
  throw new Error("Renderer inventory must remain scoped to renderer modules and leave Arduino CLI to its separate toolchain inventory.");
}
const requiredRendererPackages = [
  "@monaco-editor/react",
  "@wokwi/elements",
  "avr8js",
  "blockly",
  "jszip",
  "lucide-react",
  "monaco-editor",
  "react",
  "react-dom"
];
const rendererPackageNames = new Set(
  rendererLicenseManifest.dependencies.map((dependency) => dependency.name)
);
for (const packageName of requiredRendererPackages) {
  if (
    !rendererPackageNames.has(packageName) ||
    !rendererLicenseManifest.requiredPackages.includes(packageName) ||
    !rendererLicenseText.includes(`${packageName}@`)
  ) {
    throw new Error(`Packaged renderer license inventory is missing required package ${packageName}.`);
  }
}
if (rendererLicenseText.includes("/Users/") || rendererLicenseText.includes("\\Users\\")) {
  throw new Error("Packaged renderer license inventory leaks an absolute build-host path.");
}

const infoPlist = path.join(contentsRoot, "Info.plist");
const iconFileName = execFileSync(
  "/usr/bin/plutil",
  ["-extract", "CFBundleIconFile", "raw", "-o", "-", infoPlist],
  { encoding: "utf8" }
).trim();
if (!iconFileName) {
  throw new Error("Packaged app has no CFBundleIconFile value.");
}
const packagedIcon = await readFile(path.join(resourcesRoot, iconFileName));
const approvedIcon = await readFile(path.join(desktopRoot, "assets", "app-icon.icns"));
if (!packagedIcon.equals(approvedIcon)) {
  throw new Error(
    `Packaged icon ${iconFileName} still has generic or unexpected bytes instead of the approved Arduino Blocks Lab icon.`
  );
}

runChecked(
  "/usr/bin/codesign",
  ["--verify", "--deep", "--strict", "--verbose=2", appRoot],
  "Strict packaged-app signature verification"
);
const signatureDetails = runChecked(
  "/usr/bin/codesign",
  ["-dv", "--verbose=4", appRoot],
  "Packaged-app signature inspection"
).stderr;
if (!signatureDetails.includes("Signature=adhoc")) {
  throw new Error("Packaged app is not using the expected credential-free ad-hoc signature.");
}
if (!signatureDetails.includes("TeamIdentifier=not set")) {
  throw new Error("Packaged app unexpectedly contains a release-signing team identifier.");
}

console.log(
  `ABL_DESKTOP_RELEASE_RESOURCES_OK project-license=${projectLicenseBytes} project-notices=${projectNoticeBytes} electron-license=${electronLicenseBytes} chromium-notices=${chromiumNoticesBytes} agent=${agentBytes.length} agent-licenses=${agentLicenseBytes} agent-sha256=${agentHash} arduino-cli-contract=${toolchainManifest.contract} arduino-cli=${toolchainManifest.version} arduino-cli-commit=${toolchainManifest.commit} arduino-cli-arch=${toolchainManifest.architecture} arduino-cli-packaged-sha256=${packagedCliSha256} arduino-cli-upstream-sha256=${toolchainManifest.upstreamExecutableSha256} arduino-cli-source-snapshot=${toolchainSourceBytes} arduino-cli-source-provenance=${sourceProvenanceBytes} dependency-source-closure-bundled=${toolchainManifest.upstreamSourceSnapshot.dependencySourceClosureBundled} redistribution-reviewed=${toolchainManifest.upstreamSourceSnapshot.publicRedistributionComplianceReviewed} renderer-licenses=${rendererLicenseBytes.length} renderer-dependencies=${rendererLicenseManifest.dependencies.length} renderer-license-sha256=${rendererLicenseHash} monaco-assets=${Object.values(packagedMonacoAssets).length} monaco-remote=none icon=${iconFileName} signature=valid-adhoc`
);

const isolatedAgentPort = await unusedLoopbackPort();
const smokeRunId = randomBytes(16).toString("hex");
const shutdownReceipt = createShutdownReceipt({ runId: smokeRunId, port: isolatedAgentPort });
const expectCompilerUnavailable = process.env.ABL_DESKTOP_SMOKE_EXPECT_COMPILER_UNAVAILABLE === "1";
smokeProfile = await mkdtemp(path.join(tmpdir(), "abl-desktop-profile-"));
const coreProbe = spawnSync(toolchainExecutable, ["core", "list", "--format", "json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"]
});
let requireCompiler = false;
if (coreProbe.status === 0) {
  try {
    const installedCores = JSON.parse(coreProbe.stdout)?.platforms;
    requireCompiler = Array.isArray(installedCores) && installedCores.some(
      (core) => core?.id === "arduino:avr" && core?.installed_version === "1.8.8"
    );
  } catch {
    requireCompiler = false;
  }
}
if (expectCompilerUnavailable && !requireCompiler) {
  throw new Error("The unavailable compiler smoke check requires the pinned AVR core to be installed.");
}
requireCompiler = requireCompiler && !expectCompilerUnavailable;

let child;
let exitTracker;
let fixtureAccepted = false;
let stdout = "";
let stderr = "";
try {
  child = spawn(executable, [], {
    detached: true,
    env: {
      ...process.env,
      ABL_DESKTOP_SMOKE_TEST: "1",
      ABL_DESKTOP_SMOKE_RUN_ID: smokeRunId,
      ABL_DESKTOP_SMOKE_PROFILE: smokeProfile,
      ABL_DESKTOP_AGENT_PORT: String(isolatedAgentPort),
      ABL_DESKTOP_SMOKE_REQUIRE_COMPILER: requireCompiler ? "1" : "0"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  exitTracker = createChildExitTracker(child);

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    process.stderr.write(chunk);
  });

  await waitForOutputMarker({
    child,
    readOutput: () => stdout,
    marker: shutdownReceipt,
    timeoutMs: 105_000
  });

  const portClosed = await waitForStableClosedPort({ port: isolatedAgentPort });
  if (!portClosed) {
    throw new Error(`The packaged desktop app left its owned local helper listening on port ${isolatedAgentPort}.`);
  }

  let forcedByHarness = false;
  let exitOutcome = await waitForExit(exitTracker.promise, 1_500);
  if (!exitOutcome) {
    forcedByHarness = killOwnedFixtureGroup(child);
    exitOutcome = await waitForExit(exitTracker.promise, 5_000);
  }
  if (!exitOutcome) {
    throw new Error("The owned packaged-app fixture did not exit after its process group was reaped.");
  }
  if (exitOutcome.error) {
    throw new Error(`Packaged app smoke could not launch: ${exitOutcome.error.message}`);
  }

  const outcome = validateSmokeOutcome({
    stdout,
    runId: smokeRunId,
    port: isolatedAgentPort,
    requireCompiler,
    exitCode: exitOutcome.exitCode,
    signal: exitOutcome.signal,
    portClosed,
    timedOut: false,
    forcedByHarness
  });
  if (expectCompilerUnavailable && !stdout.split(/\r?\n/u).includes("ABL_DESKTOP_COMPILER_UNAVAILABLE_OK")) {
    throw new Error("Packaged app did not verify the unavailable compiler state.");
  }
  fixtureAccepted = true;
  console.log(
    `ABL_DESKTOP_AGENT_LIFECYCLE_OK port=${isolatedAgentPort} compiler-describe=${expectCompilerUnavailable ? "unavailable" : requireCompiler ? "verified" : "core-not-prepared"} helper-shutdown=verified browser-exit=${outcome.exitMode}`
  );
} catch (error) {
  throw new Error(
    `${error instanceof Error ? error.message : String(error)}${typeof stderr === "string" && stderr.trim() ? ` ${stderr.trim()}` : ""}`,
    { cause: error }
  );
} finally {
  if (!fixtureAccepted && child) {
    try {
      killOwnedFixtureGroup(child);
      if (exitTracker && !exitTracker.getOutcome()) await waitForExit(exitTracker.promise, 5_000);
    } catch (cleanupError) {
      console.error("Packaged smoke could not reap its failed owned fixture.", cleanupError);
    }
  }
}
} finally {
  if (smokeProfile) await rm(smokeProfile, { recursive: true, force: true });
  if (extractedPackageRoot) {
    await rm(extractedPackageRoot, { recursive: true, force: true });
    console.log("ABL_DESKTOP_ZIP_EXTRACTION_OK cleanup=complete");
  }
}
