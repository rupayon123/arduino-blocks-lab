import type {
  BoardDefinition,
  CircuitConnection,
  CircuitEndpoint,
  CircuitNet,
  CircuitPoint,
  CircuitWire,
  ComponentInstance,
  ComponentPlacement,
  ElectricalDescriptor,
  PartProperties,
  PinAssignment,
  PinMap,
  PinValue,
  ProjectDocument,
  ProjectSchemaVersion,
  SimulationState
} from "@abl/block-schema";
import { boards } from "@abl/catalog";

type UnknownRecord = Record<string, unknown>;

export const currentProjectSchemaVersion = "2.0.0" as const;

const supportedSchemaVersions = ["1.0.0", "1.1.0", currentProjectSchemaVersion] as const;
const configurationPinKeys = new Set(["type", "address", "count", "columns", "rows", "width", "height", "resistance"]);
const signalTypes = new Set([
  "digital",
  "analog",
  "pwm",
  "power",
  "ground",
  "i2c",
  "spi",
  "uart",
  "passive",
  "mixed",
  "unknown"
]);
const electricalDirections = new Set([
  "input",
  "output",
  "bidirectional",
  "passive",
  "source",
  "sink",
  "not-applicable",
  "unknown"
]);

export type ProjectParseStatus = "ok" | "recovered" | "invalid" | "unsupported-version";

export type ProjectParseResult = {
  status: ProjectParseStatus;
  project?: ProjectDocument;
  sourceVersion?: string;
  migratedFrom?: "1.0.0" | "1.1.0";
  warnings: string[];
  error?: string;
};

