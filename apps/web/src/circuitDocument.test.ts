import type { CircuitEndpoint, CircuitNet, ProjectDocument } from "@abl/block-schema";
import { catalog, starterProjects } from "@abl/catalog";
import { generateSketch } from "@abl/codegen";
import { describe, expect, it } from "vitest";
import {
  addCircuitComponent,
  addCircuitWire,
  circuitHistoryForProject,
  clampCircuitComponentPlacement,
  commitCircuitHistory,
  createCircuitHistory,
  deleteCircuitComponent,
  deleteCircuitWire,
  duplicateCircuitComponent,
  endCircuitHistoryCoalescing,
  moveCircuitComponent,
  reconnectCircuitWire,
  redoCircuitHistory,
  rotateCircuitComponent,
  selectCircuitComponent,
  selectCircuitWire,
  simulationWiringTopology,
  undoCircuitHistory,
  updateCircuitWire
} from "./circuitDocument";
import { parseStoredProject, serializeProject } from "./projectStorage";

it.each([
  ["button", "signal", starterProjects.buttonLed, "button-input-wire"],
  ["potentiometer", "signal", starterProjects.servoKnob, "servo-knob-wiper-wire"],
  ["servo", "signal", starterProjects.servoKnob, "servo-knob-signal-wire"],
  ["neopixel-strip", "signal", starterProjects.neopixelAnimation, "neopixel-data-wire"],
  ["buzzer", "signal", starterProjects.toneTiming, "tone-signal-wire"],
  ["dht22", "signal", starterProjects.dhtDisplay, "weather-dht-signal-wire"],
  ["ultrasonic-hcsr04", "trigger", starterProjects.ultrasonicDistance, "ultrasonic-trigger-wire"],
  ["ultrasonic-hcsr04", "echo", starterProjects.ultrasonicDistance, "ultrasonic-echo-wire"]
] as const)("keeps the %s program pin after removing %s wiring and reopening", (componentId, terminal, wired, wire) => {
  const expected = generateSketch(wired, catalog).code;
  const open = deleteCircuitWire(wired, wire);
  const component = open.components.find((part) => part.componentId === componentId)!;
  expect(component.pins[terminal]).toBe("NC");
  expect(generateSketch(open, catalog).code).toBe(expected);

  const reopened = parseStoredProject(serializeProject(open))!;
  expect(reopened.connections?.some(({ componentId, pin }) => componentId === component.id && pin === terminal)).toBe(false);
  expect(generateSketch(reopened, catalog).code).toBe(expected);
});

it("detects an added board terminal after the existing primary pin without treating a reroute as a topology change", () => {
  const starter = starterProjects.toneTiming;
  const branched = addCircuitWire(starter, {
    netId: "tone-signal",
    wireId: "tone-extra-branch",
    color: "#2563eb",
    controlPoints: [],
    fromEndpoint: { kind: "board-pin", id: "tone-d8", boardId: starter.boardId, pin: "8" },
    toEndpoint: { kind: "board-pin", id: "tone-d9", boardId: starter.boardId, pin: "9" }
  });
  const wired = deleteCircuitWire(branched, "tone-extra-branch");
  const original = simulationWiringTopology(wired.nets);
  const rerouted = updateCircuitWire(wired, "tone-signal-wire", {
    color: "#2563eb", controlPoints: [{ x: 24, y: 32 }]
  });
  expect(simulationWiringTopology(rerouted.nets)).toEqual(original);
  expect(branched.components).toEqual(wired.components);
  expect(branched.connections).toEqual(wired.connections);
  expect(generateSketch(branched, catalog).code).toBe(generateSketch(wired, catalog).code);
  expect(simulationWiringTopology(branched.nets)).not.toEqual(original);
});

