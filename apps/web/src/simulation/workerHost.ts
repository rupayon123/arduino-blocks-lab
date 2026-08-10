import { SimulationProtocolHost } from "./protocolHost";
import type { SimulationRequest, SimulationResponse } from "./protocol";

export type SimulationWorkerScope = {
  addEventListener: (type: "message", listener: (event: MessageEvent<SimulationRequest>) => void) => void;
  postMessage: (message: SimulationResponse) => void;
};

export function installSimulationWorker(scope: SimulationWorkerScope): () => void {
  const host = new SimulationProtocolHost("worker");
  scope.addEventListener("message", (event) => {
    scope.postMessage(host.handle(event.data));
  });
  return () => host.dispose();
}
