import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { starterProjects, catalog } from "../packages/catalog/src/index.ts";
import { generateSketch } from "../packages/codegen/src/index.ts";
import { UnoFirmwareRuntime } from "../packages/avr-simulator/src/firmwareRuntime.ts";
import { CompiledUnoFirmwareRuntime } from "../apps/web/src/firmwareSimulation/runtime.ts";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "../apps/web/src/compilerAdapter.ts";

const run = promisify(execFile);
const cli = process.env.ARDUINO_CLI?.trim() || "arduino-cli";
const fixtures = [
  ["blink", starterProjects.blink],
  ["external-led", starterProjects.externalLed],
  ["button-led", starterProjects.buttonLed],
  ["servo-knob", starterProjects.servoKnob],
  ["hc-sr04", starterProjects.ultrasonicDistance],
  ["weather-lcd", starterProjects.dhtDisplay],
  ["neopixel-glow", starterProjects.neopixelAnimation]
] as const;

const root = await mkdtemp(join(tmpdir(), "abl-golden-firmware-"));
const results: Array<{
  id: string;
  sourceHash: string;
  firmwareHash: string;
  hexRecords: number;
  bytes: number;
  smoke: Record<string, string | number | boolean>;
}> = [];

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function pinHigh(runtime: UnoFirmwareRuntime, pin: string) {
  return runtime.snapshot().digitalPins[pin as keyof ReturnType<UnoFirmwareRuntime["snapshot"]>["digitalPins"]]?.value === true;
}

function servoPulseWidth(intelHex: string, adc: number) {
  const runtime = new UnoFirmwareRuntime(intelHex);
  runtime.scheduleAnalogInput(0, "A0", adc);
  const transitions = runtime.advanceMicroseconds(100_000).transitions.filter((event) => event.pin === "D9");
  const widths: number[] = [];
  let risingAt: number | undefined;
  for (const transition of transitions) {
    if (transition.value) risingAt = transition.microseconds;
    else if (risingAt !== undefined) {
      widths.push(transition.microseconds - risingAt);
      risingAt = undefined;
    }
  }
  const width = widths.at(-1);
  requireCheck(width !== undefined, `servo-knob: no complete D9 servo pulse was observed for ADC ${adc}.`);
  return Math.round(width);
}

function compiledCircuitRuntime(
  project: (typeof fixtures)[number][1],
  sourceHash: string,
  intelHex: string
) {
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: `golden-${project.name.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`,
    format: "intel-hex",
    intelHex,
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: {}
    }
  };
  return new CompiledUnoFirmwareRuntime(
    { project, artifact, expectedSourceHash: sourceHash },
    "main-thread"
  );
}

function advanceUntil(
  runtime: CompiledUnoFirmwareRuntime,
  predicate: (snapshot: ReturnType<CompiledUnoFirmwareRuntime["snapshot"]>) => boolean,
  attempts = 20
) {
  runtime.run();
  let snapshot = runtime.snapshot();
  for (let attempt = 0; attempt < attempts && !predicate(snapshot); attempt += 1) {
    snapshot = runtime.advanceMicroseconds(100_000);
  }
  return snapshot;
}

