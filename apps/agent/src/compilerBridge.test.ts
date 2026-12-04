import { createHash } from "node:crypto";
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPILER_EXEC_MAX_BUFFER_BYTES,
  COMPILER_EXEC_TIMEOUT_MS,
  CompilerBridgeError,
  LocalCompilerBridge,
  normalizeIntelHex,
  runCliProcess,
  type FirmwareCompileRequest
} from "./compilerBridge";
import { CompilerRequestCoordinator } from "./compilerRequestCoordinator";
import { nativeUnoConfigFromEnv } from "./nativeUnoToolchain";
import { shellQuote, writeNodeCliFixture } from "./nodeCliFixture";

const validHex = ":020000000C945E\r\n:00000001FF\r\n";
// These integration cases launch several real child processes. Keep their test
// deadline well below the production compiler limit while allowing for a busy
// development/CI host running the rest of the workspace suite concurrently.
const CLI_INTEGRATION_TEST_TIMEOUT_MS = 20_000;
const PROCESS_TREE_TEST_TIMEOUT_MS = 10_000;
const cleanupRoots: string[] = [];
const realCliPath = process.env.ABL_REAL_ARDUINO_CLI_PATH;
const realToolchainProfile = process.env.ABL_REAL_ARDUINO_TOOLCHAIN_PROFILE;
const realServoVersion = process.env.ABL_REAL_SERVO_VERSION;
const realToolchainIt = realCliPath && realToolchainProfile && realServoVersion ? it : it.skip;

function sourceHash(source: string) {
  return createHash("sha256").update(source).digest("hex");
}

function compileRequest(overrides: Partial<FirmwareCompileRequest> = {}): FirmwareCompileRequest {
  const source = overrides.source ?? "void setup() {}\nvoid loop() {}\n";
  return {
    contractVersion: "1.0.0",
    requestId: "compile-uno-blink-1",
    source,
    sourceHash: sourceHash(source),
    fqbn: "arduino:avr:uno",
    libraries: [{ name: "Servo", version: "1.2.2" }],
    toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
    ...overrides
  };
}

async function createFakeCli(
  hex = validHex,
  artifactMode: "regular" | "symlink" = "regular",
  usedLibraries: ReadonlyArray<{ name: string; version: string; location?: string }> | null = [
    { name: "Servo", version: "1.2.2", location: "user" }
  ],
  failure?: "compiler-start" | "sketch"
) {
  const root = await mkdtemp(join(tmpdir(), "abl-fake-cli-test-"));
  cleanupRoots.push(root);
  const requestRoot = join(root, "requests");
  const logPath = join(root, "invocations.jsonl");
  const cliPath = join(root, "fake-arduino-cli");
  await mkdir(requestRoot, { recursive: true });
  const script = `import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + "\\n");
const command = args.slice(0, 2).join(" ");
if (args[0] === "version") {
  console.log(JSON.stringify({ Application: "arduino-cli", VersionString: "1.5.1" }));
} else if (command === "core list") {
  console.log(JSON.stringify({ platforms: [{ id: "arduino:avr", installed_version: "1.8.8" }] }));
} else if (command === "lib list") {
  console.log(JSON.stringify({ installed_libraries: [{ library: { name: "Servo", version: "1.2.2" } }] }));
} else if (args[0] === "compile") {
  const isProbe = args.at(-1).endsWith("/Probe");
  if (!args.includes("--show-properties=expanded") &&
      (${JSON.stringify(failure ?? null)} === "compiler-start" || (${JSON.stringify(failure ?? null)} === "sketch" && !isProbe))) {
    console.log(JSON.stringify({ success: false, compiler_err: isProbe ? "" : "error: expected declaration" }));
    process.exit(1);
  }
  const buildPath = args[args.indexOf("--build-path") + 1];
  const outputDir = args[args.indexOf("--output-dir") + 1];
  mkdirSync(buildPath, { recursive: true });
  mkdirSync(outputDir, { recursive: true });
  const artifactPath = join(outputDir, "Firmware.ino.hex");
  if (${JSON.stringify(artifactMode)} === "symlink") {
    const outsidePath = join(outputDir, "..", "outside.hex");
    writeFileSync(outsidePath, ${JSON.stringify(hex)});
    symlinkSync(outsidePath, artifactPath);
  } else {
    writeFileSync(artifactPath, ${JSON.stringify(hex)});
  }
  const builderResult = {
    build_path: buildPath,
    board_platform: { id: "arduino:avr", version: "1.8.8", install_dir: "/private/toolchain/core" },
    build_properties: [
      "compiler.cpp.cmd=avr-g++",
      "runtime.tools.avr-gcc.path=/private/toolchain/avr-gcc/7.3.0-atmel3.6.1-arduino7",
      "runtime.tools.avr-gcc-7.3.0-atmel3.6.1-arduino7.path=/private/toolchain/avr-gcc/7.3.0-atmel3.6.1-arduino7"
    ]
  };
  const usedLibraries = ${JSON.stringify(usedLibraries)};
  if (usedLibraries !== null) {
    builderResult.used_libraries = usedLibraries.map((library) => ({
      ...library,
      location: library.location ?? "user",
      install_dir: "/private/toolchain/libraries/" + library.name,
      source_dir: "/private/toolchain/libraries/" + library.name + "/src"
    }));
  }
  console.log(JSON.stringify({
    compiler_out: "Sketch uses 10 bytes.",
    compiler_err: "",
    success: true,
    builder_result: builderResult
  }));
} else {
  console.error("unexpected fake CLI arguments");
  process.exitCode = 2;
}
`;
  await writeNodeCliFixture(cliPath, script);
  return { root, requestRoot, logPath, cliPath };
}