function record(value: unknown): value is UnknownRecord {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPinValue(value: unknown): value is PinValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isPinMap(value: unknown): value is PinMap {
  return record(value) && Object.values(value).every(isPinValue);
}

function isPartProperties(value: unknown): value is PartProperties {
  return record(value) && Object.values(value).every((entry) => entry === null || isPinValue(entry));
}

function isComponentInstance(value: unknown): value is ComponentInstance {
  if (!record(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.componentId === "string" &&
    typeof value.label === "string" &&
    isPinMap(value.pins) &&
    (value.values === undefined || isPartProperties(value.values)) &&
    (value.configuration === undefined || isPartProperties(value.configuration))
  );
}

function isComponentCore(value: unknown): value is UnknownRecord & {
  id: string;
  componentId: string;
  label: string;
  pins: PinMap;
} {
  if (!record(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.componentId === "string" &&
    typeof value.label === "string" &&
    isPinMap(value.pins)
  );
}

function isProgramStep(value: unknown): value is ProjectDocument["program"][number] {
  return record(value) && typeof value.kind === "string";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isPinAssignment(value: unknown): value is PinAssignment {
  if (!record(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.componentId === "string" &&
    typeof value.pin === "string" &&
    typeof value.boardPin === "string"
  );
}

function isPinAssignments(value: unknown): value is PinAssignment[] {
  return Array.isArray(value) && value.every(isPinAssignment);
}

function isCircuitConnection(value: unknown): value is CircuitConnection {
  return isPinAssignment(value);
}

function isCircuitConnections(value: unknown): value is CircuitConnection[] {
  return Array.isArray(value) && value.every(isCircuitConnection);
}

function isCircuitPoint(value: unknown): value is CircuitPoint {
  return record(value) && finiteNumber(value.x) && finiteNumber(value.y);
}

function isElectricalDescriptor(value: unknown): value is ElectricalDescriptor {
  if (!record(value)) return false;
  if (typeof value.signalType !== "string" || !signalTypes.has(value.signalType)) return false;
  if (typeof value.direction !== "string" || !electricalDirections.has(value.direction)) return false;
  if (value.nominalVoltage !== undefined && !finiteNumber(value.nominalVoltage)) return false;
  if (value.minimumVoltage !== undefined && !finiteNumber(value.minimumVoltage)) return false;
  if (value.maximumVoltage !== undefined && !finiteNumber(value.maximumVoltage)) return false;
  if (value.pull !== undefined && !["up", "down", "none"].includes(String(value.pull))) return false;
  if (
    finiteNumber(value.minimumVoltage) &&
    finiteNumber(value.maximumVoltage) &&
    value.minimumVoltage > value.maximumVoltage
  ) {
    return false;
  }
  return true;
}

function hasValidEndpointBase(value: UnknownRecord) {
  return nonEmptyString(value.id) && (value.electrical === undefined || isElectricalDescriptor(value.electrical));
}

function isCircuitEndpoint(value: unknown): value is CircuitEndpoint {
  if (!record(value) || !hasValidEndpointBase(value)) return false;

  switch (value.kind) {
    case "board-pin":
      return nonEmptyString(value.boardId) && nonEmptyString(value.pin);
    case "component-pin":
      return nonEmptyString(value.componentId) && nonEmptyString(value.pin);
    case "breadboard-hole":
      return nonEmptyString(value.breadboardId) && nonEmptyString(value.hole);
    case "breadboard-rail":
      return (
        nonEmptyString(value.breadboardId) &&
        (value.rail === "positive" || value.rail === "negative") &&
        (value.segment === undefined || typeof value.segment === "string")
      );
    case "loose-end":
      return finiteNumber(value.x) && finiteNumber(value.y) && (value.label === undefined || typeof value.label === "string");
    default:
      return false;
  }
}

function isCircuitWire(value: unknown): value is CircuitWire {
  if (!record(value)) return false;
  return (
    nonEmptyString(value.id) &&
    nonEmptyString(value.fromEndpointId) &&
    nonEmptyString(value.toEndpointId) &&
    value.fromEndpointId !== value.toEndpointId &&
    nonEmptyString(value.color) &&
    Array.isArray(value.controlPoints) &&
    value.controlPoints.every(isCircuitPoint)
  );
}

function isCircuitNet(value: unknown): value is CircuitNet {
  if (!record(value) || !nonEmptyString(value.id)) return false;
  if (value.label !== undefined && typeof value.label !== "string") return false;
  if (value.electrical !== undefined && !isElectricalDescriptor(value.electrical)) return false;
  if (!Array.isArray(value.endpoints) || value.endpoints.length < 2 || !value.endpoints.every(isCircuitEndpoint)) return false;
  if (!Array.isArray(value.wires) || !value.wires.every(isCircuitWire)) return false;

  const endpointIds = new Set<string>();
  for (const endpoint of value.endpoints as CircuitEndpoint[]) {
    if (endpointIds.has(endpoint.id)) return false;
    endpointIds.add(endpoint.id);
  }

  const wireIds = new Set<string>();
  for (const wire of value.wires as CircuitWire[]) {
    if (wireIds.has(wire.id)) return false;
    if (!endpointIds.has(wire.fromEndpointId) || !endpointIds.has(wire.toEndpointId)) return false;
    wireIds.add(wire.id);
  }

  return true;
}

function isCircuitNets(value: unknown): value is CircuitNet[] {
  if (!Array.isArray(value) || !value.every(isCircuitNet)) return false;
  const ids = new Set<string>();
  for (const net of value) {
    if (ids.has(net.id)) return false;
    ids.add(net.id);
  }
  return true;
}

function isComponentPlacement(value: unknown): value is ComponentPlacement {
  if (!record(value)) return false;
  if (typeof value.componentId !== "string" || !finiteNumber(value.x) || !finiteNumber(value.y)) return false;
  if (value.rotation !== undefined && !finiteNumber(value.rotation)) return false;
  if (value.layer !== undefined && !["board", "breadboard", "three-d"].includes(String(value.layer))) return false;
  if (value.zIndex !== undefined && !finiteNumber(value.zIndex)) return false;
  if (value.locked !== undefined && typeof value.locked !== "boolean") return false;

  if (value.orientation !== undefined) {
    if (!record(value.orientation) || !finiteNumber(value.orientation.rotation)) return false;
    if (value.orientation.flipHorizontal !== undefined && typeof value.orientation.flipHorizontal !== "boolean") return false;
    if (value.orientation.flipVertical !== undefined && typeof value.orientation.flipVertical !== "boolean") return false;
  }

  if (value.label !== undefined) {
    if (!record(value.label) || typeof value.label.text !== "string" || typeof value.label.visible !== "boolean") return false;
    if (value.label.offset !== undefined && !isCircuitPoint(value.label.offset)) return false;
  }

  return true;
}

function isComponentPlacements(value: unknown): value is ComponentPlacement[] {
  return Array.isArray(value) && value.every(isComponentPlacement);
}

function isSimulationState(value: unknown): value is SimulationState {
  if (!record(value)) return false;
  if (value.pinValues !== undefined) {
    if (!record(value.pinValues) || !Object.values(value.pinValues).every(isPinValue)) return false;
  }
  if (value.componentState !== undefined) {
    if (!record(value.componentState)) return false;
    for (const componentValue of Object.values(value.componentState)) {
      if (!record(componentValue) || !Object.values(componentValue).every(isPinValue)) return false;
    }
  }
  if (value.serialLog !== undefined && !isStringArray(value.serialLog)) return false;
  if (value.running !== undefined && typeof value.running !== "boolean") return false;
  if (value.stepIndex !== undefined && !finiteNumber(value.stepIndex)) return false;
  if (value.delayRemainingMs !== undefined && !finiteNumber(value.delayRemainingMs)) return false;
  return true;
}

function isSupportedSchemaVersion(value: unknown): value is ProjectSchemaVersion {
  return supportedSchemaVersions.includes(value as ProjectSchemaVersion);
}

export function isProjectDocument(value: unknown): value is ProjectDocument {
  if (!record(value) || !isSupportedSchemaVersion(value.schemaVersion)) return false;
  if (typeof value.name !== "string" || typeof value.boardId !== "string") return false;
  if (!Array.isArray(value.components) || !value.components.every(isComponentInstance)) return false;
  if (!Array.isArray(value.program) || !value.program.every(isProgramStep)) return false;
  if (value.blocksXml !== undefined && typeof value.blocksXml !== "string") return false;
  if (value.generatedSketch !== undefined && typeof value.generatedSketch !== "string") return false;
  if (value.lessonId !== undefined && typeof value.lessonId !== "string") return false;
  if (value.dependencies !== undefined && !isStringArray(value.dependencies)) return false;
  if (value.pinAssignments !== undefined && !isPinAssignments(value.pinAssignments)) return false;
  if (value.componentPlacement !== undefined && !isComponentPlacements(value.componentPlacement)) return false;
  if (value.connections !== undefined && !isCircuitConnections(value.connections)) return false;
  if (value.nets !== undefined && !isCircuitNets(value.nets)) return false;
  if (value.schemaVersion === currentProjectSchemaVersion && value.nets === undefined) return false;
  if (value.simulationState !== undefined && !isSimulationState(value.simulationState)) return false;
  return true;
}

function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function dedupeAssignments(assignments: PinAssignment[]) {
  const seen = new Set<string>();
  return assignments.filter((assignment) => {
    const key = `${assignment.componentId}:${assignment.pin}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sanitizeBoardPin(value: string) {
  return value.trim();
}

function normalizeBoardPin(board: BoardDefinition | undefined, value: string) {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;

  const boardMatch = /^D?(\d+)$/iu.exec(trimmed);
  if (boardMatch?.[1]) return boardMatch[1];

  const upper = trimmed.toUpperCase();
  if (board && (board.digitalPins.includes(upper) || board.analogPins.includes(upper))) return upper;
  return upper;
}

function inferredAssignments(project: ProjectDocument): PinAssignment[] {
  const board = boards.find((candidate) => candidate.id === project.boardId);
  return project.components
    .flatMap((component, componentIndex) =>
      Object.entries(component.pins)
        .filter(([pinName, pinValue]) => !configurationPinKeys.has(pinName) && typeof pinValue !== "boolean")
        .map(([pinName, pinValue]) => ({
          id: `${component.id}-${pinName}-${componentIndex}`,
          componentId: component.id,
          pin: pinName,
          boardPin: normalizeBoardPin(board, String(pinValue))
        }))
    )
    .filter((assignment) => assignment.boardPin.length > 0);
}

function normalizeConnectionAssignments(project: ProjectDocument): PinAssignment[] {
  const board = boards.find((candidate) => candidate.id === project.boardId);
  const source = project.pinAssignments?.length
    ? project.pinAssignments
    : project.connections?.length
      ? project.connections
      : inferredAssignments(project);

  return dedupeAssignments(source)
    .map((assignment, index) => ({
      id: assignment.id || `${project.boardId}-${assignment.componentId}-${assignment.pin}-${index}`,
      componentId: assignment.componentId,
      pin: assignment.pin,
      boardPin: sanitizeBoardPin(normalizeBoardPin(board, assignment.boardPin))
    }))
    .filter((assignment) => assignment.componentId && assignment.pin && assignment.boardPin);
}

function idPart(value: string) {
  return encodeURIComponent(value.trim()).replaceAll("%", "_").toLowerCase() || "unknown";
}

function electricalForBoardPin(board: BoardDefinition | undefined, pin: string): ElectricalDescriptor {
  const upper = pin.toUpperCase();
  if (upper === "GND") return { signalType: "ground", direction: "not-applicable", nominalVoltage: 0 };
  if (["5V", "VCC"].includes(upper)) return { signalType: "power", direction: "source", nominalVoltage: 5 };
  if (["3V3", "3.3V"].includes(upper)) return { signalType: "power", direction: "source", nominalVoltage: 3.3 };
  if (["SDA", "SCL"].includes(upper)) return { signalType: "i2c", direction: "bidirectional" };
  if (["MOSI", "MISO", "SCK", "SS"].includes(upper)) return { signalType: "spi", direction: "bidirectional" };
  if (["TX", "RX"].includes(upper)) return { signalType: "uart", direction: "bidirectional" };
  if (/^A\d+$/u.test(upper)) return { signalType: "analog", direction: "bidirectional" };
  if (board?.pwmPins.includes(pin)) return { signalType: "pwm", direction: "bidirectional" };
  return { signalType: "digital", direction: "bidirectional" };
}

function wireColorForPin(pin: string) {
  const upper = pin.toUpperCase();
  if (upper === "GND") return "#222222";
  if (["5V", "VCC", "3V3", "3.3V"].includes(upper)) return "#d64545";
  if (/^A\d+$/u.test(upper)) return "#2563eb";
  return "#16a34a";
}

function createNetsFromAssignments(project: ProjectDocument, assignments: PinAssignment[]): CircuitNet[] {
  const board = boards.find((candidate) => candidate.id === project.boardId);
  const groups = new Map<string, PinAssignment[]>();

  for (const assignment of assignments) {
    groups.set(assignment.boardPin, [...(groups.get(assignment.boardPin) ?? []), assignment]);
  }

  return Array.from(groups.entries())
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([boardPin, groupedAssignments]) => {
      const netId = `net:${idPart(project.boardId)}:${idPart(boardPin)}`;
      const boardEndpointId = `endpoint:${netId}:board`;
      const electrical = electricalForBoardPin(board, boardPin);
      const orderedAssignments = [...groupedAssignments].sort((left, right) =>
        compareStrings(`${left.componentId}\u0000${left.pin}`, `${right.componentId}\u0000${right.pin}`)
      );
      const componentEndpoints: CircuitEndpoint[] = orderedAssignments.map((assignment, index) => ({
        id: `endpoint:${netId}:component:${index}:${idPart(assignment.componentId)}:${idPart(assignment.pin)}`,
        kind: "component-pin",
        componentId: assignment.componentId,
        pin: assignment.pin
      }));
      const boardEndpoint: CircuitEndpoint = {
        id: boardEndpointId,
        kind: "board-pin",
        boardId: project.boardId,
        pin: boardPin,
        electrical
      };
      const wires: CircuitWire[] = componentEndpoints.map((endpoint) => ({
        id: `wire:${netId}:${idPart(endpoint.id)}`,
        fromEndpointId: boardEndpointId,
        toEndpointId: endpoint.id,
        color: wireColorForPin(boardPin),
        controlPoints: []
      }));

      return {
        id: netId,
        label: boardPin,
        electrical,
        endpoints: [boardEndpoint, ...componentEndpoints],
        wires
      };
    });
}

function connectionsFromNets(nets: CircuitNet[], boardId: string): CircuitConnection[] {
  const connections: CircuitConnection[] = [];

  for (const net of nets) {
    const boardEndpoint = net.endpoints
      .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> => endpoint.kind === "board-pin")
      .sort((left, right) => compareStrings(`${left.boardId}\u0000${left.pin}`, `${right.boardId}\u0000${right.pin}`))
      .find((endpoint) => endpoint.boardId === boardId) ??
      net.endpoints
        .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> => endpoint.kind === "board-pin")
        .sort((left, right) => compareStrings(`${left.boardId}\u0000${left.pin}`, `${right.boardId}\u0000${right.pin}`))[0];

    if (!boardEndpoint) continue;

    const componentEndpoints = net.endpoints
      .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "component-pin" }> => endpoint.kind === "component-pin")
      .sort((left, right) => compareStrings(`${left.componentId}\u0000${left.pin}`, `${right.componentId}\u0000${right.pin}`));

    for (const endpoint of componentEndpoints) {
      connections.push({
        id: `legacy:${idPart(net.id)}:${idPart(endpoint.componentId)}:${idPart(endpoint.pin)}`,
        componentId: endpoint.componentId,
        pin: endpoint.pin,
        boardPin: boardEndpoint.pin
      });
    }
  }

  return dedupeAssignments(connections);
}

function cloneNet(net: CircuitNet): CircuitNet {
  return {
    ...net,
    ...(net.electrical ? { electrical: { ...net.electrical } } : {}),
    endpoints: net.endpoints.map((endpoint) => ({
      ...endpoint,
      ...(endpoint.electrical ? { electrical: { ...endpoint.electrical } } : {})
    })),
    wires: net.wires.map((wire) => ({
      ...wire,
      controlPoints: wire.controlPoints.map((point) => ({ ...point }))
    }))
  };
}

function knownBoardPin(board: BoardDefinition | undefined, value: string) {
  const pin = normalizeBoardPin(board, value);
  const upper = pin.toUpperCase();
  if (board && (board.digitalPins.includes(pin) || board.analogPins.includes(upper))) return pin;
  if (["5V", "VCC", "3V3", "3.3V", "VIN", "GND", "SDA", "SCL", "MOSI", "MISO", "SCK", "SS", "TX", "RX"].includes(upper)) {
    return upper;
  }
  return undefined;
}

function wiringKey(componentId: string, pin: string) {
  return `${componentId}\u0000${pin}`;
}

function explicitWiringMap(project: ProjectDocument, board: BoardDefinition | undefined) {
  const source = project.pinAssignments?.length
    ? project.pinAssignments
    : project.connections?.length
      ? project.connections
      : [];
  const result = new Map<string, string>();
  for (const assignment of source) {
    const boardPin = knownBoardPin(board, assignment.boardPin);
    if (boardPin) result.set(wiringKey(assignment.componentId, assignment.pin), boardPin);
  }
  return result;
}

function componentWiringMap(project: ProjectDocument, board: BoardDefinition | undefined) {
  const result = new Map<string, string>();
  const present = new Set<string>();
  for (const component of project.components) {
    for (const [pin, value] of Object.entries(component.pins)) {
      if (configurationPinKeys.has(pin)) continue;
      const key = wiringKey(component.id, pin);
      present.add(key);
      if (typeof value === "boolean") continue;
      const boardPin = knownBoardPin(board, String(value));
      if (boardPin) result.set(key, boardPin);
    }
  }
  return { result, present };
}

function uniqueId(base: string, used: Set<string>) {
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}:${index}`)) index += 1;
  return `${base}:${index}`;
}

function removeComponentPinFromBoardNets(nets: CircuitNet[], componentId: string, pin: string) {
  return nets.flatMap((net) => {
    if (!net.endpoints.some((endpoint) => endpoint.kind === "board-pin")) return [net];
    const removedIds = new Set(
      net.endpoints
        .filter(
          (endpoint) =>
            endpoint.kind === "component-pin" && endpoint.componentId === componentId && endpoint.pin === pin
        )
        .map((endpoint) => endpoint.id)
    );
    if (removedIds.size === 0) return [net];
    const endpoints = net.endpoints.filter((endpoint) => !removedIds.has(endpoint.id));
    if (endpoints.length < 2) return [];
    return [{
      ...net,
      endpoints,
      wires: net.wires.filter(
        (wire) => !removedIds.has(wire.fromEndpointId) && !removedIds.has(wire.toEndpointId)
      )
    }];
  });
}

function addComponentPinToBoardNet(
  nets: CircuitNet[],
  project: ProjectDocument,
  componentId: string,
  pin: string,
  boardPin: string
) {
  const board = boards.find((candidate) => candidate.id === project.boardId);
  const targetIndex = nets.findIndex((net) =>
    net.endpoints.some(
      (endpoint) =>
        endpoint.kind === "board-pin" &&
        endpoint.boardId === project.boardId &&
        knownBoardPin(board, endpoint.pin) === boardPin
    )
  );

  if (targetIndex >= 0) {
    const target = nets[targetIndex]!;
    const boardEndpoint = target.endpoints.find(
      (endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> =>
        endpoint.kind === "board-pin" &&
        endpoint.boardId === project.boardId &&
        knownBoardPin(board, endpoint.pin) === boardPin
    )!;
    const endpointIds = new Set(target.endpoints.map((endpoint) => endpoint.id));
    const endpointId = uniqueId(
      `endpoint:legacy-sync:${idPart(componentId)}:${idPart(pin)}`,
      endpointIds
    );
    const wireIds = new Set(target.wires.map((wire) => wire.id));
    const wireId = uniqueId(`wire:legacy-sync:${idPart(componentId)}:${idPart(pin)}`, wireIds);
    nets[targetIndex] = {
      ...target,
      endpoints: [
        ...target.endpoints,
        { id: endpointId, kind: "component-pin", componentId, pin }
      ],
      wires: [
        ...target.wires,
        {
          id: wireId,
          fromEndpointId: boardEndpoint.id,
          toEndpointId: endpointId,
          color: wireColorForPin(boardPin),
          controlPoints: []
        }
      ]
    };
    return nets;
  }

  const generated = createNetsFromAssignments(project, [
    { id: `legacy-sync:${componentId}:${pin}`, componentId, pin, boardPin }
  ])[0];
  if (!generated) return nets;
  const netIds = new Set(nets.map((net) => net.id));
  return [...nets, { ...generated, id: uniqueId(generated.id, netIds) }];
}

/**
 * Reconciles edits made through the legacy board-pin fields into canonical v2
 * nets. Unchanged rich nets keep their breadboard endpoints and wire routes;
 * only component pins whose legacy target changed are detached and reattached.
 */
export function synchronizeLegacyWiringToNets(project: ProjectDocument): ProjectDocument {
  if (
    project.schemaVersion !== currentProjectSchemaVersion ||
    project.nets === undefined ||
    (project.pinAssignments === undefined && project.connections === undefined)
  ) {
    return project;
  }

  const board = boards.find((candidate) => candidate.id === project.boardId);
  const canonical = new Map(
    connectionsFromNets(project.nets, project.boardId)
      .map((connection) => [wiringKey(connection.componentId, connection.pin), knownBoardPin(board, connection.boardPin)] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))
  );
  const explicit = explicitWiringMap(project, board);
  const componentPins = componentWiringMap(project, board);
  const componentIds = new Set(project.components.map((component) => component.id));
  const keys = Array.from(new Set([...canonical.keys(), ...explicit.keys()])).sort(compareStrings);
  let nets = project.nets.map(cloneNet);

  // A removed part must not leave live endpoints in component-only or board nets.
  nets = nets.flatMap((net) => {
    const removedIds = new Set(
      net.endpoints
        .filter((endpoint) => endpoint.kind === "component-pin" && !componentIds.has(endpoint.componentId))
        .map((endpoint) => endpoint.id)
    );
    if (removedIds.size === 0) return [net];
    const endpoints = net.endpoints.filter((endpoint) => !removedIds.has(endpoint.id));
    if (endpoints.length < 2) return [];
    return [{
      ...net,
      endpoints,
      wires: net.wires.filter(
        (wire) => !removedIds.has(wire.fromEndpointId) && !removedIds.has(wire.toEndpointId)
      )
    }];
  });

  // A component pin that is already routed through another component or a
  // breadboard is intentionally not a direct board-pin assignment. This is
  // how series parts (for example D8 -> resistor -> LED) remain representable
  // while the deprecated pin fields still carry the logical code-generation
  // pin number.
  const explicitlyRoutedPins = new Set(
    nets.flatMap((net) => {
      const hasBoardEndpoint = net.endpoints.some((endpoint) => endpoint.kind === "board-pin");
      if (hasBoardEndpoint || net.endpoints.length < 2) return [];
      return net.endpoints
        .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "component-pin" }> => endpoint.kind === "component-pin")
        .map((endpoint) => wiringKey(endpoint.componentId, endpoint.pin));
    })
  );

  for (const key of keys) {
    const separator = key.indexOf("\u0000");
    const componentId = key.slice(0, separator);
    const pin = key.slice(separator + 1);
    const current = canonical.get(key);
    const explicitTarget = explicit.get(key);
    const componentTarget = componentPins.result.get(key);
    let desired = current;

    if (!componentIds.has(componentId)) {
      desired = undefined;
    } else if (current === undefined && explicitlyRoutedPins.has(key)) {
      desired = undefined;
    } else if (explicitTarget === componentTarget && explicitTarget !== undefined) {
      desired = explicitTarget;
    } else if (explicitTarget !== undefined && explicitTarget !== current && (componentTarget === undefined || componentTarget === current)) {
      desired = explicitTarget;
    } else if (componentTarget !== undefined && componentTarget !== current && (explicitTarget === undefined || explicitTarget === current)) {
      desired = componentTarget;
    } else if (explicitTarget !== undefined && explicitTarget !== current) {
      desired = explicitTarget;
    } else if (componentPins.present.has(key) && componentTarget === undefined) {
      desired = undefined;
    }

    if (desired === current) continue;
    nets = removeComponentPinFromBoardNets(nets, componentId, pin);
    if (desired) nets = addComponentPinToBoardNet(nets, project, componentId, pin, desired);
  }

  const connections = connectionsFromNets(nets, project.boardId);
  return {
    ...project,
    nets,
    connections,
    pinAssignments: connections.map((connection) => ({ ...connection }))
  };
}

function normalizeComponents(components: ComponentInstance[]) {
  return components.map((component) => {
    const configuration: PartProperties = { ...(component.configuration ?? {}) };
    for (const pinName of configurationPinKeys) {
      const value = component.pins[pinName];
      if (value !== undefined && configuration[pinName] === undefined) configuration[pinName] = value;
    }

    return {
      ...component,
      pins: { ...component.pins },
      ...(component.values ? { values: { ...component.values } } : {}),
      ...(Object.keys(configuration).length > 0 ? { configuration } : {})
    };
  });
}

function normalizePlacements(components: ComponentInstance[], placements: ComponentPlacement[] | undefined) {
  const placementByComponent = new Map(placements?.map((placement) => [placement.componentId, placement]));
  return components.map((component, index): ComponentPlacement => {
    const placement = placementByComponent.get(component.id);
    const rotation = placement?.orientation?.rotation ?? placement?.rotation ?? 0;
    return {
      componentId: component.id,
      x: placement?.x ?? 16 + (index % 4) * 18,
      y: placement?.y ?? 20 + Math.floor(index / 4) * 20,
      rotation,
      layer: placement?.layer ?? "board",
      orientation: {
        rotation,
        flipHorizontal: placement?.orientation?.flipHorizontal ?? false,
        flipVertical: placement?.orientation?.flipVertical ?? false
      },
      label: {
        text: placement?.label?.text ?? component.label,
        visible: placement?.label?.visible ?? true,
        ...(placement?.label?.offset ? { offset: { ...placement.label.offset } } : {})
      },
      zIndex: placement?.zIndex ?? index,
      locked: placement?.locked ?? false
    };
  });
}

function defaultSimulationState(value: SimulationState | undefined): SimulationState {
  return {
    pinValues: { ...(value?.pinValues ?? {}) },
    componentState: Object.fromEntries(
      Object.entries(value?.componentState ?? {}).map(([id, state]) => [id, { ...state }])
    ),
    serialLog: [...(value?.serialLog ?? [])],
    running: value?.running ?? false,
    stepIndex: value?.stepIndex ?? 0,
    delayRemainingMs: value?.delayRemainingMs ?? 0
  };
}

function applyOverridesFromConnections(value: ProjectDocument): ProjectDocument {
  if (!value.connections?.length) return value;

  const componentIds = new Set(value.components.map((component) => component.id));
  const overridesByComponent = new Map<string, Record<string, string>>();
  for (const connection of value.connections) {
    if (!componentIds.has(connection.componentId)) continue;
    const current = overridesByComponent.get(connection.componentId) ?? {};
    current[connection.pin] = connection.boardPin;
    overridesByComponent.set(connection.componentId, current);
  }

  return {
    ...value,
    components: value.components.map((component) => {
      const patch = overridesByComponent.get(component.id);
      if (!patch) return component;
      const pins: PinMap = { ...component.pins };
      for (const [pinName, boardPin] of Object.entries(patch)) {
        const current = pins[pinName];
        if (current !== undefined && String(current).trim().toUpperCase() === boardPin.trim().toUpperCase()) continue;
        pins[pinName] = boardPin;
      }
      return { ...component, pins };
    })
  };
}

function migrateToCurrentVersion(project: ProjectDocument): ProjectDocument {
  const synchronized = synchronizeLegacyWiringToNets(project);
  const components = normalizeComponents(synchronized.components);
  const legacyAssignments = normalizeConnectionAssignments({ ...synchronized, components });
  const hasExplicitVersionTwoNets = synchronized.schemaVersion === currentProjectSchemaVersion && synchronized.nets !== undefined;
  const nets = hasExplicitVersionTwoNets
    ? (synchronized.nets ?? []).map(cloneNet)
    : synchronized.nets?.length
      ? synchronized.nets.map(cloneNet)
      : createNetsFromAssignments(synchronized, legacyAssignments);
  const connections = hasExplicitVersionTwoNets || nets.length > 0
    ? connectionsFromNets(nets, synchronized.boardId)
    : legacyAssignments.map((item) => ({ ...item }));
  const migrated: ProjectDocument = {
    ...synchronized,
    schemaVersion: currentProjectSchemaVersion,
    components,
    pinAssignments: connections.map((connection) => ({ ...connection })),
    componentPlacement: normalizePlacements(components, synchronized.componentPlacement),
    connections,
    nets,
    simulationState: defaultSimulationState(synchronized.simulationState)
  };
  return applyOverridesFromConnections(migrated);
}

export function migrateProjectToCurrentVersion(project: ProjectDocument): ProjectDocument {
  return migrateToCurrentVersion(project);
}

function sanitizeComponents(value: unknown, warnings: string[]): ComponentInstance[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const components: ComponentInstance[] = [];
  value.forEach((candidate, index) => {
    if (!isComponentCore(candidate)) {
      warnings.push(`Dropped invalid component at components[${index}].`);
      return;
    }
    const component: ComponentInstance = {
      id: candidate.id,
      componentId: candidate.componentId,
      label: candidate.label,
      pins: { ...candidate.pins }
    };
    if (candidate.values !== undefined) {
      if (isPartProperties(candidate.values)) component.values = { ...candidate.values };
      else warnings.push(`Ignored invalid part values at components[${index}].values.`);
    }
    if (candidate.configuration !== undefined) {
      if (isPartProperties(candidate.configuration)) component.configuration = { ...candidate.configuration };
      else warnings.push(`Ignored invalid part configuration at components[${index}].configuration.`);
    }
    components.push(component);
  });
  if (value.length > 0 && components.length === 0) return undefined;
  return components;
}

function sanitizeArray<T>(
  value: unknown,
  validator: (candidate: unknown) => candidate is T,
  path: string,
  warnings: string[]
): T[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    warnings.push(`Ignored invalid ${path}; expected an array.`);
    return [];
  }
  const valid = value.filter(validator);
  if (valid.length !== value.length) warnings.push(`Dropped ${value.length - valid.length} invalid entr${value.length - valid.length === 1 ? "y" : "ies"} from ${path}.`);
  return valid;
}

function sanitizeNets(value: unknown, warnings: string[]) {
  const nets = sanitizeArray(value, isCircuitNet, "nets", warnings);
  if (!nets) return undefined;
  const seen = new Set<string>();
  return nets.filter((net) => {
    if (seen.has(net.id)) {
      warnings.push(`Dropped duplicate circuit net ${net.id}.`);
      return false;
    }
    seen.add(net.id);
    return true;
  });
}

function sanitizeStringField(item: UnknownRecord, key: string, warnings: string[]) {
  const value = item[key];
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  warnings.push(`Ignored invalid ${key}; expected a string.`);
  return undefined;
}

function sanitizeProjectRecord(item: UnknownRecord, warnings: string[]): ProjectDocument | undefined {
  if (!isSupportedSchemaVersion(item.schemaVersion)) return undefined;
  if (typeof item.name !== "string" || typeof item.boardId !== "string") return undefined;

  const components = sanitizeComponents(item.components, warnings);
  if (!components || !Array.isArray(item.program)) return undefined;
  const program = item.program.filter(isProgramStep);
  if (program.length !== item.program.length) {
    warnings.push(`Dropped ${item.program.length - program.length} invalid program step${item.program.length - program.length === 1 ? "" : "s"}.`);
  }

  const dependencies = sanitizeArray(item.dependencies, (entry): entry is string => typeof entry === "string", "dependencies", warnings);
  const pinAssignments = sanitizeArray(item.pinAssignments, isPinAssignment, "pinAssignments", warnings);
  const componentPlacement = sanitizeArray(item.componentPlacement, isComponentPlacement, "componentPlacement", warnings);
  const connections = sanitizeArray(item.connections, isCircuitConnection, "connections", warnings);
  const nets = sanitizeNets(item.nets, warnings);
  if (item.schemaVersion === currentProjectSchemaVersion && item.nets === undefined) {
    warnings.push("Recovered version 2 project without nets from its legacy wiring data.");
  }

  let simulationState: SimulationState | undefined;
  if (item.simulationState !== undefined) {
    if (isSimulationState(item.simulationState)) simulationState = item.simulationState;
    else warnings.push("Ignored invalid simulationState and restored safe defaults.");
  }

  const blocksXml = sanitizeStringField(item, "blocksXml", warnings);
  const generatedSketch = sanitizeStringField(item, "generatedSketch", warnings);
  const lessonId = sanitizeStringField(item, "lessonId", warnings);

  return {
    schemaVersion: item.schemaVersion,
    name: item.name,
    boardId: item.boardId,
    components,
    program,
    ...(blocksXml !== undefined ? { blocksXml } : {}),
    ...(generatedSketch !== undefined ? { generatedSketch } : {}),
    ...(lessonId !== undefined ? { lessonId } : {}),
    ...(dependencies !== undefined ? { dependencies } : {}),
    ...(pinAssignments !== undefined ? { pinAssignments } : {}),
    ...(componentPlacement !== undefined ? { componentPlacement } : {}),
    ...(connections !== undefined ? { connections } : {}),
    ...(nets !== undefined ? { nets } : {}),
    ...(simulationState !== undefined ? { simulationState } : {})
  };
}

function isForwardSchemaVersion(value: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/u.exec(value);
  if (!match) return false;
  const candidate = match.slice(1).map(Number);
  const current = currentProjectSchemaVersion.split(".").map(Number);
  for (let index = 0; index < current.length; index += 1) {
    if ((candidate[index] ?? 0) > (current[index] ?? 0)) return true;
    if ((candidate[index] ?? 0) < (current[index] ?? 0)) return false;
  }
  return false;
}

export function parseStoredProjectResult(raw: string | null): ProjectParseResult {
  if (typeof raw !== "string") {
    return { status: "invalid", warnings: [], error: "Stored project is missing." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: "invalid", warnings: [], error: "Stored project is not valid JSON." };
  }

  if (!record(parsed)) {
    return { status: "invalid", warnings: [], error: "Stored project must be a JSON object." };
  }

  const sourceVersion = typeof parsed.schemaVersion === "string" ? parsed.schemaVersion : undefined;
  if (sourceVersion && !isSupportedSchemaVersion(sourceVersion) && isForwardSchemaVersion(sourceVersion)) {
    return {
      status: "unsupported-version",
      sourceVersion,
      warnings: [`Project schema ${sourceVersion} is newer than supported ${currentProjectSchemaVersion}; no data was changed.`],
      error: "A newer Arduino Blocks Lab version is required to open this project."
    };
  }

  const recoveryWarnings: string[] = [];
  const sanitized = sanitizeProjectRecord(parsed, recoveryWarnings);
  if (!sanitized) {
    return {
      status: "invalid",
      ...(sourceVersion ? { sourceVersion } : {}),
      warnings: recoveryWarnings,
      error: "Stored project is missing required fields or uses an unsupported schema version."
    };
  }

  const migratedFrom = sanitized.schemaVersion === "1.0.0" || sanitized.schemaVersion === "1.1.0"
    ? sanitized.schemaVersion
    : undefined;
  const project = migrateToCurrentVersion(sanitized);
  const warnings = [
    ...recoveryWarnings,
    ...(migratedFrom ? [`Migrated project schema ${migratedFrom} to ${currentProjectSchemaVersion}.`] : [])
  ];

  return {
    status: recoveryWarnings.length > 0 ? "recovered" : "ok",
    project,
    sourceVersion: sanitized.schemaVersion,
    ...(migratedFrom ? { migratedFrom } : {}),
    warnings
  };
}

/** Preserves the existing storage API while the richer result API is adopted. */
export function parseStoredProject(raw: string | null): ProjectDocument | undefined {
  return parseStoredProjectResult(raw).project;
}

export function serializeProject(project: ProjectDocument): string {
  return JSON.stringify(migrateToCurrentVersion(project));
}
