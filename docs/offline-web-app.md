# Installable and offline web app

The production HTTP(S) build of Arduino Blocks Lab is installable from a supporting browser. The manifest uses a scope-relative app identity, start URL, and scope so the same files work at the site root or under the GitHub Pages `/arduino-blocks-lab/` path. It provides 192 px and 512 px PNG icons for broad operating-system support plus the scalable, mask-safe SVG source.

Development builds do not register a service worker. The packaged desktop renderer uses the `abl://` protocol and also skips registration; Electron loads the bundled web files directly.

## Offline behavior

After Vite writes the production build, a deterministic build hook inventories every emitted file, including lazy editor and simulator chunks, runtime workers, styles, hardware packs, the manifest, and icons. It hashes the inventory and file contents—including the generic worker before injection—then injects the sorted relative paths and content-derived revision into `dist/sw.js`. The source worker is not rewritten.

During service-worker installation, the app refetches the production HTML shell and every injected same-origin build file. It validates all required responses before opening the revision-specific cache, writes the complete set, and activates only after every write succeeds. A failed fetch, validation, or write deletes that revision's cache and leaves the previous worker active. After one successful online installation, the complete Build, Wire, Test, generated-code editor, compiled simulator, and starter-project workspace can open without visiting each area online first.

The app entry serves the controlling worker's cached shell so its HTML and lazy assets come from the same release. Other navigations are network-first with the installed shell as the offline fallback. Emitted static files are cache-first from the complete install cache.

The service-worker cache never replaces the hardware boundary. Board detection, first-time native compilation, USB upload, and serial monitoring still require the localhost agent and its installed Arduino toolchain.

## Exact firmware artifact cache

Compiled Uno firmware uses a separate IndexedDB cache; it is not stored in the service-worker app-shell cache. Each record is keyed by the generated source hash and FQBN and retains the exact validated Intel HEX plus its compiler, core, library, source, and toolchain manifest. Restoration revalidates the record against the current sketch, board, required library names, artifact contract, manifest, and Intel HEX before the AVR runtime accepts it.

The cache is intentionally bounded to six records and 384 KiB per record. Restoring a record refreshes its recency; storing a seventh valid artifact removes the oldest. Oversized, corrupt, stale-source, wrong-board, or dependency-mismatched entries are ignored and deleted when possible. If IndexedDB is missing, blocked, or fails, the app continues with a safe no-cache implementation.

A validated matching artifact can reopen Compiled firmware after a reload without a compiler call, including when the local agent is temporarily unavailable. The UI labels this state **Cached firmware restored** and preserves the exact artifact hash used by simulation. This does not make a cached artifact silently uploadable: physical upload still requires the agent, one-time local confirmation, a selected port, and fresh validation of the installed compiler/core/library identity plus the source and artifact hashes. A cache miss still requires a native compile.

## Cache security boundary

The worker handles only same-origin HTTP(S) `GET` requests. Requests to `http://127.0.0.1:47631`, `localhost`, or any other cross-origin service pass through without a worker response and are never placed in its cache. It also declines non-`GET`, authorized, range, and request-level `no-store` traffic.

Worker-owned network requests reject redirects, so a same-origin asset URL cannot make the worker follow a redirect into the localhost agent or another origin. Responses are cached only when they are successful, unredirected, same-origin `basic` responses and are not marked `private`, `no-store`, or `Vary: *`. Navigation fallbacks and asset lookups use only the Arduino Blocks Lab cache instead of searching unrelated caches on the same origin. A successful navigation outside the root shell cannot replace the offline root document.

Each production cache name contains the build hook's content-derived revision. A replacement worker waits until pages controlled by the active worker unload. Its activation then deletes older `abl-web-shell-*` revisions.

## Verification

Run the focused policy and metadata tests, then build the exact production output:

```sh
npx vitest run apps/web/src/pwa.test.ts
npm run typecheck -w @abl/web
npm run build -w @abl/web
```

The production `dist/` directory must contain `sw.js`, `manifest.webmanifest`, the SVG icon, both PNG fallbacks, and every emitted workspace asset. The injected `PRECACHE_ASSET_PATHS` in `dist/sw.js` must name every regular build file except `index.html` (cached under the scope root) and `sw.js` itself. For a manual offline proof, serve `dist/`, wait for the first installation to finish, stop the server, and open both previously visited and previously unopened workspace areas.
