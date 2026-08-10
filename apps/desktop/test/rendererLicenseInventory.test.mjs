import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import {
  RENDERER_LICENSE_CONTRACT,
  RENDERER_LICENSE_FILE,
  REQUIRED_RENDERER_PACKAGES,
  createRendererLicenseManifest,
  renderRendererLicenseInventory
} from "../scripts/renderer-license-inventory.mjs";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(testDirectory, "..");

test("renderer inventory rendering is deterministic and contains complete notice text", () => {
  const records = [
    {
      name: "zeta",
      version: "2.0.0",
      license: "MIT",
      sources: ["emitted-worker"],
      notices: [{ file: "LICENSE", text: "Zeta permission text\r\nZeta warranty text\r\n" }]
    },
    {
      name: "alpha",
      version: "1.0.0",
      license: "BSD-3-Clause",
      repository: "https://example.test/alpha",
      sources: ["emitted-renderer", "declared-runtime"],
      notices: [{ file: "NOTICE", text: "Alpha attribution\n" }]
    }
  ];

  const first = renderRendererLicenseInventory(records);
  const second = renderRendererLicenseInventory([...records].reverse());
  assert.equal(first, second);
  assert.ok(first.indexOf("alpha@1.0.0") < first.indexOf("zeta@2.0.0"));
  assert.match(first, /Alpha attribution/);
  assert.match(first, /Zeta permission text\nZeta warranty text/);
  assert.doesNotMatch(first, /\/Users\/|\\Users\\/);
});

test("renderer manifest binds inventory bytes, hash, and required release packages", () => {
  const inventoryText = "stable renderer license inventory\n";
  const manifest = createRendererLicenseManifest({
    inventoryText,
    moduleCount: 42,
    packageRecords: []
  });

  assert.equal(manifest.contract, RENDERER_LICENSE_CONTRACT);
  assert.equal(manifest.inventoryFile, RENDERER_LICENSE_FILE);
  assert.equal(manifest.inventoryBytes, Buffer.byteLength(inventoryText));
  assert.match(manifest.inventorySha256, /^[a-f0-9]{64}$/);
  assert.equal(manifest.moduleCount, 42);
  assert.deepEqual(manifest.requiredPackages, REQUIRED_RENDERER_PACKAGES);
  for (const requiredName of [
    "react",
    "react-dom",
    "blockly",
    "monaco-editor",
    "@monaco-editor/react",
    "lucide-react",
    "@wokwi/elements",
    "avr8js",
    "jszip"
  ]) {
    assert.ok(manifest.requiredPackages.includes(requiredName));
  }
  assert.equal(manifest.bundledArduinoToolchain, false);
});

test("desktop renderer build generates the inventory and carries a reviewed Blockly license fallback", async () => {
  const desktopPackage = JSON.parse(await readFile(path.join(desktopRoot, "package.json"), "utf8"));
  assert.equal(desktopPackage.scripts["build:web"], "node scripts/build-renderer.mjs");

  const blocklyLicense = await readFile(
    path.join(desktopRoot, "licenses", "blockly-12.5.1-LICENSE"),
    "utf8"
  );
  assert.ok(Buffer.byteLength(blocklyLicense) > 10_000);
  assert.match(blocklyLicense, /Apache License/);
  assert.match(blocklyLicense, /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
  assert.match(blocklyLicense, /END OF TERMS AND CONDITIONS/);
});