try {
  for (const [id, project] of fixtures) {
    const sketchDir = join(root, id);
    const outputDir = join(root, `${id}-output`);
    await mkdir(sketchDir, { recursive: true });
    await mkdir(outputDir, { recursive: true });
    const source = generateSketch(project, catalog).code;
    const sourceHash = createHash("sha256").update(source).digest("hex");
    await writeFile(join(sketchDir, `${id}.ino`), source, "utf8");

    const { stdout } = await run(
      cli,
      ["compile", "--fqbn", "arduino:avr:uno", "--output-dir", outputDir, "--format", "json", sketchDir],
      { encoding: "utf8", timeout: 180_000, maxBuffer: 4 * 1024 * 1024 }
    );
    const compileResult = JSON.parse(stdout) as { success?: boolean };
    if (compileResult.success === false) throw new Error(`${id}: Arduino CLI reported an unsuccessful compile.`);

    const intelHex = (await readFile(join(outputDir, `${id}.ino.hex`), "utf8")).replace(/\r\n?/gu, "\n");
    const runtime = new UnoFirmwareRuntime(intelHex);
    const smoke: Record<string, string | number | boolean> = {};
    if (id === "blink") {
      runtime.advanceMicroseconds(1_000);
      smoke.d13High = pinHigh(runtime, "D13");
      requireCheck(smoke.d13High, "blink: D13 did not become HIGH after firmware startup.");
    } else if (id === "external-led") {
      runtime.advanceMicroseconds(1_000);
      smoke.d8High = pinHigh(runtime, "D8");
      requireCheck(smoke.d8High, "external-led: D8 did not become HIGH after firmware startup.");
    } else if (id === "button-led") {
      runtime.setDigitalInput("D2", true);
      runtime.advanceMicroseconds(1_000);
      smoke.releasedD8High = pinHigh(runtime, "D8");
      runtime.setDigitalInput("D2", false);
      runtime.advanceMicroseconds(1_000);
      smoke.pressedD8High = pinHigh(runtime, "D8");
      runtime.setDigitalInput("D2", true);
      runtime.advanceMicroseconds(1_000);
      smoke.releasedAgainD8High = pinHigh(runtime, "D8");
      requireCheck(!smoke.releasedD8High && smoke.pressedD8High && !smoke.releasedAgainD8High, "button-led: compiled INPUT_PULLUP behavior did not follow press/release state.");
    } else if (id === "servo-knob") {
      smoke.minimumPulseUs = servoPulseWidth(intelHex, 0);
      smoke.midpointPulseUs = servoPulseWidth(intelHex, 512);
      smoke.maximumPulseUs = servoPulseWidth(intelHex, 1023);
      requireCheck(
        smoke.minimumPulseUs < smoke.midpointPulseUs && smoke.midpointPulseUs < smoke.maximumPulseUs,
        "servo-knob: compiled D9 pulse widths were not monotonic across ADC inputs."
      );
    } else if (id === "hc-sr04") {
      const sensorId = project.components.find((component) => component.componentId === "ultrasonic-hcsr04")?.id;
      requireCheck(sensorId, "hc-sr04: ultrasonic sensor is missing from the golden project.");
      const circuitRuntime = compiledCircuitRuntime(project, sourceHash, intelHex);
      circuitRuntime.setUltrasonicDistance(sensorId, 20);
      const near = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.serialEvents.some((event) => event.text.startsWith("distance_cm:")),
        6
      );
      const nearLine = near.serialEvents.find((event) => event.text.startsWith("distance_cm:"))?.text ?? "";
      const nearValue = Number(nearLine.split(":").at(-1)?.trim());
      circuitRuntime.setUltrasonicDistance(sensorId, 200);
      const priorSerialCount = near.serialEvents.length;
      const far = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.serialEvents.length > priorSerialCount,
        6
      );
      const farLine = far.serialEvents
        .slice(priorSerialCount)
        .find((event) => event.text.startsWith("distance_cm:"))?.text ?? "";
      const farValue = Number(farLine.split(":").at(-1)?.trim());
      smoke.nearSerial = nearLine;
      smoke.farSerial = farLine;
      smoke.nearDistanceCm = nearValue;
      smoke.farDistanceCm = farValue;
      requireCheck(
        Number.isFinite(nearValue) && Math.abs(nearValue - 20) <= 2,
        `hc-sr04: compiled near-target reading was ${JSON.stringify(nearLine)}.`
      );
      requireCheck(
        Number.isFinite(farValue) && Math.abs(farValue - 200) <= 6 && farValue > nearValue,
        `hc-sr04: compiled far-target reading was ${JSON.stringify(farLine)}.`
      );
      const reset = circuitRuntime.reset();
      requireCheck(
        reset.componentState[sensorId]?.targetDistanceCm === 42,
        "hc-sr04: reset did not restore the 42 cm default target."
      );
    } else if (id === "weather-lcd") {
      const dhtId = project.components.find((component) => component.componentId === "dht22")?.id;
      const lcdId = project.components.find((component) => component.componentId === "lcd-1602-i2c")?.id;
      requireCheck(dhtId && lcdId, "weather-lcd: DHT22 or LCD component is missing from the golden project.");
      const circuitRuntime = compiledCircuitRuntime(project, sourceHash, intelHex);
      const snapshot = advanceUntil(
        circuitRuntime,
        (candidate) =>
          candidate.serialEvents.some((event) => event.text.includes("humidity: 45.00 temperature_c: 22.00")) &&
          candidate.componentState[lcdId]?.lastText === "Temp + humidity"
      );
      const serial = snapshot.serialEvents.find((event) => event.text.startsWith("humidity:"))?.text ?? "";
      const lcdText = String(snapshot.componentState[lcdId]?.lastText ?? "");
      smoke.serial = serial;
      smoke.lcdText = lcdText;
      smoke.humidity = Number(snapshot.componentState[dhtId]?.humidity ?? Number.NaN);
      smoke.temperatureC = Number(snapshot.componentState[dhtId]?.temperatureC ?? Number.NaN);
      requireCheck(
        serial.includes("humidity: 45.00 temperature_c: 22.00"),
        `weather-lcd: compiled DHT22 serial output was not decoded (received ${JSON.stringify(serial)}).`
      );
      requireCheck(lcdText === "Temp + humidity", `weather-lcd: compiled I2C LCD text was ${JSON.stringify(lcdText)}.`);
      const initialSerialCount = snapshot.serialEvents.length;
      circuitRuntime.setDhtReading(dhtId, { temperatureC: 10, humidity: 25 });
      const coolDry = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.serialEvents
          .slice(initialSerialCount)
          .some((event) => event.text.includes("humidity: 25.00 temperature_c: 10.00")),
        30
      );
      const coolDrySerial = coolDry.serialEvents
        .slice(initialSerialCount)
        .find((event) => event.text.includes("humidity: 25.00 temperature_c: 10.00"))?.text ?? "";
      const coolDrySerialCount = coolDry.serialEvents.length;
      circuitRuntime.setDhtReading(dhtId, { temperatureC: 31, humidity: 76 });
      const warmHumid = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.serialEvents
          .slice(coolDrySerialCount)
          .some((event) => event.text.includes("humidity: 76.00 temperature_c: 31.00")),
        30
      );
      const warmHumidSerial = warmHumid.serialEvents
        .slice(coolDrySerialCount)
        .find((event) => event.text.includes("humidity: 76.00 temperature_c: 31.00"))?.text ?? "";
      smoke.coolDrySerial = coolDrySerial;
      smoke.warmHumidSerial = warmHumidSerial;
      requireCheck(
        coolDrySerial.includes("humidity: 25.00 temperature_c: 10.00"),
        `weather-lcd: cool/dry DHT control did not reach compiled firmware (received ${JSON.stringify(coolDrySerial)}).`
      );
      requireCheck(
        warmHumidSerial.includes("humidity: 76.00 temperature_c: 31.00"),
        `weather-lcd: warm/humid DHT control did not reach compiled firmware (received ${JSON.stringify(warmHumidSerial)}).`
      );
      const reset = circuitRuntime.reset();
      requireCheck(reset.componentState[lcdId]?.lastText === undefined, "weather-lcd: reset retained stale LCD text.");
      requireCheck(
        reset.componentState[dhtId]?.temperatureC === 22 && reset.componentState[dhtId]?.humidity === 45,
        "weather-lcd: reset did not restore the room-weather defaults."
      );
    } else if (id === "neopixel-glow") {
      const stripId = project.components.find((component) => component.componentId === "neopixel-strip")?.id;
      requireCheck(stripId, "neopixel-glow: NeoPixel strip is missing from the golden project.");
      const circuitRuntime = compiledCircuitRuntime(project, sourceHash, intelHex);
      const firstColor = "rgb(24, 160, 120)";
      const secondColor = "rgb(255, 80, 64)";
      const first = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.componentState[stripId]?.neopixel === firstColor,
        5
      );
      smoke.firstColor = String(first.componentState[stripId]?.neopixel ?? "");
      const second = advanceUntil(
        circuitRuntime,
        (candidate) => candidate.componentState[stripId]?.neopixel === secondColor,
        8
      );
      smoke.secondColor = String(second.componentState[stripId]?.neopixel ?? "");
      smoke.pixels = String(second.componentState[stripId]?.neopixelPixels ?? "");
      requireCheck(smoke.firstColor === firstColor, `neopixel-glow: first compiled color was ${JSON.stringify(smoke.firstColor)}.`);
      requireCheck(smoke.secondColor === secondColor, `neopixel-glow: second compiled color was ${JSON.stringify(smoke.secondColor)}.`);
      requireCheck(
        smoke.pixels === Array(8).fill("#FF5040").join(","),
        `neopixel-glow: full compiled pixel frame was ${JSON.stringify(smoke.pixels)}.`
      );
      const reset = circuitRuntime.reset();
      requireCheck(reset.componentState[stripId]?.neopixel === undefined, "neopixel-glow: reset retained a stale frame.");
    }
    results.push({
      id,
      sourceHash,
      firmwareHash: createHash("sha256").update(intelHex).digest("hex"),
      hexRecords: intelHex.split("\n").filter(Boolean).length,
      bytes: Buffer.byteLength(intelHex, "utf8"),
      smoke
    });
  }
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log(JSON.stringify({ fqbn: "arduino:avr:uno", fixtures: results }, null, 2));
