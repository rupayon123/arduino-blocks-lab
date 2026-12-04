import { SimulationProtocolHost } from "./protocolHost";
import { isSimulationResponse, type SimulationRequest, type SimulationResponse } from "./protocol";

export type SimulationTransport = {
  readonly kind: "worker" | "main-thread";
  request: (request: SimulationRequest) => Promise<SimulationResponse>;
  onFatalError?: (listener: (error: Error) => void) => () => void;
  dispose: () => void;
};

export type SimulationWorkerLike = {
  postMessage: (message: SimulationRequest) => void;
  addEventListener: {
    (type: "message", listener: (event: MessageEvent<unknown>) => void): void;
    (type: "error", listener: (event: ErrorEvent) => void): void;
  };
  removeEventListener: {
    (type: "message", listener: (event: MessageEvent<unknown>) => void): void;
    (type: "error", listener: (event: ErrorEvent) => void): void;
  };
  terminate: () => void;
};

export class MainThreadSimulationTransport implements SimulationTransport {
  readonly kind = "main-thread" as const;
  private readonly host = new SimulationProtocolHost("main-thread");
  private disposed = false;

  async request(request: SimulationRequest): Promise<SimulationResponse> {
    if (this.disposed) throw new Error("Simulation transport has been disposed.");
    const clonedRequest = structuredClone(request);
    return structuredClone(this.host.handle(clonedRequest));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.host.dispose();
  }
}

export class WorkerSimulationTransport implements SimulationTransport {
  readonly kind = "worker" as const;
  private readonly pending = new Map<
    number,
    {
      resolve: (response: SimulationResponse) => void;
      reject: (error: Error) => void;
    }
  >();
  private readonly fatalErrorListeners = new Set<(error: Error) => void>();
  private fatalError?: Error;
  private disposed = false;

  constructor(private readonly worker: SimulationWorkerLike) {
    this.worker.addEventListener("message", this.handleMessage);
    this.worker.addEventListener("error", this.handleError);
  }

  request(request: SimulationRequest): Promise<SimulationResponse> {
    if (this.fatalError) return Promise.reject(this.fatalError);
    if (this.disposed) return Promise.reject(new Error("Simulation transport has been disposed."));
    if (this.pending.has(request.requestId)) {
      return Promise.reject(new Error(`Duplicate simulation request id ${request.requestId}.`));
    }

    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(request.requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  onFatalError(listener: (error: Error) => void): () => void {
    if (this.fatalError) listener(this.fatalError);
    else if (!this.disposed) this.fatalErrorListeners.add(listener);

    return () => {
      this.fatalErrorListeners.delete(listener);
    };
  }

  dispose(): void {
    this.fatalErrorListeners.clear();
    this.close(new Error("Simulation transport was disposed before the request completed."));
  }

  private close(error: Error): void {
    if (this.disposed) return;
    this.disposed = true;
    this.worker.removeEventListener("message", this.handleMessage);
    this.worker.removeEventListener("error", this.handleError);
    this.worker.terminate();
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  private readonly handleMessage = (event: MessageEvent<unknown>) => {
    if (!isSimulationResponse(event.data)) return;
    const pending = this.pending.get(event.data.requestId);
    if (!pending) return;
    this.pending.delete(event.data.requestId);
    pending.resolve(event.data);
  };

  private readonly handleError = (event: ErrorEvent) => {
    if (this.disposed) return;
    const error = new Error(event.message || "Simulation worker failed.");
    this.fatalError = error;
    this.close(error);
    const listeners = [...this.fatalErrorListeners];
    this.fatalErrorListeners.clear();
    for (const listener of listeners) listener(error);
  };
}

export function createBundledSimulationWorker(): SimulationWorkerLike {
  return new Worker(new URL("./runtime.worker.ts", import.meta.url), {
    name: "arduino-blocks-lab-simulation",
    type: "module"
  });
}
