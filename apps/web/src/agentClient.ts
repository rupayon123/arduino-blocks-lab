export const DEFAULT_AGENT_PORT = 47631;

export function resolveAgentPortFromLocation(href?: string): number {
  if (!href) return DEFAULT_AGENT_PORT;

  let locationUrl: URL;
  try {
    locationUrl = new URL(href);
  } catch {
    return DEFAULT_AGENT_PORT;
  }

  if (
    locationUrl.protocol !== "abl:" ||
    locationUrl.hostname !== "app" ||
    locationUrl.host !== "app" ||
    locationUrl.username ||
    locationUrl.password ||
    locationUrl.port
  ) {
    return DEFAULT_AGENT_PORT;
  }

  const configuredPorts = locationUrl.searchParams.getAll("agentPort");
  if (configuredPorts.length !== 1 || !/^\d{1,5}$/u.test(configuredPorts[0] ?? "")) {
    return DEFAULT_AGENT_PORT;
  }

  const configuredPort = Number(configuredPorts[0]);
  return Number.isInteger(configuredPort) && configuredPort >= 1024 && configuredPort <= 65535
    ? configuredPort
    : DEFAULT_AGENT_PORT;
}

export const AGENT_PORT = resolveAgentPortFromLocation(
  typeof window === "undefined" ? undefined : window.location.href
);
export const AGENT_URL = `http://127.0.0.1:${AGENT_PORT}`;
export const AGENT_WEBSOCKET_URL = `ws://127.0.0.1:${AGENT_PORT}`;
export const AGENT_STATUS_URL = `${AGENT_URL}/`;

const AGENT_SESSION_TIMEOUT_MS = 9000;
const CLI_TIMEOUT_BUFFER_MS = 30_000;
const CLI_DEFAULT_TIMEOUT_MS = 60_000;
const CLI_LIBRARY_INSTALL_TIMEOUT_MS = 120_000;
const CLI_LONG_TIMEOUT_MS = 180_000;
const MAX_AGENT_REQUEST_TIMEOUT_MS = CLI_LIBRARY_INSTALL_TIMEOUT_MS * 32 + CLI_LONG_TIMEOUT_MS * 3 + CLI_TIMEOUT_BUFFER_MS;
const SESSION_EXPIRY_BUFFER_MS = 30_000;
const AGENT_EVENTS_URL = `${AGENT_WEBSOCKET_URL}/events`;
const AGENT_EVENTS_RECONNECT_BASE_MS = 500;
const AGENT_EVENTS_MAX_RECONNECT_ATTEMPTS = 4;
const AGENT_EVENTS_STABLE_CONNECTION_MS = 10_000;
const RETRY_SAFE_RPC_METHODS = new Set(["agent.health", "agent.status", "boards.list", "boards.detect", "indexes.list"]);

export type AgentRpcOptions = {
  timeoutMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
};

type AgentSession = {
  token: string;
  expiresAt: number;
};

let agentSession: AgentSession | undefined;
let agentSessionRequest: Promise<AgentSession> | undefined;

type AgentRetryableResult = {
  retriable: boolean;
  retryKind?: "pairing" | "transient";
  message: string;
};

function isRetryableError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (typeof error === "string") return true;
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    return message.includes("failed to fetch") || message.includes("network") || message.includes("timeout") || message.includes("aborted");
  }
  return true;
}

function agentRequestError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function requestedLibraryCount(params: Record<string, unknown> | undefined) {
  return Array.isArray(params?.libraries) ? Math.min(32, params.libraries.length) : 0;
}

