const CACHE_PREFIX = "abl-web-shell-";
const PRECACHE_REVISION = /*__ABL_PRECACHE_REVISION__*/ "source";
const PRECACHE_ASSET_PATHS = /*__ABL_PRECACHE_ASSETS__*/ [];
const CACHE_NAME = `${CACHE_PREFIX}${PRECACHE_REVISION}`;
const scopeUrl = new URL(self.registration.scope);
const shellUrl = new URL("./", scopeUrl).toString();
const indexPath = new URL("index.html", scopeUrl).pathname;

function hasDirective(value, directive) {
  return value
    ?.toLowerCase()
    .split(",")
    .some((part) => part.trim().split("=", 1)[0] === directive);
}

function isSameOriginSafeGet(request) {
  if (request.method !== "GET") return false;

  const url = new URL(request.url);
  if (url.origin !== scopeUrl.origin || (url.protocol !== "https:" && url.protocol !== "http:")) return false;
  if (request.cache === "no-store") return false;
  if (request.headers.has("authorization") || request.headers.has("range")) return false;
  return !hasDirective(request.headers.get("cache-control"), "no-store");
}

function canCache(request, response) {
  if (!isSameOriginSafeGet(request) || !response || !response.ok || response.type !== "basic" || response.redirected) return false;

  const cacheControl = response.headers.get("cache-control");
  if (hasDirective(cacheControl, "no-store") || hasDirective(cacheControl, "private")) return false;
  return !response.headers
    .get("vary")
    ?.split(",")
    .some((value) => value.trim() === "*");
}

function isHtml(response) {
  return response.headers.get("content-type")?.toLowerCase().includes("text/html") === true;
}

function attributeValue(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"));
  return match?.[2] ?? "";
}

function shellDependencyUrls(html) {
  const dependencies = new Set();
  const tags = html.match(/<(?:script|link)\b[^>]*>/gi) ?? [];

  for (const tag of tags) {
    const isScript = /^<script\b/i.test(tag);
    const rel = attributeValue(tag, "rel")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const isShellLink = rel.includes("stylesheet") || rel.includes("modulepreload");
    if (!isScript && !isShellLink) continue;

    const reference = attributeValue(tag, isScript ? "src" : "href");
    if (!reference) continue;

    const url = new URL(reference, shellUrl);
    if (url.origin === scopeUrl.origin && url.pathname.startsWith(scopeUrl.pathname)) dependencies.add(url.toString());
  }

  return [...dependencies];
}

async function fetchRequiredResponse(request) {
  const response = await fetch(request, { redirect: "error" });
  if (!canCache(request, response)) throw new Error(`Required offline resource is not safely cacheable: ${request.url}`);
  return response;
}

function injectedPrecacheUrls() {
  return PRECACHE_ASSET_PATHS.map((path) => {
    const url = new URL(path, shellUrl);
    if (url.origin !== scopeUrl.origin || !url.pathname.startsWith(scopeUrl.pathname)) {
      throw new Error(`Injected offline asset is outside the app scope: ${path}`);
    }
    return url.toString();
  });
}

async function fetchInstallEntries() {
  const shellRequest = new Request(shellUrl, { cache: "reload", credentials: "same-origin" });
  const shellResponse = await fetch(shellRequest, { redirect: "error" });
  if (!canCache(shellRequest, shellResponse) || !isHtml(shellResponse)) {
    throw new Error("The offline shell response is not safely cacheable HTML.");
  }

  const html = await shellResponse.clone().text();
  const resourceUrls = [...new Set([...injectedPrecacheUrls(), ...shellDependencyUrls(html)])];
  const resources = await Promise.all(
    resourceUrls.map(async (url) => {
      const request = new Request(url, { cache: "reload", credentials: "same-origin" });
      return { key: request, response: await fetchRequiredResponse(request) };
    })
  );
  return [{ key: shellUrl, response: shellResponse }, ...resources];
}

async function precacheApplication() {
  await caches.delete(CACHE_NAME);
  try {
    const entries = await fetchInstallEntries();
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(entries.map(({ key, response }) => cache.put(key, response.clone())));
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

self.addEventListener("install", (event) => {
  // Keep the active worker and its lazy assets available to open tabs.
  event.waitUntil(precacheApplication());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

async function navigationResponse(request) {
  const cache = await caches.open(CACHE_NAME);
  const pathname = new URL(request.url).pathname;
  if (pathname === scopeUrl.pathname || pathname === indexPath) {
    // A waiting build may already be live on the server. Use the shell whose
    // dependencies are precached by the worker controlling this navigation.
    const installedShell = await cache.match(shellUrl);
    if (installedShell) return installedShell;
  }
  try {
    return await fetch(request, { redirect: "error" });
  } catch {
    return (await cache.match(shellUrl)) ?? Response.error();
  }
}

async function assetCacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const isInjectedAsset = injectedPrecacheUrls().includes(request.url);
  // Vite serves crossorigin build assets with `Vary: Origin`, while the worker's
  // install fetch has no page Origin header. The URL is an exact, validated
  // member of this immutable build manifest, so that header difference must not
  // strand an otherwise complete offline install.
  const cached = isInjectedAsset ? await cache.match(request, { ignoreVary: true }) : await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request, { redirect: "error" });
  if (canCache(request, response)) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!isSameOriginSafeGet(request)) return;

  if (request.mode === "navigate") {
    event.respondWith(navigationResponse(request));
    return;
  }

  event.respondWith(assetCacheFirst(request));
});