function projectFixture(): ProjectDocument {
  return {
    schemaVersion: "2.0.0",
    name: "Circuit editor fixture",
    boardId: "arduino-uno",
    components: [
      {
        id: "led_1",
        componentId: "led",
        label: "Red LED",
        pins: { anode: "13", cathode: "GND" },
        values: { color: "red", forwardVoltage: 2 },
        configuration: { tolerance: 5 }
      },
      {
        id: "button_1",
        componentId: "button",
        label: "Button",
        pins: { signal: "2", ground: "GND" }
      }
    ],
    program: [{ kind: "digital-write", componentId: "led_1", value: "HIGH" }],
    componentPlacement: [
      {
        componentId: "led_1",
        x: 30,
        y: 40,
        rotation: 90,
        layer: "breadboard",
        orientation: { rotation: 90, flipHorizontal: true, flipVertical: false },
        label: { text: "D1 custom", visible: true, offset: { x: 2, y: -3 } },
        zIndex: 4,
        locked: false
      },
      {
        componentId: "button_1",
        x: 60,
        y: 40,
        rotation: 0,
        layer: "breadboard",
        orientation: { rotation: 0 },
        label: { text: "SW1", visible: false },
        zIndex: 2,
        locked: true
      }
    ],
    nets: [
      {
        id: "net-signal",
        label: "LED signal",
        electrical: { signalType: "digital", direction: "output", nominalVoltage: 5 },
        endpoints: [
          { id: "uno-d13", kind: "board-pin", boardId: "arduino-uno", pin: "13" },
          { id: "bb-e10", kind: "breadboard-hole", breadboardId: "bb-main", hole: "E10" },
          { id: "led-anode", kind: "component-pin", componentId: "led_1", pin: "anode" }
        ],
        wires: [
          {
            id: "wire-board-hole",
            fromEndpointId: "uno-d13",
            toEndpointId: "bb-e10",
            color: "#16a34a",
            controlPoints: [{ x: 10, y: 12 }]
          },
          {
            id: "wire-hole-led",
            fromEndpointId: "bb-e10",
            toEndpointId: "led-anode",
            color: "#16a34a",
            controlPoints: [{ x: 20, y: 20 }]
          }
        ]
      },
      {
        id: "net-ground",
        label: "Ground",
        electrical: { signalType: "ground", direction: "not-applicable", nominalVoltage: 0 },
        endpoints: [
          { id: "uno-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "led-cathode", kind: "component-pin", componentId: "led_1", pin: "cathode" }
        ],
        wires: [
          {
            id: "wire-ground",
            fromEndpointId: "uno-gnd",
            toEndpointId: "led-cathode",
            color: "#111827",
            controlPoints: []
          }
        ]
      }
    ],
    connections: [
      { id: "legacy:signal", componentId: "led_1", pin: "anode", boardPin: "13" },
      { id: "legacy:ground", componentId: "led_1", pin: "cathode", boardPin: "GND" }
    ],
    pinAssignments: [
      { id: "legacy:signal", componentId: "led_1", pin: "anode", boardPin: "13" },
      { id: "legacy:ground", componentId: "led_1", pin: "cathode", boardPin: "GND" }
    ]
  };
}

function boardEndpoint(id: string, pin: string): CircuitEndpoint {
  return { id, kind: "board-pin", boardId: "arduino-uno", pin };
}

function componentEndpoint(id: string, componentId: string, pin: string): CircuitEndpoint {
  return { id, kind: "component-pin", componentId, pin };
}

describe("circuit component document operations", () => {
  it("adds an immutable part instance with complete placement defaults and clamping", () => {
    const project = projectFixture();
    const incoming = {
      id: "servo_1",
      componentId: "servo",
      label: "Servo",
      pins: { signal: 9, power: "5V", ground: "GND" },
      values: { angle: 90 }
    };

    const next = addCircuitComponent(project, incoming, {
      x: 140,
      y: -30,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 80 }
    });

    expect(next).not.toBe(project);
    expect(project.components).toHaveLength(2);
    expect(next.components[2]).toEqual(incoming);
    expect(next.components[2]).not.toBe(incoming);
    expect(next.componentPlacement?.[2]).toEqual({
      componentId: "servo_1",
      x: 100,
      y: 0,
      rotation: 0,
      layer: "board",
      orientation: { rotation: 0, flipHorizontal: false, flipVertical: false },
      label: { text: "Servo", visible: true },
      zIndex: 5,
      locked: false
    });
  });

  it("selects components and wires without putting transient selection into the project", () => {
    const project = projectFixture();

    expect(selectCircuitComponent(project, "led_1")).toEqual({ kind: "component", componentId: "led_1" });
    expect(selectCircuitWire(project, "wire-hole-led")).toEqual({
      kind: "wire",
      netId: "net-signal",
      wireId: "wire-hole-led"
    });
    expect(selectCircuitComponent(project, null)).toBeNull();
    expect(() => selectCircuitComponent(project, "missing")).toThrow(/does not exist/u);
  });

  it("moves and clamps a placement without mutating rich placement metadata", () => {
    const project = projectFixture();
    const next = moveCircuitComponent(
      project,
      "led_1",
      { x: 400, y: -20 },
      { minX: 0, minY: 0, maxX: 120, maxY: 90 }
    );

    expect(next.componentPlacement?.[0]).toMatchObject({ x: 120, y: 0, rotation: 90, zIndex: 4 });
    expect(next.componentPlacement?.[0]?.orientation).toEqual({
      rotation: 90,
      flipHorizontal: true,
      flipVertical: false
    });
    expect(next.componentPlacement?.[0]?.label).toEqual({
      text: "D1 custom",
      visible: true,
      offset: { x: 2, y: -3 }
    });
    expect(project.componentPlacement?.[0]).toMatchObject({ x: 30, y: 40 });
  });

  it("clamps existing positions and treats locked parts as immovable", () => {
    const project = projectFixture();
    const outside = {
      ...project,
      componentPlacement: project.componentPlacement?.map((placement) =>
        placement.componentId === "led_1" ? { ...placement, x: -10, y: 500 } : placement
      )
    };
    const clamped = clampCircuitComponentPlacement(outside, "led_1", {
      minX: 0,
      minY: 0,
      maxX: 100,
      maxY: 75
    });

    expect(clamped.componentPlacement?.[0]).toMatchObject({ x: 0, y: 75 });
    expect(moveCircuitComponent(project, "button_1", { x: 3, y: 4 })).toBe(project);
  });

  it("rotates with normalized angles while preserving flip state", () => {
    const project = projectFixture();
    const positioned = {
      ...project,
      componentPlacement: project.componentPlacement?.map((placement) =>
        placement.componentId === "led_1"
          ? { ...placement, rotation: 350, orientation: { ...placement.orientation!, rotation: 350 } }
          : placement
      )
    };
    const next = rotateCircuitComponent(positioned, "led_1", 20);

    expect(next.componentPlacement?.[0]?.rotation).toBe(10);
    expect(next.componentPlacement?.[0]?.orientation).toEqual({
      rotation: 10,
      flipHorizontal: true,
      flipVertical: false
    });
  });

  it("duplicates with a caller-provided id and offset but never copies electrical connections", () => {
    const project = projectFixture();
    const next = duplicateCircuitComponent(project, "led_1", "led_copy_7", {
      offset: { x: 20, y: -80 },
      label: "Backup LED",
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 }
    });

    expect(next.components[2]).toEqual({
      ...project.components[0],
      id: "led_copy_7",
      label: "Backup LED"
    });
    expect(next.components[2]?.values).not.toBe(project.components[0]?.values);
    expect(next.componentPlacement?.[2]).toMatchObject({
      componentId: "led_copy_7",
      x: 50,
      y: 0,
      rotation: 90,
      zIndex: 5,
      locked: false,
      label: { text: "D1 custom", visible: true }
    });
    expect(next.nets?.some((net) =>
      net.endpoints.some((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === "led_copy_7")
    )).toBe(false);
    expect(next.program).toEqual(project.program);
  });

  it("rejects duplicate component ids", () => {
    const project = projectFixture();
    expect(() => duplicateCircuitComponent(project, "led_1", "button_1")).toThrow(/already exists/u);
    expect(() => addCircuitComponent(project, project.components[0]!)).toThrow(/already exists/u);
  });

  it("deletes a component, its endpoints, incident wires, and splits surviving topology", () => {
    const project = projectFixture();
    const bridgeNet: CircuitNet = {
      id: "net-bridge",
      label: "Bridge topology",
      electrical: { signalType: "passive", direction: "passive" },
      endpoints: [
        boardEndpoint("left-board", "2"),
        { id: "left-hole", kind: "breadboard-hole", breadboardId: "bb", hole: "A1" },
        componentEndpoint("bridge-component", "led_1", "anode"),
        { id: "right-hole", kind: "breadboard-hole", breadboardId: "bb", hole: "A2" },
        boardEndpoint("right-board", "GND")
      ],
      wires: [
        { id: "left-a", fromEndpointId: "left-board", toEndpointId: "left-hole", color: "red", controlPoints: [] },
        { id: "left-b", fromEndpointId: "left-hole", toEndpointId: "bridge-component", color: "red", controlPoints: [] },
        { id: "right-a", fromEndpointId: "bridge-component", toEndpointId: "right-hole", color: "black", controlPoints: [] },
        { id: "right-b", fromEndpointId: "right-hole", toEndpointId: "right-board", color: "black", controlPoints: [] }
      ]
    };
    const bridgeProject: ProjectDocument = {
      ...project,
      nets: [bridgeNet],
      connections: [{ id: "old", componentId: "led_1", pin: "anode", boardPin: "2" }],
      pinAssignments: [{ id: "old", componentId: "led_1", pin: "anode", boardPin: "2" }]
    };

    const next = deleteCircuitComponent(bridgeProject, "led_1");

    expect(next.components.map((component) => component.id)).toEqual(["button_1"]);
    expect(next.componentPlacement?.map((placement) => placement.componentId)).toEqual(["button_1"]);
    expect(next.nets?.map((net) => net.id)).toEqual(["net-bridge", "net-bridge:split:1"]);
    expect(next.nets?.map((net) => net.wires.map((wire) => wire.id))).toEqual([["left-a"], ["right-b"]]);
    expect(next.nets?.every((net) => net.label === "Bridge topology")).toBe(true);
    expect(next.nets?.flatMap((net) => net.endpoints).some(
      (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === "led_1"
    )).toBe(false);
    expect(next.connections).toEqual([]);
    expect(next.pinAssignments).toEqual([]);
    expect(bridgeProject.nets?.[0]?.wires).toHaveLength(4);
  });
});

describe("circuit net and wire operations", () => {
  it("adds a typed wire/net and regenerates legacy board-pin projections", () => {
    const project = projectFixture();
    const empty: ProjectDocument = {
      ...project,
      components: project.components.map((component) =>
        component.id === "led_1" ? { ...component, pins: { ...component.pins, anode: "NC" } } : component
      ),
      nets: [],
      connections: [],
      pinAssignments: []
    };
    const from = boardEndpoint("new-d8", "8");
    const to = componentEndpoint("new-led", "led_1", "anode");
    const next = addCircuitWire(empty, {
      netId: "net-new",
      wireId: "wire-new",
      fromEndpoint: from,
      toEndpoint: to,
      color: "#2563eb",
      controlPoints: [{ x: 12, y: 14 }],
      netLabel: "D8 signal",
      netElectrical: { signalType: "digital", direction: "output", nominalVoltage: 5 }
    });

    expect(next.nets?.[0]).toEqual({
      id: "net-new",
      label: "D8 signal",
      electrical: { signalType: "digital", direction: "output", nominalVoltage: 5 },
      endpoints: [from, to],
      wires: [
        {
          id: "wire-new",
          fromEndpointId: "new-d8",
          toEndpointId: "new-led",
          color: "#2563eb",
          controlPoints: [{ x: 12, y: 14 }]
        }
      ]
    });
    expect(next.connections).toEqual([
      {
        id: "legacy:net-new:led_1:anode",
        componentId: "led_1",
        pin: "anode",
        boardPin: "8"
      }
    ]);
    expect(next.pinAssignments).toEqual(next.connections);
    expect(next.pinAssignments).not.toBe(next.connections);
    expect(next.components[0]?.pins.anode).toBe("8");
    expect(next.nets?.[0]?.endpoints[0]).not.toBe(from);
  });

  it("merges existing nets by physical terminal identity while preserving their routed wires", () => {
    const first: CircuitNet = {
      id: "net-a",
      label: "Keep this metadata",
      electrical: { signalType: "digital", direction: "bidirectional" },
      endpoints: [
        boardEndpoint("d2", "2"),
        { id: "hole-a", kind: "breadboard-hole", breadboardId: "bb", hole: "A1" }
      ],
      wires: [
        { id: "wire-a", fromEndpointId: "d2", toEndpointId: "hole-a", color: "red", controlPoints: [{ x: 1, y: 2 }] }
      ]
    };
    const second: CircuitNet = {
      id: "net-b",
      label: "Merged source",
      endpoints: [
        { id: "hole-b", kind: "breadboard-hole", breadboardId: "bb", hole: "B1" },
        componentEndpoint("button-signal", "button_1", "signal")
      ],
      wires: [
        { id: "wire-b", fromEndpointId: "hole-b", toEndpointId: "button-signal", color: "blue", controlPoints: [{ x: 8, y: 9 }] }
      ]
    };
    const project = { ...projectFixture(), nets: [first, second] };
    const next = addCircuitWire(project, {
      netId: "net-a",
      wireId: "wire-join",
      fromEndpoint: { id: "alternate-hole-a-id", kind: "breadboard-hole", breadboardId: "bb", hole: "A1" },
      toEndpoint: { id: "alternate-hole-b-id", kind: "breadboard-hole", breadboardId: "bb", hole: "B1" },
      color: "green"
    });

    expect(next.nets).toHaveLength(1);
    expect(next.nets?.[0]).toMatchObject({
      id: "net-a",
      label: "Keep this metadata",
      electrical: { signalType: "digital", direction: "bidirectional" }
    });
    expect(next.nets?.[0]?.endpoints.map((endpoint) => endpoint.id)).toEqual([
      "d2",
      "hole-a",
      "hole-b",
      "button-signal"
    ]);
    expect(next.nets?.[0]?.wires).toEqual([
      first.wires[0],
      second.wires[0],
      {
        id: "wire-join",
        fromEndpointId: "hole-a",
        toEndpointId: "hole-b",
        color: "green",
        controlPoints: []
      }
    ]);
    expect(project.nets).toHaveLength(2);
  });

  it("rejects self-connections and endpoint id collisions", () => {
    const project = projectFixture();
    expect(() => addCircuitWire(project, {
      netId: "bad",
      wireId: "bad-wire",
      fromEndpoint: boardEndpoint("one", "4"),
      toEndpoint: boardEndpoint("two", "4"),
      color: "red"
    })).toThrow(/different endpoints/u);
    expect(() => addCircuitWire(project, {
      netId: "bad",
      wireId: "bad-wire",
      fromEndpoint: componentEndpoint("uno-d13", "button_1", "signal"),
      toEndpoint: boardEndpoint("other", "4"),
      color: "red"
    })).toThrow(/different terminal/u);
  });

  it("reconnects one end, drops the orphan endpoint, and preserves wire route and identity", () => {
    const project = projectFixture();
    const next = reconnectCircuitWire(project, "wire-board-hole", {
      fromEndpoint: boardEndpoint("uno-d8", "8")
    });
    const signal = next.nets?.find((net) => net.id === "net-signal");
    const wire = signal?.wires.find((candidate) => candidate.id === "wire-board-hole");

    expect(signal?.endpoints.some((endpoint) => endpoint.id === "uno-d13")).toBe(false);
    expect(signal?.endpoints.some((endpoint) => endpoint.id === "uno-d8")).toBe(true);
    expect(wire).toEqual({
      id: "wire-board-hole",
      fromEndpointId: "uno-d8",
      toEndpointId: "bb-e10",
      color: "#16a34a",
      controlPoints: [{ x: 10, y: 12 }]
    });
    expect(next.components[0]?.pins.anode).toBe("8");
    expect(next.connections?.find((connection) => connection.pin === "anode")?.boardPin).toBe("8");
    expect(project.nets?.[0]?.endpoints.some((endpoint) => endpoint.id === "uno-d13")).toBe(true);
  });

  it("deletes a bridge wire and deterministically splits both surviving routed clusters", () => {
    const net: CircuitNet = {
      id: "net-chain",
      label: "Chain",
      electrical: { signalType: "digital", direction: "bidirectional" },
      endpoints: [
        boardEndpoint("a", "2"),
        componentEndpoint("b", "button_1", "signal"),
        { id: "c", kind: "breadboard-hole", breadboardId: "bb", hole: "C1" },
        { id: "d", kind: "loose-end", x: 90, y: 20, label: "probe" }
      ],
      wires: [
        { id: "ab", fromEndpointId: "a", toEndpointId: "b", color: "red", controlPoints: [] },
        { id: "bc", fromEndpointId: "b", toEndpointId: "c", color: "red", controlPoints: [{ x: 4, y: 5 }] },
        { id: "cd", fromEndpointId: "c", toEndpointId: "d", color: "red", controlPoints: [] }
      ]
    };
    const project = { ...projectFixture(), nets: [net] };
    const next = deleteCircuitWire(project, "bc");

    expect(next.nets?.map((candidate) => candidate.id)).toEqual(["net-chain", "net-chain:split:1"]);
    expect(next.nets?.map((candidate) => candidate.wires.map((wire) => wire.id))).toEqual([["ab"], ["cd"]]);
    expect(next.nets?.every((candidate) => candidate.label === "Chain")).toBe(true);
    expect(next.nets?.every((candidate) => candidate.electrical?.signalType === "digital")).toBe(true);
    expect(project.nets?.[0]?.wires.map((wire) => wire.id)).toEqual(["ab", "bc", "cd"]);
  });

  it("removes an empty two-terminal net when its only wire is deleted", () => {
    const project = projectFixture();
    const next = deleteCircuitWire(project, "wire-ground");

    expect(next.nets?.some((net) => net.id === "net-ground")).toBe(false);
    expect(next.connections?.some((connection) => connection.pin === "cathode")).toBe(false);
    expect(next.components[0]?.pins.cathode).toBe("NC");
  });

  it("updates wire color and control points without replacing unrelated topology", () => {
    const project = projectFixture();
    const next = updateCircuitWire(project, "wire-hole-led", {
      color: "#f97316",
      controlPoints: [
        { x: 30, y: 31 },
        { x: 40, y: 42 }
      ]
    });

    expect(next.nets?.[0]?.wires[1]).toEqual({
      id: "wire-hole-led",
      fromEndpointId: "bb-e10",
      toEndpointId: "led-anode",
      color: "#f97316",
      controlPoints: [
        { x: 30, y: 31 },
        { x: 40, y: 42 }
      ]
    });
    expect(next.nets?.[0]?.wires[0]).toBe(project.nets?.[0]?.wires[0]);
    expect(next.nets?.[1]).toBe(project.nets?.[1]);
    expect(project.nets?.[0]?.wires[1]?.color).toBe("#16a34a");
  });
});

describe("bounded circuit history", () => {
  it("preserves undo and redo through simulator snapshots and clears them for a new project", () => {
    const original = projectFixture();
    const edited = moveCircuitComponent(original, "led_1", { x: 50, y: 50 });
    const history = commitCircuitHistory(createCircuitHistory(original, 3), edited);
    const paused = { ...edited, simulationState: { running: false, serialLog: ["LED on"] } };
    const undone = undoCircuitHistory(circuitHistoryForProject(history, paused));
    expect(undone.present).toBe(original);

    const reset = { ...original, simulationState: { stepIndex: 0, serialLog: [] } };
    const redone = redoCircuitHistory(circuitHistoryForProject(undone, reset));
    expect(redone.present).toBe(paused);
    expect(redone.past.at(-1)).toBe(reset);

    const replacement = { ...paused, program: [] };
    expect(circuitHistoryForProject(redone, replacement)).toEqual(createCircuitHistory(replacement, 3));
  });

  it("undoes and redoes committed circuit documents", () => {
    const first = projectFixture();
    const second = moveCircuitComponent(first, "led_1", { x: 50, y: 50 });
    const third = rotateCircuitComponent(second, "led_1", 90);
    const committed = commitCircuitHistory(commitCircuitHistory(createCircuitHistory(first), second), third);

    const undone = undoCircuitHistory(committed);
    expect(undone.present).toBe(second);
    expect(undone.future).toEqual([third]);
    const redone = redoCircuitHistory(undone);
    expect(redone.present).toBe(third);
    expect(redone.past.at(-1)).toBe(second);
  });

  it("coalesces pointer-move commits until an explicit drag boundary", () => {
    const first = projectFixture();
    const dragOne = moveCircuitComponent(first, "led_1", { x: 31, y: 41 });
    const dragTwo = moveCircuitComponent(dragOne, "led_1", { x: 60, y: 70 });
    let history = createCircuitHistory(first);
    history = commitCircuitHistory(history, dragOne, { coalescingKey: "drag:led_1" });
    history = commitCircuitHistory(history, dragTwo, { coalescingKey: "drag:led_1" });

    expect(history.past).toEqual([first]);
    expect(undoCircuitHistory(history).present).toBe(first);

    history = endCircuitHistoryCoalescing(history);
    const nextDrag = moveCircuitComponent(dragTwo, "led_1", { x: 80, y: 80 });
    history = commitCircuitHistory(history, nextDrag, { coalescingKey: "drag:led_1" });
    expect(history.past).toEqual([first, dragTwo]);
  });

  it("enforces its limit and clears redo after a new branch", () => {
    const first = projectFixture();
    const second = moveCircuitComponent(first, "led_1", { x: 40, y: 40 });
    const third = moveCircuitComponent(second, "led_1", { x: 50, y: 50 });
    const fourth = moveCircuitComponent(third, "led_1", { x: 60, y: 60 });
    let history = createCircuitHistory(first, 2);
    history = commitCircuitHistory(history, second);
    history = commitCircuitHistory(history, third);
    history = commitCircuitHistory(history, fourth);
    expect(history.past).toEqual([second, third]);

    history = undoCircuitHistory(history);
    expect(history.future).toEqual([fourth]);
    const branched = rotateCircuitComponent(history.present, "led_1", 45);
    history = commitCircuitHistory(history, branched);
    expect(history.future).toEqual([]);
    expect(history.past).toHaveLength(2);
  });

  it("rejects unusable history limits", () => {
    expect(() => createCircuitHistory(projectFixture(), 0)).toThrow(/positive integer/u);
  });
});
