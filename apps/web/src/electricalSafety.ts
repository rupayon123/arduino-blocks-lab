import type {
  BoardDefinition,
  CircuitEndpoint,
  CircuitNet,
  ComponentDefinition,
  ComponentInstance,
  PinValue,
  ProjectDocument
} from "@abl/block-schema";
import { componentProgramPin } from "@abl/block-schema";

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

type BoardPowerPin = {
  role: "regulated-output" | "raw-input" | "generic-supply";
  nominalVoltage?: number;
};

function normalizedPin(pin: string) {
  const upper = pin.trim().toUpperCase();
  const digital = /^D(\d+)$/u.exec(upper);
  return digital?.[1] ?? upper;
}

function isBuiltInLed(component: ComponentInstance) {
  return component.componentId === "led" &&
    normalizedPin(String(component.pins.signal ?? "")) === "13" &&
    (component.values?.builtIn === true || component.label.toLowerCase().includes("built-in"));
}

function isGroundPin(pin: string) {
  return ["GND", "GROUND"].includes(normalizedPin(pin));
}

function boardPowerPin(pin: string): BoardPowerPin | undefined {
  switch (normalizedPin(pin)) {
    case "5V":
      return { role: "regulated-output", nominalVoltage: 5 };
    case "3V3":
    case "3.3V":
      return { role: "regulated-output", nominalVoltage: 3.3 };
    case "VIN":
      return { role: "raw-input" };
    case "VCC":
      return { role: "generic-supply" };
    default:
      return undefined;
  }
}

