import { createHash } from "node:crypto";
import { starterProjects, catalog } from "../packages/catalog/src/index.ts";
import { generateSketch } from "../packages/codegen/src/index.ts";
import { UnoFirmwareRuntime } from "../packages/avr-simulator/src/firmwareRuntime.ts";
import { CompiledUnoFirmwareRuntime } from "../apps/web/src/firmwareSimulation/runtime.ts";
import { DeterministicSimulationRuntime } from "../apps/web/src/simulation/deterministicRuntime.ts";
import { createCompileRequest, validateFirmwareArtifact, type FirmwareArtifact } from "../apps/web/src/compilerAdapter.ts";
import { exactCompilerLibraries, normalizeLibraryRequirements } from "../apps/web/src/libraryReadiness.ts";
import { LocalCompilerBridge } from "../apps/agent/src/compilerBridge.ts";
import { nativeUnoConfigFromEnv } from "../apps/agent/src/nativeUnoToolchain.ts";
import { deleteCircuitWire } from "../apps/web/src/circuitDocument.ts";
import { measureBuzzerTone } from "../apps/web/src/buzzerTone.ts";
import { buzzerSignal, externalLedPaths } from "../apps/web/src/electricalSafety.ts";
import { boardInputsFromConnections, resolveRuntimeBoardInputValues } from "../apps/web/src/boardInputs.ts";

const compiler = new LocalCompilerBridge({
  cliPath: process.env.ARDUINO_CLI?.trim() || "arduino-cli",
  nativeUno: nativeUnoConfigFromEnv(process.env),
});
const fqbn = "arduino:avr:uno";
const fixtures = [
  ["blink", starterProjects.blink],
  ["external-led", starterProjects.externalLed],
  ["button-led", starterProjects.buttonLed],
  ["servo-knob", starterProjects.servoKnob],
  ["hc-sr04", starterProjects.ultrasonicDistance],
  ["weather-lcd", starterProjects.dhtDisplay],
  ["neopixel-glow", starterProjects.neopixelAnimation],
  ["tone-timing", starterProjects.toneTiming],
  ["voltage-divider", starterProjects.voltageDivider]
] as const;

const results: Array<{
  id: string;
  sourceHash: string;
  firmwareHash: string;
  manifest: FirmwareArtifact["manifest"];
  hexRecords: number;
  bytes: number;
  smoke: Record<string, string | number | boolean>;
}> = [];

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function verifyBlinkTiming(runtime: UnoFirmwareRuntime, pin: "D13" | "D8", halfPeriodUs: number) {
  const batchUs = 100_000;
  const batches = Math.ceil((4 * halfPeriodUs + batchUs) / batchUs);
  for (let batch = 0; batch < batches; batch += 1) runtime.advanceMicroseconds(batchUs);
  const transitions = runtime.snapshot().transitions.filter((event) => event.pin === pin);
  const firstRise = transitions.findIndex((event) => event.value);
  const edges = transitions.slice(firstRise, firstRise + 5);
  requireCheck(firstRise >= 0 && edges.length === 5, `${pin}: expected two complete Blink cycles.`);
  let maximumErrorUs = 0;
  const durations = edges.slice(1).map((edge, index) => {
    const previous = edges[index]!;
    requireCheck(previous.value !== edge.value, `${pin}: expected the level to alternate.`);
    const durationUs = edge.microseconds - previous.microseconds;
    const errorUs = Math.abs(durationUs - halfPeriodUs);
    requireCheck(errorUs <= 2_000, `${pin}: ${previous.value ? "HIGH" : "LOW"} lasted ${durationUs} µs.`);
    maximumErrorUs = Math.max(maximumErrorUs, errorUs);
    return durationUs;
  });
  return { completedCycles: 2, high1Us: durations[0]!, low1Us: durations[1]!,
    high2Us: durations[2]!, low2Us: durations[3]!, maximumErrorUs };
}

function compiledCircuitRuntime(
  project: (typeof fixtures)[number][1],
  artifact: FirmwareArtifact,
) {
  return new CompiledUnoFirmwareRuntime(
    { project, artifact, expectedSourceHash: artifact.manifest.sourceHash },
    "main-thread"
  );
}

