import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { build as viteBuild } from "vite";
import { fullOfflinePrecachePlugin, injectServiceWorkerPrecacheManifest } from "../vite.config";
import { installableWebAppWorkerUrl, registerInstallableWebApp } from "./pwa";

const workerSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

async function listFiles(root: string, directory = root): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(root, absolutePath)));
    else if (entry.isFile()) files.push(relative(root, absolutePath).split(sep).join("/"));
  }
  return files.sort();
}

type TestRequestInit = {
  method?: string;
  mode?: string;
  cache?: string;
  credentials?: string;
  headers?: HeadersInit;
};

class TestRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
  readonly cache: string;
  readonly credentials: string;
  readonly headers: Headers;

  constructor(input: string | TestRequest, init: TestRequestInit = {}) {
    this.url = typeof input === "string" ? input : input.url;
    this.method = init.method ?? (typeof input === "string" ? "GET" : input.method);
    this.mode = init.mode ?? (typeof input === "string" ? "cors" : input.mode);
    this.cache = init.cache ?? (typeof input === "string" ? "default" : input.cache);
    this.credentials = init.credentials ?? (typeof input === "string" ? "same-origin" : input.credentials);
    this.headers = new Headers(init.headers ?? (typeof input === "string" ? undefined : input.headers));
  }
}

type TestResponse = {
  ok: boolean;
  type: string;
  redirected: boolean;
  headers: Headers;
  clone: () => TestResponse;
  text: () => Promise<string>;
};

function testResponse(
  body: string,
  options: { ok?: boolean; type?: string; redirected?: boolean; headers?: HeadersInit } = {}
): TestResponse {
  const make = (): TestResponse => ({
    ok: options.ok ?? true,
    type: options.type ?? "basic",
    redirected: options.redirected ?? false,
    headers: new Headers(options.headers),
    clone: make,
    text: async () => body
  });
  return make();
}

function cacheKey(input: string | TestRequest) {
  return typeof input === "string" ? input : input.url;
}

function createWorkerHarness(source = workerSource) {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  const entries = new Map<string, TestResponse>();
  const cache = {
    match: vi.fn(async (input: string | TestRequest, _options?: { ignoreVary?: boolean }) => entries.get(cacheKey(input))),
    put: vi.fn(async (input: string | TestRequest, response: TestResponse) => {
      entries.set(cacheKey(input), response);
    })
  };
  const cacheStorage = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ["abl-web-shell-v1", "unrelated-cache"]),
    delete: vi.fn(async () => {
      entries.clear();
      return true;
    })
  };
  let performFetch = async (_request: TestRequest): Promise<TestResponse> => {
    throw new Error("Network response not configured");
  };
  const fetchMock = vi.fn((request: TestRequest) => performFetch(request));
  const skipWaiting = vi.fn(async () => undefined);
  const claim = vi.fn(async () => undefined);
  const errorResponse = testResponse("", { ok: false, type: "error" });

  runInNewContext(source, {
    URL,
    Request: TestRequest,
    Response: { error: () => errorResponse },
    caches: cacheStorage,
    fetch: fetchMock,
    self: {
      registration: { scope: "https://example.test/lab/" },
      clients: { claim },
      skipWaiting,
      addEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
        listeners.set(type, listener);
      }
    }
  });

  return {
    cache,
    cacheStorage,
    entries,
    fetchMock,
    skipWaiting,
    setFetch(implementation: (request: TestRequest) => Promise<TestResponse>) {
      performFetch = implementation;
    },
    async install() {
      let pending: Promise<unknown> | undefined;
      listeners.get("install")?.({
        waitUntil(value: Promise<unknown>) {
          pending = value;
        }
      });
      expect(pending).toBeDefined();
      await pending;
    },
    fetch(request: TestRequest) {
      let response: Promise<TestResponse> | undefined;
      listeners.get("fetch")?.({
        request,
        respondWith(value: Promise<TestResponse>) {
          response = value;
        }
      });
      return response;
    }
  };
}

