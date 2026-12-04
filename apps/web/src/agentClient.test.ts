import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_STATUS_URL,
  AGENT_URL,
  AGENT_WEBSOCKET_URL,
  agentEventProtocols,
  agentHealth,
  agentRpc,
  resolveAgentPortFromLocation
} from "./agentClient";

type FakeSocketListener = (event: { data?: string; code?: number; reason?: string; wasClean?: boolean }) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly listeners = new Map<string, FakeSocketListener[]>();
  readyState = FakeWebSocket.CONNECTING;
  closeCalls = 0;

  constructor(
    readonly url: string,
    readonly protocols: string[]
  ) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: FakeSocketListener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.emit("open", {});
  }

  serverClose(code = 1006, reason = "Connection lost") {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close", { code, reason, wasClean: false });
  }

  close() {
    this.closeCalls += 1;
    this.readyState = FakeWebSocket.CLOSED;
    this.emit("close", { code: 1000, reason: "Client closed", wasClean: true });
  }

  private emit(type: string, event: Parameters<FakeSocketListener>[0]) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function sessionResponse(token: string) {
  return Promise.resolve(
    new Response(JSON.stringify({ ok: true, data: { token, expiresAt: Date.now() + 120_000 } }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    })
  );
}

afterEach(async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("reset test session")));
  vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  await agentHealth();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeWebSocket.instances = [];
});