function checkButtonCircuit(project: typeof starterProjects.buttonLed, artifact: FirmwareArtifact, hasGround: boolean) {
  const inputs = boardInputsFromConnections(project, project.components, catalog.components);
  const button = inputs.find(input => input.pin === "2" && input.control.kind === "input-pullup");
  requireCheck(button, "button-led: missing D2 input.");
  const connected = !button.wiringIssue;
  requireCheck(connected === hasGround, "button-led: incorrect D2 wiring diagnosis.");
  requireCheck(externalLedPaths(project).some(path => path.pin === "D8" && !path.issue),
    "button-led: the LED must keep its own D8-to-ground path.");
  const quick = new DeterministicSimulationRuntime({ project, definitions: catalog.components }, "main-thread");
  const compiled = compiledCircuitRuntime(project, artifact);
  compiled.run();
  for (const value of ["HIGH", "LOW", "HIGH"] as const) {
    const resolved = resolveRuntimeBoardInputValues([button], { "2": value })[0];
    const expectedInput = hasGround ? value : "HIGH";
    const expectedOutput = expectedInput === "LOW" ? "HIGH" : "LOW";
    requireCheck(resolved?.value === expectedInput, `button-led: unexpected D2 drive for ${value}.`);
    quick.scheduleInput(0, { kind: "pin", pin: resolved.pin }, resolved.value);
    compiled.scheduleDigitalInput(0, "D2", resolved.value === "HIGH");
    const quickSnapshot = quick.step();
    const compiledSnapshot = compiled.advanceMicroseconds(1_000);
    requireCheck(quickSnapshot.pins["2"] === expectedInput && quickSnapshot.pinOutputs["8"] === expectedOutput,
      `button-led: Quick Preview expected D2 ${expectedInput} and D8 ${expectedOutput}.`);
    requireCheck(compiledSnapshot.pinValues.D2 === expectedInput && compiledSnapshot.pinModes.D8 === "output" &&
      compiledSnapshot.pinValues.D8 === expectedOutput,
      `button-led: compiled firmware expected D2 ${expectedInput} and D8 ${expectedOutput}.`);
  }
}

function verifyButtonLed(project: typeof starterProjects.buttonLed, artifact: FirmwareArtifact) {
  checkButtonCircuit(project, artifact, true);
  const open = deleteCircuitWire(project, "button-ground-wire");
  requireCheck(createHash("sha256").update(generateSketch(open, catalog).code).digest("hex") === artifact.manifest.sourceHash,
    "button-led: opening the button ground changed the compiled sketch.");
  checkButtonCircuit(open, artifact, false);
  return { releasedD8High: false, pressedD8High: true, releasedAgainD8High: false,
    openGroundIgnoredPress: true, sameLevelsInBothEngines: true };
}