describe("installable web app", () => {
  it("resolves a scope-relative worker for root and GitHub Pages builds", () => {
    expect(installableWebAppWorkerUrl("/")).toBe("/sw.js");
    expect(installableWebAppWorkerUrl("/arduino-blocks-lab/")).toBe("/arduino-blocks-lab/sw.js");
  });

  it("registers only production HTTP(S) builds and skips the desktop custom protocol", async () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);
    const serviceWorker = { register };

    await expect(registerInstallableWebApp({ production: true, protocol: "https:", baseUrl: "/lab/", serviceWorker })).resolves.toBe(true);
    expect(register).toHaveBeenCalledWith("/lab/sw.js");

    register.mockClear();
    await expect(registerInstallableWebApp({ production: true, protocol: "abl:", baseUrl: "./", serviceWorker })).resolves.toBe(false);
    await expect(registerInstallableWebApp({ production: false, protocol: "http:", baseUrl: "/", serviceWorker })).resolves.toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it("ships a stable app identity and scope-relative launch and icon metadata", () => {
    const manifest = JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8")) as {
      id: string;
      start_url: string;
      scope: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    };
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

    expect(manifest).toMatchObject({ id: "/arduino-blocks-lab/", start_url: "./", scope: "./", display: "standalone" });
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "./app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }),
        expect.objectContaining({ src: "./app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }),
        expect.objectContaining({ src: "./app-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" })
      ])
    );
    expect(html).toContain('href="%BASE_URL%manifest.webmanifest"');
    expect(html).toContain('href="%BASE_URL%app-icon-192.png"');
  });

  it("injects every emitted production file into the built worker in deterministic order", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "abl-pwa-build-"));
    try {
      await mkdir(join(outDir, "assets"), { recursive: true });
      await mkdir(join(outDir, "packs"), { recursive: true });
      await writeFile(join(outDir, "index.html"), "<html>shell</html>");
      await writeFile(join(outDir, "sw.js"), workerSource);
      await writeFile(join(outDir, "app-icon.svg"), "<svg/>");
      await writeFile(join(outDir, "manifest.webmanifest"), "{}");
      await writeFile(join(outDir, "assets", "editor-ABC.js"), "editor");
      await writeFile(join(outDir, "assets", "runtime.worker-DEF.js"), "worker");
      await writeFile(join(outDir, "assets", "styles-GHI.css"), "styles");
      await writeFile(join(outDir, "packs", "index.json"), "{}");

      const result = await injectServiceWorkerPrecacheManifest(outDir);
      const builtWorker = await readFile(join(outDir, "sw.js"), "utf8");

      expect(result.assets).toEqual([
        "app-icon.svg",
        "assets/editor-ABC.js",
        "assets/runtime.worker-DEF.js",
        "assets/styles-GHI.css",
        "manifest.webmanifest",
        "packs/index.json"
      ]);
      expect(result.revision).toMatch(/^[a-f0-9]{16}$/);
      expect(builtWorker).toContain(`const PRECACHE_REVISION = ${JSON.stringify(result.revision)};`);
      expect(builtWorker).toContain(`const PRECACHE_ASSET_PATHS = ${JSON.stringify(result.assets)};`);
      expect(builtWorker).not.toContain("__ABL_PRECACHE_");

      const harness = createWorkerHarness(builtWorker);
      harness.setFetch(async (request) =>
        request.url === "https://example.test/lab/"
          ? testResponse("<html>shell</html>", { headers: { "content-type": "text/html" } })
          : testResponse(request.url)
      );
      await harness.install();
      expect([...harness.entries.keys()].sort()).toEqual(
        ["https://example.test/lab/", ...result.assets.map((path) => `https://example.test/lab/${path}`)].sort()
      );
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it("injects a fresh service-worker manifest on every watched rebuild", async () => {
    const root = await mkdtemp(join(tmpdir(), "abl-pwa-watch-"));
    const outDir = join(root, "dist");
    const plugin = fullOfflinePrecachePlugin();
    const configResolved = plugin.configResolved as (config: { root: string; build: { outDir: string } }) => void;
    const buildStart = typeof plugin.buildStart === "function" ? plugin.buildStart as () => void : () => undefined;
    const closeBundle = plugin.closeBundle as () => Promise<void>;

    async function seedBuild(asset: string) {
      await rm(outDir, { recursive: true, force: true });
      await mkdir(join(outDir, "assets"), { recursive: true });
      await writeFile(join(outDir, "index.html"), `<html>${asset}</html>`);
      await writeFile(join(outDir, "sw.js"), workerSource);
      await writeFile(join(outDir, "assets", asset), asset);
    }

    try {
      configResolved({ root, build: { outDir: "dist" } });

      await seedBuild("first.js");
      buildStart();
      await closeBundle();
      expect(await readFile(join(outDir, "sw.js"), "utf8")).toContain('const PRECACHE_ASSET_PATHS = ["assets/first.js"]');

      await seedBuild("second.js");
      buildStart();
      await closeBundle();
      const rebuiltWorker = await readFile(join(outDir, "sw.js"), "utf8");
      expect(rebuiltWorker).toContain('const PRECACHE_ASSET_PATHS = ["assets/second.js"]');
      expect(rebuiltWorker).not.toContain("__ABL_PRECACHE_");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it(
    "names every emitted file from a fresh Vite production build",
    async () => {
      const outDir = await mkdtemp(join(tmpdir(), "abl-pwa-fresh-build-"));
      try {
        await viteBuild({
          configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
          root: fileURLToPath(new URL("..", import.meta.url)),
          logLevel: "silent",
          build: { outDir, emptyOutDir: true }
        });

        const emitted = (await listFiles(outDir)).filter((path) => path !== "index.html" && path !== "sw.js");
        const worker = await readFile(join(outDir, "sw.js"), "utf8");
        const injectedMatch = worker.match(/const PRECACHE_ASSET_PATHS = (\[[^\n]*\]);/);
        expect(injectedMatch).not.toBeNull();
        const injected = JSON.parse(injectedMatch?.[1] ?? "[]") as string[];

        expect(injected).toEqual(emitted);
        expect(injected).toEqual(
          expect.arrayContaining([
            "manifest.webmanifest",
            "app-icon.svg",
            "app-icon-192.png",
            "app-icon-512.png",
            expect.stringMatching(/^assets\/BlocklyWorkspace-.*\.js$/),
            expect.stringMatching(/^assets\/CircuitStudioPanel-.*\.js$/),
            expect.stringMatching(/^assets\/LocalCodeEditor-.*\.js$/),
            expect.stringMatching(/^assets\/runtime\.worker-.*\.js$/)
          ])
        );
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    },
    30_000
  );
});

describe("offline worker policy", () => {
  it("precaches the HTML, hashed script, and stylesheet without contacting a loopback board agent", async () => {
    const harness = createWorkerHarness();
    const shell = testResponse(
      `<!doctype html><script type="module" src="/lab/assets/app-123.js"></script>
       <link rel="stylesheet" href="/lab/assets/app-123.css">
       <script src="http://127.0.0.1:47631/rpc"></script>`,
      { headers: { "content-type": "text/html; charset=utf-8" } }
    );
    const resources = new Map([
      ["https://example.test/lab/", shell],
      ["https://example.test/lab/assets/app-123.js", testResponse("export {};", { headers: { "content-type": "text/javascript" } })],
      ["https://example.test/lab/assets/app-123.css", testResponse("body{}", { headers: { "content-type": "text/css" } })]
    ]);
    harness.setFetch(async (request) => {
      const response = resources.get(request.url);
      if (!response) throw new Error(`Unexpected fetch: ${request.url}`);
      return response;
    });

    await harness.install();

    expect(harness.skipWaiting).not.toHaveBeenCalled();
    expect(harness.fetchMock.mock.calls.map(([request]) => request.url)).toEqual(
      expect.arrayContaining([
        "https://example.test/lab/",
        "https://example.test/lab/assets/app-123.js",
        "https://example.test/lab/assets/app-123.css"
      ])
    );
    expect(harness.fetchMock.mock.calls.some(([request]) => request.url.includes("127.0.0.1:47631"))).toBe(false);
    expect([...harness.entries.keys()]).toEqual(
      expect.arrayContaining([
        "https://example.test/lab/",
        "https://example.test/lab/assets/app-123.js",
        "https://example.test/lab/assets/app-123.css"
      ])
    );
  });

  it("does not intercept cross-origin, non-GET, authorized, range, or no-store requests", async () => {
    const harness = createWorkerHarness();
    for (const request of [
      new TestRequest("http://127.0.0.1:47631/rpc"),
      new TestRequest("https://example.test/lab/api", { method: "POST" }),
      new TestRequest("https://example.test/lab/private", { headers: { authorization: "Bearer secret" } }),
      new TestRequest("https://example.test/lab/firmware.hex", { headers: { range: "bytes=0-10" } }),
      new TestRequest("https://example.test/lab/secret", { cache: "no-store" })
    ]) {
      expect(harness.fetch(request)).toBeUndefined();
    }
    expect(harness.fetchMock).not.toHaveBeenCalled();
    expect(harness.cacheStorage.open).not.toHaveBeenCalled();
  });

  it("keeps app entry navigations on the active worker's shell during a deployment", async () => {
    const harness = createWorkerHarness();
    const installedShell = testResponse("installed shell", { headers: { "content-type": "text/html" } });
    harness.entries.set("https://example.test/lab/", installedShell);
    harness.setFetch(async () => testResponse("new release shell", { headers: { "content-type": "text/html" } }));

    for (const url of ["https://example.test/lab/?project=shared", "https://example.test/lab/index.html"]) {
      await expect(harness.fetch(new TestRequest(url, { mode: "navigate" }))).resolves.toBe(installedShell);
    }
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it("uses only its named cache for offline navigation outside the app entry", async () => {
    const harness = createWorkerHarness();
    const cachedShell = testResponse("cached shell", { headers: { "content-type": "text/html" } });
    harness.entries.set("https://example.test/lab/", cachedShell);
    harness.setFetch(async () => {
      throw new Error("offline");
    });

    const offlineResponse = await harness.fetch(new TestRequest("https://example.test/lab/lesson#step", { mode: "navigate" }));
    expect(offlineResponse).toBe(cachedShell);
    expect(harness.cacheStorage.open).toHaveBeenCalledWith(expect.stringMatching(/^abl-web-shell-/));

    harness.cache.put.mockClear();
    const onlinePage = testResponse("lesson page", { headers: { "content-type": "text/html" } });
    harness.setFetch(async () => onlinePage);
    await expect(harness.fetch(new TestRequest("https://example.test/lab/lesson", { mode: "navigate" }))).resolves.toBe(onlinePage);
    expect(harness.cache.put).not.toHaveBeenCalled();
  });

  it("reuses an injected static asset when a crossorigin request differs only by Vary headers", async () => {
    const assetUrl = "https://example.test/lab/assets/app-123.js";
    const builtWorker = workerSource.replace(
      "const PRECACHE_ASSET_PATHS = /*__ABL_PRECACHE_ASSETS__*/ [];",
      'const PRECACHE_ASSET_PATHS = ["assets/app-123.js"];'
    );
    const harness = createWorkerHarness(builtWorker);
    const cachedAsset = testResponse("export {};", { headers: { vary: "Origin" } });
    harness.entries.set(assetUrl, cachedAsset);
    harness.cache.match.mockImplementation(async (input, options) =>
      options?.ignoreVary ? harness.entries.get(cacheKey(input)) : undefined
    );
    harness.setFetch(async () => {
      throw new Error("offline");
    });

    await expect(
      harness.fetch(new TestRequest(assetUrl, { headers: { origin: "https://example.test" } }))
    ).resolves.toBe(cachedAsset);
    expect(harness.cache.match).toHaveBeenCalledWith(expect.any(TestRequest), { ignoreVary: true });
  });

  it("returns same-origin responses but does not persist private, no-store, redirected, non-basic, or Vary-star data", async () => {
    const harness = createWorkerHarness();
    const unsafeResponses = new Map<string, TestResponse>([
      ["private", testResponse("private", { headers: { "cache-control": "private, max-age=60" } })],
      ["no-store", testResponse("no-store", { headers: { "cache-control": "no-store" } })],
      ["redirected", testResponse("redirected", { redirected: true })],
      ["cors", testResponse("cors", { type: "cors" })],
      ["vary-star", testResponse("vary-star", { headers: { vary: "Accept-Encoding, *" } })]
    ]);
    harness.setFetch(async (request) => {
      const key = new URL(request.url).pathname.split("/").at(-1) ?? "";
      const response = unsafeResponses.get(key);
      if (!response) throw new Error(`Unexpected fetch: ${request.url}`);
      return response;
    });

    for (const key of unsafeResponses.keys()) {
      const response = await harness.fetch(new TestRequest(`https://example.test/lab/${key}`));
      expect(await response?.text()).toBe(key);
    }
    expect(harness.cache.put).not.toHaveBeenCalled();
  });

  it("deletes a partial cache and never activates when one required install response fails validation", async () => {
    const harness = createWorkerHarness();
    const shell = testResponse('<script type="module" src="/lab/assets/app.js"></script>', {
      headers: { "content-type": "text/html" }
    });
    harness.setFetch(async (request) => {
      if (request.url === "https://example.test/lab/") return shell;
      return testResponse("private app", { headers: { "cache-control": "no-store" } });
    });

    await expect(harness.install()).rejects.toThrow("not safely cacheable");
    expect(harness.entries.size).toBe(0);
    expect(harness.cacheStorage.delete).toHaveBeenCalledWith(expect.stringMatching(/^abl-web-shell-/));
    expect(harness.skipWaiting).not.toHaveBeenCalled();
  });

  it("deletes a partially written cache and never activates when a cache write fails", async () => {
    const harness = createWorkerHarness();
    const shell = testResponse('<script type="module" src="/lab/assets/app.js"></script>', {
      headers: { "content-type": "text/html" }
    });
    harness.setFetch(async (request) => (request.url === "https://example.test/lab/" ? shell : testResponse("app")));
    let writeCount = 0;
    harness.cache.put.mockImplementation(async (input, response) => {
      writeCount += 1;
      if (writeCount === 2) throw new Error("cache write failed");
      harness.entries.set(cacheKey(input), response);
    });

    await expect(harness.install()).rejects.toThrow("cache write failed");
    expect(harness.entries.size).toBe(0);
    expect(harness.cacheStorage.delete).toHaveBeenCalledWith(expect.stringMatching(/^abl-web-shell-/));
    expect(harness.skipWaiting).not.toHaveBeenCalled();
  });
});
