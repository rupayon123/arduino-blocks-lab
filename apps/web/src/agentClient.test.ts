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

afterEach(async () => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new Error("reset test session")));
  vi.stubGlobal("window", { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  await agentHealth();
  vi.unstubAllGlobals();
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
});