function verifyServoKnob(project: typeof starterProjects.servoKnob, artifact: FirmwareArtifact) {
  const servo = project.components.find(component => component.componentId === "servo");
  requireCheck(servo, "servo-knob: missing servo.");
  const quick = new DeterministicSimulationRuntime({ project, definitions: catalog.components }, "main-thread");
  const compiled = compiledCircuitRuntime(project, artifact);
  compiled.run();
  const positions = [[0, 0], [512, 90], [1023, 180], [512, 90]] as const;
  const samples = positions.map(([adc, expectedAngle]) => {
    quick.scheduleInput(0, { kind: "pin", pin: "A0" }, adc);
    compiled.scheduleAnalogInput(0, "A0", adc);
    const quickAngle = quick.step().components[servo.id]?.ANGLE;
    const state = compiled.advanceMicroseconds(100_000).componentState[servo.id];
    const angle = state?.angle;
    const pulseWidth = state?.pulseWidthUs;
    requireCheck(typeof quickAngle === "number" && Math.abs(quickAngle - expectedAngle) <= 3,
      `servo-knob: Quick Preview ADC ${adc} gave ${quickAngle}°, expected ${expectedAngle}°.`);
    requireCheck(typeof angle === "number" && Math.abs(angle - expectedAngle) <= 3 &&
      Math.abs(angle - quickAngle) <= 3 && typeof pulseWidth === "number",
      `servo-knob: compiled ADC ${adc} gave ${angle}° and ${pulseWidth} µs, expected ${quickAngle}°.`);
    return { angle, pulseWidth, quickAngle };
  });
  const [minimum, midpoint, maximum, returned] = samples;
  requireCheck(minimum && midpoint && maximum && returned &&
    minimum.pulseWidth < midpoint.pulseWidth && midpoint.pulseWidth < maximum.pulseWidth,
    "servo-knob: D9 pulse widths were not monotonic across ADC inputs.");
  verifyOpenSignal(project, artifact, "servo-knob-signal-wire", "D9", { id: servo.id, absentFields: ["angle", "pulseWidthUs"] });
  return {
    minimumPulseUs: minimum.pulseWidth, midpointPulseUs: midpoint.pulseWidth, maximumPulseUs: maximum.pulseWidth,
    minimumAngle: minimum.angle, midpointAngle: midpoint.angle, maximumAngle: maximum.angle, returnedAngle: returned.angle,
    maximumAngleDifference: Math.max(...samples.map(sample => Math.abs(sample.angle - sample.quickAngle))),
    openSignalPreservedD9: true
  };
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

function verifyOpenSignal(
  project: (typeof fixtures)[number][1],
  artifact: FirmwareArtifact,
  wire: string,
  pin: string,
  component?: { id: string; absentFields: string[] },
) {
  const disconnected = deleteCircuitWire(project, wire);
  const source = generateSketch(disconnected, catalog).code;
  requireCheck(createHash("sha256").update(source).digest("hex") === artifact.manifest.sourceHash,
    `${wire}: opening the signal changed the compiled sketch.`);
  const runtime = compiledCircuitRuntime(disconnected, artifact);
  runtime.run();
  const snapshot = runtime.advanceMicroseconds(100_000);
  const levels = snapshot.pinTransitions?.filter((event) => event.pin === pin).map((event) => event.value);
  requireCheck(levels?.includes(true) && levels?.includes(false), `${wire}: ${pin} did not transmit after opening the wire.`);
  if (component) {
    for (const field of component.absentFields) {
      requireCheck(snapshot.componentState[component.id]?.[field] === undefined,
        `${wire}: a disconnected part reported a received ${field}.`);
    }
  }
  return disconnected;
}

function verifyToneTiming(project: typeof starterProjects.toneTiming, artifact: FirmwareArtifact) {
  const buzzer = project.components.find(part => part.componentId === "buzzer");
  requireCheck(buzzer, "tone-timing: missing piezo buzzer.");
  const signal = buzzerSignal(project, buzzer);
  requireCheck(signal.pin === "D8" && !signal.issue, "tone-timing: buzzer is not wired to D8 and GND.");

  const runtime = compiledCircuitRuntime(project, artifact);
  const samples = new Map<number, number | undefined>();
  const samplingTimesMs = [100, 600, 900, 1_300];
  runtime.run();
  for (let elapsedMs = 100; elapsedMs <= 1_300; elapsedMs += 100) {
    const snapshot = runtime.advanceMicroseconds(100_000);
    if (samplingTimesMs.includes(elapsedMs)) {
      samples.set(elapsedMs, measureBuzzerTone(snapshot, signal.pin)?.frequencyHz);
    }
  }
  const firstHz = samples.get(100);
  const secondHz = samples.get(900);
  requireCheck(firstHz !== undefined && Math.abs(firstHz - 440) < 5,
    `tone-timing: expected about 440 Hz at 100 ms, received ${firstHz}.`);
  requireCheck(secondHz !== undefined && Math.abs(secondHz - 880) < 5,
    `tone-timing: expected about 880 Hz at 900 ms, received ${secondHz}.`);
  requireCheck(samples.get(600) === undefined && samples.get(1_300) === undefined,
    "tone-timing: a frequency remained visible during a quiet gap.");
  requireCheck(measureBuzzerTone(runtime.reset(), signal.pin) === undefined,
    "tone-timing: Reset retained a stale tone reading.");

  for (const wire of ["tone-signal-wire", "tone-ground-wire"]) {
    const disconnected = verifyOpenSignal(project, artifact, wire, signal.pin);
    requireCheck(buzzerSignal(disconnected, buzzer).issue, `${wire}: missing buzzer wiring diagnosis.`);
  }
  return { firstHz, secondHz, quietAt600Ms: true, quietAt1300Ms: true,
    resetClearedReading: true, openSignalPreservedD8: true, openGroundPreservedD8: true };
}

function verifyVoltageDivider(project: typeof starterProjects.voltageDivider, artifact: FirmwareArtifact) {
  const adjustment = { pin: "A0", upperOhms: 10_000, lowerOhms: 20_000, delayMs: 250 };
  const expectedAtUs = adjustment.delayMs * 1_000;
  const quick = new DeterministicSimulationRuntime({ project, definitions: catalog.components }, "main-thread");
  const queuedQuick = quick.setDividerResistance(adjustment).quickDividers?.["divider-junction"];
  requireCheck(queuedQuick?.junctionVolts === 2.5 && queuedQuick.queued?.atUs === expectedAtUs,
    "voltage-divider: Quick Preview did not queue the adjustment at the expected time.");
  quick.run();
  const before = quick.advance(expectedAtUs - 1);
  requireCheck(before.quickDividers?.["divider-junction"]?.junctionVolts === 2.5 &&
    before.serial.at(-1)?.text === "Divider: 512",
    "voltage-divider: Quick Preview changed the input before its scheduled time.");
  const applied = quick.advance(1).quickDividers?.["divider-junction"];
  requireCheck(applied && Math.abs(applied.junctionVolts - 10 / 3) < 0.001 && !applied.queued,
    "voltage-divider: Quick Preview did not apply the change at the scheduled time.");
  requireCheck(quick.advance(100_000).serial.at(-1)?.text === "Divider: 682",
    "voltage-divider: Quick Preview did not sample the adjusted divider.");
  quick.setDividerResistance(adjustment);
  const quickReset = quick.reset();
  const quickResetDivider = quickReset.quickDividers?.["divider-junction"];
  requireCheck(quickResetDivider?.junctionVolts === 2.5 && !quickResetDivider.queued && !quickReset.serial.length,
    "voltage-divider: Quick Preview Reset did not restore the saved divider and clear the history.");

  quick.step();
  const waiting = quick.step();
  quick.setDividerResistance({ ...adjustment, delayMs: 50 });
  const finished = quick.finishWait();
  const finishedDivider = finished.quickDividers?.["divider-junction"];
  requireCheck(finished.virtualTimeUs === waiting.virtualTimeUs + waiting.delayRemainingMs * 1_000 &&
    finished.delayRemainingMs === 0 && finished.lifecycle === "paused" &&
    finishedDivider && Math.abs(finishedDivider.junctionVolts - 10 / 3) < 0.001 && !finishedDivider.queued,
    "voltage-divider: Finish wait did not apply the queued divider change and stop at the wait boundary.");
  requireCheck(!finished.serial.some(event => event.text === "Divider: 682") &&
    quick.step().serial.at(-1)?.text === "Divider: 682",
    "voltage-divider: Finish wait must leave the next ADC sample for Step.");

  const compiled = compiledCircuitRuntime(project, artifact);
  const queuedCompiled = compiled.setDividerResistance(adjustment).voltageDividers?.[0];
  requireCheck(queuedCompiled?.junctionVolts === 2.5 && queuedCompiled.queued?.atUs === expectedAtUs,
    "voltage-divider: compiled firmware did not queue the same voltage change.");
  compiled.runToAdc({ pin: "A0", value: 682 });
  compiled.advanceMicroseconds(100_000);
  const beforeCompiled = compiled.advanceMicroseconds(100_000);
  requireCheck(beforeCompiled.running && beforeCompiled.serialEvents.at(-1)?.text === "Divider: 512",
    "voltage-divider: compiled firmware did not sample the initial divider before the change.");
  let hit = compiled.advanceMicroseconds(100_000);
  if (hit.running) hit = compiled.advanceMicroseconds(100_000);
  const hitDivider = hit.voltageDividers?.[0];
  requireCheck(hit.adcRun?.status === "matched" && hit.adcRun.atUs >= expectedAtUs &&
    hit.adcRun.atUs < expectedAtUs + 110_000 && hitDivider && Math.abs(hitDivider.junctionVolts - 10 / 3) < 0.001,
    "voltage-divider: the compiled ADC breakpoint did not stop on the first adjusted sample.");
  const serial = advanceUntil(compiled, snapshot => snapshot.serialEvents.some(event => event.text === "Divider: 682"));
  requireCheck(serial.serialEvents.some(event => event.text === "Divider: 682"),
    "voltage-divider: compiled firmware did not print the adjusted sample after resuming.");
  compiled.setDividerResistance(adjustment);
  const compiledReset = compiled.reset();
  const compiledResetDivider = compiledReset.voltageDividers?.[0];
  requireCheck(compiledResetDivider?.junctionVolts === 2.5 && !compiledResetDivider.queued && !compiledReset.serialEvents.length,
    "voltage-divider: compiled Reset did not restore the saved divider and clear the history.");

  const openReturn = deleteCircuitWire(project, "divider-return-wire");
  const openSourceHash = createHash("sha256").update(generateSketch(openReturn, catalog).code).digest("hex");
  requireCheck(openSourceHash === artifact.manifest.sourceHash,
    "voltage-divider: disconnecting the return wire unexpectedly changed the sketch.");
  const openQuick = new DeterministicSimulationRuntime({ project: openReturn, definitions: catalog.components }, "main-thread");
  const openCompiled = compiledCircuitRuntime(openReturn, artifact);
  requireCheck(!openQuick.getSnapshot().quickDividers?.["divider-junction"] && !openCompiled.snapshot().voltageDividers?.length,
    "voltage-divider: the open return wire still produced a modeled divider voltage.");

  return { initialAdc: 512, adjustedAdc: 682, changeAtUs: expectedAtUs, compiledBreakpointUs: hit.adcRun.atUs,
    finishWaitAppliedChangeBeforeAdcStep: true, resetRestoredBoth: true,
    openGroundRemovedModel: true, openGroundPreservedSketch: true };
}

const { targets } = await compiler.describeCapabilities();
const target = targets.find((candidate) => candidate.fqbn === fqbn);
requireCheck(target, "The local compiler did not report an Arduino Uno target.");

for (const [id, project] of fixtures) {
  const source = generateSketch(project, catalog);
  const requirements = normalizeLibraryRequirements(source.libraries);
  const libraries = exactCompilerLibraries(requirements);
  requireCheck(libraries.length === requirements.length, `${id}: At least one compiler library is not pinned.`);
  const request = await createCompileRequest({
    requestId: `golden-${id}`,
    source: source.code,
    fqbn,
    libraries,
    toolchainProfile: target.toolchainProfile,
  });
  const artifact = await compiler.compile({ ...request, libraries });
  validateFirmwareArtifact(request, artifact);
  const { intelHex } = artifact;
  const smoke: Record<string, string | number | boolean> = {};
  if (id === "blink") {
    Object.assign(smoke, verifyBlinkTiming(new UnoFirmwareRuntime(intelHex), "D13", 1_000_000));
  } else if (id === "external-led") {
    Object.assign(smoke, verifyBlinkTiming(new UnoFirmwareRuntime(intelHex), "D8", 500_000));
  } else if (id === "button-led") {
    Object.assign(smoke, verifyButtonLed(project, artifact));
  } else if (id === "servo-knob") {
    Object.assign(smoke, verifyServoKnob(project, artifact));
  } else if (id === "hc-sr04") {
    const sensorId = project.components.find((component) => component.componentId === "ultrasonic-hcsr04")?.id;
    requireCheck(sensorId, "hc-sr04: ultrasonic sensor is missing from the golden project.");
    const circuitRuntime = compiledCircuitRuntime(project, artifact);
    circuitRuntime.setUltrasonicDistance(sensorId, 20);
    const near = advanceUntil(
      circuitRuntime,
      (candidate) => candidate.serialEvents.some((event) => event.text.startsWith("distance_cm:")),
      6
    );
    const nearLine = near.serialEvents.find((event) => event.text.startsWith("distance_cm:"))?.text ?? "";
    const nearValue = Number(nearLine.split(":").at(-1)?.trim());
    circuitRuntime.setUltrasonicEcho(sensorId, false);
    const withoutEcho = advanceUntil(
      circuitRuntime,
      (candidate) => candidate.serialEvents.slice(near.serialEvents.length).some((event) => event.text === "distance_cm: no echo"),
      8,
    );
    smoke.noEcho = withoutEcho.serialEvents.slice(near.serialEvents.length).some((event) => event.text === "distance_cm: no echo");
    requireCheck(smoke.noEcho, "hc-sr04: compiled sketch did not report an echo timeout.");
    circuitRuntime.setUltrasonicDistance(sensorId, 200);
    circuitRuntime.setUltrasonicEcho(sensorId, true);
    const priorSerialCount = withoutEcho.serialEvents.length;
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
      reset.componentState[sensorId]?.targetDistanceCm === 42 && reset.componentState[sensorId]?.echoEnabled === true,
      "hc-sr04: reset did not restore the default target and echo."
    );
  } else if (id === "weather-lcd") {
    const dhtId = project.components.find((component) => component.componentId === "dht22")?.id;
    const lcdId = project.components.find((component) => component.componentId === "lcd-1602-i2c")?.id;
    requireCheck(dhtId && lcdId, "weather-lcd: DHT22 or LCD component is missing from the golden project.");
    const circuitRuntime = compiledCircuitRuntime(project, artifact);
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
    const circuitRuntime = compiledCircuitRuntime(project, artifact);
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
    verifyOpenSignal(project, artifact, "neopixel-data-wire", "D5", { id: stripId, absentFields: ["neopixel", "neopixelPixels"] });
    smoke.openDinPreservedD5 = true;
  } else if (id === "tone-timing") {
    Object.assign(smoke, verifyToneTiming(project, artifact));
  } else if (id === "voltage-divider") {
    Object.assign(smoke, verifyVoltageDivider(project, artifact));
  }
  results.push({
    id,
    sourceHash: request.sourceHash,
    firmwareHash: createHash("sha256").update(intelHex).digest("hex"),
    manifest: artifact.manifest,
    hexRecords: intelHex.split("\n").filter(Boolean).length,
    bytes: Buffer.byteLength(intelHex, "utf8"),
    smoke
  });
}

console.log(JSON.stringify({ fqbn, fixtures: results }, null, 2));
