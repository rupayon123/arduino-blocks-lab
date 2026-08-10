import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  ARDUINO_CLI_RELEASE,
  prepareArduinoToolchain,
  validatePreparedArduinoToolchain
} from "../scripts/arduinoToolchain.mjs";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function fixtureRelease() {
  const archive = Buffer.from("verified archive bytes");
  const source = Buffer.from("upstream tag source snapshot bytes");
  const executable = Buffer.from("arm64 executable bytes");
  const license = Buffer.from("GNU GENERAL PUBLIC LICENSE Version 3\n");
  return {
    release: {
      ...ARDUINO_CLI_RELEASE,
      archiveUrl: "https://downloads.example.test/arduino-cli.tar.gz",
      archiveSha256: sha256(archive),
      executableSha256: sha256(executable),
      licenseSha256: sha256(license),
      sourceUrl: "https://downloads.example.test/arduino-cli-source.tar.gz",
      sourceSha256: sha256(source)
    },
    archive,
    source,
    executable,
    license
  };
}

async function withOutputRoot(callback) {
  const root = await mkdtemp(path.join(tmpdir(), "abl-arduino-toolchain-test-"));
  try {
    await callback(path.join(root, "arduino-toolchain"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("the bundled Arduino CLI release is an exact official macOS ARM64 pin", () => {
  assert.deepEqual(ARDUINO_CLI_RELEASE, {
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
});

test("preparation verifies downloads before publishing a bounded source-provenance resource", async () => {
  await withOutputRoot(async (outputRoot) => {
    const fixture = fixtureRelease();
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      const body = url === fixture.release.archiveUrl ? fixture.archive : fixture.source;
      return new Response(body, { status: 200 });
    };
    const extractArchive = async (_archivePath, extractionRoot) => {
      await writeFile(path.join(extractionRoot, "arduino-cli"), fixture.executable);
      await chmod(path.join(extractionRoot, "arduino-cli"), 0o755);
      await writeFile(path.join(extractionRoot, "LICENSE.txt"), fixture.license);
    };

    const result = await prepareArduinoToolchain({
      outputRoot,
      release: fixture.release,
      fetchImpl,
      extractArchive,
      platform: "darwin",
      architecture: "arm64"
    });

    assert.equal(result.cached, false);
    assert.deepEqual(requested, [fixture.release.archiveUrl, fixture.release.sourceUrl]);
    assert.deepEqual(
      await validatePreparedArduinoToolchain({ outputRoot, release: fixture.release }),
      { valid: true, manifest: result.manifest }
    );
    assert.equal(result.manifest.upstreamExecutableSha256, fixture.release.executableSha256);
    assert.equal("executableSha256" in result.manifest, false);
    assert.deepEqual(result.manifest.upstreamSourceSnapshot, {
      file: `source/${fixture.release.sourceFile}`,
      url: fixture.release.sourceUrl,
      sha256: fixture.release.sourceSha256,
      bundled: true,
      scope: "upstream-tag-only",
      dependencySourceClosureBundled: false,
      publicRedistributionComplianceReviewed: false
    });
    assert.deepEqual(await readFile(path.join(outputRoot, "bin", "arduino-cli")), fixture.executable);
    assert.deepEqual(await readFile(path.join(outputRoot, "licenses", "arduino-cli-GPL-3.0.txt")), fixture.license);
    assert.deepEqual(await readFile(path.join(outputRoot, "source", fixture.release.sourceFile)), fixture.source);
    const provenance = await readFile(path.join(outputRoot, "SOURCE_PROVENANCE.md"), "utf8");
    assert.match(provenance, /verified pre-signing input is the unmodified official/i);
    assert.match(provenance, /Forge may\s+re-sign that code payload/i);
    assert.match(provenance, /upstream\s+tag source snapshot/i);
    assert.match(provenance, /go\.mod.*go\.sum/is);
    assert.match(provenance, /dependency source closure is not bundled/i);
    assert.match(provenance, /not certified as a complete GPL Corresponding Source bundle/i);
    assert.match(provenance, /public redistribution compliance has not been reviewed/i);
    assert.doesNotMatch(provenance, /complete corresponding source/i);
    assert.doesNotMatch(JSON.stringify(result.manifest), /SOURCE_OFFER|complete corresponding source/i);
    await assert.rejects(access(path.join(outputRoot, "SOURCE_OFFER.md")), { code: "ENOENT" });

    await writeFile(path.join(outputRoot, "SOURCE_OFFER.md"), "legacy claim\n", "utf8");
    assert.deepEqual(await validatePreparedArduinoToolchain({ outputRoot, release: fixture.release }), { valid: false });
    await rm(path.join(outputRoot, "SOURCE_OFFER.md"));
    await writeFile(
      path.join(outputRoot, "SOURCE_PROVENANCE.md"),
      `${provenance}\nForbidden claim: complete corresponding source.\n`,
      "utf8"
    );
    assert.deepEqual(await validatePreparedArduinoToolchain({ outputRoot, release: fixture.release }), { valid: false });
  });
});

test("preparation fails closed on an archive checksum mismatch before extraction", async () => {
  await withOutputRoot(async (outputRoot) => {
    const fixture = fixtureRelease();
    let extracted = false;
    const fetchImpl = async (url) => new Response(
      url === fixture.release.archiveUrl ? Buffer.from("tampered") : fixture.source,
      { status: 200 }
    );

    await assert.rejects(
      prepareArduinoToolchain({
        outputRoot,
        release: fixture.release,
        fetchImpl,
        extractArchive: async () => {
          extracted = true;
        },
        platform: "darwin",
        architecture: "arm64"
      }),
      /archive SHA-256 mismatch/i
    );
    assert.equal(extracted, false);
    assert.deepEqual(await validatePreparedArduinoToolchain({ outputRoot, release: fixture.release }), { valid: false });
  });
});

test("a fully verified generated resource is reused without a network request", async () => {
  await withOutputRoot(async (outputRoot) => {
    const fixture = fixtureRelease();
    const fetchImpl = async (url) => new Response(
      url === fixture.release.archiveUrl ? fixture.archive : fixture.source,
      { status: 200 }
    );
    const extractArchive = async (_archivePath, extractionRoot) => {
      await writeFile(path.join(extractionRoot, "arduino-cli"), fixture.executable);
      await chmod(path.join(extractionRoot, "arduino-cli"), 0o755);
      await writeFile(path.join(extractionRoot, "LICENSE.txt"), fixture.license);
    };
    await prepareArduinoToolchain({ outputRoot, release: fixture.release, fetchImpl, extractArchive, platform: "darwin", architecture: "arm64" });

    const cached = await prepareArduinoToolchain({
      outputRoot,
      release: fixture.release,
      fetchImpl: async () => {
        throw new Error("network must not be used for a verified cache");
      },
      extractArchive,
      platform: "darwin",
      architecture: "arm64"
    });
    assert.equal(cached.cached, true);
  });
});
