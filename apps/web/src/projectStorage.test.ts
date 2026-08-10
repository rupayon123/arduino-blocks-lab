import { describe, expect, it } from "vitest";
import type { CircuitNet, ProjectDocument } from "@abl/block-schema";
import { goldenProjects } from "@abl/catalog";
import {
  currentProjectSchemaVersion,
  isProjectDocument,
  migrateProjectToCurrentVersion,
  parseStoredProject,
  parseStoredProjectResult,
  serializeProject,
  synchronizeLegacyWiringToNets
} from "./projectStorage";

function canonicalTopology(project: ProjectDocument) {
  return (project.nets ?? []).map((net) => ({
    id: net.id,
    endpoints: net.endpoints.map((endpoint) => {
      if (endpoint.kind === "board-pin") return `board:${endpoint.boardId}:${endpoint.pin}`;
      if (endpoint.kind === "component-pin") return `component:${endpoint.componentId}:${endpoint.pin}`;
      if (endpoint.kind === "breadboard-hole") return `hole:${endpoint.breadboardId}:${endpoint.hole}`;
      if (endpoint.kind === "breadboard-rail") return `rail:${endpoint.breadboardId}:${endpoint.rail}:${endpoint.segment ?? ""}`;
      return `loose:${endpoint.id}`;
    }).sort()
  })).sort((left, right) => left.id.localeCompare(right.id));
}

const legacyProject: ProjectDocument = {
  schemaVersion: "1.0.0",
  name: "Saved Blink",
  boardId: "arduino-uno",
  components: [
    {
      id: "led_1",
      componentId: "led",
      label: "LED",
      pins: { signal: 13 }
    }
  ],
  program: [{ kind: "digital-write", componentId: "led_1", value: "HIGH" }],
  blocksXml: "<xml />"
};

const componentNet: CircuitNet = {
  id: "net-component-junction",
  label: "LED current path",
  electrical: { signalType: "passive", direction: "passive" },
  endpoints: [
    { id: "resistor-out", kind: "component-pin", componentId: "resistor_1", pin: "2" },
    { id: "led-anode", kind: "component-pin", componentId: "led_1", pin: "anode" },
    { id: "breadboard-e10", kind: "breadboard-hole", breadboardId: "bb-main", hole: "E10" }
  ],
  wires: [
    {
      id: "wire-resistor-hole",
      fromEndpointId: "resistor-out",
      toEndpointId: "breadboard-e10",
      color: "#f59e0b",
      controlPoints: [{ x: 35, y: 40 }]
    },
    {
      id: "wire-hole-led",
      fromEndpointId: "breadboard-e10",
      toEndpointId: "led-anode",
      color: "#f59e0b",
      controlPoints: [
        { x: 45, y: 40 },
        { x: 45, y: 52 }
      ]
    }
  ]
};