describe("agent client URLs", () => {
  it("points the web app at the localhost helper and its status page", () => {
    expect(AGENT_URL).toBe("http://127.0.0.1:47631");
    expect(AGENT_STATUS_URL).toBe("http://127.0.0.1:47631/");
    expect(AGENT_WEBSOCKET_URL).toBe("ws://127.0.0.1:47631");
  });

  it("derives every helper endpoint from the packaged desktop runtime port", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      location: { href: "abl://app/index.html?agentPort=48123" },
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout
    });

    const desktopClient = await import("./agentClient");
    expect(desktopClient.AGENT_URL).toBe("http://127.0.0.1:48123");
    expect(desktopClient.AGENT_STATUS_URL).toBe("http://127.0.0.1:48123/");
    expect(desktopClient.AGENT_WEBSOCKET_URL).toBe("ws://127.0.0.1:48123");
  });

  it("accepts a runtime helper port only from the exact packaged desktop origin", () => {
    expect(resolveAgentPortFromLocation("abl://app/index.html?agentPort=48123")).toBe(48123);
    expect(resolveAgentPortFromLocation("abl://app/index.html?agentPort=1024")).toBe(1024);
    expect(resolveAgentPortFromLocation("abl://app/index.html?agentPort=65535")).toBe(65535);

    for (const href of [
      "https://rupayon123.github.io/arduino-blocks-lab/?agentPort=48123",
      "http://localhost:5173/?agentPort=48123",
      "abl://other/index.html?agentPort=48123",
      "abl://user@app/index.html?agentPort=48123",
      "abl://app:48123/index.html?agentPort=48123",
      "abl://app/index.html?agentPort=80",
      "abl://app/index.html?agentPort=65536",
      "abl://app/index.html?agentPort=48123&agentPort=48124",
      "not a URL"
    ]) {
      expect(resolveAgentPortFromLocation(href), href).toBe(47631);
    }
  });

  it("pairs in memory before RPC and sends the session in a header", async () => {
    const token = "a".repeat(43);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { token, expiresAt: Date.now() + 120_000 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, method: "agent.status", data: { available: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    expect(await agentHealth()).toBe(true);
    expect((fetchMock.mock.calls[1]?.[0] as string | undefined) ?? "").toBe(`${AGENT_URL}/session`);
    const response = await agentRpc<{ available: boolean }>("agent.status");
    expect(response.data?.available).toBe(true);
    const rpcInit = fetchMock.mock.calls[2]?.[1];
    expect(new Headers(rpcInit?.headers).get("X-ABL-Session")).toBe(token);
  });

  it("builds a versioned WebSocket protocol without putting the session in the URL", () => {
    const token = "b".repeat(43);
    expect(agentEventProtocols(token)).toEqual(["abl-v1", `abl-session.${token}`]);
    expect(agentEventProtocols()).toEqual(["abl-v1"]);
  });

  it("pairs before opening events and keeps the session token in the WebSocket protocol", async () => {
    vi.resetModules();
    const { openAgentEvents: openFreshAgentEvents } = await import("./agentClient");
    const token = "w".repeat(43);
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      expect(String(input)).toBe(`${AGENT_URL}/session`);
      return sessionResponse(token);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("WebSocket", FakeWebSocket);

    const connection = openFreshAgentEvents(() => undefined);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances[0]?.url).toBe(`${AGENT_WEBSOCKET_URL}/events`);
    expect(FakeWebSocket.instances[0]?.url).not.toContain(token);
    expect(FakeWebSocket.instances[0]?.protocols).toEqual(["abl-v1", `abl-session.${token}`]);
    connection.close();
  });

  it("refreshes the session and reconnects unexpected event closures with exponential backoff", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { openAgentEvents: openFreshAgentEvents } = await import("./agentClient");
    const tokens = ["x".repeat(43), "y".repeat(43)];
    let sessionCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => sessionResponse(tokens[sessionCalls++] ?? tokens[1]!));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const states: unknown[] = [];

    const connection = openFreshAgentEvents(() => undefined, {
      onStateChange: (state) => states.push(state)
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0]!.open();
    FakeWebSocket.instances[0]!.serverClose(1008, "Agent session expired");

    expect(states).toContainEqual({ state: "reconnecting", attempt: 1, delayMs: 500, reason: "Agent session expired" });
    await vi.advanceTimersByTimeAsync(499);
    expect(FakeWebSocket.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(sessionCalls).toBe(2);
    expect(FakeWebSocket.instances[1]?.protocols).toEqual(["abl-v1", `abl-session.${tokens[1]}`]);
    FakeWebSocket.instances[1]!.open();
    expect(states).toContainEqual({ state: "open", reconnected: true });
    connection.close();
  });

  it("counts rapid open-close flapping against the bounded reconnect budget", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { openAgentEvents: openFreshAgentEvents } = await import("./agentClient");
    let sessionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(() => sessionResponse(String(sessionCalls++).padEnd(43, "r")))
    );
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const states: Array<{ state: string; [key: string]: unknown }> = [];

    openFreshAgentEvents(() => undefined, { onStateChange: (state) => states.push(state) });
    await vi.advanceTimersByTimeAsync(0);

    for (const delay of [500, 1_000, 2_000, 4_000]) {
      FakeWebSocket.instances.at(-1)!.open();
      FakeWebSocket.instances.at(-1)!.serverClose(1006, "Flapping connection");
      await vi.advanceTimersByTimeAsync(delay);
    }
    FakeWebSocket.instances.at(-1)!.open();
    FakeWebSocket.instances.at(-1)!.serverClose(1006, "Flapping connection");
    await vi.runAllTimersAsync();

    expect(FakeWebSocket.instances).toHaveLength(5);
    expect(states.filter((state) => state.state === "failed")).toEqual([
      { state: "failed", attempts: 5, reason: "Flapping connection" }
    ]);
  });

  it("resets the reconnect budget after a stable event connection", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { openAgentEvents: openFreshAgentEvents } = await import("./agentClient");
    let sessionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(() => sessionResponse(String(sessionCalls++).padEnd(43, "s")))
    );
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const states: Array<{ state: string; [key: string]: unknown }> = [];

    const connection = openFreshAgentEvents(() => undefined, { onStateChange: (state) => states.push(state) });
    await vi.advanceTimersByTimeAsync(0);
    FakeWebSocket.instances[0]!.open();
    FakeWebSocket.instances[0]!.serverClose(1006, "First interruption");
    await vi.advanceTimersByTimeAsync(500);

    FakeWebSocket.instances[1]!.open();
    await vi.advanceTimersByTimeAsync(10_000);
    FakeWebSocket.instances[1]!.serverClose(1006, "Later interruption");

    expect(states.at(-1)).toEqual({
      state: "reconnecting",
      attempt: 1,
      delayMs: 500,
      reason: "Later interruption"
    });
    connection.close();
  });

  it("cancels a pending event reconnect when the caller closes the connection", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { openAgentEvents: openFreshAgentEvents } = await import("./agentClient");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockImplementation(() => sessionResponse("q".repeat(43))));
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const states: Array<{ state: string }> = [];

    const connection = openFreshAgentEvents(() => undefined, { onStateChange: (state) => states.push(state) });
    await vi.advanceTimersByTimeAsync(0);
    FakeWebSocket.instances[0]!.serverClose();
    connection.close();
    await vi.runAllTimersAsync();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(states.at(-1)).toEqual({ state: "closed" });
    expect(states.some((state) => state.state === "failed")).toBe(false);
  });

  it("re-pairs and replays once after a pre-dispatch 401 without consuming the RPC attempt", async () => {
    const staleToken = "a".repeat(43);
    const replacementToken = "c".repeat(43);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { token: staleToken, expiresAt: Date.now() + 120_000 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, code: "PAIRING_REQUIRED", error: "Session expired." }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { token: replacementToken, expiresAt: Date.now() + 120_000 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, method: "compiler.compile", data: { accepted: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    await expect(agentRpc<{ accepted: boolean }>("compiler.compile", {}, { maxAttempts: 1 })).resolves.toMatchObject({
      ok: true,
      data: { accepted: true }
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${AGENT_URL}/session`);
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("X-ABL-Session")).toBe(staleToken);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${AGENT_URL}/session`);
    expect(new Headers(fetchMock.mock.calls[3]?.[1]?.headers).get("X-ABL-Session")).toBe(replacementToken);
  });

  it("repairs pairing at most once across a safe RPC's transient retry budget", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { agentRpc: freshAgentRpc } = await import("./agentClient");
    const tokens = ["n".repeat(43), "o".repeat(43), "p".repeat(43)];
    let sessionCalls = 0;
    let rpcCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/session")) return sessionResponse(tokens[sessionCalls++] ?? tokens.at(-1)!);
      if (url.endsWith("/rpc")) {
        rpcCalls += 1;
        if (rpcCalls === 2) return Promise.reject(new TypeError("Failed to fetch"));
        if (rpcCalls <= 3) {
          return Promise.resolve(
            new Response(JSON.stringify({ ok: false, code: "PAIRING_REQUIRED", error: "Session expired." }), {
              status: 401,
              headers: { "Content-Type": "application/json" }
            })
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, data: { available: true } }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    const operation = freshAgentRpc("agent.status");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(240);
    await expect(operation).resolves.toMatchObject({ ok: false, code: "PAIRING_REQUIRED" });
    expect(sessionCalls).toBe(2);
    expect(rpcCalls).toBe(3);
  });

  it("supports a bounded long-running RPC timeout without retrying a native compile", async () => {
    const token = "d".repeat(43);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { token, expiresAt: Date.now() + 120_000 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      )
      .mockImplementationOnce((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    await expect(agentRpc("compiler.compile", {}, { timeoutMs: 5, maxAttempts: 1 })).resolves.toMatchObject({
      ok: false,
      code: "REQUEST_TIMEOUT"
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("preserves the HTTP status when agent pairing returns a non-JSON failure", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("helper unavailable", {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "Content-Type": "text/plain" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    await expect(agentRpc("agent.status", {}, { maxAttempts: 1 })).resolves.toMatchObject({
      ok: false,
      code: "INVALID_AGENT_RESPONSE",
      error: expect.stringMatching(/pairing.*503 Service Unavailable.*JSON/i)
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("honors caller cancellation before issuing the RPC", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    await expect(agentRpc("compiler.compile", {}, { signal: controller.signal, maxAttempts: 1 })).resolves.toMatchObject({
      ok: false,
      code: "REQUEST_CANCELLED"
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows a compile to run beyond the old nine-second timeout without duplicating it", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { agentRpc: freshAgentRpc } = await import("./agentClient");
    const token = "j".repeat(43);
    let rpcCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/session")) return sessionResponse(token);
      if (url.endsWith("/rpc")) {
        rpcCalls += 1;
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(new Response(JSON.stringify({ ok: true, data: { stdout: "done" } }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            })),
            10_000
          );
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    const operation = freshAgentRpc<{ stdout: string }>("sketch.compile", {
      fqbn: "arduino:avr:uno",
      code: "void setup() {}\nvoid loop() {}"
    });
    await vi.advanceTimersByTimeAsync(9_500);
    expect(rpcCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    await expect(operation).resolves.toMatchObject({ ok: true, data: { stdout: "done" } });
    expect(rpcCalls).toBe(1);
  });

  it("does not automatically retry a failed upload transport", async () => {
    vi.resetModules();
    const { agentRpc: freshAgentRpc } = await import("./agentClient");
    const token = "k".repeat(43);
    let rpcCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/session")) return sessionResponse(token);
      if (url.endsWith("/rpc")) {
        rpcCalls += 1;
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    const response = await freshAgentRpc(
      "sketch.upload",
      {
        fqbn: "arduino:avr:uno",
        port: "/dev/cu.test",
        code: "void setup() {}\nvoid loop() {}"
      },
      { maxAttempts: 3 }
    );
    expect(response.ok).toBe(false);
    expect(rpcCalls).toBe(1);
  });

  it("retries one transient failure for a safe read RPC", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { agentRpc: freshAgentRpc } = await import("./agentClient");
    const token = "l".repeat(43);
    let rpcCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/session")) return sessionResponse(token);
      if (url.endsWith("/rpc")) {
        rpcCalls += 1;
        if (rpcCalls === 1) return Promise.reject(new TypeError("Failed to fetch"));
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, method: "agent.status", data: { available: true } }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    const operation = freshAgentRpc<{ available: boolean }>("agent.status");
    await vi.advanceTimersByTimeAsync(0);
    expect(rpcCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(240);
    await expect(operation).resolves.toMatchObject({ ok: true, data: { available: true } });
    expect(rpcCalls).toBe(2);
  });

  it("never trusts an ok true body carried by a failed HTTP response", async () => {
    vi.resetModules();
    const { agentRpc: freshAgentRpc } = await import("./agentClient");
    const token = "m".repeat(43);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(await sessionResponse(token))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, error: "malformed upstream response" }), {
          status: 500,
          headers: { "Content-Type": "application/json" }
        })
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

    await expect(freshAgentRpc("serial.write", { port: "/dev/cu.test", data: "hello" })).resolves.toMatchObject({
      ok: false,
      error: "malformed upstream response"
    });
  });
});
