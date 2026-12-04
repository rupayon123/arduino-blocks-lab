import type {
  CircuitConnection,
  CircuitEndpoint,
  CircuitNet,
  CircuitPoint,
  CircuitWire,
  ComponentInstance,
  ComponentPlacement,
  ElectricalDescriptor,
  PinAssignment,
  ProjectDocument
} from "@abl/block-schema";
import { retainedProgramPinField } from "@abl/block-schema";

export type CircuitCanvasBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type CircuitSelection =
  | { kind: "component"; componentId: string }
  | { kind: "wire"; netId: string; wireId: string }
  | null;

export type CircuitComponentPlacementOptions = {
  x?: number;
  y?: number;
  rotation?: number;
  layer?: ComponentPlacement["layer"];
  orientation?: ComponentPlacement["orientation"];
  label?: ComponentPlacement["label"];
  zIndex?: number;
  locked?: boolean;
  bounds?: CircuitCanvasBounds;
};

export type DuplicateCircuitComponentOptions = {
  offset?: CircuitPoint;
  label?: string;
  bounds?: CircuitCanvasBounds;
};

export type AddCircuitWireInput = {
  netId: string;
  wireId: string;
  fromEndpoint: CircuitEndpoint;
  toEndpoint: CircuitEndpoint;
  color: string;
  controlPoints?: CircuitPoint[];
  netLabel?: string;
  netElectrical?: ElectricalDescriptor;
};

export type ReconnectCircuitWireInput = {
  fromEndpoint?: CircuitEndpoint;
  toEndpoint?: CircuitEndpoint;
  /** Keep the current net id when omitted. */
  netId?: string;
};

export type UpdateCircuitWireInput = {
  color?: string;
  controlPoints?: CircuitPoint[];
};

export type CircuitHistory = {
  past: ProjectDocument[];
  present: ProjectDocument;
  future: ProjectDocument[];
  limit: number;
  coalescingKey?: string;
};

export type CircuitHistoryCommitOptions = {
  /**
   * Repeated commits with the same key share one undo entry. Call
   * endCircuitHistoryCoalescing at pointer-up to make the next drag distinct.
   */
  coalescingKey?: string;
};

const defaultHistoryLimit = 50;
const defaultPartOffset: CircuitPoint = { x: 16, y: 16 };

function assertNonEmpty(value: string, name: string) {
  if (!value.trim()) throw new Error(`${name} must not be empty.`);
}