function isPowerPin(pin: string) {
  return boardPowerPin(pin) !== undefined;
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

function hasRegulatedVoltage(net: CircuitNet | undefined, nominalVoltage: number) {
  return boardEndpoints(net).some((endpoint) => boardPowerPin(endpoint.pin)?.nominalVoltage === nominalVoltage);
}

function hasRegulatedPower(net: CircuitNet | undefined) {
  return boardEndpoints(net).some((endpoint) => boardPowerPin(endpoint.pin)?.role === "regulated-output");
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

function resistorRoutes(project: Pick<ProjectDocument, "components" | "nets">): ResistorRoute[] {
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

export function unoAnalogPin(pin: string) {
  const normalized = normalizedPin(pin);
  if (/^A[0-5]$/u.test(normalized)) return normalized;
  return /^1[4-9]$/u.test(normalized) ? `A${Number(normalized) - 14}` : undefined;
}

export function unoAnalogReadPin(pin: PinValue | undefined) {
  if (typeof pin !== "string" && typeof pin !== "number") return undefined;
  const token = String(pin).trim();
  return unoAnalogPin(token) ?? (/^[0-5]$/u.test(token) ? `A${token}` : undefined);
}

export function idealUnoAdcCounts(volts: number) {
  return Math.min(1023, Math.floor(volts / 5 * 1024));
}

function unoAnalogConnectionCounts(nets: CircuitNet[]) {
  const counts = new Map<string, number>();
  for (const net of nets) {
    for (const endpoint of boardEndpoints(net)) {
      const pin = endpoint.boardId === "arduino-uno" ? unoAnalogPin(endpoint.pin) : undefined;
      if (pin) counts.set(pin, (counts.get(pin) ?? 0) + 1);
    }
  }
  return counts;
}

export function idealUnoAnalogSupplyNets(project: Partial<Pick<ProjectDocument, "boardId" | "nets">>) {
  const inputs = new Map<string, { pin: string; voltage: number }>();
  if (project.boardId !== "arduino-uno") return inputs;
  const nets = project.nets ?? [];
  const counts = unoAnalogConnectionCounts(nets);
  for (const net of nets) {
    if (net.endpoints.some((endpoint) => endpoint.kind === "component-pin")) continue;
    const boards = boardEndpoints(net);
    if (boards.length !== 2 || boards.some((endpoint) => endpoint.boardId !== "arduino-uno")) continue;
    const source = boards.find((endpoint) => boardPowerPin(endpoint.pin)?.nominalVoltage !== undefined);
    const input = boards.find((endpoint) => endpoint !== source);
    const voltage = source && boardPowerPin(source.pin)?.nominalVoltage;
    const pin = input && unoAnalogPin(input.pin);
    if (voltage !== undefined && pin && counts.get(pin) === 1) inputs.set(net.id, { pin, voltage });
  }
  return inputs;
}

export function idealUnoAnalogSupplyInputs(project: Partial<Pick<ProjectDocument, "boardId" | "nets">>) {
  return new Map([...idealUnoAnalogSupplyNets(project).values()].map(({ pin, voltage }) => [pin, voltage]));
}

export function idealUnoRailVoltage(net: CircuitNet) {
  const [rail, ...otherPins] = boardEndpoints(net);
  if (!rail || rail.boardId !== "arduino-uno" || otherPins.length) return undefined;
  return isGroundPin(rail.pin) ? 0 : boardPowerPin(rail.pin)?.nominalVoltage;
}

export type UnoVoltageDivider = {
  pin: string;
  supplyVolts: number;
  upperOhms: number;
  lowerOhms: number;
};

export type DividerResistance = Pick<UnoVoltageDivider, "pin" | "upperOhms" | "lowerOhms">;
export type DividerAdjustment = DividerResistance & { delayMs?: number };
export type DividerReading = UnoVoltageDivider & {
  junctionVolts: number;
  queued?: Omit<DividerResistance, "pin"> & { atUs: number };
};

export function dividerJunctionVoltage({ supplyVolts, upperOhms, lowerOhms }: UnoVoltageDivider): number {
  return supplyVolts / (1 + upperOhms / lowerOhms);
}

/** Ideal, unloaded dividers consisting of two positive resistors and fixed Uno rails. */
export function idealUnoVoltageDividers(project: ProjectDocument): UnoVoltageDivider[] {
  return [...idealUnoVoltageDividerNets(project).values()];
}

export function idealUnoVoltageDividerNets(project: Pick<ProjectDocument, "components" | "nets"> &
  Partial<Pick<ProjectDocument, "boardId">>): Map<string, UnoVoltageDivider> {
  const inputs = new Map<string, UnoVoltageDivider>();
  if (project.boardId !== "arduino-uno") return inputs;
  const routes = resistorRoutes(project);
  const nets = project.nets ?? [];
  const analogPinCounts = unoAnalogConnectionCounts(nets);

  for (const net of nets) {
    const [endpoint, ...otherPins] = boardEndpoints(net);
    const pin = endpoint?.boardId === project.boardId ? unoAnalogPin(endpoint.pin) : undefined;
    if (!pin || otherPins.length || analogPinCounts.get(pin) !== 1) continue;
    const connected = net.endpoints.filter((candidate) => candidate.kind === "component-pin");
    if (connected.length !== 2 || connected[0]?.componentId === connected[1]?.componentId) continue;
    if (connected.some((lead) => !["a", "1", "b", "2"].includes(lead.pin))) continue;

    const legs = routes.flatMap((route) => {
      const rail = route.a === net ? route.b : route.b === net ? route.a : undefined;
      if (!rail || rail === net || route.resistance <= 0) return [];
      const voltage = idealUnoRailVoltage(rail);
      return voltage === undefined ? [] : [{ voltage, resistance: route.resistance }];
    });
    const high = legs.find((leg) => leg.voltage > 0);
    const ground = legs.find((leg) => leg.voltage === 0);
    if (legs.length !== 2 || !high || !ground) continue;
    inputs.set(net.id, { pin, supplyVolts: high.voltage, upperOhms: high.resistance, lowerOhms: ground.resistance });
  }
  return inputs;
}

function resistorConnects(
  route: ResistorRoute,
  start: CircuitNet | undefined,
  target: (net: CircuitNet | undefined) => boolean
) {
  if (!start) return false;
  return (route.a?.id === start.id && target(route.b)) || (route.b?.id === start.id && target(route.a));
}

function relevantWireIds(...nets: Array<CircuitNet | undefined>) {
  return nets.flatMap((net) => net?.wires.map((wire) => wire.id) ?? []);
}

function outputPinKey(boardId: string, pin: string) {
  return (boardId === "arduino-uno" ? unoAnalogPin(pin) : undefined) ?? normalizedPin(pin);
}

function configuredOutputPins(project: ProjectDocument, definitions: ComponentDefinition[]) {
  const pins = new Set<string>();
  for (const component of project.components) {
    const definition = definitions.find((candidate) => candidate.id === component.componentId);
    for (const [terminal, direction] of Object.entries(definition?.boardPinDirections ?? {})) {
      const pin = componentProgramPin(component, terminal);
      if (direction === "output" && (typeof pin === "string" || typeof pin === "number")) {
        pins.add(outputPinKey(project.boardId, String(pin)));
      }
    }
  }

  const pending = [...project.program];
  while (pending.length) {
    const step = pending.pop()!;
    switch (step.kind) {
      case "pin-mode":
        if (step.mode === "OUTPUT") pins.add(outputPinKey(project.boardId, String(step.pin)));
        break;
      case "if-pin":
      case "if-pin-else":
        for (const child of step.then) pending.push(child);
        if (step.kind === "if-pin-else") {
          for (const child of step.else ?? []) pending.push(child);
        }
        break;
      case "repeat":
      case "while-pin":
        for (const child of step.body) pending.push(child);
        break;
    }
  }
  return pins;
}

function checkGlobalNets(project: ProjectDocument, definitions: ComponentDefinition[], findings: ElectricalSafetyFinding[]) {
  const railOwners = new Map<string, string>();
  const outputPins = configuredOutputPins(project, definitions);
  for (const net of project.nets ?? []) {
    const boards = boardEndpoints(net);
    const ground = boards.some((endpoint) => isGroundPin(endpoint.pin));
    const powerEndpoints = boards.flatMap((endpoint) => {
      const descriptor = boardPowerPin(endpoint.pin);
      return descriptor ? [{ endpoint, descriptor }] : [];
    });
    const power = powerEndpoints.length > 0;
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

    const powerRailKinds = new Set(
      powerEndpoints.map(({ descriptor }) => `${descriptor.role}:${descriptor.nominalVoltage ?? "unknown"}`)
    );
    if (powerRailKinds.size > 1) {
      const pins = powerEndpoints.map(({ endpoint }) => normalizedPin(endpoint.pin));
      findings.push(finding({
        id: `power-rail-conflict:${net.id}`,
        severity: "error",
        title: "Incompatible power rails connected",
        message: `${pins.join(" and ")} share one net even though they have different voltage or supply roles.`,
        repair: "Delete the direct wire and keep each power rail on its own electrical net.",
        netIds: [net.id],
        wireIds: relevantWireIds(net)
      }));
    }

    const supply = powerEndpoints.find(({ descriptor }) => descriptor.role === "regulated-output");
    if (supply && !ground) {
      const outputs = signals.filter(({ boardId, pin }) =>
        boardId === project.boardId && outputPins.has(outputPinKey(boardId, pin))
      );
      if (outputs.length > 0) {
        findings.push(finding({
          id: `output-to-supply:${net.id}`,
          severity: "error",
          title: "Output connected directly to a supply rail",
          message: `${outputs.map(({ pin }) => pin).join(" and ")} may drive a signal while wired directly to ${supply.endpoint.pin}.`,
          repair: "Remove the direct wire before driving the pin, or keep the pin in INPUT mode if it is only sensing the rail.",
          netIds: [net.id],
          wireIds: relevantWireIds(net)
        }));
      }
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

function ledPaths(project: ProjectDocument) {
  const nets = project.nets ?? [];
  const resistors = resistorRoutes(project);
  return project.components.filter((component) => component.componentId === "led" && !isBuiltInLed(component)).map((led) => {
    const anode = componentNet(nets, led.id, "signal") ?? componentNet(nets, led.id, "anode");
    const cathode = componentNet(nets, led.id, "ground") ?? componentNet(nets, led.id, "cathode");
    const directDrive = hasPower(anode) || hasDrivenBoardPin(anode);
    const directGround = hasGround(cathode);
    const highSideResistor = directDrive ? undefined
      : resistors.find((route) => resistorConnects(route, anode, (net) => hasPower(net) || hasDrivenBoardPin(net)));
    const lowSideResistor = directGround ? undefined
      : resistors.find((route) => resistorConnects(route, cathode, hasGround));
    const seriesResistor = highSideResistor ?? lowSideResistor;
    const anodeGrounded = hasGround(anode) || resistors.some((route) => resistorConnects(route, anode, hasGround));
    const cathodeDriven = hasPower(cathode) || hasDrivenBoardPin(cathode) || resistors.some((route) => resistorConnects(route, cathode, (net) => hasPower(net) || hasDrivenBoardPin(net)));
    const groundPath = directGround || Boolean(lowSideResistor);
    const drivePath = directDrive || Boolean(highSideResistor);

    const driveNet = highSideResistor
      ? highSideResistor.a?.id === anode?.id ? highSideResistor.b : highSideResistor.a
      : anode;
    const groundNet = lowSideResistor
      ? lowSideResistor.a?.id === cathode?.id ? lowSideResistor.b : lowSideResistor.a
      : cathode;
    const junction = highSideResistor && lowSideResistor ? undefined : highSideResistor ? anode : cathode;
    const reversed = anodeGrounded && cathodeDriven;
    return { led, anode, cathode, seriesResistor, groundPath, drivePath, driveNet, groundNet, junction, reversed };
  });
}

function simpleLedCurrentModel(
  boardId: string,
  pin: string,
  resistanceOhms: number,
  drive: CircuitNet | undefined,
  junction: CircuitNet | undefined,
  ground: CircuitNet | undefined
) {
  if (boardId !== "arduino-uno" || !drive || !junction || !ground ||
      new Set([drive, junction, ground]).size !== 3) return undefined;
  const componentPins = (net: CircuitNet) => net.endpoints.filter(endpoint => endpoint.kind === "component-pin").length;
  const returnPins = boardEndpoints(ground);
  if (boardEndpoints(drive).length !== 1 || boardEndpoints(junction).length ||
      returnPins.length !== 1 || returnPins[0]?.boardId !== boardId || !isGroundPin(returnPins[0].pin) ||
      componentPins(drive) !== 1 || componentPins(junction) !== 2 || componentPins(ground) !== 1) return undefined;
  const supplyVolts = boardPowerPin(pin)?.nominalVoltage ??
    (/^(?:D(?:[0-9]|1[0-3])|A[0-5])$/u.test(pin) ? 5 : undefined);
  return supplyVolts === undefined ? undefined : { supplyVolts, resistanceOhms, forwardVolts: 2 };
}

export function externalLedPaths(project: ProjectDocument) {
  if (!project.nets) return [];
  return ledPaths(project).map(({ led, seriesResistor, groundPath, drivePath, driveNet, groundNet, junction, reversed }) => {
    const outputs = new Set(boardEndpoints(driveNet)
      .filter((endpoint) => endpoint.boardId === project.boardId)
      .map((endpoint) => normalizedPin(endpoint.pin)));
    const drive = outputs.size === 1 ? [...outputs][0] : undefined;
    const pin = drive && /^\d+$/u.test(drive) ? `D${drive}` : drive;
    const issue = reversed ? "Swap the LED connections so its cathode faces GND."
      : !groundPath ? "Connect the LED cathode-side path to GND."
      : !drivePath || !pin ? "Connect the LED anode-side path to one Arduino output."
      : !seriesResistor || seriesResistor.resistance < 220 ? "Put a 220 to 1000 ohm resistor in series with the LED and remove any jumper that bypasses it."
      : undefined;
    const currentModel = !issue && pin && seriesResistor
      ? simpleLedCurrentModel(project.boardId, pin, seriesResistor.resistance, driveNet, junction, groundNet)
      : undefined;
    return { led, pin, regulatedSupply: pin ? hasRegulatedPower(driveNet) : false, issue, currentModel };
  });
}

function checkLeds(project: ProjectDocument, findings: ElectricalSafetyFinding[]) {
  for (const { led, anode, cathode, seriesResistor, groundPath, drivePath, reversed } of ledPaths(project)) {
    if (reversed) {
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
        repair: "Place a 220 to 1000 ohm resistor in series on either side of the LED and remove any jumper that bypasses it.",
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

function reachesBoardGround(project: Pick<ProjectDocument, "boardId">, net: CircuitNet | undefined) {
  return boardEndpoints(net).some((endpoint) => endpoint.boardId === project.boardId && isGroundPin(endpoint.pin));
}

export function buttonHasGround(project: ProjectDocument, componentId: string) {
  if (!project.nets) return true;
  return reachesBoardGround(project, componentNet(project.nets, componentId, "ground"));
}

type CircuitPowerTopology = Partial<Pick<ProjectDocument, "boardId" | "nets">>;

function missingFiveVoltSupply(project: CircuitPowerTopology, componentId: string): "GND" | "5V" | undefined {
  const { boardId, nets } = project;
  if (!boardId || !nets) return;
  const power = componentNet(nets, componentId, "power");
  const ground = componentNet(nets, componentId, "ground");
  if (!reachesBoardGround({ boardId }, ground) || hasPower(ground)) {
    return "GND";
  }
  if (hasGround(power) || !boardEndpoints(power).some(
    (endpoint) => endpoint.boardId === boardId && boardPowerPin(endpoint.pin)?.nominalVoltage === 5
  )) {
    return "5V";
  }
}

export function fiveVoltSensorSupplyIssue(project: CircuitPowerTopology, componentId: string) {
  const missing = missingFiveVoltSupply(project, componentId);
  if (missing === "GND") return "Connect the sensor’s ground terminal to Arduino GND.";
  if (missing === "5V") return "Connect the sensor’s 5V terminal to Arduino 5V.";
}

export function ultrasonicWiringIssue(project: CircuitPowerTopology, sensor: ComponentInstance) {
  const supply = fiveVoltSensorSupplyIssue(project, sensor.id);
  if (supply || !project.boardId || !project.nets) return supply;
  const configuredTrigger = normalizedPin(String(componentProgramPin(sensor, "trigger") ?? ""));
  const configuredEcho = normalizedPin(String(componentProgramPin(sensor, "echo") ?? ""));
  const ioPin = /^(?:A)?\d+$/u;
  if (configuredTrigger === configuredEcho && ioPin.test(configuredTrigger)) {
    return "Connect the sensor’s Trigger and Echo terminals to separate Arduino pins.";
  }
  for (const [terminal, configured] of [["trigger", configuredTrigger], ["echo", configuredEcho]] as const) {
    const net = componentNet(project.nets, sensor.id, terminal);
    const endpoints = boardEndpoints(net);
    if (ioPin.test(configured) && endpoints.length === 1 && endpoints[0]?.boardId === project.boardId &&
      normalizedPin(endpoints[0].pin) === configured) continue;
    const label = terminal === "trigger" ? "Trigger" : "Echo";
    const target = ioPin.test(configured) ? `Arduino ${configured.startsWith("A") ? configured : `D${configured}`}`
      : "an Arduino I/O pin";
    return `Connect the sensor’s ${label} terminal to ${target}.`;
  }
}

export function buzzerSignal(project: Pick<ProjectDocument, "boardId" | "nets">, buzzer: ComponentInstance): { pin?: string; issue?: string } {
  const { boardId, nets = [] } = project;
  const ground = boardEndpoints(componentNet(nets, buzzer.id, "ground"));
  if (!ground.length || ground.some(endpoint => endpoint.boardId !== boardId || !isGroundPin(endpoint.pin))) {
    return { issue: "Connect the buzzer’s ground terminal to Arduino GND." };
  }
  const [source, ...otherPins] = boardEndpoints(componentNet(nets, buzzer.id, "signal"));
  const io = source?.boardId === boardId && !otherPins.length ? normalizedPin(source.pin) : "";
  const pin = unoAnalogPin(io) ?? (/^(?:[0-9]|1[0-3])$/u.test(io) ? `D${io}` : undefined);
  return pin ? { pin } : { issue: "Connect the buzzer’s signal terminal to one Uno I/O pin." };
}

export function servoSupplyIssue(project: CircuitPowerTopology, componentId: string) {
  const missing = missingFiveVoltSupply(project, componentId);
  if (missing === "GND") return "Connect the servo’s ground terminal to Arduino GND.";
  if (missing === "5V") return "Connect the servo’s power terminal to Arduino 5V.";
}

function peripheralSignalIssue(project: CircuitPowerTopology, component: ComponentInstance, type: "servo" | "strip" | "sensor" | "button") {
  const { boardId, nets } = project;
  if (!boardId || !nets) return;
  const terminalNames = type === "strip" ? ["signal", "data", "din", "pixel", "pin"] : ["signal"];
  const configuredPin = normalizedPin(String(componentProgramPin(component, "signal") ?? ""));
  const ioPin = /^(?:A)?\d+$/u;
  const connected = terminalNames.some((name) => boardEndpoints(componentNet(nets, component.id, name))
    .some((endpoint) => endpoint.boardId === boardId && ioPin.test(normalizedPin(endpoint.pin))));
  if (connected) return;
  const target = ioPin.test(configuredPin)
    ? `Arduino ${configuredPin.startsWith("A") ? configuredPin : `D${configuredPin}`}`
    : "an Arduino I/O pin";
  const terminal = type === "strip" ? "DIN" : type === "sensor" ? "data" : "signal";
  return `Connect the ${type}’s ${terminal} terminal to ${target}.`;
}

export function buttonSignalIssue(project: CircuitPowerTopology, button: ComponentInstance) {
  return peripheralSignalIssue(project, button, "button");
}

export function servoSignalIssue(project: CircuitPowerTopology, servo: ComponentInstance) {
  return peripheralSignalIssue(project, servo, "servo");
}

export function dhtWiringIssue(project: CircuitPowerTopology, sensor: ComponentInstance) {
  return fiveVoltSensorSupplyIssue(project, sensor.id) ?? peripheralSignalIssue(project, sensor, "sensor");
}

export function neoPixelWiringIssue(project: CircuitPowerTopology, strip: ComponentInstance) {
  const missing = missingFiveVoltSupply(project, strip.id);
  if (missing === "GND") return "Connect the strip’s ground terminal to Arduino GND.";
  if (missing === "5V") return "Connect the strip’s 5V terminal to Arduino 5V.";
  return peripheralSignalIssue(project, strip, "strip");
}

export function lcdWiringIssue(project: CircuitPowerTopology, componentId: string) {
  const missing = missingFiveVoltSupply(project, componentId);
  if (missing === "GND") return "Connect the display’s ground terminal to Arduino GND.";
  if (missing === "5V") return "Connect the display’s 5V terminal to Arduino 5V.";
  if (project.boardId !== "arduino-uno" || !project.nets) return;
  for (const [terminal, analogPin, digitalAlias] of [["SDA", "A4", "18"], ["SCL", "A5", "19"]] as const) {
    const line = componentNet(project.nets, componentId, terminal.toLowerCase());
    const connected = boardEndpoints(line).some((endpoint) => {
      const pin = normalizedPin(endpoint.pin);
      return endpoint.boardId === project.boardId && (pin === analogPin || pin === digitalAlias || pin === terminal);
    });
    if (!connected) return `Connect the display’s ${terminal} terminal to Uno ${analogPin}.`;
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
  if (!reachesBoardGround(project, ground)) {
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

function potentiometerRail(boardId: string, net: CircuitNet | undefined) {
  const endpoints = boardEndpoints(net);
  if (!endpoints.length || endpoints.some(endpoint => endpoint.boardId !== boardId)) return;
  if (endpoints.every(endpoint => isGroundPin(endpoint.pin))) return "GND";
  if (endpoints.every(endpoint => boardPowerPin(endpoint.pin)?.nominalVoltage === 5)) return "5V";
}

export function potentiometerSupplyState(project: ProjectDocument, componentId: string) {
  if (project.boardId !== "arduino-uno" || !project.nets) return;
  const power = componentNet(project.nets, componentId, "power");
  const ground = componentNet(project.nets, componentId, "ground");
  const open = (net: CircuitNet | undefined) => !net?.endpoints.some((endpoint) =>
    endpoint.kind === "board-pin" || (endpoint.kind === "component-pin" && endpoint.componentId !== componentId)
  );
  const powerOpen = open(power);
  const groundOpen = open(ground);
  if (powerOpen && groundOpen) return "open";
  const powerRail = potentiometerRail(project.boardId, power);
  const groundRail = potentiometerRail(project.boardId, ground);
  if (powerRail && powerRail === groundRail) return powerRail === "5V" ? "both-5V" : "both-GND";
  if (powerOpen) return groundRail;
  if (groundOpen) return powerRail;
}

export function potentiometerWiperIssue(project: CircuitPowerTopology, knob: ComponentInstance) {
  if (project.boardId !== "arduino-uno" || !project.nets) return;
  const pin = normalizedPin(String(componentProgramPin(knob, "signal") ?? ""));
  if (!/^A[0-5]$/u.test(pin)) return;
  const net = componentNet(project.nets, knob.id, "signal");
  if (boardEndpoints(net).some(endpoint => endpoint.boardId === project.boardId &&
      normalizedPin(endpoint.pin) === pin)) return;
  return `The knob no longer drives ${pin}. Reconnect its signal wire to Arduino ${pin}.`;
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
  const powerRail = potentiometerRail(project.boardId, power);
  const groundRail = potentiometerRail(project.boardId, ground);
  if (power && ground && powerRail === "GND" && groundRail === "5V") {
    findings.push(finding({
      id: `pot-reversed-power:${pot.id}`,
      severity: "warning",
      title: "Potentiometer power and ground are reversed",
      message: `${pot.label} will read in the opposite direction when you turn the physical knob.`,
      repair: "Swap the potentiometer's 5V and GND outer-terminal wires.",
      componentIds: [pot.id],
      netIds: [power.id, ground.id]
    }));
  } else if (powerRail !== "5V" || groundRail !== "GND") {
    findings.push(finding({
      id: `pot-power:${pot.id}`,
      severity: "error",
      title: "Potentiometer power path is incomplete",
      message: `${pot.label} needs one outer terminal on 5V and the other on GND.`,
      repair: "Connect one outer terminal to 5V and the other outer terminal to GND.",
      componentIds: [pot.id],
      netIds: [power?.id, ground?.id].filter((id): id is string => Boolean(id))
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
  if (!power || !hasRegulatedVoltage(power, 5) || !ground || !hasGround(ground)) {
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

const componentsWithSpecializedSupplyChecks = new Set([
  "led",
  "potentiometer",
  "servo",
  "ultrasonic-hcsr04"
]);

function expectedRegulatedVoltage(
  definition: ComponentDefinition,
  pinName: string
) {
  const normalizedName = pinName.trim().toLowerCase();
  const wiringValues = definition.wiring
    .filter((hint) => hint.label.trim().toLowerCase() === normalizedName)
    .flatMap((hint) => [hint.to, hint.from]);
  for (const value of [definition.defaultPins[pinName], definition.pinLabels[pinName], ...wiringValues]) {
    if (value === undefined || typeof value === "boolean") continue;
    const voltage = boardPowerPin(String(value))?.nominalVoltage;
    if (voltage !== undefined) return voltage;
  }
  return undefined;
}

function checkDeclaredComponentSupplies(
  project: ProjectDocument,
  definitions: ComponentDefinition[],
  findings: ElectricalSafetyFinding[]
) {
  const definitionById = new Map(definitions.map((definition) => [definition.id, definition]));
  for (const component of project.components) {
    if (componentsWithSpecializedSupplyChecks.has(component.componentId)) continue;
    const definition = definitionById.get(component.componentId);
    if (!definition?.boardPinDirections) continue;

    for (const [pinName, direction] of Object.entries(definition.boardPinDirections)) {
      if (direction !== "power" && direction !== "ground") continue;
      const net = componentNet(project.nets ?? [], component.id, pinName);

      if (direction === "ground") {
        if (net && hasGround(net)) continue;
        findings.push(finding({
          id: `component-ground:${component.id}:${pinName}`,
          severity: "error",
          title: `${component.label} ground is missing`,
          message: `${component.label} ${definition.pinLabels[pinName] ?? pinName} terminal does not reach Arduino GND.`,
          repair: `Connect the ${definition.pinLabels[pinName] ?? pinName} terminal to the shared Arduino GND net.`,
          componentIds: [component.id],
          netIds: net ? [net.id] : [],
          wireIds: relevantWireIds(net)
        }));
        continue;
      }

      const nominalVoltage = expectedRegulatedVoltage(definition, pinName);
      const validPower = nominalVoltage === undefined ? hasRegulatedPower(net) : hasRegulatedVoltage(net, nominalVoltage);
      if (net && validPower) continue;
      const expectedSupply = nominalVoltage === undefined ? "its supported power supply" : `regulated ${nominalVoltage}V`;
      findings.push(finding({
        id: `component-power:${component.id}:${pinName}`,
        severity: "error",
        title: `${component.label} needs ${expectedSupply}`,
        message: `${component.label} ${definition.pinLabels[pinName] ?? pinName} terminal does not reach ${expectedSupply}.`,
        repair: `Connect the ${definition.pinLabels[pinName] ?? pinName} terminal to ${expectedSupply}, not VIN or a different-voltage rail.`,
        componentIds: [component.id],
        netIds: net ? [net.id] : [],
        wireIds: relevantWireIds(net)
      }));
    }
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
  const expectedTrigger = normalizedPin(String(componentProgramPin(sensor, "trigger") ?? ""));
  const expectedEcho = normalizedPin(String(componentProgramPin(sensor, "echo") ?? ""));

  if ((trigger && trigger.id === echo?.id) || triggerPins.some((pin) => echoPins.includes(pin))) {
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
  if (!power || !hasRegulatedVoltage(power, 5) || !ground || !hasGround(ground)) {
    findings.push(finding({
      id: `ultrasonic-power:${sensor.id}`,
      severity: "error",
      title: "HC-SR04 needs 5V and ground",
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
  checkGlobalNets(project, definitions, findings);
  checkLeds(project, findings);

  for (const component of project.components) {
    if (component.componentId === "button") checkButton(project, component, findings);
    if (component.componentId === "potentiometer") checkPotentiometer(project, component, findings);
    if (component.componentId === "servo") checkServo(project, component, findings);
    if (component.componentId === "ultrasonic-hcsr04") checkUltrasonic(project, component, board, findings);
  }
  checkDeclaredComponentSupplies(project, definitions, findings);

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
