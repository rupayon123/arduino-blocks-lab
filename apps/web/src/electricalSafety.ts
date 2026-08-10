import type {
  BoardDefinition,
  CircuitEndpoint,
  CircuitNet,
  ComponentDefinition,
  ComponentInstance,
  ProjectDocument
} from "@abl/block-schema";

export type ElectricalSafetyFinding = {
  id: string;
  severity: "error" | "warning" | "tip";
  title: string;
  message: string;
  repair: string;
  componentIds?: string[];
  netIds?: string[];
  wireIds?: string[];
  fidelity: "teaching-rule";
};

type ResistorRoute = {
  component: ComponentInstance;
  a?: CircuitNet;
  b?: CircuitNet;
  resistance: number;
};

function normalizedPin(pin: string) {
  const upper = pin.trim().toUpperCase();
  const digital = /^D(\d+)$/u.exec(upper);
  return digital?.[1] ?? upper;
}

function isGroundPin(pin: string) {
  return ["GND", "GROUND"].includes(normalizedPin(pin));
}

function isPowerPin(pin: string) {
  return ["5V", "VCC", "3V3", "3.3V", "VIN"].includes(normalizedPin(pin));
}

function boardEndpoints(net: CircuitNet | undefined) {
  return (net?.endpoints ?? []).filter(
    (endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> => endpoint.kind === "board-pin"
  );
}

function hasGround(net: CircuitNet | undefined) {
  return boardEndpoints(net).some((endpoint) => isGroundPin(endpoint.pin));
}

function hasPower(net: CircuitNet | undefined) {
  return boardEndpoints(net).some((endpoint) => isPowerPin(endpoint.pin));
}

function hasDrivenBoardPin(net: CircuitNet | undefined) {
  return boardEndpoints(net).some((endpoint) => !isGroundPin(endpoint.pin) && !isPowerPin(endpoint.pin));
}

function componentNet(nets: CircuitNet[], componentId: string, pin: string) {
  return nets.find((net) =>
    net.endpoints.some(
      (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === componentId && endpoint.pin === pin
    )
  );
}

function componentNumber(component: ComponentInstance, key: string, fallback: number) {
  const raw = component.values?.[key] ?? component.configuration?.[key] ?? component.pins[key];
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function finding(
  value: Omit<ElectricalSafetyFinding, "fidelity" | "message"> & { message: string }
): ElectricalSafetyFinding {
  return {
    ...value,
    message: `${value.message} Repair: ${value.repair}`,
    fidelity: "teaching-rule"
  };
}

function resistorRoutes(project: ProjectDocument): ResistorRoute[] {
  const nets = project.nets ?? [];
  return project.components
    .filter((component) => component.componentId === "resistor")
    .map((component) => ({
      component,
      a: componentNet(nets, component.id, "a") ?? componentNet(nets, component.id, "1"),
      b: componentNet(nets, component.id, "b") ?? componentNet(nets, component.id, "2"),
      resistance: componentNumber(component, "resistance", componentNumber(component, "resistanceOhms", 220))
    }));
}

function resistorConnects(
  route: ResistorRoute,
  start: CircuitNet | undefined,
  target: (net: CircuitNet | undefined) => boolean
) {
  return (route.a?.id === start?.id && target(route.b)) || (route.b?.id === start?.id && target(route.a));
}

function relevantWireIds(...nets: Array<CircuitNet | undefined>) {
  return nets.flatMap((net) => net?.wires.map((wire) => wire.id) ?? []);
}

function checkGlobalNets(project: ProjectDocument, findings: ElectricalSafetyFinding[]) {
  const railOwners = new Map<string, string>();
  for (const net of project.nets ?? []) {
    const boards = boardEndpoints(net);
    const ground = boards.some((endpoint) => isGroundPin(endpoint.pin));
    const power = boards.some((endpoint) => isPowerPin(endpoint.pin));
    const signals = boards.filter((endpoint) => !isGroundPin(endpoint.pin) && !isPowerPin(endpoint.pin));

    if (ground && (power || signals.length > 0)) {
      findings.push(finding({
        id: `direct-short:${net.id}`,
        severity: "error",
        title: "Direct short",
        message: `${net.label ?? "This net"} joins ground directly to ${power ? "a power pin" : signals.map((endpoint) => endpoint.pin).join(", ")}.`,
        repair: "Delete the direct wire, then place the intended component between the two nets.",
        netIds: [net.id],
        wireIds: relevantWireIds(net)
      }));
    }

    if (signals.length > 1) {
      findings.push(finding({
        id: `output-contention:${net.id}`,
        severity: "error",
        title: "Board pins shorted together",
        message: `${signals.map((endpoint) => endpoint.pin).join(" and ")} share one net, so two outputs could fight each other.`,
        repair: "Disconnect one board pin and give each output its own signal net.",
        netIds: [net.id],
        wireIds: relevantWireIds(net)
      }));
    }

    for (const endpoint of net.endpoints) {
      if (endpoint.kind === "loose-end") {
        findings.push(finding({
          id: `loose-end:${endpoint.id}`,
          severity: "warning",
          title: "Loose wire end",
          message: `${endpoint.label ?? "A wire"} stops before reaching a terminal.`,
          repair: "Reconnect the loose end to the intended pin or delete the unfinished wire.",
          netIds: [net.id],
          wireIds: relevantWireIds(net)
        }));
      }
      if (endpoint.kind === "breadboard-rail") {
        const key = `${endpoint.breadboardId}:${endpoint.rail}:${endpoint.segment ?? "all"}`;
        const existing = railOwners.get(key);
        if (existing && existing !== net.id) {
          findings.push(finding({
            id: `split-rail:${key}`,
            severity: "error",
            title: "Breadboard rail is split across nets",
            message: `The ${endpoint.rail} rail appears in more than one electrical net.`,
            repair: "Reconnect the rail as one net, or choose a different rail segment if the board is physically split.",
            netIds: [existing, net.id]
          }));
        } else {
          railOwners.set(key, net.id);
        }
      }
    }
  }
}

function checkLeds(project: ProjectDocument, findings: ElectricalSafetyFinding[]) {
  const nets = project.nets ?? [];
  const resistors = resistorRoutes(project);
  for (const led of project.components.filter((component) => component.componentId === "led")) {
    const builtIn = led.label.toLowerCase().includes("built-in") && normalizedPin(String(led.pins.signal ?? "")) === "13";
    if (builtIn) continue;
    const anode = componentNet(nets, led.id, "signal") ?? componentNet(nets, led.id, "anode");
    const cathode = componentNet(nets, led.id, "ground") ?? componentNet(nets, led.id, "cathode");
    const highSideResistor = resistors.find((route) => resistorConnects(route, anode, (net) => hasPower(net) || hasDrivenBoardPin(net)));
    const lowSideResistor = resistors.find((route) => resistorConnects(route, cathode, hasGround));
    const seriesResistor = highSideResistor ?? lowSideResistor;
    const anodeGrounded = hasGround(anode) || resistors.some((route) => resistorConnects(route, anode, hasGround));
    const cathodeDriven = hasPower(cathode) || hasDrivenBoardPin(cathode) || resistors.some((route) => resistorConnects(route, cathode, (net) => hasPower(net) || hasDrivenBoardPin(net)));
    const groundPath = hasGround(cathode) || Boolean(lowSideResistor);
    const drivePath = hasPower(anode) || hasDrivenBoardPin(anode) || Boolean(highSideResistor);

    if (anodeGrounded && cathodeDriven) {
      findings.push(finding({
        id: `reversed-led:${led.id}`,
        severity: "error",
        title: "LED polarity is reversed",
        message: `${led.label} has its anode toward ground and cathode toward the signal.`,
        repair: "Swap the two LED connections so the anode faces the signal and the cathode faces GND.",
        componentIds: [led.id],
        netIds: [anode?.id, cathode?.id].filter((id): id is string => Boolean(id)),
        wireIds: relevantWireIds(anode, cathode)
      }));
    }
    if (!seriesResistor) {
      findings.push(finding({
        id: `missing-led-resistor:${led.id}`,
        severity: "error",
        title: "LED needs a series resistor",
        message: `${led.label} does not have a resistor in its signal-to-ground path.`,
        repair: "Place a 220 to 1000 ohm resistor in series on either side of the LED.",
        componentIds: [led.id],
        netIds: [anode?.id, cathode?.id].filter((id): id is string => Boolean(id)),
        wireIds: relevantWireIds(anode, cathode)
      }));
    } else if (seriesResistor.resistance < 220 || seriesResistor.resistance > 1000) {
      findings.push(finding({
        id: `led-resistor-range:${seriesResistor.component.id}`,
        severity: seriesResistor.resistance < 220 ? "error" : "warning",
        title: "Review LED resistor value",
        message: `${seriesResistor.component.label} is ${seriesResistor.resistance} ohms; this lesson supports 220 to 1000 ohms.`,
        repair: "Set the resistor value between 220 and 1000 ohms.",
        componentIds: [led.id, seriesResistor.component.id],
        netIds: [seriesResistor.a?.id, seriesResistor.b?.id].filter((id): id is string => Boolean(id))
      }));
    }
    if (!groundPath) {
      findings.push(finding({
        id: `missing-led-ground:${led.id}`,
        severity: "error",
        title: "LED ground is missing",
        message: `${led.label} has no complete path from its cathode to board ground.`,
        repair: "Connect the LED cathode-side net to a GND pin.",
        componentIds: [led.id],
        netIds: cathode ? [cathode.id] : []
      }));
    }
    if (!drivePath) {
      findings.push(finding({
        id: `missing-led-drive:${led.id}`,
        severity: "warning",
        title: "LED signal path is open",
        message: `${led.label} does not reach a board signal or power source.`,
        repair: "Connect the anode-side series path to the intended digital output pin.",
        componentIds: [led.id],
        netIds: anode ? [anode.id] : []
      }));
    }
  }
}

function checkButton(project: ProjectDocument, button: ComponentInstance, findings: ElectricalSafetyFinding[]) {
  const nets = project.nets ?? [];
  const signal = componentNet(nets, button.id, "signal");
  const ground = componentNet(nets, button.id, "ground");
  if (!signal || !hasDrivenBoardPin(signal)) {
    findings.push(finding({
      id: `floating-button:${button.id}`,
      severity: "error",
      title: "Button input is floating",
      message: `${button.label} is not connected to its digital input pin.`,
      repair: "Connect the button signal terminal to the selected digital pin and keep INPUT_PULLUP enabled.",
      componentIds: [button.id],
      netIds: signal ? [signal.id] : []
    }));
  }
  if (!ground || !hasGround(ground)) {
    findings.push(finding({
      id: `button-ground:${button.id}`,
      severity: "error",
      title: "Button ground is missing",
      message: `${button.label} must close to ground for active-low INPUT_PULLUP behavior.`,
      repair: "Connect the opposite button terminal to GND.",
      componentIds: [button.id],
      netIds: ground ? [ground.id] : []
    }));
  }
  if (hasPower(signal) || hasPower(ground)) {
    findings.push(finding({
      id: `button-to-power:${button.id}`,
      severity: "error",
      title: "Button is wired to power",
      message: `${button.label} is configured for INPUT_PULLUP but reaches a power net.`,
      repair: "Move the button's return wire from 5V to GND.",
      componentIds: [button.id],
      netIds: [signal?.id, ground?.id].filter((id): id is string => Boolean(id))
    }));
  }
}

function checkPotentiometer(project: ProjectDocument, pot: ComponentInstance, findings: ElectricalSafetyFinding[]) {
  const nets = project.nets ?? [];
  const signal = componentNet(nets, pot.id, "signal");
  const power = componentNet(nets, pot.id, "power");
  const ground = componentNet(nets, pot.id, "ground");
  if (!signal || !boardEndpoints(signal).some((endpoint) => normalizedPin(endpoint.pin).startsWith("A"))) {
    findings.push(finding({
      id: `pot-wiper:${pot.id}`,
      severity: "error",
      title: "Potentiometer wiper is disconnected",
      message: `${pot.label} does not reach an analog input.`,
      repair: "Connect the middle wiper terminal to A0 or the selected analog pin.",
      componentIds: [pot.id],
      netIds: signal ? [signal.id] : []
    }));
  }
  if (!power || !hasPower(power) || !ground || !hasGround(ground)) {
    findings.push(finding({
      id: `pot-power:${pot.id}`,
      severity: "error",
      title: "Potentiometer power path is incomplete",
      message: `${pot.label} needs one outer terminal on 5V and the other on GND.`,
      repair: "Connect one outer terminal to 5V and the other outer terminal to GND.",
      componentIds: [pot.id],
      netIds: [power?.id, ground?.id].filter((id): id is string => Boolean(id))
    }));
  } else if (hasGround(power) || hasPower(ground)) {
    findings.push(finding({
      id: `pot-reversed-power:${pot.id}`,
      severity: "warning",
      title: "Potentiometer power and ground are reversed",
      message: `${pot.label} will move in the opposite direction because its outer terminals are swapped.`,
      repair: "Swap the potentiometer's 5V and GND outer-terminal wires.",
      componentIds: [pot.id],
      netIds: [power.id, ground.id]
    }));
  }
}

function checkServo(project: ProjectDocument, servo: ComponentInstance, findings: ElectricalSafetyFinding[]) {
  const nets = project.nets ?? [];
  const signal = componentNet(nets, servo.id, "signal");
  const power = componentNet(nets, servo.id, "power");
  const ground = componentNet(nets, servo.id, "ground");
  if (!signal || !hasDrivenBoardPin(signal)) {
    findings.push(finding({
      id: `servo-signal:${servo.id}`,
      severity: "error",
      title: "Servo signal is disconnected",
      message: `${servo.label} does not reach its selected control pin.`,
      repair: "Connect the servo signal wire to D9 or the selected supported pin.",
      componentIds: [servo.id],
      netIds: signal ? [signal.id] : []
    }));
  }
  if (!power || !hasPower(power) || !ground || !hasGround(ground)) {
    findings.push(finding({
      id: `servo-power:${servo.id}`,
      severity: "error",
      title: "Servo power or shared ground is missing",
      message: `${servo.label} needs power and a ground shared with the Arduino.`,
      repair: "Connect servo power to the supported supply and servo ground to the Arduino GND net.",
      componentIds: [servo.id],
      netIds: [power?.id, ground?.id].filter((id): id is string => Boolean(id))
    }));
  }
  const current = componentNumber(servo, "currentMilliAmps", 0);
  if (current > 500 || servo.configuration?.highCurrent === true) {
    findings.push(finding({
      id: `servo-current:${servo.id}`,
      severity: "warning",
      title: "High-current servo needs external power",
      message: `${servo.label} is marked as a high-current load, which this browser model does not electrically simulate.`,
      repair: "Use a suitable external supply and connect its ground to Arduino GND before physical testing.",
      componentIds: [servo.id]
    }));
  }
}

function checkUltrasonic(
  project: ProjectDocument,
  sensor: ComponentInstance,
  board: BoardDefinition | undefined,
  findings: ElectricalSafetyFinding[]
) {
  const nets = project.nets ?? [];
  const trigger = componentNet(nets, sensor.id, "trigger");
  const echo = componentNet(nets, sensor.id, "echo");
  const power = componentNet(nets, sensor.id, "power");
  const ground = componentNet(nets, sensor.id, "ground");
  const triggerPins = boardEndpoints(trigger).map((endpoint) => normalizedPin(endpoint.pin));
  const echoPins = boardEndpoints(echo).map((endpoint) => normalizedPin(endpoint.pin));
  const expectedTrigger = normalizedPin(String(sensor.pins.trigger ?? ""));
  const expectedEcho = normalizedPin(String(sensor.pins.echo ?? ""));

  if (trigger?.id === echo?.id || (triggerPins.length > 0 && triggerPins.some((pin) => echoPins.includes(pin)))) {
    findings.push(finding({
      id: `ultrasonic-short:${sensor.id}`,
      severity: "error",
      title: "HC-SR04 Trig and Echo are shorted",
      message: `${sensor.label} uses the same net for Trig and Echo.`,
      repair: "Disconnect the shared wire, then connect Trig and Echo to separate digital pins.",
      componentIds: [sensor.id],
      netIds: [trigger?.id, echo?.id].filter((id): id is string => Boolean(id))
    }));
  } else if (triggerPins.includes(expectedEcho) && echoPins.includes(expectedTrigger)) {
    findings.push(finding({
      id: `ultrasonic-swapped:${sensor.id}`,
      severity: "error",
      title: "HC-SR04 Trig and Echo are swapped",
      message: `${sensor.label} Trig reaches ${expectedEcho} while Echo reaches ${expectedTrigger}.`,
      repair: `Move Trig to ${expectedTrigger} and Echo to ${expectedEcho}.`,
      componentIds: [sensor.id],
      netIds: [trigger?.id, echo?.id].filter((id): id is string => Boolean(id))
    }));
  } else if (!triggerPins.includes(expectedTrigger) || !echoPins.includes(expectedEcho)) {
    findings.push(finding({
      id: `ultrasonic-signal:${sensor.id}`,
      severity: "error",
      title: "HC-SR04 signal wiring is incomplete",
      message: `${sensor.label} must use separate Trig ${expectedTrigger} and Echo ${expectedEcho} connections.`,
      repair: `Connect Trig to ${expectedTrigger} and Echo to ${expectedEcho}.`,
      componentIds: [sensor.id],
      netIds: [trigger?.id, echo?.id].filter((id): id is string => Boolean(id))
    }));
  }
  if (!power || !hasPower(power) || !ground || !hasGround(ground)) {
    findings.push(finding({
      id: `ultrasonic-power:${sensor.id}`,
      severity: "error",
      title: "HC-SR04 power or ground is missing",
      message: `${sensor.label} needs VCC on 5V and GND on the shared ground net.`,
      repair: "Connect VCC to 5V and GND to Arduino GND.",
      componentIds: [sensor.id],
      netIds: [power?.id, ground?.id].filter((id): id is string => Boolean(id))
    }));
  }
  if (board && board.id !== "arduino-uno") {
    findings.push(finding({
      id: `ultrasonic-voltage:${sensor.id}:${board.id}`,
      severity: "warning",
      title: "Verify HC-SR04 voltage levels",
      message: `This lesson's HC-SR04 behavior is validated for a 5V Uno, not every ${board.name} voltage assumption.`,
      repair: "Check the selected board's input-voltage limit and add level shifting if its Echo input is not 5V tolerant.",
      componentIds: [sensor.id]
    }));
  }
}

export function collectElectricalSafetyFindings(
  project: ProjectDocument,
  board: BoardDefinition | undefined,
  definitions: ComponentDefinition[]
): ElectricalSafetyFinding[] {
  const findings: ElectricalSafetyFinding[] = [];
  checkGlobalNets(project, findings);
  checkLeds(project, findings);

  for (const component of project.components) {
    if (component.componentId === "button") checkButton(project, component, findings);
    if (component.componentId === "potentiometer") checkPotentiometer(project, component, findings);
    if (component.componentId === "servo") checkServo(project, component, findings);
    if (component.componentId === "ultrasonic-hcsr04") checkUltrasonic(project, component, board, findings);
  }

  const knownDefinitions = new Set(definitions.map((definition) => definition.id));
  for (const component of project.components) {
    if (!knownDefinitions.has(component.componentId)) continue;
    const definition = definitions.find((candidate) => candidate.id === component.componentId);
    if (definition?.capabilities?.simulation.state === "partial" && definition.capabilities.simulation.reason) {
      findings.push(finding({
        id: `approximation:${component.id}`,
        severity: "tip",
        title: `${component.label} uses an educational approximation`,
        message: definition.capabilities.simulation.reason,
        repair: "Use the physical build notes when real-world current, voltage, or timing precision matters.",
        componentIds: [component.id]
      }));
    }
  }

  return findings;
}
