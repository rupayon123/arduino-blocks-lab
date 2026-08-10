import { describe, expect, it } from "vitest";
import { starterProjects } from "@abl/catalog";
import { createWokwiDiagram, unsupportedWokwiBoard, unsupportedWokwiComponents } from "./wokwiExport";

describe("createWokwiDiagram", () => {
  it("uses the Arduino Uno's built-in D13 LED without exporting external parts", () => {
    const project = {
      ...starterProjects.blink,
      components: starterProjects.blink.components.map((component) => ({
        ...component,
        label: "Renamed board LED"
      }))
    };
    const diagram = createWokwiDiagram(project);

    expect(project.components[0]?.values?.builtIn).toBe(true);
    expect(diagram.parts).toEqual([
      expect.objectContaining({ type: "wokwi-arduino-uno", id: "uno" })
    ]);
    expect(diagram.connections).toEqual([]);
  });

  it("exports servo knob with servo and potentiometer wiring", () => {
    const diagram = createWokwiDiagram(starterProjects.servoKnob);

    expect(diagram.parts.map((part) => part.type)).toEqual(expect.arrayContaining(["wokwi-potentiometer", "wokwi-servo"]));
    expect(diagram.connections.some((connection) => connection[0] === "uno:A0")).toBe(true);
    expect(diagram.connections.some((connection) => connection[0] === "uno:9")).toBe(true);
  });

  it("exports the canonical external LED net through one explicit resistor", () => {
    const diagram = createWokwiDiagram({
      ...starterProjects.externalLed,
      components: starterProjects.externalLed.components.map((component) => (
        component.componentId === "led" ? { ...component, label: "Built-in LED" } : component
      ))
    });

    expect(diagram.parts.filter((part) => part.type === "wokwi-resistor")).toHaveLength(1);
    expect(diagram.parts).toContainEqual(expect.objectContaining({ type: "wokwi-resistor", attrs: { value: "220" } }));
    expect(diagram.connections).toEqual(
      expect.arrayContaining([
        ["uno:8", expect.stringMatching(/:1$/), "#ef4444", []],
        [expect.stringMatching(/:2$/), expect.stringMatching(/:A$/), "#ef4444", []],
        [expect.stringMatching(/:C$/), "uno:GND.1", "#111827", []]
      ])
    );
    expect(unsupportedWokwiComponents(starterProjects.externalLed)).toEqual([]);
  });

  it("does not add an unconnected synthetic resistor to a canonical direct LED net", () => {
    const led = starterProjects.externalLed.components.find((component) => component.componentId === "led")!;
    const diagram = createWokwiDiagram({
      ...starterProjects.externalLed,
      name: "Canonical direct LED",
      components: [led],
      pinAssignments: [
        { id: "direct-led-drive", componentId: led.id, pin: "signal", boardPin: "8" },
        { id: "direct-led-ground", componentId: led.id, pin: "ground", boardPin: "GND" }
      ],
      connections: [
        { id: "direct-led-drive", componentId: led.id, pin: "signal", boardPin: "8" },
        { id: "direct-led-ground", componentId: led.id, pin: "ground", boardPin: "GND" }
      ],
      nets: [
        {
          id: "direct-led-drive-net",
          label: "D8 direct to LED anode",
          endpoints: [
            { id: "direct-led-d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
            { id: "direct-led-anode", kind: "component-pin", componentId: led.id, pin: "signal" }
          ],
          wires: [
            {
              id: "direct-led-drive-wire",
              fromEndpointId: "direct-led-d8",
              toEndpointId: "direct-led-anode",
              color: "#ef4444",
              controlPoints: []
            }
          ]
        },
        {
          id: "direct-led-ground-net",
          label: "LED cathode to ground",
          endpoints: [
            { id: "direct-led-cathode", kind: "component-pin", componentId: led.id, pin: "ground" },
            { id: "direct-led-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" }
          ],
          wires: [
            {
              id: "direct-led-ground-wire",
              fromEndpointId: "direct-led-cathode",
              toEndpointId: "direct-led-gnd",
              color: "#111827",
              controlPoints: []
            }
          ]
        }
      ],
      componentPlacement: [{ componentId: led.id, x: 42.5, y: 25 }]
    });

    expect(diagram.parts.filter((part) => part.type === "wokwi-resistor")).toEqual([]);
    expect(diagram.parts.find((part) => part.id === led.id)).toMatchObject({
      type: "wokwi-led",
      left: 425,
      top: 170
    });
    expect(diagram.connections).toEqual([
      ["uno:8", `${led.id}:A`, "#ef4444", []],
      [`${led.id}:C`, "uno:GND.1", "#111827", []]
    ]);
  });

  it("preserves direct-editor component position and rotation in Wokwi coordinates", () => {
    const component = starterProjects.externalLed.components[0]!;
    const diagram = createWokwiDiagram({
      ...starterProjects.externalLed,
      componentPlacement: [
        {
          componentId: component.id,
          x: 42.5,
          y: 25,
          orientation: { rotation: 90 }
        }
      ]
    });

    expect(diagram.parts.find((part) => part.id === component.id.replace(/[^a-zA-Z0-9_]/g, "_"))).toMatchObject({
      left: 425,
      top: 170,
      rotate: 90
    });
  });

  it("exports the Weather LCD starter with DHT22 and I2C LCD wiring", () => {
    const diagram = createWokwiDiagram(starterProjects.dhtDisplay);

    expect(diagram.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "wokwi-dht22", attrs: expect.objectContaining({ temperature: "22", humidity: "45" }) }),
      expect.objectContaining({ type: "wokwi-lcd1602", attrs: expect.objectContaining({ pins: "i2c", i2cAddress: "0x27" }) })
    ]));
    expect(diagram.connections).toEqual(expect.arrayContaining([
      ["uno:A4", expect.stringMatching(/:SDA$/), expect.any(String), []],
      ["uno:A5", expect.stringMatching(/:SCL$/), expect.any(String), []]
    ]));
    expect(unsupportedWokwiComponents(starterProjects.dhtDisplay)).toEqual([]);
  });

  it.each([
    ["arduino-nano", "wokwi-arduino-nano", "nano"],
    ["arduino-mega", "wokwi-arduino-mega", "mega"]
  ])("exports the selected %s board and board-specific pin ids", (boardId, boardType, boardPartId) => {
    const diagram = createWokwiDiagram({ ...starterProjects.servoKnob, boardId });

    expect(diagram.parts[0]).toMatchObject({ type: boardType, id: boardPartId });
    expect(diagram.connections.some((connection) => connection[0] === `${boardPartId}:A0`)).toBe(true);
    expect(diagram.connections.some((connection) => connection[0] === `${boardPartId}:9`)).toBe(true);
    expect(diagram.connections.some((connection) => connection[0] === `${boardPartId}:5V`)).toBe(true);
    expect(diagram.connections.some((connection) => connection[0] === `${boardPartId}:GND.1`)).toBe(true);
  });

  it("refuses to disguise an unsupported project board as an Uno", () => {
    const project = { ...starterProjects.blink, boardId: "custom-board" };

    expect(unsupportedWokwiBoard(project)).toBe("custom-board");
    expect(() => createWokwiDiagram(project)).toThrow("Wokwi export does not support board custom-board.");
  });
});
