import path from "node:path";

export const APP_SCHEME = "abl";
export const APP_HOST = "app";
export const APP_ENTRY_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;
export const DEFAULT_AGENT_PORT = 47631;
export const AGENT_SETUP_DOCS_URL = "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md";
const REPORT_ISSUE_URL = "https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&source=macos";
const UPLOAD_CONFIRMATION_PATH_PATTERN = /^\/confirm\/[A-Za-z0-9_-]{24}$/u;

function assertAgentPort(agentPort) {
  if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) {
    throw new Error("Desktop agent port must be an integer from 1024 to 65535.");
  }
}

function contentSecurityPolicy(agentHttpOrigin, agentWebSocketOrigin) {
  return [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    `connect-src 'self' ${[agentHttpOrigin, agentWebSocketOrigin, "https:"].filter(Boolean).join(" ")}`
  ].join("; ");
}

export function createDesktopSecurityPolicy(agentPort = DEFAULT_AGENT_PORT, { helperEnabled = true } = {}) {
  assertAgentPort(agentPort);
  const agentHttpOrigin = helperEnabled ? `http://127.0.0.1:${agentPort}` : undefined;
  const agentWebSocketOrigin = helperEnabled ? `ws://127.0.0.1:${agentPort}` : undefined;
  const entry = new URL(APP_ENTRY_URL);
  entry.searchParams.set("agentPort", String(agentPort));
  const policy = contentSecurityPolicy(agentHttpOrigin, agentWebSocketOrigin);
  const securityHeaders = Object.freeze({
    "Content-Security-Policy": policy,
    "Permissions-Policy": "camera=(), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  });
  return Object.freeze({
    agentPort,
    agentHttpOrigin,
    agentWebSocketOrigin,
    appEntryUrl: entry.toString(),
    contentSecurityPolicy: policy,
    securityHeaders,
    isAllowedRendererRequest: (url, resourceType) =>
      isAllowedRendererRequestForOrigins(url, resourceType, agentHttpOrigin, agentWebSocketOrigin),
    isAllowedExternalNavigation: (value) => isAllowedExternalNavigationForOrigin(value, agentHttpOrigin)
  });
}

const defaultDesktopSecurityPolicy = createDesktopSecurityPolicy();
export const AGENT_HTTP_ORIGIN = defaultDesktopSecurityPolicy.agentHttpOrigin;
export const AGENT_WEBSOCKET_ORIGIN = defaultDesktopSecurityPolicy.agentWebSocketOrigin;
export const CONTENT_SECURITY_POLICY = defaultDesktopSecurityPolicy.contentSecurityPolicy;
export const SECURITY_HEADERS = defaultDesktopSecurityPolicy.securityHeaders;

export function createBrowserWindowOptions({ show = true } = {}) {
  return {
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 700,
    show,
    backgroundColor: "#f5f2e8",
    title: "Arduino Blocks Lab",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false
    }
  };
}

export function resolveRendererRequest(rendererRoot, requestUrl) {
  const appUrl = new URL(requestUrl);
  if (appUrl.protocol !== `${APP_SCHEME}:` || appUrl.hostname !== APP_HOST || appUrl.username || appUrl.password || appUrl.port) {
    throw new Error("Desktop renderer requests must use the exact abl://app origin.");
  }

  let pathname;
  try {
    pathname = decodeURIComponent(appUrl.pathname);
  } catch {
    throw new Error("Desktop renderer request contains invalid URL encoding.");
  }

  if (pathname.includes("\0") || pathname.includes("\\")) {
    throw new Error("Desktop renderer request contains an invalid path.");
  }

  const relativeRequest = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const root = path.resolve(rendererRoot);
  const filePath = path.resolve(root, relativeRequest);
  const relativePath = path.relative(root, filePath);
  if (!relativePath || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error("Desktop renderer request escaped the packaged renderer root.");
  }

  return filePath;
}

function isAllowedRendererRequestForOrigins(url, resourceType, agentHttpOrigin, agentWebSocketOrigin) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === `${APP_SCHEME}:` && parsed.hostname === APP_HOST) return true;

  const dataRequest = resourceType === "xhr" || resourceType === "fetch";
  if (dataRequest && parsed.protocol === "https:") return true;
  if (dataRequest && parsed.origin === agentHttpOrigin) return true;
  if (resourceType === "webSocket" && `${parsed.protocol}//${parsed.host}` === agentWebSocketOrigin) return true;

  return false;
}

export function isAllowedRendererRequest(url, resourceType) {
  return defaultDesktopSecurityPolicy.isAllowedRendererRequest(url, resourceType);
}

function isAllowedExternalNavigationForOrigin(value, agentHttpOrigin) {
  if (value === AGENT_SETUP_DOCS_URL || value === REPORT_ISSUE_URL) return true;
  if (typeof value !== "string") return false;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (
    parsed.origin !== agentHttpOrigin ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.toString() !== value
  ) {
    return false;
  }

  return parsed.pathname === "/" || UPLOAD_CONFIRMATION_PATH_PATTERN.test(parsed.pathname);
}

export function isAllowedExternalNavigation(value) {
  return defaultDesktopSecurityPolicy.isAllowedExternalNavigation(value);
}
