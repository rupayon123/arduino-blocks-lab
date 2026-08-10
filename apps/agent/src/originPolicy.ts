const publicAppOrigin = "https://rupayon123.github.io";
const desktopAppOrigin = "abl://app";
const localDevelopmentOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173"
];

export type AgentOriginPolicy = {
  allowedOrigins: ReadonlySet<string>;
  allowedOriginList(): string[];
  isAllowedOrigin(origin: string | undefined, requestHost?: string | undefined): boolean;
  sessionScope(origin: string | undefined): string;
};

export type AgentOriginPolicyOptions = {
  agentPort?: number;
  configuredOrigins?: string;
};

function isLoopbackHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

function parseRequestOrigin(value: string) {
  // Electron registers `abl` as a secure, standard scheme. Treat only the
  // packaged renderer's literal origin as trusted; arbitrary custom schemes,
  // hosts, paths, and trailing-slash variants remain invalid.
  if (value === desktopAppOrigin) return desktopAppOrigin;
  if (value === "null") return undefined;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return undefined;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    // A browser Origin header is an origin, not a full URL. Reject paths and even
    // a trailing slash so malformed/spoofed values are never silently normalized.
    if (value !== parsed.origin) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function normalizeConfiguredOrigin(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid ABL_ALLOWED_ORIGINS entry: ${value}`);
  }

  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(`ABL_ALLOWED_ORIGINS entries must be exact origins without credentials, paths, queries, or fragments: ${value}`);
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname))) {
    throw new Error(`ABL_ALLOWED_ORIGINS only accepts HTTPS origins or HTTP loopback development origins: ${value}`);
  }
  return parsed.origin;
}

function configuredOriginList(value: string | undefined) {
  if (!value?.trim()) return [];
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(normalizeConfiguredOrigin);
}

function isLoopbackRequestHost(host: string | undefined) {
  if (!host) return false;
  try {
    const parsed = new URL(`http://${host}`);
    return !parsed.username && !parsed.password && isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function validateAgentWebAppUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`ABL_WEB_APP_URL is not a valid URL: ${value}`);
  }
  if (parsed.username || parsed.password || (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname)))) {
    throw new Error("ABL_WEB_APP_URL must use HTTPS, or HTTP on an exact loopback hostname, and cannot include credentials.");
  }
  return parsed.toString();
}

export function createAgentOriginPolicy(options: AgentOriginPolicyOptions = {}): AgentOriginPolicy {
  const agentPort = options.agentPort ?? 47631;
  if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) {
    throw new Error("Agent port must be an integer from 1024 to 65535.");
  }

  const allowedOrigins = new Set([
    publicAppOrigin,
    desktopAppOrigin,
    ...localDevelopmentOrigins,
    `http://localhost:${agentPort}`,
    `http://127.0.0.1:${agentPort}`,
    ...configuredOriginList(options.configuredOrigins)
  ]);

  return {
    allowedOrigins,
    allowedOriginList: () => [...allowedOrigins],
    isAllowedOrigin(origin, requestHost) {
      if (!origin) return isLoopbackRequestHost(requestHost);
      const normalized = parseRequestOrigin(origin);
      return Boolean(normalized && allowedOrigins.has(normalized));
    },
    sessionScope(origin) {
      if (!origin) return "local-tool";
      return parseRequestOrigin(origin) ?? "invalid-origin";
    }
  };
}

const defaultPolicy = createAgentOriginPolicy({
  agentPort: Number(process.env.ABL_AGENT_PORT ?? 47631),
  configuredOrigins: process.env.ABL_ALLOWED_ORIGINS
});

export const allowedOrigins = defaultPolicy.allowedOrigins;
export function isAllowedOrigin(origin: string | undefined, requestHost?: string | undefined) {
  return defaultPolicy.isAllowedOrigin(origin, requestHost);
}
export function allowedOriginList() {
  return defaultPolicy.allowedOriginList();
}