const versionTwoProject: ProjectDocument = {
  schemaVersion: "2.0.0",
  name: "Breadboard LED",
  boardId: "arduino-uno",
  components: [
    {
      id: "resistor_1",
      componentId: "resistor",
      label: "LED resistor",
      pins: { "1": "5V", "2": "junction" },
      values: { resistanceOhms: 220 },
      configuration: { tolerancePercent: 5 }
    },
    {
      id: "led_1",
      componentId: "led",
      label: "Red LED",
      pins: { anode: "junction", cathode: "GND" },
      values: { forwardVoltage: 2 }
    }
  ],
  program: [],
  componentPlacement: [
    {
      componentId: "resistor_1",
      x: 32,
      y: 40,
      rotation: 90,
      layer: "breadboard",
      orientation: { rotation: 90, flipHorizontal: true },
      label: { text: "R1 · 220 Ω", visible: true, offset: { x: 2, y: -4 } },
      zIndex: 3,
      locked: false
    },
    {
      componentId: "led_1",
      x: 54,
      y: 52,
      rotation: 0,
      layer: "breadboard",
      orientation: { rotation: 0 },
      label: { text: "D1", visible: false }
    }
  ],
  nets: [
    {
      id: "net-positive-rail",
      label: "+5V rail",
      electrical: { signalType: "power", direction: "source", nominalVoltage: 5 },
      endpoints: [
        { id: "uno-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
        { id: "bb-positive", kind: "breadboard-rail", breadboardId: "bb-main", rail: "positive", segment: "top" },
        { id: "resistor-in", kind: "component-pin", componentId: "resistor_1", pin: "1" }
      ],
      wires: [
        {
          id: "wire-uno-rail",
          fromEndpointId: "uno-5v",
          toEndpointId: "bb-positive",
          color: "#dc2626",
          controlPoints: [{ x: 20, y: 12 }]
        },
        {
          id: "wire-rail-resistor",
          fromEndpointId: "bb-positive",
          toEndpointId: "resistor-in",
          color: "#dc2626",
          controlPoints: []
        }
      ]
    },
    componentNet,
    {
      id: "net-loose-probe",
      endpoints: [
        { id: "uno-d2", kind: "board-pin", boardId: "arduino-uno", pin: "2" },
        { id: "probe-tip", kind: "loose-end", x: 72, y: 18, label: "Probe" }
      ],
      wires: [
        {
          id: "wire-probe",
          fromEndpointId: "uno-d2",
          toEndpointId: "probe-tip",
          color: "#16a34a",
          controlPoints: [{ x: 60, y: 18 }]
        }
      ]
    }
  ]
};

describe("project storage", () => {
  it("opens and round-trips every golden project as schema v2 without changing canonical topology", () => {
    for (const golden of goldenProjects) {
      const migrated = migrateProjectToCurrentVersion(golden.project);
      const restored = parseStoredProject(serializeProject(golden.project));

      expect(migrated.schemaVersion, golden.id).toBe(currentProjectSchemaVersion);
      expect(isProjectDocument(migrated), golden.id).toBe(true);
      expect(restored?.schemaVersion, golden.id).toBe(currentProjectSchemaVersion);
      expect(restored?.boardId, golden.id).toBe("arduino-uno");
      expect(canonicalTopology(migrated), golden.id).toEqual(canonicalTopology(golden.project));
      expect(canonicalTopology(restored!), golden.id).toEqual(canonicalTopology(golden.project));
      expect(restored?.pinAssignments, golden.id).toEqual(restored?.connections);
    }
  });

  it("round-trips a legacy project through schema version 2", () => {
    const stored = serializeProject(legacyProject);
    const serialized = JSON.parse(stored) as ProjectDocument;
    const restored = parseStoredProject(stored);

    expect(serialized.schemaVersion).toBe(currentProjectSchemaVersion);
    expect(isProjectDocument(serialized)).toBe(true);
    expect(serialized.nets).toHaveLength(1);
    expect(restored?.name).toBe("Saved Blink");
    expect(restored?.components[0]?.pins.signal).toBe(13);
    expect(restored?.componentPlacement?.[0]?.orientation).toEqual({
      rotation: 0,
      flipHorizontal: false,
      flipVertical: false
    });
  });

  it("migrates version 1 direct connections when pin assignments are absent", () => {
    const connected: ProjectDocument = {
      ...legacyProject,
      components: [{ ...legacyProject.components[0]!, pins: { signal: 8 } }],
      connections: [{ id: "legacy-wire", componentId: "led_1", pin: "signal", boardPin: "D9" }]
    };

    const result = parseStoredProjectResult(JSON.stringify(connected));

    expect(result.status).toBe("ok");
    expect(result.migratedFrom).toBe("1.0.0");
    expect(result.project?.components[0]?.pins.signal).toBe("9");
    expect(result.project?.nets?.[0]).toMatchObject({
      id: "net:arduino-uno:9",
      endpoints: expect.arrayContaining([
        expect.objectContaining({ kind: "board-pin", pin: "9" }),
        expect.objectContaining({ kind: "component-pin", componentId: "led_1", pin: "signal" })
      ])
    });
  });

  it("deterministically migrates shared direct connections into one multi-endpoint net", () => {
    const sharedPinProject: ProjectDocument = {
      ...legacyProject,
      schemaVersion: "1.1.0",
      components: [
        { id: "led_a", componentId: "led", label: "A", pins: { signal: 4 } },
        { id: "led_b", componentId: "led", label: "B", pins: { signal: 5 } }
      ],
      pinAssignments: [
        { id: "b", componentId: "led_b", pin: "signal", boardPin: "D13" },
        { id: "a", componentId: "led_a", pin: "signal", boardPin: "13" }
      ],
      connections: []
    };

    const first = serializeProject(sharedPinProject);
    const second = serializeProject(sharedPinProject);
    const migrated = JSON.parse(first) as ProjectDocument;

    expect(first).toBe(second);
    expect(migrated.schemaVersion).toBe("2.0.0");
    expect(migrated.nets).toHaveLength(1);
    expect(migrated.nets?.[0]?.id).toBe("net:arduino-uno:13");
    expect(migrated.nets?.[0]?.endpoints).toHaveLength(3);
    expect(migrated.nets?.[0]?.wires).toHaveLength(2);
    expect(migrated.nets?.[0]?.electrical?.signalType).toBe("digital");
    expect(
      migrated.nets?.[0]?.endpoints.find((endpoint) => endpoint.kind === "board-pin")?.electrical?.signalType
    ).toBe("digital");
    expect(migrated.components.map((component) => component.pins.signal)).toEqual(["13", "13"]);
  });

  it("classifies explicit bus aliases without treating their shared numeric pins as buses", () => {
    const busProject: ProjectDocument = {
      ...legacyProject,
      components: [{ ...legacyProject.components[0]!, pins: { signal: "SCK" } }],
      connections: [{ id: "clock", componentId: "led_1", pin: "signal", boardPin: "SCK" }]
    };

    const migrated = JSON.parse(serializeProject(busProject)) as ProjectDocument;

    expect(migrated.nets?.[0]?.electrical?.signalType).toBe("spi");
    expect(migrated.nets?.[0]?.endpoints).toContainEqual(
      expect.objectContaining({
        kind: "board-pin",
        pin: "SCK",
        electrical: expect.objectContaining({ signalType: "spi" })
      })
    );
  });

  it("round-trips rails, resistor values, component-to-component nets, labels, and wire control points", () => {
    const restored = parseStoredProject(serializeProject(versionTwoProject));

    expect(restored?.schemaVersion).toBe("2.0.0");
    expect(restored?.components[0]?.values).toEqual({ resistanceOhms: 220 });
    expect(restored?.components[0]?.configuration).toEqual({ tolerancePercent: 5 });
    expect(restored?.componentPlacement?.[0]).toMatchObject({
      orientation: { rotation: 90, flipHorizontal: true },
      label: { text: "R1 · 220 Ω", visible: true, offset: { x: 2, y: -4 } }
    });
    expect(restored?.nets?.find((net) => net.id === "net-positive-rail")?.endpoints).toContainEqual(
      expect.objectContaining({ kind: "breadboard-rail", rail: "positive", segment: "top" })
    );
    expect(restored?.nets?.find((net) => net.id === componentNet.id)).toEqual(componentNet);
    expect(restored?.nets?.find((net) => net.id === "net-loose-probe")?.endpoints).toContainEqual(
      expect.objectContaining({ kind: "loose-end", label: "Probe" })
    );
  });

  it("reconciles legacy wiring edits into v2 nets without flattening rich topology", () => {
    const loaded = parseStoredProject(serializeProject(versionTwoProject));
    expect(loaded).toBeDefined();

    const edited: ProjectDocument = {
      ...loaded!,
      components: loaded!.components.map((component) =>
        component.id === "resistor_1"
          ? { ...component, pins: { ...component.pins, "1": "3V3" } }
          : component
      ),
      connections: loaded!.connections?.map((connection) =>
        connection.componentId === "resistor_1" && connection.pin === "1"
          ? { ...connection, boardPin: "3V3" }
          : connection
      ),
      pinAssignments: loaded!.pinAssignments?.map((assignment) =>
        assignment.componentId === "resistor_1" && assignment.pin === "1"
          ? { ...assignment, boardPin: "3V3" }
          : assignment
      )
    };

    const synchronized = synchronizeLegacyWiringToNets(edited);
    const restored = parseStoredProject(serializeProject(edited));
    const oldRail = restored?.nets?.find((net) => net.id === "net-positive-rail");
    const newPowerNet = restored?.nets?.find((net) => net.id === "net:arduino-uno:3v3");

    expect(synchronized.nets?.find((net) => net.id === componentNet.id)).toEqual(componentNet);
    expect(restored?.nets?.find((net) => net.id === componentNet.id)).toEqual(componentNet);
    expect(oldRail?.endpoints).toEqual([
      expect.objectContaining({ id: "uno-5v", kind: "board-pin", pin: "5V" }),
      expect.objectContaining({ id: "bb-positive", kind: "breadboard-rail", rail: "positive" })
    ]);
    expect(oldRail?.wires).toEqual([
      expect.objectContaining({
        id: "wire-uno-rail",
        fromEndpointId: "uno-5v",
        toEndpointId: "bb-positive",
        controlPoints: [{ x: 20, y: 12 }]
      })
    ]);
    expect(newPowerNet?.endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "board-pin", pin: "3V3" }),
        expect.objectContaining({ kind: "component-pin", componentId: "resistor_1", pin: "1" })
      ])
    );
    expect(restored?.components.find((component) => component.id === "resistor_1")?.pins["1"]).toBe("3V3");
  });

  it("preserves a component pin routed through a series resistor", () => {
    const seriesProject: ProjectDocument = {
      schemaVersion: "2.0.0",
      name: "Series LED",
      boardId: "arduino-uno",
      components: [
        { id: "led_1", componentId: "led", label: "LED", pins: { signal: 8 } },
        { id: "resistor_1", componentId: "resistor", label: "R1", pins: { a: 8, b: "NC", resistance: 220 } }
      ],
      program: [],
      pinAssignments: [{ id: "legacy-led", componentId: "led_1", pin: "signal", boardPin: "8" }],
      connections: [{ id: "legacy-led", componentId: "led_1", pin: "signal", boardPin: "8" }],
      nets: [
        {
          id: "drive",
          endpoints: [
            { id: "d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
            { id: "r1-a", kind: "component-pin", componentId: "resistor_1", pin: "a" }
          ],
          wires: [{ id: "drive-wire", fromEndpointId: "d8", toEndpointId: "r1-a", color: "red", controlPoints: [] }]
        },
        {
          id: "series",
          endpoints: [
            { id: "r1-b", kind: "component-pin", componentId: "resistor_1", pin: "b" },
            { id: "led-anode", kind: "component-pin", componentId: "led_1", pin: "signal" }
          ],
          wires: [{ id: "series-wire", fromEndpointId: "r1-b", toEndpointId: "led-anode", color: "red", controlPoints: [] }]
        }
      ]
    };

    const synchronized = synchronizeLegacyWiringToNets(seriesProject);

    expect(synchronized.nets).toHaveLength(2);
    expect(synchronized.nets?.find((net) => net.id === "series")?.endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "component-pin", componentId: "resistor_1", pin: "b" }),
        expect.objectContaining({ kind: "component-pin", componentId: "led_1", pin: "signal" })
      ])
    );
    expect(synchronized.nets?.some((net) =>
      net.endpoints.some((endpoint) => endpoint.kind === "board-pin" && endpoint.pin === "8") &&
      net.endpoints.some((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === "led_1")
    )).toBe(false);
  });

  it("recovers valid project data when optional circuit fields are partially corrupt", () => {
    const corrupt = {
      ...versionTwoProject,
      nets: [componentNet, { id: "broken", endpoints: [{ id: "only-one", kind: "loose-end", x: 0, y: 0 }], wires: [] }],
      componentPlacement: [...(versionTwoProject.componentPlacement ?? []), { componentId: "bad", x: "left", y: 2 }],
      simulationState: { pinValues: { "13": { impossible: true } } }
    };

    const result = parseStoredProjectResult(JSON.stringify(corrupt));

    expect(result.status).toBe("recovered");
    expect(result.project?.nets).toEqual([componentNet]);
    expect(result.project?.componentPlacement).toHaveLength(2);
    expect(result.project?.simulationState).toMatchObject({ running: false, serialLog: [] });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("invalid entry from nets"),
        expect.stringContaining("invalid entry from componentPlacement"),
        expect.stringContaining("simulationState")
      ])
    );
    expect(parseStoredProject(JSON.stringify(corrupt))?.name).toBe(versionTwoProject.name);
  });

  it("reports a forward-version warning without mutating or opening the document", () => {
    const raw = JSON.stringify({ ...versionTwoProject, schemaVersion: "3.0.0" });
    const result = parseStoredProjectResult(raw);

    expect(result).toMatchObject({
      status: "unsupported-version",
      sourceVersion: "3.0.0"
    });
    expect(result.project).toBeUndefined();
    expect(result.warnings[0]).toContain("newer than supported 2.0.0");
    expect(parseStoredProject(raw)).toBeUndefined();
  });

  it("rejects unrecoverable or malformed project data through the compatibility API", () => {
    expect(parseStoredProject("{nope")).toBeUndefined();
    expect(parseStoredProjectResult("{nope")).toMatchObject({ status: "invalid" });
    expect(isProjectDocument({ schemaVersion: "1.0.0", name: "Bad" })).toBe(false);
    expect(isProjectDocument({ ...versionTwoProject, nets: undefined })).toBe(false);
    expect(parseStoredProject(JSON.stringify({ ...legacyProject, components: "broken" }))).toBeUndefined();
  });
});