function assertFinite(value: number, name: string) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a finite number.`);
}

function assertBounds(bounds: CircuitCanvasBounds) {
  assertFinite(bounds.minX, "bounds.minX");
  assertFinite(bounds.minY, "bounds.minY");
  assertFinite(bounds.maxX, "bounds.maxX");
  assertFinite(bounds.maxY, "bounds.maxY");
  if (bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) {
    throw new Error("Circuit canvas bounds must have minimums no greater than maximums.");
  }
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function clampPoint(point: CircuitPoint, bounds?: CircuitCanvasBounds): CircuitPoint {
  assertFinite(point.x, "point.x");
  assertFinite(point.y, "point.y");
  if (!bounds) return { ...point };
  assertBounds(bounds);
  return {
    x: clamp(point.x, bounds.minX, bounds.maxX),
    y: clamp(point.y, bounds.minY, bounds.maxY)
  };
}

function normalizeRotation(value: number) {
  assertFinite(value, "rotation");
  return ((value % 360) + 360) % 360;
}

function clonePoint(point: CircuitPoint): CircuitPoint {
  return { x: point.x, y: point.y };
}

function cloneEndpoint(endpoint: CircuitEndpoint): CircuitEndpoint {
  return {
    ...endpoint,
    ...(endpoint.electrical ? { electrical: { ...endpoint.electrical } } : {})
  };
}

function cloneWire(wire: CircuitWire): CircuitWire {
  return {
    ...wire,
    controlPoints: wire.controlPoints.map(clonePoint)
  };
}

function cloneComponent(component: ComponentInstance): ComponentInstance {
  return {
    ...component,
    pins: { ...component.pins },
    ...(component.values ? { values: { ...component.values } } : {}),
    ...(component.configuration ? { configuration: { ...component.configuration } } : {})
  };
}

function clonePlacement(placement: ComponentPlacement): ComponentPlacement {
  return {
    ...placement,
    ...(placement.orientation ? { orientation: { ...placement.orientation } } : {}),
    ...(placement.label
      ? {
          label: {
            ...placement.label,
            ...(placement.label.offset ? { offset: clonePoint(placement.label.offset) } : {})
          }
        }
      : {})
  };
}

function defaultPlacement(
  component: ComponentInstance,
  index: number,
  placements: ComponentPlacement[],
  options: CircuitComponentPlacementOptions = {}
): ComponentPlacement {
  const unclamped = {
    x: options.x ?? 16 + (index % 4) * 18,
    y: options.y ?? 20 + Math.floor(index / 4) * 20
  };
  const position = clampPoint(unclamped, options.bounds);
  const rotation = normalizeRotation(options.orientation?.rotation ?? options.rotation ?? 0);
  const highestZIndex = placements.reduce((highest, placement) => Math.max(highest, placement.zIndex ?? -1), -1);

  return {
    componentId: component.id,
    ...position,
    rotation,
    layer: options.layer ?? "board",
    orientation: {
      rotation,
      flipHorizontal: options.orientation?.flipHorizontal ?? false,
      flipVertical: options.orientation?.flipVertical ?? false
    },
    label: options.label
      ? {
          ...options.label,
          ...(options.label.offset ? { offset: clonePoint(options.label.offset) } : {})
        }
      : { text: component.label, visible: true },
    zIndex: options.zIndex ?? highestZIndex + 1,
    locked: options.locked ?? false
  };
}

function placementFor(project: ProjectDocument, componentId: string) {
  return project.componentPlacement?.find((placement) => placement.componentId === componentId);
}

function requireComponent(project: ProjectDocument, componentId: string) {
  const component = project.components.find((candidate) => candidate.id === componentId);
  if (!component) throw new Error(`Circuit component "${componentId}" does not exist.`);
  return component;
}

function replacePlacement(
  project: ProjectDocument,
  componentId: string,
  update: (placement: ComponentPlacement) => ComponentPlacement
): ProjectDocument {
  const component = requireComponent(project, componentId);
  const placements = project.componentPlacement ?? [];
  const index = placements.findIndex((placement) => placement.componentId === componentId);
  const current = index >= 0 ? placements[index]! : defaultPlacement(component, project.components.indexOf(component), placements);
  if (current.locked) return project;
  const next = update(current);
  if (next === current) return project;

  return {
    ...project,
    componentPlacement:
      index >= 0
        ? placements.map((placement, placementIndex) => (placementIndex === index ? next : placement))
        : [...placements, next]
  };
}

function compareStrings(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function endpointIdentity(endpoint: CircuitEndpoint) {
  switch (endpoint.kind) {
    case "board-pin":
      return `board-pin\u0000${endpoint.boardId}\u0000${endpoint.pin}`;
    case "component-pin":
      return `component-pin\u0000${endpoint.componentId}\u0000${endpoint.pin}`;
    case "breadboard-hole":
      return `breadboard-hole\u0000${endpoint.breadboardId}\u0000${endpoint.hole}`;
    case "breadboard-rail":
      return `breadboard-rail\u0000${endpoint.breadboardId}\u0000${endpoint.rail}\u0000${endpoint.segment ?? ""}`;
    case "loose-end":
      // Loose ends are intentionally identity-based: two probes may share a position.
      return `loose-end\u0000${endpoint.id}`;
  }
}

export function simulationWiringTopology(nets: readonly CircuitNet[] | undefined) {
  return nets?.map(net => net.endpoints
    .filter(endpoint => endpoint.kind !== "loose-end")
    .map(endpointIdentity)
    .sort())
    .filter(terminals => terminals.length > 1);
}

function idPart(value: string) {
  return encodeURIComponent(value.trim()).replaceAll("%", "_").toLowerCase() || "unknown";
}

function legacyBoardMap(nets: CircuitNet[], boardId: string) {
  const result = new Map<string, string>();

  for (const net of nets) {
    const boardEndpoints = net.endpoints
      .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> => endpoint.kind === "board-pin")
      .sort((left, right) => compareStrings(`${left.boardId}\u0000${left.pin}`, `${right.boardId}\u0000${right.pin}`));
    const boardEndpoint = boardEndpoints.find((endpoint) => endpoint.boardId === boardId) ?? boardEndpoints[0];
    if (!boardEndpoint) continue;

    const componentEndpoints = net.endpoints
      .filter(
        (endpoint): endpoint is Extract<CircuitEndpoint, { kind: "component-pin" }> =>
          endpoint.kind === "component-pin"
      )
      .sort((left, right) =>
        compareStrings(`${left.componentId}\u0000${left.pin}`, `${right.componentId}\u0000${right.pin}`)
      );
    for (const endpoint of componentEndpoints) {
      const key = `${endpoint.componentId}\u0000${endpoint.pin}`;
      if (!result.has(key)) result.set(key, boardEndpoint.pin);
    }
  }

  return result;
}

function legacyMapFromProject(project: ProjectDocument) {
  const result = legacyBoardMap(project.nets ?? [], project.boardId);
  const legacy = project.pinAssignments?.length ? project.pinAssignments : (project.connections ?? []);
  for (const assignment of legacy) {
    const key = `${assignment.componentId}\u0000${assignment.pin}`;
    if (!result.has(key)) result.set(key, assignment.boardPin);
  }
  return result;
}

function normalizedPin(value: string | number | boolean | undefined) {
  if (value === undefined || typeof value === "boolean") return undefined;
  const text = String(value).trim().toUpperCase();
  const digital = /^D?(\d+)$/u.exec(text);
  return digital?.[1] ?? text;
}

/**
 * Canonical nets are the source of truth for editor changes. Re-running
 * synchronizeLegacyWiringToNets here would interpret stale legacy fields as a
 * new edit and could recreate a just-deleted wire, so we instead regenerate the
 * two deprecated projections and only reconcile board-pin values they own.
 */
function withCircuitNets(
  project: ProjectDocument,
  nets: CircuitNet[],
  components: ComponentInstance[] = project.components
): ProjectDocument {
  const previousBoardMap = legacyMapFromProject(project);
  const nextBoardMap = legacyBoardMap(nets, project.boardId);
  const nextComponents = components.map((component) => {
    let pins = component.pins;
    let configuration = component.configuration;
    const keys = new Set([...previousBoardMap.keys(), ...nextBoardMap.keys()]);
    for (const key of keys) {
      const separator = key.indexOf("\u0000");
      if (key.slice(0, separator) !== component.id) continue;
      const pin = key.slice(separator + 1);
      const retainedField = retainedProgramPinField(component.componentId, pin);
      const currentPin = pins[pin];
      const nextBoardPin = nextBoardMap.get(key);
      const previousBoardPin = previousBoardMap.get(key);
      if (nextBoardPin !== undefined) {
        if (retainedField && configuration?.[retainedField] !== undefined) {
          configuration = { ...configuration };
          delete configuration[retainedField];
        }
        if (currentPin === nextBoardPin) continue;
        if (pins === component.pins) pins = { ...pins };
        pins[pin] = nextBoardPin;
      } else if (
        previousBoardPin !== undefined &&
        currentPin !== undefined &&
        normalizedPin(currentPin) === normalizedPin(previousBoardPin)
      ) {
        if (retainedField) {
          configuration = { ...configuration, [retainedField]: currentPin };
        }
        if (pins === component.pins) pins = { ...pins };
        pins[pin] = "NC";
      }
    }
    if (pins === component.pins && configuration === component.configuration) return component;
    return configuration ? { ...component, pins, configuration } : { ...component, pins };
  });

  const connections: CircuitConnection[] = [];
  for (const net of nets) {
    const boardEndpoints = net.endpoints
      .filter((endpoint): endpoint is Extract<CircuitEndpoint, { kind: "board-pin" }> => endpoint.kind === "board-pin")
      .sort((left, right) => compareStrings(`${left.boardId}\u0000${left.pin}`, `${right.boardId}\u0000${right.pin}`));
    const boardEndpoint = boardEndpoints.find((endpoint) => endpoint.boardId === project.boardId) ?? boardEndpoints[0];
    if (!boardEndpoint) continue;
    const componentEndpoints = net.endpoints
      .filter(
        (endpoint): endpoint is Extract<CircuitEndpoint, { kind: "component-pin" }> =>
          endpoint.kind === "component-pin"
      )
      .sort((left, right) =>
        compareStrings(`${left.componentId}\u0000${left.pin}`, `${right.componentId}\u0000${right.pin}`)
      );
    for (const endpoint of componentEndpoints) {
      if (connections.some((connection) => connection.componentId === endpoint.componentId && connection.pin === endpoint.pin)) {
        continue;
      }
      connections.push({
        id: `legacy:${idPart(net.id)}:${idPart(endpoint.componentId)}:${idPart(endpoint.pin)}`,
        componentId: endpoint.componentId,
        pin: endpoint.pin,
        boardPin: boardEndpoint.pin
      });
    }
  }
  const pinAssignments: PinAssignment[] = connections.map((connection) => ({ ...connection }));

  return {
    ...project,
    components: nextComponents,
    nets,
    connections,
    pinAssignments
  };
}

function uniqueId(base: string, used: Set<string>) {
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}:${suffix}`)) suffix += 1;
  return `${base}:${suffix}`;
}

