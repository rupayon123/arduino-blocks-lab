import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

export const ARDUINO_CLI_RELEASE = Object.freeze({
  contract: "abl-bundled-arduino-cli-v2",
  name: "arduino-cli",
  version: "1.5.1",
  commit: "01f3d4f2b",
  platform: "darwin",
  architecture: "arm64",
  license: "GPL-3.0",
  archiveFile: "arduino-cli_1.5.1_macOS_ARM64.tar.gz",
  archiveUrl: "https://github.com/arduino/arduino-cli/releases/download/v1.5.1/arduino-cli_1.5.1_macOS_ARM64.tar.gz",
  archiveSha256: "cb952e8c1621c95ef5f1d17831c945e3d0ec5973f89c557a7ec8feb9c4f7d4c9",
  executableSha256: "29bb1cdb3646be8f924f474816c50b66541ee9090a309a1c78d917aff9ab2549",
  licenseSha256: "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986",
  sourceFile: "arduino-cli-1.5.1-source.tar.gz",
  sourceUrl: "https://github.com/arduino/arduino-cli/archive/refs/tags/v1.5.1.tar.gz",
  sourceSha256: "262fbe874f62677d01eb15593144ca82bd6e7c2d0c00f82aa93949ab12924de6"
});

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function expectedArduinoToolchainManifest(release = ARDUINO_CLI_RELEASE) {
  return {
    contract: release.contract,
    name: release.name,
    version: release.version,
    commit: release.commit,
    platform: release.platform,
    architecture: release.architecture,
    license: release.license,
    executable: "bin/arduino-cli",
    // Forge re-signs every executable nested in the final app bundle. Keep the
    // official pre-signing digest explicit so the generated input is verified
    // byte-for-byte without pretending the post-signing Mach-O is unchanged.
    upstreamExecutableSha256: release.executableSha256,
    licenseFile: "licenses/arduino-cli-GPL-3.0.txt",
    licenseSha256: release.licenseSha256,
    releaseArchive: {
      file: release.archiveFile,
      url: release.archiveUrl,
      sha256: release.archiveSha256
    },
    upstreamSourceSnapshot: {
      file: `source/${release.sourceFile}`,
      url: release.sourceUrl,
      sha256: release.sourceSha256,
      bundled: true,
      scope: "upstream-tag-only",
      dependencySourceClosureBundled: false,
      publicRedistributionComplianceReviewed: false
    },
    modified: false
  };
}

