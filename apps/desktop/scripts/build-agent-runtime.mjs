import { createHash } from "node:crypto";
import { readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(scriptDirectory, "..");
const projectRoot = path.resolve(desktopRoot, "../..");
const agentRoot = path.join(projectRoot, "apps", "agent");
const outputRoot = path.join(desktopRoot, "generated", "agent-runtime");
const agentEntry = path.join(agentRoot, "src", "index.ts");

await rm(outputRoot, { recursive: true, force: true });

await build({
  configFile: false,
  root: projectRoot,
  logLevel: "warn",
  publicDir: false,
  build: {
    ssr: agentEntry,
    target: "node22",
    outDir: outputRoot,
    emptyOutDir: true,
    copyPublicDir: false,
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: "agent.mjs"
      }
    }
  },
  ssr: {
    noExternal: true
  }
});

const dependencies = await collectRuntimeDependencies(agentRoot);
const licenseText = renderLicenseInventory(dependencies);
await writeFile(path.join(outputRoot, "THIRD_PARTY_LICENSES.agent.txt"), licenseText, "utf8");

const agentBytes = await readFile(path.join(outputRoot, "agent.mjs"));
const rootRequire = createRequire(path.join(projectRoot, "package.json"));
const vitePackage = rootRequire("vite/package.json");
const manifest = {
  contract: "abl-desktop-agent-runtime-v1",
  entry: "agent.mjs",
  sha256: createHash("sha256").update(agentBytes).digest("hex"),
  builtWith: `vite-${vitePackage.version}`,
  bundledArduinoToolchain: {
    contract: "abl-bundled-arduino-cli-v2",
    version: "1.5.1",
    manifest: "../arduino-toolchain/toolchain-manifest.json"
  },
  externalHardwarePrerequisite: "Arduino AVR core 1.8.8 and exact project libraries are prepared in-app before Uno compilation",
  dependencies: dependencies.map(({ name, version, license }) => ({ name, version, license }))
};
await writeFile(path.join(outputRoot, "runtime-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(
  `ABL_DESKTOP_AGENT_BUNDLE_OK bytes=${agentBytes.length} sha256=${manifest.sha256} dependencies=${dependencies.length}`
);

async function collectRuntimeDependencies(entryPackageRoot) {
  const visited = new Set();
  const records = [];

  async function visit(packageRoot) {
    const canonicalRoot = await realpath(packageRoot);
    if (visited.has(canonicalRoot)) return;
    visited.add(canonicalRoot);

    const packageJson = JSON.parse(await readFile(path.join(canonicalRoot, "package.json"), "utf8"));
    const dependencyNames = [
      ...Object.keys(packageJson.dependencies ?? {}),
      ...Object.keys(packageJson.optionalDependencies ?? {})
    ];
    for (const dependencyName of new Set(dependencyNames)) {
      let dependencyRoot;
      try {
        dependencyRoot = await resolvePackageRoot(dependencyName, canonicalRoot);
      } catch (error) {
        if (dependencyName in (packageJson.optionalDependencies ?? {})) continue;
        throw error;
      }
      await visit(dependencyRoot);
    }

    if (!canonicalRoot.includes(`${path.sep}node_modules${path.sep}`)) return;
    const licenseFiles = (await readdir(canonicalRoot))
      .filter((name) => /^(?:license|licence|copying|notice)(?:\.|$)/i.test(name))
      .sort();
    if (licenseFiles.length === 0) {
      throw new Error(`${packageJson.name}@${packageJson.version} has no top-level license or notice file.`);
    }
    const notices = [];
    for (const licenseFile of licenseFiles) {
      notices.push({
        file: licenseFile,
        text: await readFile(path.join(canonicalRoot, licenseFile), "utf8")
      });
    }
    records.push({
      name: packageJson.name,
      version: packageJson.version,
      license: packageJson.license ?? "UNDECLARED",
      repository: normalizeRepository(packageJson.repository),
      notices
    });
  }

  await visit(entryPackageRoot);
  return records.sort((left, right) => `${left.name}@${left.version}`.localeCompare(`${right.name}@${right.version}`));
}

async function resolvePackageRoot(packageName, fromPackageRoot) {
  let lookupRoot = fromPackageRoot;
  while (lookupRoot !== path.dirname(lookupRoot)) {
    const packageCandidate = path.join(lookupRoot, "node_modules", ...packageName.split("/"));
    try {
      const packageJson = JSON.parse(await readFile(path.join(packageCandidate, "package.json"), "utf8"));
      if (packageJson.name === packageName) return packageCandidate;
    } catch {
      // Try the next Node resolution ancestor.
    }
    lookupRoot = path.dirname(lookupRoot);
  }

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
      // Continue upward until the package boundary is found.
    }
    candidate = path.dirname(candidate);
  }
  throw new Error(`Could not resolve the package root for ${packageName} from ${fromPackageRoot}.`);
}

function normalizeRepository(repository) {
  if (typeof repository === "string") return repository;
  if (repository && typeof repository.url === "string") return repository.url;
  return undefined;
}

function renderLicenseInventory(dependencies) {
  const sections = [
    "Arduino Blocks Lab bundled local-agent third-party licenses",
    "",
    "This file is generated from the exact installed production dependency tree used to create agent.mjs.",
    "Arduino CLI 1.5.1 is bundled as a separately inventoried desktop resource with its GPL-3.0 license and upstream tag source snapshot.",
    "That snapshot does not vendor the Go dependency source closure and public redistribution compliance has not been reviewed.",
    "Arduino board cores, compiler tools, and project libraries are acquired into the learner's Arduino data directory and are not part of this agent bundle.",
    ""
  ];
  for (const dependency of dependencies) {
    sections.push("=".repeat(78));
    sections.push(`${dependency.name}@${dependency.version}`);
    sections.push(`Declared license: ${dependency.license}`);
    if (dependency.repository) sections.push(`Upstream: ${dependency.repository}`);
    for (const notice of dependency.notices) {
      sections.push("");
      sections.push(`--- ${notice.file} ---`);
      sections.push(notice.text.trimEnd());
    }
    sections.push("");
  }
  return `${sections.join("\n")}\n`;
}
