import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const require = createRequire(import.meta.url);
const { FuseV1Options } = require("@electron/fuses");
const forgeConfig = require("../forge.config.cjs");
const desktopPackage = require("../package.json");
const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDirectory, "../../..");

test("Forge applies a fail-closed ad-hoc signature after packaging without release credentials", () => {
  assert.equal(forgeConfig.packagerConfig.asar, true);
  const { optionsForFile, ...signingPolicy } = forgeConfig.packagerConfig.osxSign;
  assert.deepEqual(signingPolicy, {
    identity: "-",
    identityValidation: false,
    continueOnError: false
  });
  assert.equal(typeof optionsForFile, "function");
  assert.deepEqual(optionsForFile(), {
    hardenedRuntime: false,
    timestamp: false
  });
  assert.equal("osxNotarize" in forgeConfig.packagerConfig, false);
  assert.equal("publishers" in forgeConfig, false);
  assert.deepEqual(forgeConfig.makers.map((maker) => maker.name), ["@electron-forge/maker-zip"]);
  assert.equal(forgeConfig.packagerConfig.ignore.some((pattern) => pattern.test("/node_modules/.vite/vitest/results.json")), true);
});

test("Forge packages the project notices and approved application icon", () => {
  assert.deepEqual(forgeConfig.packagerConfig.extraResource, [
    path.join(projectRoot, "LICENSE"),
    path.join(projectRoot, "THIRD_PARTY_NOTICES.md"),
    path.join(projectRoot, "apps", "desktop", "generated", "agent-runtime"),
    path.join(projectRoot, "apps", "desktop", "generated", "renderer-licenses"),
    path.join(projectRoot, "apps", "desktop", "generated", "arduino-toolchain")
  ]);
  assert.equal(forgeConfig.packagerConfig.afterCopyExtraResources.length, 1);
  assert.equal(typeof forgeConfig.packagerConfig.afterCopyExtraResources[0], "function");
  assert.equal(forgeConfig.packagerConfig.icon, path.join(projectRoot, "apps", "desktop", "assets", "app-icon.icns"));
  assert.equal(existsSync(forgeConfig.packagerConfig.icon), true);
  assert.equal(forgeConfig.packagerConfig.ignore.some((pattern) => pattern.test("/generated/agent-runtime/agent.mjs")), true);
  assert.equal(
    forgeConfig.packagerConfig.ignore.some((pattern) => pattern.test("/generated/renderer-licenses/renderer-license-manifest.json")),
    true
  );
  assert.equal(
    forgeConfig.packagerConfig.ignore.some((pattern) => pattern.test("/generated/arduino-toolchain/bin/arduino-cli")),
    true
  );
});

test("Forge's promise-based Packager 20 hook preserves project and Electron licenses", async () => {
  const buildPath = await mkdtemp(path.join(os.tmpdir(), "abl-forge-license-hook-"));
  const resourcesRoot = path.join(buildPath, "Arduino Blocks Lab.app", "Contents", "Resources");

  try {
    await mkdir(resourcesRoot, { recursive: true });
    await writeFile(path.join(buildPath, "LICENSE"), "electron-license", "utf8");
    await writeFile(path.join(buildPath, "LICENSES.chromium.html"), "chromium-notices", "utf8");
    await writeFile(path.join(resourcesRoot, "LICENSE"), "project-license", "utf8");

    const hook = forgeConfig.packagerConfig.afterCopyExtraResources[0];
    assert.equal(hook.length, 1);
    await hook({
      buildPath,
      electronVersion: "43.4.1",
      platform: "darwin",
      arch: "arm64"
    });

    assert.equal(await readFile(path.join(resourcesRoot, "ARDUINO_BLOCKS_LAB_LICENSE"), "utf8"), "project-license");
    assert.equal(await readFile(path.join(resourcesRoot, "LICENSE"), "utf8"), "electron-license");
    assert.equal(await readFile(path.join(resourcesRoot, "LICENSES.chromium.html"), "utf8"), "chromium-notices");
  } finally {
    await rm(buildPath, { recursive: true, force: true });
  }
});

test("desktop launches and packaging prepare the verified toolchain before Forge copies or signs resources", () => {
  for (const scriptName of ["start", "package", "make"]) {
    assert.match(desktopPackage.scripts[scriptName], /^npm run build:toolchain && npm run build:web && npm run build:agent && electron-forge /u);
  }
});

test("desktop startup initializes its owned local agent exactly once", () => {
  const mainSource = readFileSync(path.join(projectRoot, "apps", "desktop", "src", "main.mjs"), "utf8");
  assert.equal(mainSource.match(/await initializeLocalAgent\(\);/gu)?.length, 1);
  assert.match(mainSource, /app\.whenReady\(\)\.then\(async \(\) => \{\s*await initializeLocalAgent\(\);\s*installSessionGuards\(\);/u);
});

test("native hardware-status refresh preserves packaged CLI identity enforcement", () => {
  const mainSource = readFileSync(path.join(projectRoot, "apps", "desktop", "src", "main.mjs"), "utf8");
  assert.match(mainSource, /expectedCliPath: app\.isPackaged/u);
  assert.match(mainSource, /path\.join\(process\.resourcesPath, "arduino-toolchain", "bin", "arduino-cli"\)/u);
  assert.match(mainSource, /exactBundledCli: app\.isPackaged/u);
  assert.doesNotMatch(mainSource, /Open Arduino CLI setup guide|arduino\.github\.io\/arduino-cli\/.*installation/u);
});

test("Forge fuse policy removes Node escape hatches and file protocol privileges", () => {
  assert.equal(forgeConfig.plugins.length, 1);
  const fuses = forgeConfig.plugins[0].fusesConfig;
  assert.equal(fuses[FuseV1Options.RunAsNode], false);
  assert.equal(fuses[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false);
  assert.equal(fuses[FuseV1Options.EnableNodeCliInspectArguments], false);
  assert.equal(fuses[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], true);
  assert.equal(fuses[FuseV1Options.OnlyLoadAppFromAsar], true);
  assert.equal(fuses[FuseV1Options.LoadBrowserProcessSpecificV8Snapshot], false);
  assert.equal(fuses[FuseV1Options.GrantFileProtocolExtraPrivileges], false);
});