function isExactManifest(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

async function fileSha256(filePath) {
  return sha256(await readFile(filePath));
}

export async function validatePreparedArduinoToolchain({ outputRoot, release = ARDUINO_CLI_RELEASE } = {}) {
  try {
    const manifest = JSON.parse(await readFile(path.join(outputRoot, "toolchain-manifest.json"), "utf8"));
    const expected = expectedArduinoToolchainManifest(release);
    if (!isExactManifest(manifest, expected)) return { valid: false };

    const executablePath = path.join(outputRoot, manifest.executable);
    const executableStat = await stat(executablePath);
    if (!executableStat.isFile() || (executableStat.mode & 0o111) === 0) return { valid: false };
    if (await fileSha256(executablePath) !== release.executableSha256) return { valid: false };
    if (await fileSha256(path.join(outputRoot, manifest.licenseFile)) !== release.licenseSha256) return { valid: false };
    if (await fileSha256(path.join(outputRoot, manifest.upstreamSourceSnapshot.file)) !== release.sourceSha256) return { valid: false };

    const sourceProvenance = await readFile(path.join(outputRoot, "SOURCE_PROVENANCE.md"), "utf8");
    if (
      !sourceProvenance.includes(release.sourceFile) ||
      !sourceProvenance.includes(release.sourceSha256) ||
      !sourceProvenance.includes(release.sourceUrl) ||
      !sourceProvenance.includes("Scope: upstream tag only") ||
      !sourceProvenance.includes("The Go dependency source closure is not bundled") ||
      !sourceProvenance.includes("not certified as a complete GPL Corresponding Source bundle") ||
      !sourceProvenance.includes("Public redistribution compliance has not been reviewed") ||
      /complete corresponding source/iu.test(sourceProvenance)
    ) {
      return { valid: false };
    }
    try {
      await stat(path.join(outputRoot, "SOURCE_OFFER.md"));
      return { valid: false };
    } catch (error) {
      if (error?.code !== "ENOENT") return { valid: false };
    }
    return { valid: true, manifest };
  } catch {
    return { valid: false };
  }
}

async function downloadVerified(fetchImpl, url, expectedSha256, label) {
  const response = await fetchImpl(url, { redirect: "follow" });
  if (!response?.ok) {
    throw new Error(`${label} download failed with HTTP ${response?.status ?? "unknown"}.`);
  }
  const declaredLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DOWNLOAD_BYTES) {
    throw new Error(`${label} exceeds the ${MAX_DOWNLOAD_BYTES}-byte download limit.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_DOWNLOAD_BYTES) {
    throw new Error(`${label} is empty or exceeds the ${MAX_DOWNLOAD_BYTES}-byte download limit.`);
  }
  const actualSha256 = sha256(bytes);
  if (actualSha256 !== expectedSha256) {
    throw new Error(`${label} SHA-256 mismatch: expected ${expectedSha256}, received ${actualSha256}.`);
  }
  return bytes;
}

async function defaultExtractArchive(archivePath, extractionRoot) {
  const listed = await execFileAsync("/usr/bin/tar", ["-tzf", archivePath], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 64 * 1024
  });
  const entries = listed.stdout.split(/\r?\n/u).filter(Boolean).sort();
  if (JSON.stringify(entries) !== JSON.stringify(["LICENSE.txt", "arduino-cli"])) {
    throw new Error(`Arduino CLI archive contains unexpected entries: ${entries.join(", ") || "none"}.`);
  }
  await execFileAsync("/usr/bin/tar", ["-xzf", archivePath, "-C", extractionRoot], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 64 * 1024
  });
}

function sourceProvenance(release) {
  return `# Arduino CLI ${release.version} source provenance

Arduino Blocks Lab's verified pre-signing input is the unmodified official
Arduino CLI ${release.version} macOS ARM64 executable under GPL-3.0. Forge may
re-sign that code payload when sealing the complete app. The official upstream
tag source snapshot for that exact release is bundled beside this notice as
\`source/${release.sourceFile}\`.

- Upstream tag source: ${release.sourceUrl}
- Bundled source-snapshot SHA-256: \`${release.sourceSha256}\`
- Upstream release archive: ${release.archiveUrl}
- Verified release archive SHA-256: \`${release.archiveSha256}\`
- Upstream commit: \`${release.commit}\`
- Scope: upstream tag only
- Dependency source closure bundled: no
- Public redistribution compliance reviewed: no

The snapshot contains the upstream build instructions, license, \`go.mod\`, and
\`go.sum\`. The Go dependency source closure is not bundled: dependency source
trees referenced by those module files are not vendored into this resource.
This resource is not certified as a complete GPL Corresponding Source bundle.
Public redistribution compliance has not been reviewed. The Arduino Blocks Lab
build does not modify Arduino CLI.
`;
}

export async function prepareArduinoToolchain({
  outputRoot,
  release = ARDUINO_CLI_RELEASE,
  fetchImpl = fetch,
  extractArchive = defaultExtractArchive,
  platform = process.platform,
  architecture = process.arch
} = {}) {
  if (!outputRoot || !path.isAbsolute(outputRoot)) {
    throw new Error("Arduino toolchain output must be an absolute path.");
  }
  if (platform !== release.platform || architecture !== release.architecture) {
    throw new Error(`Arduino CLI ${release.version} resource requires ${release.platform}/${release.architecture}, received ${platform}/${architecture}.`);
  }

  const existing = await validatePreparedArduinoToolchain({ outputRoot, release });
  if (existing.valid) return { cached: true, manifest: existing.manifest };

  const [archiveBytes, sourceBytes] = await Promise.all([
    downloadVerified(fetchImpl, release.archiveUrl, release.archiveSha256, "Arduino CLI release archive"),
    downloadVerified(fetchImpl, release.sourceUrl, release.sourceSha256, "Arduino CLI upstream source snapshot")
  ]);

  await mkdir(path.dirname(outputRoot), { recursive: true });
  const workRoot = await mkdtemp(path.join(tmpdir(), "abl-arduino-cli-"));
  const stageRoot = await mkdtemp(path.join(path.dirname(outputRoot), ".arduino-toolchain-stage-"));
  try {
    const archivePath = path.join(workRoot, release.archiveFile);
    const extractionRoot = path.join(workRoot, "extracted");
    await mkdir(extractionRoot, { recursive: true });
    await writeFile(archivePath, archiveBytes, { mode: 0o600 });
    await extractArchive(archivePath, extractionRoot);

    const extractedExecutable = path.join(extractionRoot, "arduino-cli");
    const extractedLicense = path.join(extractionRoot, "LICENSE.txt");
    if (await fileSha256(extractedExecutable) !== release.executableSha256) {
      throw new Error("Extracted Arduino CLI executable SHA-256 mismatch.");
    }
    if (await fileSha256(extractedLicense) !== release.licenseSha256) {
      throw new Error("Extracted Arduino CLI license SHA-256 mismatch.");
    }

    await mkdir(path.join(stageRoot, "bin"), { recursive: true });
    await mkdir(path.join(stageRoot, "licenses"), { recursive: true });
    await mkdir(path.join(stageRoot, "source"), { recursive: true });
    await copyFile(extractedExecutable, path.join(stageRoot, "bin", "arduino-cli"));
    await chmod(path.join(stageRoot, "bin", "arduino-cli"), 0o755);
    await copyFile(extractedLicense, path.join(stageRoot, "licenses", "arduino-cli-GPL-3.0.txt"));
    await writeFile(path.join(stageRoot, "source", release.sourceFile), sourceBytes, { mode: 0o644 });
    await writeFile(path.join(stageRoot, "SOURCE_PROVENANCE.md"), sourceProvenance(release), "utf8");
    const manifest = expectedArduinoToolchainManifest(release);
    await writeFile(path.join(stageRoot, "toolchain-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    const staged = await validatePreparedArduinoToolchain({ outputRoot: stageRoot, release });
    if (!staged.valid) throw new Error("Prepared Arduino CLI resource failed its final manifest verification.");
    await rm(outputRoot, { recursive: true, force: true });
    await rename(stageRoot, outputRoot);
    return { cached: false, manifest };
  } finally {
    await rm(workRoot, { recursive: true, force: true });
    await rm(stageRoot, { recursive: true, force: true });
  }
}

const desktopRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  const outputRoot = path.join(desktopRoot, "generated", "arduino-toolchain");
  const result = await prepareArduinoToolchain({ outputRoot });
  console.log(
    `ABL_ARDUINO_CLI_RESOURCE_OK contract=${result.manifest.contract} version=${result.manifest.version} target=${result.manifest.platform}/${result.manifest.architecture} cached=${result.cached} archive-sha256=${result.manifest.releaseArchive.sha256} upstream-source-snapshot-sha256=${result.manifest.upstreamSourceSnapshot.sha256} redistribution-reviewed=${result.manifest.upstreamSourceSnapshot.publicRedistributionComplianceReviewed}`
  );
}
