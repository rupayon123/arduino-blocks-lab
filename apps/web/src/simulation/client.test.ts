import { describe, expect, it, vi } from "vitest";
import { catalog, starterProjects } from "@abl/catalog";
import { createSimulationRuntimeClient } from "./client";
import { SimulationProtocolHost } from "./protocolHost";
import type { SimulationRequest, SimulationResponse, SimulationSessionConfig } from "./protocol";
import type { SimulationWorkerLike } from "./transport";

function config(): SimulationSessionConfig {
  return {
    project: {
      components: starterProjects.buttonLed.components,
      program: starterProjects.buttonLed.program,
      connections: starterProjects.buttonLed.connections,
      pinAssignments: starterProjects.buttonLed.pinAssignments
    },
    definitions: catalog.components,
    seed: 55
  };
}

class LoopbackWorker implements SimulationWorkerLike {
  private readonly host = new SimulationProtocolHost("worker");
  private readonly messageListeners = new Set<(event: MessageEvent<unknown>) => void>();
  private readonly errorListeners = new Set<(event: ErrorEvent) => void>();
  terminated = false;

  postMessage(message: SimulationRequest): void {
    const response = structuredClone(this.host.handle(structuredClone(message)));
    queueMicrotask(() => {
      for (const listener of this.messageListeners) {
        listener({ data: response } as MessageEvent<SimulationResponse>);
      }
    });
  }

  addEventListener(
    type: "message" | "error",
    listener: ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void)
  ): void {
    if (type === "message") {
      this.messageListeners.add(listener as (event: MessageEvent<unknown>) => void);
    } else {
      this.errorListeners.add(listener as (event: ErrorEvent) => void);
    }
  }

  removeEventListener(
    type: "message" | "error",
    listener: ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void)
  ): void {
    if (type === "message") {
      this.messageListeners.delete(listener as (event: MessageEvent<unknown>) => void);
    } else {
      this.errorListeners.delete(listener as (event: ErrorEvent) => void);
    }
  }

  terminate(): void {
    this.terminated = true;
    this.host.dispose();
  }

  fail(message: string): void {
    for (const listener of this.errorListeners) {
      listener({ message } as ErrorEvent);
    }
  }
}

describe("simulation runtime client", () => {
  it("uses the main-thread fallback with the same async API", async () => {
    const client = await createSimulationRuntimeClient(config(), { forceMainThread: true });
    const snapshots: number[] = [];
    const unsubscribe = client.subscribe((snapshot) => snapshots.push(snapshot.virtualTimeUs));

    expect(client.isolation).toBe("main-thread");
    expect((await client.getCapabilities()).isolation).toBe("main-thread");

    await client.scheduleInput(0, { kind: "pin", pin: "2" }, "LOW");
    await client.run();
    const advanced = await client.advance(1_000, 20);
    expect(advanced.virtualTimeUs).toBe(1_000);
    expect(advanced.pins["8"]).toBe("HIGH");
    expect(snapshots.length).toBeGreaterThanOrEqual(3);

    unsubscribe();
    await client.dispose();
    await expect(client.getSnapshot()).rejects.toThrow("disposed");
  });

  it("uses a worker transport when a worker factory is available", async () => {
    const worker = new LoopbackWorker();
    const client = await createSimulationRuntimeClient(config(), { workerFactory: () => worker });

    expect(client.isolation).toBe("worker");
    expect((await client.getCapabilities()).isolation).toBe("worker");
    expect((await client.step()).virtualTimeUs).toBe(1_000);

    await client.dispose();
    expect(worker.terminated).toBe(true);
  });

  it("falls back safely if worker construction is unavailable", async () => {
    const client = await createSimulationRuntimeClient(config(), {
      workerFactory: () => {
        throw new Error("Workers disabled by policy");
      }
    });

    expect(client.isolation).toBe("main-thread");
    expect(client.workerFallbackReason).toContain("Workers disabled by policy");
    expect((await client.getSnapshot()).capabilities.isolation).toBe("main-thread");
    await client.dispose();
  });

  it("falls back if a constructed worker fails during initialization", async () => {
    let errorListener: ((event: ErrorEvent) => void) | undefined;
    const worker = {
      postMessage: () => {
        queueMicrotask(() => errorListener?.({ message: "Worker script blocked" } as ErrorEvent));
      },
      addEventListener: (type: "message" | "error", listener: unknown) => {
        if (type === "error") errorListener = listener as (event: ErrorEvent) => void;
      },
      removeEventListener: () => undefined,
      terminate: () => undefined
    } as SimulationWorkerLike;

    const client = await createSimulationRuntimeClient(config(), { workerFactory: () => worker });

    expect(client.isolation).toBe("main-thread");
    expect(client.workerFallbackReason).toContain("Worker script blocked");
    await client.dispose();
  });

  it("rejects pending and future commands with the same worker failure", async () => {
    const worker = new LoopbackWorker();
    const client = await createSimulationRuntimeClient(config(), { workerFactory: () => worker });
    const post = vi.spyOn(worker, "postMessage");
    const terminate = vi.spyOn(worker, "terminate");
    const onFatalError = vi.fn<(error: Error) => void>();
    client.onFatalError(onFatalError);

    const pendingRun = client.run().catch((error: unknown) => error);
    const pendingSnapshot = client.getSnapshot().catch((error: unknown) => error);
    worker.fail("Quick Preview worker stopped");
    worker.fail("Another error");

    const failure = onFatalError.mock.calls[0]?.[0];
    expect(failure?.message).toBe("Quick Preview worker stopped");
    expect(onFatalError).toHaveBeenCalledOnce();
    expect(await pendingRun).toBe(failure);
    expect(await pendingSnapshot).toBe(failure);
    await expect(client.reset()).rejects.toBe(failure);
    await client.dispose();
    expect(post).toHaveBeenCalledTimes(2);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("reports idle worker failures to active and late listeners", async () => {
    const worker = new LoopbackWorker();
    const client = await createSimulationRuntimeClient(config(), { workerFactory: () => worker });
    const activeListener = vi.fn<(error: Error) => void>();
    const removedListener = vi.fn();
    client.onFatalError(activeListener);
    client.onFatalError(removedListener)();

    worker.fail("Quick Preview worker stopped while paused");

    const lateListener = vi.fn();
    client.onFatalError(lateListener)();
    const failure = activeListener.mock.calls[0]?.[0];
    expect(failure?.message).toBe("Quick Preview worker stopped while paused");
    expect(activeListener).toHaveBeenCalledExactlyOnceWith(failure);
    expect(lateListener).toHaveBeenCalledExactlyOnceWith(failure);
    expect(removedListener).not.toHaveBeenCalled();
    await client.dispose();
  });

  it("disposes a busy worker directly without reporting a fatal error", async () => {
    const worker = new LoopbackWorker();
    const client = await createSimulationRuntimeClient(config(), { workerFactory: () => worker });
    const post = vi.spyOn(worker, "postMessage");
    const onFatalError = vi.fn();
    client.onFatalError(onFatalError);
    const pendingResult = expect(client.getSnapshot()).rejects.toThrow("disposed before the request completed");

    await client.dispose();
    await pendingResult;
    worker.fail("An error from the disposed worker");

    expect(worker.terminated).toBe(true);
    expect(post).toHaveBeenCalledOnce();
    expect(onFatalError).not.toHaveBeenCalled();
  });
});