type SplitNetOptions = {
  preferredEndpointId?: string;
  reserveOriginalId?: boolean;
};

/** Split a wired net into graph components after endpoints or wires leave it. */
function splitNetAfterRemoval(
  net: CircuitNet,
  removedEndpointIds: Set<string>,
  removedWireIds: Set<string>,
  usedNetIds: Set<string>,
  options: SplitNetOptions = {}
): CircuitNet[] {
  const removedWires = net.wires.filter(
    (wire) =>
      removedWireIds.has(wire.id) ||
      removedEndpointIds.has(wire.fromEndpointId) ||
      removedEndpointIds.has(wire.toEndpointId)
  );
  const orphanCandidates = new Set(removedWires.flatMap((wire) => [wire.fromEndpointId, wire.toEndpointId]));
  const wires = net.wires.filter((wire) => !removedWires.includes(wire));
  const referencedIds = new Set(wires.flatMap((wire) => [wire.fromEndpointId, wire.toEndpointId]));
  const endpoints = net.endpoints.filter(
    (endpoint) =>
      !removedEndpointIds.has(endpoint.id) &&
      (!orphanCandidates.has(endpoint.id) || referencedIds.has(endpoint.id))
  );
  if (endpoints.length < 2) return [];

  // A net without visual wire segments may still represent breadboard/internal
  // continuity. Preserve that semantic grouping when enough endpoints remain.
  if (wires.length === 0) {
    const id = options.reserveOriginalId ? uniqueId(`${net.id}:split:1`, usedNetIds) : net.id;
    usedNetIds.add(id);
    return [{ ...net, id, endpoints, wires: [] }];
  }

  const endpointById = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const adjacency = new Map<string, Set<string>>();
  for (const wire of wires) {
    if (!endpointById.has(wire.fromEndpointId) || !endpointById.has(wire.toEndpointId)) continue;
    const from = adjacency.get(wire.fromEndpointId) ?? new Set<string>();
    from.add(wire.toEndpointId);
    adjacency.set(wire.fromEndpointId, from);
    const to = adjacency.get(wire.toEndpointId) ?? new Set<string>();
    to.add(wire.fromEndpointId);
    adjacency.set(wire.toEndpointId, to);
  }

  const groups: Set<string>[] = [];
  const visited = new Set<string>();
  for (const endpoint of endpoints) {
    if (!adjacency.has(endpoint.id) || visited.has(endpoint.id)) continue;
    const group = new Set<string>();
    const pending = [endpoint.id];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      group.add(id);
      for (const neighbor of adjacency.get(id) ?? []) pending.push(neighbor);
    }
    groups.push(group);
  }
  if (groups.length === 0) return [];

  const preferredIndex = options.preferredEndpointId
    ? groups.findIndex((group) => group.has(options.preferredEndpointId!))
    : -1;
  const primaryIndex = preferredIndex >= 0 ? preferredIndex : 0;
  for (const endpoint of endpoints) {
    if (!visited.has(endpoint.id)) groups[primaryIndex]!.add(endpoint.id);
  }

  let splitIndex = 1;
  return groups.map((group, index) => {
    let id: string;
    if (!options.reserveOriginalId && index === primaryIndex) {
      id = net.id;
    } else {
      id = uniqueId(`${net.id}:split:${splitIndex}`, usedNetIds);
      splitIndex += 1;
    }
    usedNetIds.add(id);
    return {
      ...net,
      id,
      endpoints: endpoints.filter((endpoint) => group.has(endpoint.id)),
      wires: wires.filter((wire) => group.has(wire.fromEndpointId) && group.has(wire.toEndpointId))
    };
  });
}

