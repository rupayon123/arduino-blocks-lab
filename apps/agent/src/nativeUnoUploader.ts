import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export const NATIVE_UNO_UPLOADER_VERSION = "8.3";

// These pins identify the unrelocated Apple Silicon pilot files.
const FILE_DIGESTS = {
  "bin/avrdude": "e910f0b03b59c926125a899db5647ef678e7ebf3edff72115c69264efef11772",
  "etc/avrdude.conf": "aa29b8d9b98179c40c28cf3b0fd408868ca6574b852640bf75c25b955597ccc0",
  "lib/libavrdude.5.dylib": "431f86fec977b3c8750c7ffd61c013bd721788b0f646cbecd37833283781d51e",
  "lib/libhidapi.0.dylib": "55c900ea6bcb63464e27cac3e91f303bee08b60bcb588cebf780fc177f9e7d24",
  "lib/libftdi1.2.dylib": "5b96a6ff97ca30c61c67a75e6ca360f28807d7557bc30ad724b433f407c57584",
  "lib/libusb-1.0.0.dylib": "e69759d341ebe6bcd25d41c9bc6b0a2d2d07893dac5dd370391955bc7296d8ec",
  "lib/libusb-0.1.4.dylib": "d2ef9978cdea52d1024aa1514bf32fe88e648bcc804a1b91ba0ddec50eac0fcf"
};

export type NativeUnoUploader = {
  executable: string;
  config: string;
  env: NodeJS.ProcessEnv;
};

export async function resolveNativeUnoUploader(root: string): Promise<NativeUnoUploader> {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("The native Uno uploader pilot requires Apple Silicon.");
  }
  if (!isAbsolute(root)) throw new Error("The native Uno uploader root must be an absolute directory.");
  const resolved = await realpath(root);
  if (resolved.includes(":")) throw new Error("The native Uno uploader root cannot contain a colon.");

  const libraryNames = await readdir(join(resolved, "lib"));
  if (libraryNames.some((name) => !Object.hasOwn(FILE_DIGESTS, `lib/${name}`))) {
    throw new Error("The native Uno uploader library directory has unexpected files.");
  }

  for (const [relativePath, digest] of Object.entries(FILE_DIGESTS)) {
    const file = join(resolved, relativePath);
    const info = await lstat(file);
    if (!info.isFile() || info.size > 32 * 1024 * 1024 ||
        createHash("sha256").update(await readFile(file)).digest("hex") !== digest) {
      throw new Error("A native Uno uploader file did not match its pinned SHA-256.");
    }
  }
  const executable = join(resolved, "bin/avrdude");
  await access(executable, constants.X_OK);
  return {
    executable,
    config: join(resolved, "etc/avrdude.conf"),
    env: { DYLD_LIBRARY_PATH: join(resolved, "lib") }
  };
}

export function probeNativeUnoUploader(uploader: NativeUnoUploader): Promise<"ready" | "failed"> {
  // No configuration, device selection, or operation is passed to this startup check.
  return new Promise((resolve) => {
    execFile(
      uploader.executable,
      ["--version"],
      { env: uploader.env, encoding: "utf8", timeout: 5_000, maxBuffer: 16 * 1024 },
      (error, stdout, stderr) => resolve(
        !error && /^Avrdude version 8\.3\s*$/mu.test(stdout + stderr) ? "ready" : "failed"
      )
    );
  });
}
