import { FirmwareSimulationProtocolHost } from "./protocolHost";
import type { FirmwareSimulationRequest, FirmwareSimulationResponse } from "./protocol";

export type FirmwareSimulationWorkerScope = {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<FirmwareSimulationRequest>) => void
  ) => void;
  postMessage: (message: FirmwareSimulationResponse) => void;
};

export function installFirmwareSimulationWorker(scope: FirmwareSimulationWorkerScope): () => void {
  const host = new FirmwareSimulationProtocolHost("worker");
  scope.addEventListener("message", (event) => {
    scope.postMessage(host.handle(event.data));
  });
  return () => host.dispose();
}