function rpcTimeoutMs(method: string, params?: Record<string, unknown>) {
  const libraryBudget = requestedLibraryCount(params) * CLI_LIBRARY_INSTALL_TIMEOUT_MS;
  const coreBudget = params?.installCore === false ? 0 : CLI_LONG_TIMEOUT_MS;

  switch (method) {
    case "boards.search":
      return CLI_LONG_TIMEOUT_MS + CLI_DEFAULT_TIMEOUT_MS + CLI_TIMEOUT_BUFFER_MS;
    case "indexes.add":
      return CLI_DEFAULT_TIMEOUT_MS * 3 + CLI_LONG_TIMEOUT_MS + CLI_TIMEOUT_BUFFER_MS;
    case "indexes.update":
    case "cores.install":
      return CLI_LONG_TIMEOUT_MS + CLI_TIMEOUT_BUFFER_MS;
    case "libraries.install":
      return Math.max(CLI_LIBRARY_INSTALL_TIMEOUT_MS, libraryBudget) + CLI_TIMEOUT_BUFFER_MS;
    case "compiler.describe":
      return CLI_LONG_TIMEOUT_MS * 3 + CLI_TIMEOUT_BUFFER_MS;
    case "compiler.compile":
    case "firmware.upload":
      return CLI_LONG_TIMEOUT_MS + 15_000;
    case "sketch.compile":
      return coreBudget + libraryBudget + CLI_LONG_TIMEOUT_MS + CLI_TIMEOUT_BUFFER_MS;
    case "sketch.upload":
      return coreBudget + libraryBudget + CLI_LONG_TIMEOUT_MS * 2 + CLI_TIMEOUT_BUFFER_MS;
    case "agent.status":
    case "boards.list":
    case "boards.detect":
    case "indexes.list":
      return CLI_DEFAULT_TIMEOUT_MS + CLI_TIMEOUT_BUFFER_MS;
    case "serial.open":
      return CLI_TIMEOUT_BUFFER_MS;
    default:
      return 15_000;
  }
}

class AgentRequestTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`The local-agent request exceeded ${timeoutMs} ms.`);
    this.name = "AgentRequestTimeoutError";
  }
}

class AgentRequestCancelledError extends Error {
  constructor() {
    super("The local-agent request was cancelled.");
    this.name = "AgentRequestCancelledError";
  }
}

class AgentResponseFormatError extends Error {
  readonly status: number;

  constructor(response: Response, operation: string) {
    super(`${operation} failed: ${response.status} ${response.statusText || "HTTP error"} returned a non-JSON response.`);
    this.name = "AgentResponseFormatError";
    this.status = response.status;
  }
}

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new AgentRequestCancelledError();
}

async function waitFor<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfCancelled(signal);
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(new AgentRequestCancelledError());
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs = AGENT_SESSION_TIMEOUT_MS,
  callerSignal?: AbortSignal
): Promise<Response> {
  throwIfCancelled(callerSignal);
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  callerSignal?.addEventListener("abort", cancel, { once: true });
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal
    });
  } catch (error) {
    if (callerSignal?.aborted) throw new AgentRequestCancelledError();
    if (timedOut) throw new AgentRequestTimeoutError(timeoutMs);
    throw error;
  } finally {
    window.clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", cancel);
  }
}

async function readAgentJson<T>(response: Response, operation: string): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new AgentResponseFormatError(response, operation);
  }
}