function findWire(project: ProjectDocument, wireId: string) {
  const matches = (project.nets ?? []).flatMap((net, netIndex) =>
    net.wires
      .map((wire, wireIndex) => ({ net, netIndex, wire, wireIndex }))
      .filter((entry) => entry.wire.id === wireId)
  );
  if (matches.length === 0) throw new Error(`Circuit wire "${wireId}" does not exist.`);
  if (matches.length > 1) throw new Error(`Circuit wire id "${wireId}" is ambiguous.`);
  return matches[0]!;
}

function validateEndpoint(endpoint: CircuitEndpoint, name: string) {
  assertNonEmpty(endpoint.id, `${name}.id`);
  if (endpoint.kind === "loose-end") {
    assertFinite(endpoint.x, `${name}.x`);
    assertFinite(endpoint.y, `${name}.y`);
  }
}

function validateControlPoints(points: CircuitPoint[]) {
  points.forEach((point, index) => {
    assertFinite(point.x, `controlPoints[${index}].x`);
    assertFinite(point.y, `controlPoints[${index}].y`);
  });
}

export function selectCircuitComponent(project: ProjectDocument, componentId: string | null): CircuitSelection {
  if (componentId === null) return null;
  requireComponent(project, componentId);
  return { kind: "component", componentId };
}

