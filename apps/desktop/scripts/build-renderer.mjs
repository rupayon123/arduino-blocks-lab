import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import {
  createRendererModuleCapturePlugin,
  writeRendererLicenseInventory
} from "./renderer-license-inventory.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(scriptDirectory, "..");
const projectRoot = path.resolve(desktopRoot, "../..");
const webRoot = path.join(projectRoot, "apps", "web");
const rendererRoot = path.join(desktopRoot, "renderer");
const rootRequire = createRequire(path.join(projectRoot, "package.json"));

const typecheck = spawnSync(
  process.execPath,
  [rootRequire.resolve("typescript/bin/tsc"), "-p", path.join(webRoot, "tsconfig.json")],
  { stdio: "inherit" }
);
if (typecheck.error) throw typecheck.error;
if (typecheck.status !== 0) {
  throw new Error(`Renderer TypeScript build failed with exit ${typecheck.status}.`);
}

const moduleOrigins = new Map();
await build({
  root: webRoot,
  configFile: path.join(webRoot, "vite.config.ts"),
  base: "./",
  plugins: [createRendererModuleCapturePlugin(moduleOrigins, "renderer")],
  worker: {
    plugins: () => [createRendererModuleCapturePlugin(moduleOrigins, "worker")]
  },
  build: {
    outDir: rendererRoot,
    emptyOutDir: true
  }
});

const manifest = await writeRendererLicenseInventory({ moduleOrigins, projectRoot, webRoot });
console.log(
  `ABL_DESKTOP_RENDERER_LICENSES_OK modules=${manifest.moduleCount} dependencies=${manifest.dependencies.length} bytes=${manifest.inventoryBytes} sha256=${manifest.inventorySha256}`
);
