import { readFileSync } from "node:fs";
import type { ProjectDocument } from "@abl/block-schema";
import { describe, expect, it } from "vitest";
import {
  COMPILER_CONTRACT_VERSION,
  sha256Text,
  type FirmwareArtifact
} from "../compilerAdapter";
import {
  MAX_FIRMWARE_SIMULATION_ADVANCE_US,
  createFirmwareSimulationClient,
  type FirmwareSimulationSessionConfig
} from ".";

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

describe("compiled Uno firmware simulation", () => {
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
});
