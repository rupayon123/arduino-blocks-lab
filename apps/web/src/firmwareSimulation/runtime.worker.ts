import { installFirmwareSimulationWorker, type FirmwareSimulationWorkerScope } from "./workerHost";

installFirmwareSimulationWorker(globalThis as unknown as FirmwareSimulationWorkerScope);
