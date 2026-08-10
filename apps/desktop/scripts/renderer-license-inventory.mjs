import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(scriptDirectory, "..");
const defaultProjectRoot = path.resolve(desktopRoot, "../..");
const defaultWebRoot = path.join(defaultProjectRoot, "apps", "web");
const defaultOutputRoot = path.join(desktopRoot, "generated", "renderer-licenses");

export const RENDERER_LICENSE_CONTRACT = "abl-desktop-renderer-licenses-v1";
export const RENDERER_LICENSE_FILE = "THIRD_PARTY_LICENSES.renderer.txt";
export const RENDERER_LICENSE_MANIFEST = "renderer-license-manifest.json";
export const REQUIRED_RENDERER_PACKAGES = Object.freeze([
  "@monaco-editor/react",
  "@wokwi/elements",
  "avr8js",
  "blockly",
  "jszip",
  "lucide-react",
  "monaco-editor",
  "react",
  "react-dom"
]);

const licenseOverrides = new Map([
  [
    "blockly@12.5.1",
    {
      file: "LICENSE",
      path: path.join(desktopRoot, "licenses", "blockly-12.5.1-LICENSE"),
      provenance: "source-controlled copy from the blockly-v12.5.1 upstream tag"
    }
  ]
]);

export function createRendererModuleCapturePlugin(moduleOrigins, origin) {
  return {
    name: `abl-renderer-license-capture-${origin}`,
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        for (const moduleId of Object.keys(output.modules)) {
          const origins = moduleOrigins.get(moduleId) ?? new Set();
          origins.add(origin);
          moduleOrigins.set(moduleId, origins);
        }
      }
    }
  };
}

