import assert from "node:assert/strict";
import path from "node:path";
import { test } from "vitest";
import {
  APP_ENTRY_URL,
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  createBrowserWindowOptions,
  createDesktopSecurityPolicy,
  isAllowedExternalNavigation,
  isAllowedRendererRequest,
  resolveRendererRequest
} from "../src/securityPolicy.mjs";

test("BrowserWindow renderer has explicit isolation and no preload bridge", () => {
  const options = createBrowserWindowOptions();
  assert.deepEqual(options.webPreferences, {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false
  });
  assert.equal("preload" in options.webPreferences, false);
});

test("packaged protocol resolves only files below the renderer root", () => {
  const root = path.resolve("/tmp/abl-renderer");
  assert.equal(resolveRendererRequest(root, "abl://app/"), path.join(root, "index.html"));
  assert.equal(resolveRendererRequest(root, "abl://app/assets/main.js?v=1"), path.join(root, "assets/main.js"));
  assert.throws(() => resolveRendererRequest(root, "abl://other/index.html"), /exact abl:\/\/app origin/);
  assert.throws(() => resolveRendererRequest(root, "https://app/index.html"), /exact abl:\/\/app origin/);
  assert.throws(() => resolveRendererRequest(root, "abl://app/%2F..%2F..%2Fsecret"), /escaped the packaged renderer root/);
  assert.throws(() => resolveRendererRequest(root, "abl://app/assets%5C..%5Csecret"), /invalid path/);
});

test("network policy permits packaged assets and data channels but no remote code", () => {
  assert.equal(isAllowedRendererRequest(APP_ENTRY_URL, "mainFrame"), true);
  assert.equal(isAllowedRendererRequest("abl://app/assets/main.js", "script"), true);
  assert.equal(isAllowedRendererRequest("https://example.com/pack.json", "xhr"), true);
  assert.equal(isAllowedRendererRequest("http://127.0.0.1:47631/rpc", "xhr"), true);
  assert.equal(isAllowedRendererRequest("ws://127.0.0.1:47631/events", "webSocket"), true);
  assert.equal(isAllowedRendererRequest("https://example.com/remote.js", "script"), false);
  assert.equal(isAllowedRendererRequest("http://127.0.0.1:47631/remote.js", "script"), false);
  assert.equal(isAllowedRendererRequest("http://evil.example/pack.json", "xhr"), false);
  assert.equal(isAllowedRendererRequest("file:///tmp/remote.js", "script"), false);
});

test("desktop security policy binds renderer entry, CSP, requests, and review links to one runtime agent port", () => {
  const policy = createDesktopSecurityPolicy(48123);
  assert.equal(policy.appEntryUrl, "abl://app/index.html?agentPort=48123");
  assert.match(policy.contentSecurityPolicy, /http:\/\/127\.0\.0\.1:48123/);
  assert.match(policy.contentSecurityPolicy, /ws:\/\/127\.0\.0\.1:48123/);
  assert.doesNotMatch(policy.contentSecurityPolicy, /127\.0\.0\.1:47631/);
  assert.equal(policy.isAllowedRendererRequest("http://127.0.0.1:48123/rpc", "fetch"), true);
  assert.equal(policy.isAllowedRendererRequest("ws://127.0.0.1:48123/events", "webSocket"), true);
  assert.equal(policy.isAllowedRendererRequest("http://127.0.0.1:47631/rpc", "fetch"), false);
  assert.equal(policy.isAllowedExternalNavigation("http://127.0.0.1:48123/"), true);
  assert.equal(
    policy.isAllowedExternalNavigation("http://127.0.0.1:48123/confirm/abcdefghijklmnopqrstuvwx"),
    true
  );
  assert.equal(policy.isAllowedExternalNavigation("http://127.0.0.1:47631/"), false);
  assert.throws(() => createDesktopSecurityPolicy(80), /agent port/i);
});

test("an unavailable or rejected helper has no renderer connection or native review target", () => {
  const policy = createDesktopSecurityPolicy(48123, { helperEnabled: false });
  assert.equal(policy.appEntryUrl, "abl://app/index.html?agentPort=48123");
  assert.doesNotMatch(policy.contentSecurityPolicy, /127\.0\.0\.1/);
  assert.equal(policy.isAllowedRendererRequest("http://127.0.0.1:48123/rpc", "fetch"), false);
  assert.equal(policy.isAllowedRendererRequest("ws://127.0.0.1:48123/events", "webSocket"), false);
  assert.equal(policy.isAllowedExternalNavigation("http://127.0.0.1:48123/"), false);
  assert.equal(policy.isAllowedRendererRequest("abl://app/assets/main.js", "script"), true);
  assert.equal(policy.isAllowedRendererRequest("https://example.com/pack.json", "xhr"), true);
});

test("external navigation permits the local helper review flow and exact support links", () => {
  for (const url of [
    "http://127.0.0.1:47631/",
    "http://127.0.0.1:47631/confirm/abcdefghijklmnopqrstuvwx",
    "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md",
    "https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=macos"
  ]) {
    assert.equal(isAllowedExternalNavigation(url), true, `expected allow: ${url}`);
  }

  for (const url of [
    "http://user:pass@127.0.0.1:47631/",
    "http://127.0.0.1:47631/?next=https://evil.example",
    "http://127.0.0.1:47631/#pending",
    "http://localhost:47631/",
    "http://127.0.0.1:47632/",
    "http://127.0.0.1:47631/rpc",
    "http://127.0.0.1:47631/confirm/too-short",
    "http://127.0.0.1:47631/confirm/abcdefghijklmnopqrstuvwx/extra",
    "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md?plain=1",
    "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md#readme",
    "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md/extra",
    "https://user:pass@github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md",
    "http://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md",
    "https://evil.example/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md",
    "https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=web",
    "https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=macos&extra=example",
    "https://rupayon-mission-control.rupayon123.chatgpt.site/console",
    "file:///tmp/confirmation.html",
    "abl://app/index.html",
    "javascript:alert(1)"
  ]) {
    assert.equal(isAllowedExternalNavigation(url), false, `expected deny: ${url}`);
  }
});

test("response headers deny browser permissions and remote executable content", () => {
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self'/);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /unsafe-eval/);
  assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/);
  assert.match(CONTENT_SECURITY_POLICY, /frame-src 'none'/);
  assert.match(SECURITY_HEADERS["Permissions-Policy"], /camera=\(\)/);
  assert.match(SECURITY_HEADERS["Permissions-Policy"], /microphone=\(\)/);
  assert.equal(SECURITY_HEADERS["X-Content-Type-Options"], "nosniff");
});
