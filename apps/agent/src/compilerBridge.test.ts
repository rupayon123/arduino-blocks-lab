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
  type FirmwareCompileRequest
} from "./compilerBridge";

const validHex = ":020000000C945E\r\n:00000001FF\r\n";
// These integration cases launch several real child processes. Keep their test
// deadline well below the production compiler limit while allowing for a busy
// development/CI host running the rest of the workspace suite concurrently.
const CLI_INTEGRATION_TEST_TIMEOUT_MS = 20_000;
const cleanupRoots: string[] = [];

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

async function createFakeCli(hex = validHex) {
  const root = await mkdtemp(join(tmpdir(), "abl-fake-cli-test-"));
  cleanupRoots.push(root);
  const requestRoot = join(root, "requests");
  const logPath = join(root, "invocations.jsonl");
  const cliPath = join(root, "fake-arduino-cli.mjs");
  await mkdir(requestRoot, { recursive: true });
  const script = `#!${process.execPath}
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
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
  const buildPath = args[args.indexOf("--build-path") + 1];
  const outputDir = args[args.indexOf("--output-dir") + 1];
  mkdirSync(buildPath, { recursive: true });
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, "Firmware.ino.hex"), ${JSON.stringify(hex)});
  console.log(JSON.stringify({
    compiler_out: "Sketch uses 10 bytes.",
    compiler_err: "",
    success: true,
    builder_result: {
      build_path: buildPath,
      board_platform: { id: "arduino:avr", version: "1.8.8", install_dir: "/private/toolchain/core" },
      build_properties: [
        "compiler.cpp.cmd=avr-g++",
        "runtime.tools.avr-gcc.path=/private/toolchain/avr-gcc/7.3.0-atmel3.6.1-arduino7",
        "runtime.tools.avr-gcc-7.3.0-atmel3.6.1-arduino7.path=/private/toolchain/avr-gcc/7.3.0-atmel3.6.1-arduino7"
      ]
    }
  }));
} else {
  console.error("unexpected fake CLI arguments");
  process.exitCode = 2;
}
`;
  await writeFile(cliPath, script, { encoding: "utf8", mode: 0o700 });
  await chmod(cliPath, 0o700);
  return { root, requestRoot, logPath, cliPath };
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

  it("rejects a corrupt or oversized CLI artifact", async () => {
    const fake = await createFakeCli(":020000000C945F\r\n:00000001FF\r\n");
    const bridge = new LocalCompilerBridge({ cliPath: fake.cliPath, tempRoot: fake.requestRoot });

    await expect(bridge.compile(compileRequest({ libraries: [] }))).rejects.toMatchObject({ code: "ARTIFACT_INVALID" });
  }, CLI_INTEGRATION_TEST_TIMEOUT_MS);

  it("passes explicit timeout and output limits to every execFile call and classifies termination", async () => {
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
});