export async function writeRendererLicenseInventory({
  moduleOrigins,
  projectRoot = defaultProjectRoot,
  webRoot = defaultWebRoot,
  outputRoot = defaultOutputRoot
}) {
  const packageSources = new Map();

  for (const [moduleId, origins] of moduleOrigins) {
    const packageRoot = await packageRootForModule(moduleId);
    if (!packageRoot) continue;
    await addPackageSources(packageSources, packageRoot, [...origins].map((origin) => `emitted-${origin}`));
  }

  const webPackagePath = path.join(webRoot, "package.json");
  const webPackage = JSON.parse(await readFile(webPackagePath, "utf8"));
  for (const dependencyName of Object.keys(webPackage.dependencies ?? {}).sort()) {
    if (dependencyName.startsWith("@abl/")) continue;
    const packageRoot = await resolvePackageRoot(dependencyName, webRoot);
    await addPackageSources(packageSources, packageRoot, ["declared-runtime"]);
  }

  const packageRecords = [];
  for (const { packageRoot, sources } of packageSources.values()) {
    packageRecords.push(await readPackageRecord(packageRoot, sources));
  }
  packageRecords.sort(comparePackageRecords);

  const presentPackageNames = new Set(packageRecords.map(({ name }) => name));
  const missingRequiredPackages = REQUIRED_RENDERER_PACKAGES.filter((name) => !presentPackageNames.has(name));
  if (missingRequiredPackages.length > 0) {
    throw new Error(`Renderer license inventory is missing required packages: ${missingRequiredPackages.join(", ")}`);
  }

  const inventoryText = renderRendererLicenseInventory(packageRecords);
  const manifest = createRendererLicenseManifest({
    inventoryText,
    moduleCount: moduleOrigins.size,
    packageRecords
  });

  assertNoHostPaths(inventoryText, projectRoot);
  assertNoHostPaths(JSON.stringify(manifest), projectRoot);

  await rm(outputRoot, { recursive: true, force: true });
  await mkdir(outputRoot, { recursive: true });
  await writeFile(path.join(outputRoot, RENDERER_LICENSE_FILE), inventoryText, "utf8");
  await writeFile(
    path.join(outputRoot, RENDERER_LICENSE_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8"
  );
  return manifest;
}

export function renderRendererLicenseInventory(packageRecords) {
  const sections = [
    "Arduino Blocks Lab bundled renderer third-party licenses",
    "",
    "This file is generated from the production Vite/Rollup module graph plus the web workspace's declared runtime dependencies.",
    "It includes every top-level license/notice file shipped by each selected package.",
    "Arduino CLI, board cores, compiler tools, Arduino libraries, and Electron build tooling are not part of this renderer inventory.",
    ""
  ];

  for (const record of [...packageRecords].sort(comparePackageRecords)) {
    sections.push("=".repeat(78));
    sections.push(`${record.name}@${record.version}`);
    sections.push(`Declared license: ${record.license}`);
    sections.push(`Selection: ${[...record.sources].sort().join(", ")}`);
    if (record.repository) sections.push(`Upstream: ${record.repository}`);
    for (const notice of [...record.notices].sort((left, right) => compareText(left.file, right.file))) {
      sections.push("");
      sections.push(`--- ${notice.file}${notice.provenance ? ` (${notice.provenance})` : ""} ---`);
      sections.push(normalizeText(notice.text).trimEnd());
    }
    sections.push("");
  }

  return `${sections.join("\n")}\n`;
}

export function createRendererLicenseManifest({ inventoryText, moduleCount, packageRecords }) {
  const inventoryBytes = Buffer.byteLength(inventoryText);
  return {
    contract: RENDERER_LICENSE_CONTRACT,
    inventoryFile: RENDERER_LICENSE_FILE,
    inventoryBytes,
    inventorySha256: createHash("sha256").update(inventoryText).digest("hex"),
    moduleCount,
    selectionBoundary: "emitted Vite/Rollup renderer and worker modules plus declared web runtime dependencies",
    bundledArduinoToolchain: false,
    requiredPackages: [...REQUIRED_RENDERER_PACKAGES],
    dependencies: [...packageRecords].sort(comparePackageRecords).map((record) => ({
      name: record.name,
      version: record.version,
      license: record.license,
      sources: [...record.sources].sort(),
      noticeFiles: [...record.notices].map(({ file }) => file).sort()
    }))
  };
}

async function addPackageSources(packageSources, packageRoot, sources) {
  const canonicalRoot = await realpath(packageRoot);
  const existing = packageSources.get(canonicalRoot) ?? {
    packageRoot: canonicalRoot,
    sources: new Set()
  };
  for (const source of sources) existing.sources.add(source);
  packageSources.set(canonicalRoot, existing);
}

async function packageRootForModule(moduleId) {
  const cleanModuleId = moduleId.replace(/^\0+/, "").split("?", 1)[0];
  if (!path.isAbsolute(cleanModuleId) || !cleanModuleId.includes(`${path.sep}node_modules${path.sep}`)) {
    return undefined;
  }

  let candidate = path.dirname(cleanModuleId);
  while (candidate !== path.dirname(candidate)) {
    try {
      const packageJson = JSON.parse(await readFile(path.join(candidate, "package.json"), "utf8"));
      if (packageJson.name && packageJson.version) return candidate;
    } catch {
      // Continue upward to the package boundary.
    }
    candidate = path.dirname(candidate);
  }
  return undefined;
}

async function resolvePackageRoot(packageName, fromPackageRoot) {
  const packageRequire = createRequire(path.join(fromPackageRoot, "package.json"));
  let resolved;
  try {
    resolved = packageRequire.resolve(`${packageName}/package.json`);
  } catch {
    resolved = packageRequire.resolve(packageName);
  }

  let candidate = path.dirname(resolved);
  while (candidate !== path.dirname(candidate)) {
    try {
      const packageJson = JSON.parse(await readFile(path.join(candidate, "package.json"), "utf8"));
      if (packageJson.name === packageName) return candidate;
    } catch {
      // Continue upward to the package boundary.
    }
    candidate = path.dirname(candidate);
  }
  throw new Error(`Could not resolve the package root for ${packageName}.`);
}

async function readPackageRecord(packageRoot, sources) {
  const packageJson = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8"));
  const packageId = `${packageJson.name}@${packageJson.version}`;
  const licenseFiles = (await readdir(packageRoot))
    .filter((name) => /^(?:license|licence|copying|notice)(?:[.-]|$)/i.test(name))
    .sort();

  const notices = [];
  for (const licenseFile of licenseFiles) {
    notices.push({
      file: licenseFile,
      text: await readFile(path.join(packageRoot, licenseFile), "utf8")
    });
  }

  if (notices.length === 0) {
    const override = licenseOverrides.get(packageId);
    if (!override) {
      throw new Error(`${packageId} has no top-level license or notice file and no reviewed override.`);
    }
    notices.push({
      file: override.file,
      text: await readFile(override.path, "utf8"),
      provenance: override.provenance
    });
  }

  return {
    name: packageJson.name,
    version: packageJson.version,
    license: normalizeLicense(packageJson.license),
    repository: normalizeRepository(packageJson.repository),
    sources: [...sources].sort(),
    notices
  };
}

function normalizeLicense(license) {
  if (typeof license === "string") return license;
  if (license === undefined) return "UNDECLARED";
  return JSON.stringify(license);
}

function normalizeRepository(repository) {
  if (typeof repository === "string") return repository;
  if (repository && typeof repository.url === "string") return repository.url;
  return undefined;
}

function normalizeText(text) {
  return text.replace(/\r\n?/g, "\n");
}

function comparePackageRecords(left, right) {
  return compareText(`${left.name}@${left.version}`, `${right.name}@${right.version}`);
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function assertNoHostPaths(contents, projectRoot) {
  const forbidden = [projectRoot, "/Users/", "\\Users\\"];
  for (const value of forbidden) {
    if (contents.includes(value)) {
      throw new Error("Renderer license inventory contains an absolute build-host path.");
    }
  }
}
