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

const AGENT_REQUEST_TIMEOUT_MS = 9000;
const AGENT_RETRY_COUNT = 2;
const SESSION_EXPIRY_BUFFER_MS = 30_000;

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
  timeoutMs = AGENT_REQUEST_TIMEOUT_MS,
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
  options: Required<Pick<AgentRpcOptions, "timeoutMs">> & Pick<AgentRpcOptions, "signal">,
  canRepairSession = true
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
      if (canRepairSession) return fetchAgentRpc(method, params, options, false);
      return { retriable: false, message: body.error ?? "The local-agent session expired.", response: body };
    }

    if (!response.ok || typeof body?.ok !== "boolean") {
      const reason = body?.error ?? `${response.status} ${response.statusText}`;
      return { retriable: response.status >= 500, message: reason, response: { ...(body ?? { ok: false }), ok: Boolean(body?.ok) } };
    }

    return { retriable: false, message: "", response: body };
  } catch (error) {
    if (error instanceof AgentResponseFormatError) {
      return {
        retriable: error.status >= 500,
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
        message: error.message,
        response: { ok: false, code: "REQUEST_TIMEOUT", error: error.message }
      };
    }
    return {
      retriable: isRetryableError(error),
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
  const timeoutMs = options.timeoutMs ?? AGENT_REQUEST_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? AGENT_RETRY_COUNT;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) {
    throw new RangeError("Agent RPC timeout must be from 1 to 300000 milliseconds.");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) {
    throw new RangeError("Agent RPC attempts must be from 1 to 3.");
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const outcome = await fetchAgentRpc<T>(method, params, { timeoutMs, signal: options.signal });
    if (!outcome.retriable) {
      return outcome.response ?? { ok: false, error: outcome.message };
    }

    if (attempt + 1 >= maxAttempts) {
      return outcome.response ?? { ok: false, error: outcome.message };
    }

    await waitFor(
      new Promise((resolve) => {
        window.setTimeout(resolve, 240 + attempt * 260);
      }),
      options.signal
    ).catch(() => undefined);
    if (options.signal?.aborted) {
      return { ok: false, code: "REQUEST_CANCELLED", error: "The local-agent request was cancelled." };
    }
  }

  return { ok: false, error: "Agent request failed after retries." };
}

export function agentEventProtocols(sessionToken?: string) {
  return sessionToken ? ["abl-v1", `abl-session.${sessionToken}`] : ["abl-v1"];
}

export function openAgentEvents(onMessage: (message: unknown) => void) {
  const protocols = agentEventProtocols(agentSession?.token);
  const socket = new WebSocket(`${AGENT_WEBSOCKET_URL}/events`, protocols);
  socket.addEventListener("message", (event) => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      onMessage(event.data);
    }
  });
  return socket;
}