async function createAgentSession(): Promise<AgentSession> {
  const response = await fetchWithTimeout(`${AGENT_URL}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client: "web" })
  });
  const body = await readAgentJson<{ ok?: boolean; data?: Partial<AgentSession>; error?: string }>(
    response,
    "Agent pairing"
  );
  const token = body.data?.token;
  const expiresAt = body.data?.expiresAt;
  if (!response.ok || !body.ok || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token) || typeof expiresAt !== "number") {
    throw new Error(body.error ?? `Agent pairing failed: ${response.status} ${response.statusText}`);
  }
  return { token, expiresAt };
}

async function ensureAgentSession() {
  if (agentSession && agentSession.expiresAt - Date.now() > SESSION_EXPIRY_BUFFER_MS) return agentSession;
  if (!agentSessionRequest) {
    agentSessionRequest = createAgentSession()
      .then((session) => {
        agentSession = session;
        return session;
      })
      .finally(() => {
        agentSessionRequest = undefined;
      });
  }
  return agentSessionRequest;
}

async function fetchAgentRpc<T>(
  method: string,
  params: Record<string, unknown> | undefined,
  options: Required<Pick<AgentRpcOptions, "timeoutMs">> & Pick<AgentRpcOptions, "signal">
): Promise<AgentRetryableResult & { response?: AgentResponse<T> }> {
  try {
    throwIfCancelled(options.signal);
    const session = await waitFor(ensureAgentSession(), options.signal);
    const response = await fetchWithTimeout(
      `${AGENT_URL}/rpc`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ABL-Session": session.token },
        body: JSON.stringify({ method, params })
      },
      options.timeoutMs,
      options.signal
    );
    const body = await readAgentJson<AgentResponse<T>>(response, `Agent RPC ${method}`);

    if (response.status === 401 && body?.code === "PAIRING_REQUIRED") {
      if (agentSession?.token === session.token) agentSession = undefined;
      return {
        retriable: true,
        retryKind: "pairing",
        message: body.error ?? "The local-agent session expired.",
        response: body
      };
    }

    if (!response.ok || typeof body?.ok !== "boolean") {
      const reason = body?.error ?? `${response.status} ${response.statusText}`;
      return {
        retriable: response.status >= 500,
        retryKind: response.status >= 500 ? "transient" : undefined,
        message: reason,
        response: { ...(body ?? { ok: false }), ok: false }
      };
    }

    return { retriable: false, message: "", response: body };
  } catch (error) {
    if (error instanceof AgentResponseFormatError) {
      return {
        retriable: error.status >= 500,
        retryKind: error.status >= 500 ? "transient" : undefined,
        message: error.message,
        response: { ok: false, code: "INVALID_AGENT_RESPONSE", error: error.message }
      };
    }
    if (error instanceof AgentRequestCancelledError) {
      return {
        retriable: false,
        message: error.message,
        response: { ok: false, code: "REQUEST_CANCELLED", error: error.message }
      };
    }
    if (error instanceof AgentRequestTimeoutError) {
      return {
        retriable: true,
        retryKind: "transient",
        message: error.message,
        response: { ok: false, code: "REQUEST_TIMEOUT", error: error.message }
      };
    }
    return {
      retriable: isRetryableError(error),
      retryKind: "transient",
      message: agentRequestError(error)
    };
  }
}

export type AgentResponse<T = unknown> = {
  ok: boolean;
  method?: string;
  data?: T;
  error?: string;
  code?: string;
  details?: string[];
  confirmationUrl?: string;
  expiresAt?: number;
};

export async function agentHealth(): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(`${AGENT_URL}/health`, { method: "GET" });
    if (!response.ok) return false;
    await ensureAgentSession();
    return true;
  } catch {
    agentSession = undefined;
    return false;
  }
}

export async function agentRpc<T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  options: AgentRpcOptions = {}
): Promise<AgentResponse<T>> {
  const timeoutMs = options.timeoutMs ?? rpcTimeoutMs(method, params);
  const configuredMaxAttempts = options.maxAttempts ?? (RETRY_SAFE_RPC_METHODS.has(method) ? 2 : 1);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_AGENT_REQUEST_TIMEOUT_MS) {
    throw new RangeError(`Agent RPC timeout must be from 1 to ${MAX_AGENT_REQUEST_TIMEOUT_MS} milliseconds.`);
  }
  if (!Number.isInteger(configuredMaxAttempts) || configuredMaxAttempts < 1 || configuredMaxAttempts > 3) {
    throw new RangeError("Agent RPC attempts must be from 1 to 3.");
  }
  const maxAttempts = RETRY_SAFE_RPC_METHODS.has(method) ? configuredMaxAttempts : 1;
  let transientAttempts = 0;
  let pairingRetried = false;

  while (true) {
    const outcome = await fetchAgentRpc<T>(method, params, { timeoutMs, signal: options.signal });
    if (!outcome.retriable) {
      return outcome.response ?? { ok: false, error: outcome.message };
    }

    if (outcome.retryKind === "pairing") {
      if (!pairingRetried) {
        pairingRetried = true;
        continue;
      }
      return outcome.response ?? { ok: false, error: outcome.message };
    }

    transientAttempts += 1;
    if (transientAttempts >= maxAttempts) return outcome.response ?? { ok: false, error: outcome.message };

    await waitFor(
      new Promise((resolve) => {
        window.setTimeout(resolve, 240 + (transientAttempts - 1) * 260);
      }),
      options.signal
    ).catch(() => undefined);
    if (options.signal?.aborted) {
      return { ok: false, code: "REQUEST_CANCELLED", error: "The local-agent request was cancelled." };
    }
  }
}

export function agentEventProtocols(sessionToken?: string) {
  return sessionToken ? ["abl-v1", `abl-session.${sessionToken}`] : ["abl-v1"];
}

export type AgentEventsState =
  | { state: "connecting"; attempt: number }
  | { state: "open"; reconnected: boolean }
  | { state: "reconnecting"; attempt: number; delayMs: number; reason: string }
  | { state: "failed"; attempts: number; reason: string }
  | { state: "closed" };

export type AgentEventsConnection = {
  close(): void;
};

function eventSocketCloseReason(event: CloseEvent) {
  const reason = event.reason.trim();
  return reason || (event.code ? `Event connection closed (code ${event.code}).` : "Event connection closed unexpectedly.");
}

export function openAgentEvents(
  onMessage: (message: unknown) => void,
  options: { onStateChange?: (state: AgentEventsState) => void } = {}
): AgentEventsConnection {
  let stopped = false;
  let terminal = false;
  let reconnectAttempt = 0;
  let reconnectTimer: number | undefined;
  let socket: WebSocket | undefined;

  const notify = (state: AgentEventsState) => options.onStateChange?.(state);

  const failOrReconnect = (reason: string) => {
    if (stopped || terminal) return;
    if (reconnectAttempt >= AGENT_EVENTS_MAX_RECONNECT_ATTEMPTS) {
      terminal = true;
      notify({ state: "failed", attempts: reconnectAttempt + 1, reason });
      return;
    }

    reconnectAttempt += 1;
    const delayMs = AGENT_EVENTS_RECONNECT_BASE_MS * 2 ** (reconnectAttempt - 1);
    notify({ state: "reconnecting", attempt: reconnectAttempt, delayMs, reason });
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined;
      void connect();
    }, delayMs);
  };

  const connect = async () => {
    if (stopped || terminal) return;
    notify({ state: "connecting", attempt: reconnectAttempt });

    let session: AgentSession;
    try {
      session = await ensureAgentSession();
    } catch (error) {
      failOrReconnect(agentRequestError(error));
      return;
    }
    if (stopped || terminal) return;

    let nextSocket: WebSocket;
    try {
      nextSocket = new WebSocket(AGENT_EVENTS_URL, agentEventProtocols(session.token));
    } catch (error) {
      if (agentSession?.token === session.token) agentSession = undefined;
      failOrReconnect(agentRequestError(error));
      return;
    }
    socket = nextSocket;
    let openedAt: number | undefined;

    nextSocket.addEventListener("open", () => {
      if (stopped || terminal || socket !== nextSocket) return;
      const reconnected = reconnectAttempt > 0;
      openedAt = Date.now();
      notify({ state: "open", reconnected });
    });
    nextSocket.addEventListener("message", (event) => {
      if (stopped || terminal || socket !== nextSocket) return;
      try {
        onMessage(JSON.parse(event.data));
      } catch {
        onMessage(event.data);
      }
    });
    nextSocket.addEventListener("close", (event) => {
      if (socket === nextSocket) socket = undefined;
      if (stopped || terminal) return;
      if (agentSession?.token === session.token) agentSession = undefined;
      if (openedAt !== undefined && Date.now() - openedAt >= AGENT_EVENTS_STABLE_CONNECTION_MS) {
        reconnectAttempt = 0;
      }
      failOrReconnect(eventSocketCloseReason(event));
    });
  };

  void connect();

  return {
    close() {
      if (stopped) return;
      stopped = true;
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      const activeSocket = socket;
      socket = undefined;
      activeSocket?.close();
      notify({ state: "closed" });
    }
  };
}
