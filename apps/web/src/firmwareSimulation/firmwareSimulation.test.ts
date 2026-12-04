import { readFileSync } from "node:fs";
import type { ProjectDocument } from "@abl/block-schema";
import { describe, expect, it, vi } from "vitest";
import {
  COMPILER_CONTRACT_VERSION,
  sha256Text,
  type FirmwareArtifact
} from "../compilerAdapter";
import {
  MAX_FIRMWARE_SIMULATION_ADVANCE_US,
  FirmwareSimulationClient,
  createFirmwareSimulationClient,
  type FirmwareSimulationSessionConfig
} from ".";
import { WorkerFirmwareSimulationTransport, type FirmwareSimulationWorkerLike } from "./transport";

const blinkSource = readFileSync(
  new URL("../../../../packages/avr-simulator/fixtures/BlinkUno/BlinkUno.ino", import.meta.url),
  "utf8"
);
const blinkHex = readFileSync(
  new URL("../../../../packages/avr-simulator/fixtures/BlinkUno/BlinkUno.ino.hex", import.meta.url),
  "utf8"
);

async function blinkSession(
  options: {
    boardId?: string;
    fqbn?: string;
    generatedSketch?: string;
  } = {}
): Promise<FirmwareSimulationSessionConfig> {
  const sourceHash = await sha256Text(blinkSource);
  const project: ProjectDocument = {
    schemaVersion: "2.0.0",
    name: "Compiled Blink",
    boardId: options.boardId ?? "arduino-uno",
    generatedSketch: options.generatedSketch ?? blinkSource,
    components: [
      {
        id: "built-in-led",
        componentId: "led",
        label: "Built-in LED",
        pins: { SIGNAL: "13" }
      }
    ],
    program: [],
    connections: [
      {
        id: "built-in-led-d13",
        componentId: "built-in-led",
        pin: "SIGNAL",
        boardPin: "13"
      }
    ]
  };
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "blink-fixture",
    format: "intel-hex",
    intelHex: blinkHex,
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn: options.fqbn ?? "arduino:avr:uno",
      toolchainProfile: "arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: {}
    }
  };
  return { project, artifact };
}

function failingWorker() {
  type WorkerListener = ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void);
  const events = new EventTarget();
  const worker = {
    addEventListener(type: "message" | "error", listener: WorkerListener) {
      events.addEventListener(type, listener as EventListener);
    },
    removeEventListener: vi.fn((type: "message" | "error", listener: WorkerListener) => {
      events.removeEventListener(type, listener as EventListener);
    }),
    postMessage: vi.fn(),
    terminate: vi.fn()
  } satisfies FirmwareSimulationWorkerLike;
  return {
    worker,
    crash(message: string) {
      events.dispatchEvent(Object.assign(new Event("error"), { message }));
    }
  };
}