export function selectCircuitWire(project: ProjectDocument, wireId: string | null): CircuitSelection {
  if (wireId === null) return null;
  const match = findWire(project, wireId);
  return { kind: "wire", netId: match.net.id, wireId };
}

export function addCircuitComponent(
  project: ProjectDocument,
  component: ComponentInstance,
  placementOptions: CircuitComponentPlacementOptions = {}
): ProjectDocument {
  assertNonEmpty(component.id, "component.id");
  assertNonEmpty(component.componentId, "component.componentId");
  if (project.components.some((candidate) => candidate.id === component.id)) {
    throw new Error(`Circuit component "${component.id}" already exists.`);
  }
  const placements = project.componentPlacement ?? [];
  const instance = cloneComponent(component);
  const placement = defaultPlacement(instance, project.components.length, placements, placementOptions);
  return {
    ...project,
    components: [...project.components, instance],
    componentPlacement: [...placements, placement]
  };
}

export function moveCircuitComponent(
  project: ProjectDocument,
  componentId: string,
  position: CircuitPoint,
  bounds?: CircuitCanvasBounds
): ProjectDocument {
  const nextPosition = clampPoint(position, bounds);
  return replacePlacement(project, componentId, (placement) => {
    if (placement.x === nextPosition.x && placement.y === nextPosition.y) return placement;
    return { ...placement, ...nextPosition };
  });
}

export function clampCircuitComponentPlacement(
  project: ProjectDocument,
  componentId: string,
  bounds: CircuitCanvasBounds
): ProjectDocument {
  const placement = placementFor(project, componentId);
  if (placement?.locked) return project;
  const component = requireComponent(project, componentId);
  const current = placement ?? defaultPlacement(component, project.components.indexOf(component), project.componentPlacement ?? []);
  return moveCircuitComponent(project, componentId, current, bounds);
}

export function rotateCircuitComponent(
  project: ProjectDocument,
  componentId: string,
  deltaDegrees = 90
): ProjectDocument {
  assertFinite(deltaDegrees, "deltaDegrees");
  return replacePlacement(project, componentId, (placement) => {
    const currentRotation = placement.orientation?.rotation ?? placement.rotation ?? 0;
    const rotation = normalizeRotation(currentRotation + deltaDegrees);
    if (rotation === currentRotation && placement.rotation === rotation && placement.orientation?.rotation === rotation) {
      return placement;
    }
    return {
      ...placement,
      rotation,
      orientation: {
        ...(placement.orientation ?? { rotation: currentRotation }),
        rotation
      }
    };
  });
}

export function duplicateCircuitComponent(
  project: ProjectDocument,
  componentId: string,
  newComponentId: string,
  options: DuplicateCircuitComponentOptions = {}
): ProjectDocument {
  assertNonEmpty(newComponentId, "newComponentId");
  if (project.components.some((component) => component.id === newComponentId)) {
    throw new Error(`Circuit component "${newComponentId}" already exists.`);
  }
  const source = requireComponent(project, componentId);
  const sourcePlacement = placementFor(project, componentId) ??
    defaultPlacement(source, project.components.indexOf(source), project.componentPlacement ?? []);
  const offset = options.offset ?? defaultPartOffset;
  assertFinite(offset.x, "offset.x");
  assertFinite(offset.y, "offset.y");
  const label = options.label ?? `${source.label} copy`;
  const sourcePlacementLabel = sourcePlacement.label;
  const placementLabel = sourcePlacementLabel
    ? {
        ...sourcePlacementLabel,
        text: sourcePlacementLabel.text === source.label ? label : sourcePlacementLabel.text,
        ...(sourcePlacementLabel.offset ? { offset: clonePoint(sourcePlacementLabel.offset) } : {})
      }
    : { text: label, visible: true };
  const position = clampPoint(
    { x: sourcePlacement.x + offset.x, y: sourcePlacement.y + offset.y },
    options.bounds
  );
  const duplicated: ComponentInstance = {
    ...cloneComponent(source),
    id: newComponentId,
    label
  };
  const placements = project.componentPlacement ?? [];
  const highestZIndex = placements.reduce((highest, placement) => Math.max(highest, placement.zIndex ?? -1), -1);
  const duplicatedPlacement: ComponentPlacement = {
    ...clonePlacement(sourcePlacement),
    componentId: newComponentId,
    ...position,
    label: placementLabel,
    zIndex: highestZIndex + 1,
    locked: false
  };

  return {
    ...project,
    components: [...project.components, duplicated],
    componentPlacement: [...placements, duplicatedPlacement]
  };
}

