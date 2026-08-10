import { installSimulationWorker, type SimulationWorkerScope } from "./workerHost";

installSimulationWorker(globalThis as unknown as SimulationWorkerScope);