describe("compiled Uno firmware simulation", () => {
  it.each([["5V", 5, 1023], ["3V3", 3.3, 675]] as const)("samples an analog pin wired to %s after reset", async (rail, volts, counts) => {
    const session = await blinkSession();
    const source = "ldi r16, 64\nsts 124, r16\nldi r16, 199\nsts 122, r16\nwait: rjmp wait";
    const client = await createFirmwareSimulationClient({
      project: {
        ...session.project,
        generatedSketch: source,
        components: [],
        connections: [],
        nets: [{
          id: "rail-sample",
          endpoints: [
            { id: "source", kind: "board-pin", boardId: "arduino-uno", pin: rail },
            { id: "sample", kind: "board-pin", boardId: "arduino-uno", pin: "D14" }
          ],
          wires: [{ id: "sample-wire", fromEndpointId: "source", toEndpointId: "sample", color: "red", controlPoints: [] }]
        }]
      },
      artifact: {
        ...session.artifact,
        intelHex: ":0E00000000E400937C0007EC00937A00FFCF31\n:00000001FF\n",
        manifest: { ...session.artifact.manifest, sourceHash: await sha256Text(source) }
      }
    }, { forceMainThread: true });
    try {
      await expect(client.scheduleAnalogInput(0, "0", 1)).rejects.toThrow("A0 is connected to a regulated supply rail.");
      await expect(client.scheduleAnalogStep("A0", 1, 100)).rejects.toThrow("A0 is connected to a regulated supply rail.");
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await client.run();
        const snapshot = await client.advanceMicroseconds(1_000);
        expect(snapshot.supplyVoltagesByNet).toEqual({ "rail-sample": volts });
        expect(snapshot.adcReadings).toEqual([
          expect.objectContaining({ pin: "A0", inputVoltage: volts, referenceVoltage: 5, value: counts })
        ]);
        await client.reset();
      }
    } finally {
      client.dispose();
    }
  });

  it("runs the committed Blink HEX with deterministic D13 and component output state", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      const initial = await client.getSnapshot();
      expect(initial.virtualTimeUs).toBe(0);
      expect(initial.pinValues.D13).toBe("LOW");
      expect(initial.componentState["built-in-led"]).toMatchObject({ SIGNAL: "LOW", value: "LOW" });
      expect(Object.keys(initial.pinValues)).toEqual([
        ...Array.from({ length: 20 }, (_, pin) => `D${pin}`),
        "A0",
        "A1",
        "A2",
        "A3",
        "A4",
        "A5"
      ]);

      await client.run();
      const startup = await client.advanceMicroseconds(1_000);
      expect(startup.pinValues.D13).toBe("HIGH");
      expect(startup.componentState["built-in-led"]).toMatchObject({ SIGNAL: "HIGH", value: "HIGH" });
      expect(startup.pinTransitions.find((event) => event.pin === "D13" && event.value)?.atUs).toBeLessThan(1_000);

      let nearOneSecond = startup;
      for (let index = 0; index < 9; index += 1) {
        nearOneSecond = await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      }
      nearOneSecond = await client.advanceMicroseconds(94_000);
      const lowNearOneSecond = [...nearOneSecond.pinTransitions].reverse().find(
        (event) => event.pin === "D13" && !event.value && event.atUs <= 995_000
      );
      expect(lowNearOneSecond?.atUs).toBeGreaterThan(980_000);
      expect(nearOneSecond.virtualTimeUs).toBe(995_000);
      expect(nearOneSecond.pinValues.D13).toBe("LOW");
      expect(nearOneSecond.componentState["built-in-led"]?.value).toBe("LOW");
      expect(nearOneSecond.serialEvents).toEqual([]);
      expect(nearOneSecond.serialLog).toEqual([]);
    } finally {
      await client.dispose();
    }
  }, 15_000);

  it("stops at the first matching output edge before the advance ends", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      const armed = await client.runToEdge({ pin: "D13", value: true });
      expect(armed.edgeRun).toEqual({ status: "waiting", pin: "D13", value: true });
      const stopped = await client.advanceMicroseconds(1_000);
      const edge = stopped.pinTransitions.find((event) => event.pin === "D13" && event.value);
      expect(edge).toBeDefined();
      expect(stopped.running).toBe(false);
      expect(stopped.edgeRun).toEqual({ status: "matched", pin: "D13", value: true, atUs: edge?.atUs });
      expect(stopped.virtualTimeUs).toBe(edge?.atUs);
      expect(stopped.cycles - edge!.cycle).toBeLessThanOrEqual(4);
      expect(stopped.virtualTimeUs).toBeLessThan(1_000);

      expect(await client.advanceMicroseconds(1_000)).toEqual(stopped);
      expect((await client.run()).edgeRun).toBeUndefined();
      expect((await client.advanceMicroseconds(1_000)).virtualTimeUs).toBeGreaterThan(stopped.virtualTimeUs);
    } finally {
      await client.dispose();
    }
  });

  it("matches incoming digital inputs and cancels armed searches on pause", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      await client.runToEdge({ pin: "D2", value: true });
      const event = await client.scheduleDigitalInput(0, "D2", true);
      expect(event.running).toBe(false);
      expect(event.edgeRun).toEqual({ status: "matched", pin: "D2", value: true, atUs: 0 });

      await client.runToEdge({ pin: "D2", value: false });
      expect((await client.pause()).edgeRun).toBeUndefined();
      expect((await client.scheduleDigitalInput(0, "D2", false)).edgeRun).toBeUndefined();
    } finally {
      await client.dispose();
    }
  });

  it("cancels ADC searches on pause, switches breakpoint type, and bounds an unmatched search", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      await expect(client.runToAdc({ pin: "D13", value: 0 })).rejects.toThrow("A0 through A5");
      await expect(client.runToAdc({ pin: "A0", value: 1024 })).rejects.toThrow("0 through 1023");
      const waiting = await client.runToAdc({ pin: "A0", value: 0 });
      expect(waiting.adcRun).toEqual({ status: "waiting", pin: "A0", value: 0 });
      expect((await client.pause()).adcRun).toBeUndefined();
      await client.runToAdc({ pin: "A1", value: 512 });
      expect((await client.runToEdge({ pin: "D13", value: true })).adcRun).toBeUndefined();
      expect((await client.runToAdc({ pin: "A0", value: 0 })).edgeRun).toBeUndefined();
      let result = await client.getSnapshot();
      while (result.running) {
        result = await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
        expect(result.virtualTimeUs).toBeLessThanOrEqual(4_000_000);
      }
      expect(result.virtualTimeUs).toBe(4_000_000);
      expect(result.adcRun).toEqual({ status: "timeout", pin: "A0", value: 0 });
      expect((await client.reset()).adcRun).toBeUndefined();
    } finally {
      await client.dispose();
    }
  }, 15_000);

  it("replays the same scheduled button pulse after reset and lets a manual toggle override it", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    const replay = async () => {
      await client.scheduleDigitalInput(0, "D2", true);
      const queued = await client.scheduleButtonPulse("D2", 250);
      expect(queued.buttonPulses).toEqual([{ pin: "D2", phase: "queued", durationUs: 250_000 }]);
      expect((await client.scheduleButtonPulse("D2", 100)).buttonPulses).toEqual(queued.buttonPulses);
      await client.runToEdge({ pin: "D2", value: false });
      const pressed = await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      expect(pressed.running).toBe(false);
      expect(pressed.virtualTimeUs).toBeCloseTo(50_000, 0);
      expect(pressed.pinValues.D2).toBe("LOW");
      expect(pressed.buttonPulses?.[0]?.phase).toBe("pressed");

      await client.run();
      await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      const released = await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      expect(released.pinValues.D2).toBe("HIGH");
      expect(released.buttonPulses).toBeUndefined();
      const edges = released.pinTransitions.filter((edge) => edge.pin === "D2").slice(1);
      expect(edges.map((edge) => edge.value)).toEqual([false, true]);
      expect(edges[1]!.atUs - edges[0]!.atUs).toBeCloseTo(250_000, 0);
      return edges;
    };
    try {
      const first = await replay();
      await client.reset();
      expect(await replay()).toEqual(first);

      await client.scheduleButtonPulse("D2", 250);
      const manual = await client.scheduleDigitalInput(0, "D2", false);
      expect(manual.buttonPulses).toBeUndefined();
      expect((await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US)).pinValues.D2).toBe("LOW");
    } finally {
      await client.dispose();
    }
  });

  it("bounds a search on a quiet pin to four seconds of simulated time", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      let current = await client.runToEdge({ pin: "D12", value: true });
      for (let chunk = 0; chunk < 41 && current.running; chunk += 1) {
        current = await client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      }
      expect(current.virtualTimeUs).toBe(4_000_000);
      expect(current.running).toBe(false);
      expect(current.edgeRun).toEqual({ status: "timeout", pin: "D12", value: true });
      expect((await client.reset()).edgeRun).toBeUndefined();
    } finally {
      await client.dispose();
    }
  }, 15_000);

  it("resets to the same paused state and replays Blink deterministically", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      await client.run();
      const first = await client.advanceMicroseconds(25_000);
      const firstD13 = first.pinTransitions.filter((event) => event.pin === "D13");

      const reset = await client.reset();
      expect(reset.running).toBe(false);
      expect(reset.virtualTimeUs).toBe(0);
      expect(reset.pinValues.D13).toBe("LOW");

      await client.run();
      const second = await client.advanceMicroseconds(25_000);
      expect(second.pinTransitions.filter((event) => event.pin === "D13")).toEqual(firstD13);
    } finally {
      await client.dispose();
    }
  });

  it("pauses explicit time and applies scheduled digital and analog inputs in order", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      await client.scheduleDigitalInput(500, "D2", true);
      await client.scheduleAnalogInput(750, "A0", 512.4);
      await client.run();
      const advanced = await client.advanceMicroseconds(1_000);
      expect(advanced.pinValues.D2).toBe("HIGH");
      expect(advanced.pinValues.A0).toBe(512);
      expect(advanced.pinValues.D14).toBe("LOW");

      await client.pause();
      const paused = await client.advanceMicroseconds(1_000);
      expect(paused.virtualTimeUs).toBe(1_000);
      await expect(client.advanceMicroseconds(MAX_FIRMWARE_SIMULATION_ADVANCE_US + 1)).rejects.toThrow(
        `between 0 and ${MAX_FIRMWARE_SIMULATION_ADVANCE_US}`
      );
    } finally {
      await client.dispose();
    }
  });

  it("applies controls scheduled for the current paused instant immediately", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      const digital = await client.scheduleDigitalInput(0, "D2", true);
      expect(digital.virtualTimeUs).toBe(0);
      expect(digital.pinValues.D2).toBe("HIGH");

      const analog = await client.scheduleAnalogInput(0, "A0", 512);
      expect(analog.virtualTimeUs).toBe(0);
      expect(analog.pinValues.A0).toBe(512);
    } finally {
      await client.dispose();
    }
  });

  it("queues a knob change relative to the current cycle and clears it on manual input or reset", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), { forceMainThread: true });
    try {
      await client.scheduleAnalogInput(0, "A0", 128);
      const queued = await client.scheduleAnalogStep("A0", 1023, 50);
      expect(queued.analogSteps).toEqual([{ pin: "A0", value: 1023, atUs: 50_000 }]);
      expect((await client.scheduleAnalogStep("A0", 0, 100)).analogSteps).toEqual(queued.analogSteps);
      expect((await client.advanceMicroseconds(50_000)).pinValues.A0).toBe(128);
      await client.run();
      expect((await client.advanceMicroseconds(49_999)).pinValues.A0).toBe(128);
      const applied = await client.advanceMicroseconds(1);
      expect(applied.pinValues.A0).toBe(1023);
      expect(applied.analogSteps).toEqual([]);

      await client.scheduleAnalogInput(75_000, "A0", 42);
      const second = await client.scheduleAnalogStep("A0", 0, 100);
      expect(second.analogSteps).toEqual([{ pin: "A0", value: 0, atUs: applied.cycles / 16 + 100_000 }]);
      const manual = await client.scheduleAnalogInput(50_000, "A0", 512);
      expect(manual.pinValues.A0).toBe(512);
      expect(manual.analogSteps).toEqual([]);
      expect((await client.advanceMicroseconds(100_000)).pinValues.A0).toBe(42);

      await client.scheduleAnalogStep("A0", 0, 50);
      expect((await client.reset()).analogSteps).toEqual([]);
    } finally {
      await client.dispose();
    }
  });

  it("routes bounded HC-SR04 target updates through the firmware protocol without driving Echo directly", async () => {
    const config = await blinkSession();
    config.project.components = [
      {
        id: "distance-sensor",
        componentId: "ultrasonic-hcsr04",
        label: "Distance Sensor",
        pins: { trigger: 6, echo: 7, power: "5V", ground: "GND" }
      }
    ];
    config.project.connections = [
      { id: "trigger", componentId: "distance-sensor", pin: "trigger", boardPin: "6" },
      { id: "echo", componentId: "distance-sensor", pin: "echo", boardPin: "7" },
      { id: "power", componentId: "distance-sensor", pin: "power", boardPin: "5V" },
      { id: "ground", componentId: "distance-sensor", pin: "ground", boardPin: "GND" }
    ];
    const client = await createFirmwareSimulationClient(config, { forceMainThread: true });
    try {
      const updated = await client.setUltrasonicDistance("distance-sensor", 200);
      expect(updated.componentState["distance-sensor"]?.targetDistanceCm).toBe(200);
      expect(updated.pinValues.D7).toBe("LOW");
      await expect(client.setUltrasonicDistance("distance-sensor", 401)).rejects.toThrow("between 2 and 400");
      const noEcho = await client.setUltrasonicEcho("distance-sensor", false);
      expect(noEcho.componentState["distance-sensor"]).toMatchObject({ echoEnabled: false, targetDistanceCm: 200 });
      const withEcho = await client.setUltrasonicEcho("distance-sensor", true);
      expect(withEcho.componentState["distance-sensor"]).toMatchObject({ echoEnabled: true, targetDistanceCm: 200 });
      expect((await client.setUltrasonicSkipNextEcho("distance-sensor", true)).ultrasonicEchoSkips).toEqual(["distance-sensor"]);
      expect((await client.setUltrasonicSkipNextEcho("distance-sensor", false)).ultrasonicEchoSkips).toEqual([]);
      await client.setUltrasonicSkipNextEcho("distance-sensor", true);
      expect((await client.setUltrasonicEcho("distance-sensor", false)).ultrasonicEchoSkips).toEqual([]);
      expect((await client.setUltrasonicSkipNextEcho("distance-sensor", true)).ultrasonicEchoSkips).toEqual([]);
      await client.setUltrasonicEcho("distance-sensor", true);
      await client.setUltrasonicSkipNextEcho("distance-sensor", true);
      expect((await client.reset()).ultrasonicEchoSkips).toEqual([]);
      expect((await client.reset()).componentState["distance-sensor"]).toMatchObject({ echoEnabled: true, targetDistanceCm: 42 });
    } finally {
      await client.dispose();
    }
  });

  it("routes bounded DHT weather updates through the firmware protocol and resets them", async () => {
    const config = await blinkSession();
    config.project.components = [
      {
        id: "weather-sensor",
        componentId: "dht22",
        label: "Weather Sensor",
        pins: { signal: 4, type: "DHT22", power: "5V", ground: "GND" },
        values: { temperatureC: 22, humidity: 45 }
      }
    ];
    config.project.connections = [
      { id: "signal", componentId: "weather-sensor", pin: "signal", boardPin: "4" }
    ];
    const client = await createFirmwareSimulationClient(config, { forceMainThread: true });
    try {
      const cool = await client.setDhtReading("weather-sensor", { temperatureC: 10 });
      expect(cool.componentState["weather-sensor"]).toMatchObject({ temperatureC: 10, humidity: 45 });
      const humid = await client.setDhtReading("weather-sensor", { humidity: 76 });
      expect(humid.componentState["weather-sensor"]).toMatchObject({ temperatureC: 10, humidity: 76 });
      await expect(client.setDhtReading("weather-sensor", { humidity: 101 })).rejects.toThrow("between 0 and 100");
      expect((await client.reset()).componentState["weather-sensor"]).toMatchObject({ temperatureC: 22, humidity: 45 });
    } finally {
      await client.dispose();
    }
  });

  it("rejects non-Uno and stale artifacts before starting a runtime", async () => {
    await expect(
      createFirmwareSimulationClient(await blinkSession({ boardId: "arduino-mega" }), { forceMainThread: true })
    ).rejects.toThrow("Arduino Uno projects");
    await expect(
      createFirmwareSimulationClient(await blinkSession({ fqbn: "arduino:avr:nano" }), { forceMainThread: true })
    ).rejects.toThrow("arduino:avr:uno");
    await expect(
      createFirmwareSimulationClient(await blinkSession({ generatedSketch: `${blinkSource}\n// changed` }), {
        forceMainThread: true
      })
    ).rejects.toThrow("stale");

    const invalidHex = await blinkSession();
    invalidHex.artifact = { ...invalidHex.artifact, intelHex: ":00000001FE\n" };
    await expect(createFirmwareSimulationClient(invalidHex, { forceMainThread: true })).rejects.toThrow(
      "checksum"
    );
  });

  it("falls back to the same async main-thread contract if Worker creation fails", async () => {
    const client = await createFirmwareSimulationClient(await blinkSession(), {
      workerFactory: () => {
        throw new Error("Worker is blocked by this browser");
      }
    });
    try {
      expect(client.isolation).toBe("main-thread");
      expect(client.workerFallbackReason).toContain("Worker is blocked");
      await expect(client.getCapabilities()).resolves.toMatchObject({
        backend: "avr8js-uno-v1",
        boardId: "arduino-uno",
        fqbn: "arduino:avr:uno",
        isolation: "main-thread",
        deterministic: true,
        supports: {
          compiledIntelHex: true,
          runPauseReset: true,
          scheduledDigitalInputs: true,
          scheduledAnalogInputs: true
        }
      });
    } finally {
      await client.dispose();
    }
  });

  it("falls back once when the firmware worker fails during initialization", async () => {
    const { worker, crash } = failingWorker();
    worker.postMessage.mockImplementationOnce(() => {
      queueMicrotask(() => crash("Worker script failed to start"));
    });
    const workerFactory = vi.fn(() => worker);

    const client = await createFirmwareSimulationClient(await blinkSession(), { workerFactory });
    try {
      expect(client.isolation).toBe("main-thread");
      expect(client.workerFallbackReason).toBe("Worker script failed to start");
      await expect(client.getSnapshot()).resolves.toMatchObject({ capabilities: { isolation: "main-thread" } });
      expect(workerFactory).toHaveBeenCalledTimes(1);
      expect(worker.terminate).toHaveBeenCalledTimes(1);
    } finally {
      await client.dispose();
    }
  });

  it("rejects pending and future commands after a firmware worker crash", async () => {
    const { worker, crash } = failingWorker();
    const client = new FirmwareSimulationClient(new WorkerFirmwareSimulationTransport(worker));
    const onFatalError = vi.fn<(error: Error) => void>();
    client.onFatalError(onFatalError);
    const pendingRun = client.run().catch((error: unknown) => error);
    const pendingSnapshot = client.getSnapshot().catch((error: unknown) => error);

    crash("Worker stopped");
    crash("Second error event");

    const failure = onFatalError.mock.calls[0]?.[0];
    expect(failure?.message).toBe("Worker stopped");
    expect(onFatalError).toHaveBeenCalledTimes(1);
    expect(await pendingRun).toBe(failure);
    expect(await pendingSnapshot).toBe(failure);
    await expect(client.reset()).rejects.toBe(failure);
    await client.dispose();
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    expect(worker.removeEventListener.mock.calls.map(([type]) => type)).toEqual(["message", "error"]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("reports an idle firmware worker crash to active and late subscribers", async () => {
    const { worker, crash } = failingWorker();
    const client = new FirmwareSimulationClient(new WorkerFirmwareSimulationTransport(worker));
    const activeListener = vi.fn<(error: Error) => void>();
    const unsubscribedListener = vi.fn();
    client.onFatalError(activeListener);
    client.onFatalError(unsubscribedListener)();

    crash("Worker stopped while paused");

    const lateListener = vi.fn();
    client.onFatalError(lateListener)();
    const failure = activeListener.mock.calls[0]?.[0];
    expect(failure?.message).toBe("Worker stopped while paused");
    expect(activeListener).toHaveBeenCalledExactlyOnceWith(failure);
    expect(lateListener).toHaveBeenCalledExactlyOnceWith(failure);
    expect(unsubscribedListener).not.toHaveBeenCalled();
    await client.dispose();
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("disposes a firmware worker without sending a command or reporting a fatal error", async () => {
    const { worker, crash } = failingWorker();
    const client = new FirmwareSimulationClient(new WorkerFirmwareSimulationTransport(worker));
    const onFatalError = vi.fn();
    client.onFatalError(onFatalError);
    const assertion = expect(client.getSnapshot()).rejects.toThrow("disposed before the request completed");

    await client.dispose();
    await assertion;
    crash("Worker stopped after disposal");

    expect(onFatalError).not.toHaveBeenCalled();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