async function createProcessTreeCli(mode: "graceful" | "stubborn") {
  const root = await mkdtemp(join(tmpdir(), "abl-process-tree-test-"));
  cleanupRoots.push(root);
  const cliPath = join(root, "fake-process-tree-cli.sh");
  const childCliPath = join(root, "fake-process-tree-child");
  const rootPidPath = join(root, "root.pid");
  const childPidPath = join(root, "child.pid");
  const signalLogPath = join(root, "signals.log");
  const childScript = `import { appendFileSync, writeFileSync } from "node:fs";
process.on("SIGTERM", () => {
  appendFileSync(${JSON.stringify(signalLogPath)}, "child:TERM\\n");
  if (${JSON.stringify(mode)} === "graceful") process.exit(0);
});
writeFileSync(${JSON.stringify(childPidPath)}, String(process.pid));
setInterval(() => {}, 1_000);
`;
  const script = `#!/bin/sh
on_term() {
  printf 'root:TERM\\n' >> ${shellQuote(signalLogPath)}
  if [ ${JSON.stringify(mode)} = "graceful" ]; then exit 0; fi
}
trap on_term TERM
printf '%s' "$$" > ${shellQuote(rootPidPath)}
${shellQuote(childCliPath)} &
while :; do sleep 1; done
`;
  await writeNodeCliFixture(childCliPath, childScript);
  await writeFile(cliPath, script, { encoding: "utf8", mode: 0o700 });
  await chmod(cliPath, 0o700);
  return { cliPath, rootPidPath, childPidPath, signalLogPath };
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function readPid(path: string): Promise<number> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      const pid = Number.parseInt(await readFile(path, "utf8"), 10);
      if (Number.isInteger(pid) && pid > 0) return pid;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for fake compiler PID file: ${path}`);
}

async function expectProcessTreeStopped(rootPid: number, childPid: number): Promise<void> {
  await vi.waitFor(
    () => {
      expect(processIsAlive(rootPid)).toBe(false);
      expect(processIsAlive(childPid)).toBe(false);
    },
    { timeout: PROCESS_TREE_TEST_TIMEOUT_MS, interval: 25 }
  );
}

async function invocations(logPath: string) {
  return (await readFile(logPath, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("local compiled-firmware bridge", () => {
  it("rejects direct and extended Intel HEX data outside the Uno 32 KiB flash", () => {
    expect(() => normalizeIntelHex(":01800000007F\n:00000001FF\n")).toThrow("exceeds the Arduino Uno flash");
    expect(() => normalizeIntelHex(":027FFF00000080\n:00000001FF\n")).toThrow("exceeds the Arduino Uno flash");
    expect(() => normalizeIntelHex(":020000020800F4\n:0100000000FF\n:00000001FF\n")).toThrow(
      "exceeds the Arduino Uno flash"
    );
    expect(() => normalizeIntelHex(":020000040001F9\n:0100000000FF\n:00000001FF\n")).toThrow(
      "exceeds the Arduino Uno flash"
    );

    expect(normalizeIntelHex(":017FFF000081\n:00000001FF\n")).toBe(":017FFF000081\n:00000001FF\n");
  });

  it("describes the exact installed Uno profile and pinned library versions without exposing paths", async () => {
    const fake = await createFakeCli();
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    const capabilities = await bridge.describeCapabilities();

    expect(capabilities).toEqual({
      contractVersion: "1.0.0",
      targets: [
        {
          fqbn: "arduino:avr:uno",
          toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
          compiler: "avr-g++",
          compilerVersion: "7.3.0-atmel3.6.1-arduino7",
          libraries: [{ name: "Servo", version: "1.2.2" }]
        }
      ]
    });
    expect(JSON.stringify(capabilities)).not.toContain(fake.root);
    const calls = (await invocations(fake.logPath)).map((args) => args.slice(0, 2));
    expect(calls).toHaveLength(4);
    expect(calls.slice(0, 2)).toEqual([
      ["version", "--format"],
      ["core", "list"]
    ]);
    expect(calls.slice(2)).toEqual(
      expect.arrayContaining([
        ["lib", "list"],
        ["compile", "--fqbn"]
      ])
    );
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("rejects installed metadata when the AVR compiler cannot build a known-good sketch", async () => {
    const fake = await createFakeCli(validHex, "regular", [], "compiler-start");
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });
    await expect(bridge.describeCapabilities()).rejects.toMatchObject({ code: "COMPILER_UNAVAILABLE" });
    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toMatchObject({ code: "COMPILER_UNAVAILABLE" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("preserves the sketch error when the same toolchain builds the readiness probe", async () => {
    const fake = await createFakeCli(validHex, "regular", [], "sketch");
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });
    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toMatchObject({ code: "COMPILE_ERROR" });
    expect((await invocations(fake.logPath)).filter((args) => args[0] === "compile")).toHaveLength(2);
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("retains normalized Intel HEX long enough to return a truthful, path-free artifact", async () => {
    const fake = await createFakeCli();
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });
    const request = compileRequest();

    const artifact = await bridge.compile(request);

    expect(artifact).toEqual({
      contractVersion: "1.0.0",
      requestId: request.requestId,
      format: "intel-hex",
      intelHex: ":020000000C945E\n:00000001FF\n",
      diagnostics: [],
      manifest: {
        sourceHash: request.sourceHash,
        fqbn: "arduino:avr:uno",
        toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
        compiler: "avr-g++",
        compilerVersion: "7.3.0-atmel3.6.1-arduino7",
        core: "arduino:avr",
        coreVersion: "1.8.8",
        libraryVersions: { Servo: "1.2.2" }
      }
    });
    expect(JSON.stringify(artifact)).not.toContain(fake.root);
    expect(JSON.stringify(artifact)).not.toContain("/private/toolchain");

    const calls = await invocations(fake.logPath);
    expect(calls.map((args) => args.slice(0, 2))).toEqual([
      ["version", "--format"],
      ["core", "list"],
      ["lib", "list"],
      ["compile", "--fqbn"]
    ]);
    const compileArgs = calls.at(-1) ?? [];
    expect(compileArgs).toContain("--build-path");
    expect(compileArgs).toContain("--output-dir");
    expect(compileArgs).toContain("--json");
    expect(compileArgs).not.toContain("--format");
    const buildPath = compileArgs[compileArgs.indexOf("--build-path") + 1];
    expect(buildPath).toBeTruthy();
    await expect(access(buildPath as string)).rejects.toMatchObject({ code: "ENOENT" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("rejects unsupported targets before launching a native process", async () => {
    const run = vi.fn();
    const bridge = new LocalCompilerBridge({ cliPath: "fake-cli", run });

    await expect(bridge.compile(compileRequest({ fqbn: "arduino:megaavr:uno2018" }))).rejects.toMatchObject({
      code: "UNSUPPORTED_TARGET"
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects a profile or library pin that is not installed without upgrading it", async () => {
    const fake = await createFakeCli();
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    await expect(
      bridge.compile(compileRequest({ toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.7" }))
    ).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });
    await expect(
      bridge.compile(compileRequest({ libraries: [{ name: "Servo", version: "9.9.9" }] }))
    ).rejects.toMatchObject({ code: "UNSUPPORTED_LIBRARY" });

    const calls = await invocations(fake.logPath);
    expect(calls.some((args) => args[0] === "compile")).toBe(false);
    expect(calls.some((args) => args[0] === "lib" && args[1] === "install")).toBe(false);
    expect(calls.some((args) => args[0] === "core" && args[1] === "install")).toBe(false);
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("fails closed when compile metadata cannot prove the exact requested library selection", async () => {
    const wrongVersion = await createFakeCli(validHex, "regular", [{ name: "Servo", version: "1.2.1" }]);
    const missingMetadata = await createFakeCli(validHex, "regular", null);
    const unpinnedSelection = await createFakeCli(validHex, "regular", [
      { name: "Servo", version: "1.2.2" },
      { name: "Unexpected Library", version: "3.4.5" }
    ]);

    await expect(
      new LocalCompilerBridge({ cliPath: wrongVersion.cliPath, tempRoot: wrongVersion.requestRoot }).compile(compileRequest())
    ).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });
    await expect(
      new LocalCompilerBridge({ cliPath: missingMetadata.cliPath, tempRoot: missingMetadata.requestRoot }).compile(compileRequest())
    ).rejects.toMatchObject({ code: "COMPILER_PROTOCOL_ERROR" });
    await expect(
      new LocalCompilerBridge({ cliPath: unpinnedSelection.cliPath, tempRoot: unpinnedSelection.requestRoot }).compile(
        compileRequest()
      )
    ).rejects.toMatchObject({ code: "TOOLCHAIN_MISMATCH" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("allows additional platform-bundled libraries because the exact AVR core already pins them", async () => {
    const fake = await createFakeCli(validHex, "regular", [
      { name: "Servo", version: "1.2.2", location: "user" },
      { name: "Wire", version: "1.0", location: "platform" }
    ]);
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    const artifact = await bridge.compile(compileRequest());

    expect(artifact.manifest.libraryVersions).toEqual({ Servo: "1.2.2" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  realToolchainIt("binds a real Arduino CLI Servo build to the library version selected by the toolchain", async () => {
    const source =
      "#include <Servo.h>\n#include <Wire.h>\nServo servo;\nvoid setup() { Wire.begin(); servo.attach(9); }\nvoid loop() { servo.write(90); }\n";
    const request = compileRequest({
      requestId: "real-servo-library-proof",
      source,
      sourceHash: sourceHash(source),
      libraries: [{ name: "Servo", version: realServoVersion as string }],
      toolchainProfile: realToolchainProfile as string
    });
    const bridge = new LocalCompilerBridge({
      cliPath: realCliPath as string,
      nativeUno: nativeUnoConfigFromEnv(process.env)
    });

    const artifact = await bridge.compile(request);

    expect(artifact.manifest.libraryVersions).toEqual({ Servo: realServoVersion });
    expect(artifact.manifest.toolchainProfile).toBe(realToolchainProfile);
    expect(artifact.intelHex).toMatch(/^:[0-9A-F]+$/mu);
    expect(JSON.stringify(artifact)).not.toMatch(/(?:\/Users\/|\/private\/|\/var\/|[A-Za-z]:[\\/])/u);
  }, 60_000);

  it("rejects a corrupt or oversized CLI artifact", async () => {
    const fake = await createFakeCli(":020000000C945F\r\n:00000001FF\r\n", "regular", []);
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toMatchObject({ code: "ARTIFACT_INVALID" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("rejects a symbolic-link artifact instead of following it", async () => {
    const fake = await createFakeCli(validHex, "symlink", []);
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toMatchObject({ code: "ARTIFACT_INVALID" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("coalesces duplicate session requests before any native compiler command", async () => {
    const fake = await createFakeCli();
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });
    const coordinator = new CompilerRequestCoordinator();
    const request = compileRequest();
    const compile = (signal: AbortSignal) => bridge.compile(request, { signal });

    const [first, duplicate] = await Promise.all([
      coordinator.execute("session-a", request, {}, compile),
      coordinator.execute("session-a", request, {}, compile)
    ]);
    const cached = await coordinator.execute("session-a", request, {}, compile);

    expect([duplicate, cached]).toEqual([first, first]);
    const calls = await invocations(fake.logPath);
    expect(calls.filter((args) => args[0] === "compile")).toHaveLength(1);
    expect(calls).toHaveLength(4);
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("passes explicit timeout and output limits to every native CLI call and classifies termination", async () => {
    const killed = Object.assign(new Error("native process was terminated"), { killed: true, signal: "SIGTERM" });
    const run = vi.fn(async (_file: string, _args: readonly string[], options: { timeout: number; maxBuffer: number }) => {
      expect(options.timeout).toBe(COMPILER_EXEC_TIMEOUT_MS);
      expect(options.maxBuffer).toBe(COMPILER_EXEC_MAX_BUFFER_BYTES);
      throw killed;
    });
    const bridge = new LocalCompilerBridge({ cliPath: "fake-cli", run });

    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toEqual(
      expect.objectContaining<Partial<CompilerBridgeError>>({ code: "COMPILER_TIMEOUT", retriable: true })
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  const posixIt = process.platform === "win32" ? it.skip : it;

  posixIt("sends TERM to the complete compiler process group when a compile is aborted", async () => {
    const fake = await createProcessTreeCli("graceful");
    const controller = new AbortController();
    const running = runCliProcess(fake.cliPath, [], {
      timeout: PROCESS_TREE_TEST_TIMEOUT_MS,
      maxBuffer: COMPILER_EXEC_MAX_BUFFER_BYTES,
      signal: controller.signal
    });
    void running.catch(() => undefined);
    const [rootPid, childPid] = await Promise.all([readPid(fake.rootPidPath), readPid(fake.childPidPath)]);

    controller.abort();

    await expect(running).rejects.toMatchObject({ code: "ABORT_ERR", killed: true, signal: "SIGTERM" });
    await expectProcessTreeStopped(rootPid, childPid);
    await expect(readFile(fake.signalLogPath, "utf8")).resolves.toEqual(expect.stringContaining("root:TERM"));
    await expect(readFile(fake.signalLogPath, "utf8")).resolves.toEqual(expect.stringContaining("child:TERM"));
  }, PROCESS_TREE_TEST_TIMEOUT_MS);

  posixIt("escalates a timed-out compiler process group from TERM to KILL", async () => {
    const fake = await createProcessTreeCli("stubborn");
    const running = runCliProcess(fake.cliPath, [], {
      timeout: 4_000,
      maxBuffer: COMPILER_EXEC_MAX_BUFFER_BYTES
    });
    void running.catch(() => undefined);
    const [rootPid, childPid] = await Promise.all([readPid(fake.rootPidPath), readPid(fake.childPidPath)]);

    await expect(running).rejects.toMatchObject({ code: "ETIMEDOUT", killed: true, signal: "SIGTERM" });
    await expectProcessTreeStopped(rootPid, childPid);
    await expect(readFile(fake.signalLogPath, "utf8")).resolves.toEqual(expect.stringContaining("root:TERM"));
    await expect(readFile(fake.signalLogPath, "utf8")).resolves.toEqual(expect.stringContaining("child:TERM"));
  }, PROCESS_TREE_TEST_TIMEOUT_MS);
});
