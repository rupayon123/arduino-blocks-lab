import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import type { CliRunner } from "./compilerBridge";
import { NATIVE_UNO_COMPILER_VERSION } from "./rpcProtocol";

const GCC_SHA256 = "40e058cee9098ddc19bcc2b1b4e612e1dafb8cc76cd42d15c3870888af43eb99";
const CTAGS_SHA256 = new Set([
  // Both are from Arduino Ctags 5.8-arduino11. The second targets macOS 26.0.
  "d82b6f43795549f9bccc600f910183c0cc86e5b2ba5a42fefbca931f9c92eb30",
  "e720b88f78440e5628204ee8938254269da708409de5489e5abc6009db7ce838",
]);

export type NativeUnoToolchainConfig = {
  gccBin: string;
  ctagsDir: string;
};

export type NativeUnoToolchain = {
  gccBin: string;
  ctagsDir: string;
  compilerVersion: string;
  buildArguments: string[];
};

export function nativeUnoConfigFromEnv(env: NodeJS.ProcessEnv): NativeUnoToolchainConfig | undefined {
  const gccBin = env.ABL_NATIVE_UNO_GCC_BIN;
  const ctagsDir = env.ABL_NATIVE_UNO_CTAGS_DIR;
  if (gccBin === undefined && ctagsDir === undefined) return undefined;
  return { gccBin: gccBin ?? "", ctagsDir: ctagsDir ?? "" };
}

async function executableDigest(path: string): Promise<string | undefined> {
  const info = await stat(path);
  if (!info.isFile() || info.size > 32 * 1024 * 1024) return undefined;
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

export async function inspectNativeUnoToolchain(
  config: NativeUnoToolchainConfig,
  run: CliRunner,
  signal?: AbortSignal
): Promise<NativeUnoToolchain> {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("The native Uno pilot requires Apple Silicon.");
  }
  if (!isAbsolute(config.gccBin) || !isAbsolute(config.ctagsDir)) {
    throw new Error("Native Uno tool paths must both be absolute directories.");
  }

  const [resolvedGccBin, ctagsDir] = await Promise.all([realpath(config.gccBin), realpath(config.ctagsDir)]);
  const gccBin = resolvedGccBin.endsWith(sep) ? resolvedGccBin : resolvedGccBin + sep;
  const gcc = join(gccBin, "avr-g++");
  const ctags = join(ctagsDir, "ctags");
  const [gccDigest, ctagsDigest] = await Promise.all([
    executableDigest(gcc),
    executableDigest(ctags)
  ]);
  if (gccDigest !== GCC_SHA256 || ctagsDigest === undefined || !CTAGS_SHA256.has(ctagsDigest)) {
    throw new Error("Native Uno tools did not match their pinned SHA-256 values.");
  }

  const { stdout } = await run(gcc, ["-dumpfullversion"], { timeout: 5_000, maxBuffer: 16 * 1024, signal });
  const compilerVersion = stdout.trim();
  if (compilerVersion !== NATIVE_UNO_COMPILER_VERSION) {
    throw new Error("Native Uno GCC did not report its pinned version.");
  }

  return {
    gccBin,
    ctagsDir,
    compilerVersion,
    buildArguments: [
      "--jobs", "1",
      "--build-property", `compiler.path=${gccBin}`,
      "--build-property", `runtime.tools.ctags.path=${ctagsDir}`
    ]
  };
}