export function deleteCircuitComponent(project: ProjectDocument, componentId: string): ProjectDocument {
  requireComponent(project, componentId);
  const components = project.components.filter((component) => component.id !== componentId);
  const placements = (project.componentPlacement ?? []).filter((placement) => placement.componentId !== componentId);
  const sourceNets = project.nets ?? [];
  const usedNetIds = new Set(sourceNets.map((net) => net.id));
  const nets: CircuitNet[] = [];

  for (const net of sourceNets) {
    const removedEndpointIds = new Set(
      net.endpoints
        .filter((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === componentId)
        .map((endpoint) => endpoint.id)
    );
    if (removedEndpointIds.size === 0) {
      nets.push(net);
      continue;
    }
    usedNetIds.delete(net.id);
    const fragments = splitNetAfterRemoval(net, removedEndpointIds, new Set(), usedNetIds);
    nets.push(...fragments);
  }

  return withCircuitNets(
    { ...project, componentPlacement: placements },
    nets,
    components
  );
}

export function addCircuitWire(project: ProjectDocument, input: AddCircuitWireInput): ProjectDocument {
  assertNonEmpty(input.netId, "netId");
  assertNonEmpty(input.wireId, "wireId");
  assertNonEmpty(input.color, "color");
  validateEndpoint(input.fromEndpoint, "fromEndpoint");
  validateEndpoint(input.toEndpoint, "toEndpoint");
  const controlPoints = input.controlPoints ?? [];
  validateControlPoints(controlPoints);
  if (input.fromEndpoint.id === input.toEndpoint.id) {
    throw new Error(`Circuit endpoint id "${input.fromEndpoint.id}" cannot identify both ends of a wire.`);
  }
  if (endpointIdentity(input.fromEndpoint) === endpointIdentity(input.toEndpoint)) {
    throw new Error("A circuit wire must connect two different endpoints.");
  }

  const sourceNets = project.nets ?? [];
  if (sourceNets.some((net) => net.wires.some((wire) => wire.id === input.wireId))) {
    throw new Error(`Circuit wire "${input.wireId}" already exists.`);
  }

  const incomingEndpoints = [input.fromEndpoint, input.toEndpoint];
  for (const incoming of incomingEndpoints) {
    const conflicting = sourceNets
      .flatMap((net) => net.endpoints)
      .find((endpoint) => endpoint.id === incoming.id && endpointIdentity(endpoint) !== endpointIdentity(incoming));
    if (conflicting) throw new Error(`Circuit endpoint id "${incoming.id}" already identifies a different terminal.`);
  }

  const selectedIndexes = new Set<number>();
  sourceNets.forEach((net, index) => {
    if (
      net.id === input.netId ||
      net.endpoints.some((endpoint) =>
        incomingEndpoints.some(
          (incoming) => endpoint.id === incoming.id || endpointIdentity(endpoint) === endpointIdentity(incoming)
        )
      )
    ) {
      selectedIndexes.add(index);
    }
  });

  const selectedNets = [...selectedIndexes]
    .sort((left, right) => {
      const leftTarget = sourceNets[left]?.id === input.netId ? -1 : 0;
      const rightTarget = sourceNets[right]?.id === input.netId ? -1 : 0;
      return leftTarget - rightTarget || left - right;
    })
    .map((index) => sourceNets[index]!);
  const base = selectedNets[0];
  const endpointByIdentity = new Map<string, CircuitEndpoint>();
  const endpointIdToIdentity = new Map<string, string>();
  const endpointIdRemap = new Map<string, string>();
  const endpoints: CircuitEndpoint[] = [];

  for (const net of selectedNets) {
    for (const endpoint of net.endpoints) {
      const identity = endpointIdentity(endpoint);
      const idIdentity = endpointIdToIdentity.get(endpoint.id);
      if (idIdentity && idIdentity !== identity) {
        throw new Error(`Circuit endpoint id "${endpoint.id}" is ambiguous.`);
      }
      endpointIdToIdentity.set(endpoint.id, identity);
      const existing = endpointByIdentity.get(identity);
      if (existing) {
        endpointIdRemap.set(endpoint.id, existing.id);
      } else {
        endpointByIdentity.set(identity, endpoint);
        endpointIdRemap.set(endpoint.id, endpoint.id);
        endpoints.push(endpoint);
      }
    }
  }

  const canonicalIncoming = incomingEndpoints.map((endpoint) => {
    const identity = endpointIdentity(endpoint);
    const existing = endpointByIdentity.get(identity);
    if (existing) return existing;
    const cloned = cloneEndpoint(endpoint);
    endpointByIdentity.set(identity, cloned);
    endpointIdToIdentity.set(cloned.id, identity);
    endpointIdRemap.set(cloned.id, cloned.id);
    endpoints.push(cloned);
    return cloned;
  });

  const wires: CircuitWire[] = [];
  const wireIds = new Set<string>();
  for (const net of selectedNets) {
    for (const wire of net.wires) {
      if (wireIds.has(wire.id)) throw new Error(`Circuit wire id "${wire.id}" is ambiguous.`);
      const fromEndpointId = endpointIdRemap.get(wire.fromEndpointId) ?? wire.fromEndpointId;
      const toEndpointId = endpointIdRemap.get(wire.toEndpointId) ?? wire.toEndpointId;
      if (fromEndpointId === toEndpointId) {
        throw new Error(`Merging nets would collapse circuit wire "${wire.id}" onto one endpoint.`);
      }
      wireIds.add(wire.id);
      wires.push({ ...wire, fromEndpointId, toEndpointId });
    }
  }
  wires.push({
    id: input.wireId,
    fromEndpointId: canonicalIncoming[0]!.id,
    toEndpointId: canonicalIncoming[1]!.id,
    color: input.color,
    controlPoints: controlPoints.map(clonePoint)
  });

  const merged: CircuitNet = {
    ...(base ?? { endpoints: [], wires: [] }),
    id: input.netId,
    ...(input.netLabel !== undefined ? { label: input.netLabel } : {}),
    ...(input.netElectrical ? { electrical: { ...input.netElectrical } } : {}),
    endpoints,
    wires
  };
  const insertionIndex = selectedIndexes.size > 0 ? Math.min(...selectedIndexes) : sourceNets.length;
  const nets = sourceNets.filter((_, index) => !selectedIndexes.has(index));
  nets.splice(insertionIndex, 0, merged);
  return withCircuitNets(project, nets);
}

export function reconnectCircuitWire(
  project: ProjectDocument,
  wireId: string,
  input: ReconnectCircuitWireInput
): ProjectDocument {
  const match = findWire(project, wireId);
  const oldFrom = match.net.endpoints.find((endpoint) => endpoint.id === match.wire.fromEndpointId)!;
  const oldTo = match.net.endpoints.find((endpoint) => endpoint.id === match.wire.toEndpointId)!;
  const fromEndpoint = input.fromEndpoint ?? oldFrom;
  const toEndpoint = input.toEndpoint ?? oldTo;
  validateEndpoint(fromEndpoint, "fromEndpoint");
  validateEndpoint(toEndpoint, "toEndpoint");
  if (endpointIdentity(fromEndpoint) === endpointIdentity(toEndpoint)) {
    throw new Error("A circuit wire must connect two different endpoints.");
  }
  const fromUnchanged = endpointIdentity(fromEndpoint) === endpointIdentity(oldFrom);
  const toUnchanged = endpointIdentity(toEndpoint) === endpointIdentity(oldTo);
  if (fromUnchanged && toUnchanged && (input.netId === undefined || input.netId === match.net.id)) return project;

  const sourceNets = project.nets ?? [];
  const usedNetIds = new Set(sourceNets.map((net) => net.id));
  usedNetIds.delete(match.net.id);
  const remainingWires = match.net.wires.filter((wire) => wire.id !== wireId);
  const remainingReferenced = new Set(remainingWires.flatMap((wire) => [wire.fromEndpointId, wire.toEndpointId]));
  const removedEndpointIds = new Set<string>();
  if (!fromUnchanged && !remainingReferenced.has(oldFrom.id)) removedEndpointIds.add(oldFrom.id);
  if (!toUnchanged && !remainingReferenced.has(oldTo.id)) removedEndpointIds.add(oldTo.id);
  const preferredEndpointId = fromUnchanged ? oldFrom.id : toUnchanged ? oldTo.id : undefined;
  const preferredHasRemainingWire = preferredEndpointId ? remainingReferenced.has(preferredEndpointId) : false;
  const reserveOriginalId = !preferredHasRemainingWire;
  const fragments = splitNetAfterRemoval(
    match.net,
    removedEndpointIds,
    new Set([wireId]),
    usedNetIds,
    { preferredEndpointId, reserveOriginalId }
  );

  if (preferredEndpointId && !preferredHasRemainingWire) {
    const endpoint = preferredEndpointId === oldFrom.id ? oldFrom : oldTo;
    fragments.push({
      ...match.net,
      id: match.net.id,
      endpoints: [endpoint],
      wires: []
    });
  }

  const netsWithoutOriginal = sourceNets.filter((_, index) => index !== match.netIndex);
  netsWithoutOriginal.splice(match.netIndex, 0, ...fragments);
  const temporaryProject = { ...project, nets: netsWithoutOriginal };
  return addCircuitWire(temporaryProject, {
    netId: input.netId ?? match.net.id,
    wireId,
    fromEndpoint,
    toEndpoint,
    color: match.wire.color,
    controlPoints: match.wire.controlPoints
  });
}

export function deleteCircuitWire(project: ProjectDocument, wireId: string): ProjectDocument {
  const match = findWire(project, wireId);
  const sourceNets = project.nets ?? [];
  const usedNetIds = new Set(sourceNets.map((net) => net.id));
  usedNetIds.delete(match.net.id);
  const fragments = splitNetAfterRemoval(match.net, new Set(), new Set([wireId]), usedNetIds);
  const nets = sourceNets.filter((_, index) => index !== match.netIndex);
  nets.splice(match.netIndex, 0, ...fragments);
  return withCircuitNets(project, nets);
}

export function updateCircuitWire(
  project: ProjectDocument,
  wireId: string,
  input: UpdateCircuitWireInput
): ProjectDocument {
  const match = findWire(project, wireId);
  if (input.color !== undefined) assertNonEmpty(input.color, "color");
  if (input.controlPoints !== undefined) validateControlPoints(input.controlPoints);
  const color = input.color ?? match.wire.color;
  const controlPoints = input.controlPoints?.map(clonePoint) ?? match.wire.controlPoints;
  const pointsUnchanged =
    controlPoints.length === match.wire.controlPoints.length &&
    controlPoints.every(
      (point, index) => point.x === match.wire.controlPoints[index]?.x && point.y === match.wire.controlPoints[index]?.y
    );
  if (color === match.wire.color && pointsUnchanged) return project;

  const nets = (project.nets ?? []).map((net, netIndex) =>
    netIndex === match.netIndex
      ? {
          ...net,
          wires: net.wires.map((wire, wireIndex) =>
            wireIndex === match.wireIndex ? { ...wire, color, controlPoints } : wire
          )
        }
      : net
  );
  return { ...project, nets };
}

export function createCircuitHistory(present: ProjectDocument, limit = defaultHistoryLimit): CircuitHistory {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Circuit history limit must be a positive integer.");
  return { past: [], present, future: [], limit };
}

export function circuitHistoryForProject(history: CircuitHistory, project: ProjectDocument): CircuitHistory {
  if (history.present === project) return history;
  const { simulationState: _previousSnapshot, ...previous } = history.present;
  const { simulationState: _currentSnapshot, ...current } = project;
  const fields = Object.keys(current) as (keyof typeof current)[];
  if (fields.length === Object.keys(previous).length &&
    fields.every(field => Object.hasOwn(previous, field) && Object.is(previous[field], current[field]))) {
    return { ...history, present: project };
  }
  return createCircuitHistory(project, history.limit);
}

export function commitCircuitHistory(
  history: CircuitHistory,
  next: ProjectDocument,
  options: CircuitHistoryCommitOptions = {}
): CircuitHistory {
  if (next === history.present) return history;
  const coalesce =
    options.coalescingKey !== undefined && options.coalescingKey === history.coalescingKey;
  const past = coalesce
    ? history.past
    : [...history.past, history.present].slice(-history.limit);
  return {
    ...history,
    past,
    present: next,
    future: [],
    ...(options.coalescingKey !== undefined ? { coalescingKey: options.coalescingKey } : { coalescingKey: undefined })
  };
}

export function endCircuitHistoryCoalescing(history: CircuitHistory): CircuitHistory {
  if (history.coalescingKey === undefined) return history;
  return { ...history, coalescingKey: undefined };
}

export function undoCircuitHistory(history: CircuitHistory): CircuitHistory {
  const previous = history.past.at(-1);
  if (!previous) return endCircuitHistoryCoalescing(history);
  return {
    ...history,
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, history.limit),
    coalescingKey: undefined
  };
}

export function redoCircuitHistory(history: CircuitHistory): CircuitHistory {
  const next = history.future[0];
  if (!next) return endCircuitHistoryCoalescing(history);
  return {
    ...history,
    past: [...history.past, history.present].slice(-history.limit),
    present: next,
    future: history.future.slice(1),
    coalescingKey: undefined
  };
}
