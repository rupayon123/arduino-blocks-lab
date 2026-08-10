import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";

const r = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const revisionMarker = 'const PRECACHE_REVISION = /*__ABL_PRECACHE_REVISION__*/ "source";';
const assetMarker = "const PRECACHE_ASSET_PATHS = /*__ABL_PRECACHE_ASSETS__*/ [];";

async function listBuildFiles(root: string, directory = root): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listBuildFiles(root, absolutePath)));
    else if (entry.isFile()) files.push(relative(root, absolutePath).split(sep).join("/"));
  }

  return files.sort();
}

export async function injectServiceWorkerPrecacheManifest(outDir: string) {
  const root = resolve(outDir);
  const files = await listBuildFiles(root);
  if (!files.includes("index.html") || !files.includes("sw.js")) {
    throw new Error("The production build must contain index.html and sw.js before offline asset injection.");
  }

  const revisionFiles = files;
  const assets = files.filter((path) => path !== "index.html" && path !== "sw.js");
  const revisionHash = createHash("sha256");
  for (const path of revisionFiles) {
    revisionHash.update(path);
    revisionHash.update("\0");
    revisionHash.update(await readFile(join(root, path)));
    revisionHash.update("\0");
  }
  const revision = revisionHash.digest("hex").slice(0, 16);

  const workerPath = join(root, "sw.js");
  const worker = await readFile(workerPath, "utf8");
  if (!worker.includes(revisionMarker) || !worker.includes(assetMarker)) {
    throw new Error("The service worker is missing its offline build-injection markers.");
  }

  const injectedWorker = worker
    .replace(revisionMarker, `const PRECACHE_REVISION = ${JSON.stringify(revision)};`)
    .replace(assetMarker, `const PRECACHE_ASSET_PATHS = ${JSON.stringify(assets)};`);
  await writeFile(workerPath, injectedWorker);
  return { assets, revision };
}

export function fullOfflinePrecachePlugin(): Plugin {
  let outputDirectory = "";
  let injected = false;

  return {
    name: "arduino-blocks-lab-full-offline-precache",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      injected = false;
    },
    async closeBundle() {
      if (injected) return;
      injected = true;
      await injectServiceWorkerPrecacheManifest(outputDirectory);
    }
  };
}

export default defineConfig({
  cacheDir: process.env.VITE_CACHE_DIR ?? "/tmp/arduino-blocks-lab-vite",
  plugins: [react(), fullOfflinePrecachePlugin()],
  base: process.env.GITHUB_PAGES === "true" ? "/arduino-blocks-lab/" : "/",
  resolve: {
    alias: [
      { find: /^@monaco-editor\/loader$/, replacement: r("./src/localMonacoLoader.ts") },
      { find: "@abl/block-schema", replacement: r("../../packages/block-schema/src/index.ts") },
      { find: "@abl/catalog", replacement: r("../../packages/catalog/src/index.ts") },
      { find: "@abl/codegen", replacement: r("../../packages/codegen/src/index.ts") }
    ]
  },
  server: {
    host: "127.0.0.1",
    port: 5173
  }
});
