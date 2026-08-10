import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalog, components, mergeExtensionManifest, parseExtensionManifest } from "../src";

const soilPack = {
  formatVersion: "1.0.0",
  id: "community.soil",
  name: "Community Soil Pack",
  version: "0.1.0",
  components: [
    {
      id: "soil-moisture",
      name: "Soil Moisture Sensor",
      category: "sensor",
      description: "Analog capacitive soil moisture probe.",
      defaultPins: { signal: "A1", power: "5V", ground: "GND" },
      pinLabels: { signal: "Analog pin", power: "5V", ground: "GND" },
      boardPinDirections: { signal: "input", power: "power", ground: "ground" },
      wiring: [
        { label: "Signal", from: "AOUT", to: "{{pins.signal}}" },
        { label: "Power", from: "VCC", to: "5V" },
        { label: "Ground", from: "GND", to: "GND" }
      ],
      runtime: {
        setup: ["pinMode({{pins.signal}}, INPUT);"]
      }
    }
  ]
};

describe("extension manifests", () => {
  it("parses and merges a component pack", () => {
    const parsed = parseExtensionManifest(soilPack);

    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.components?.[0]?.id).toBe("soil-moisture");
    expect(parsed.manifest?.components?.[0]?.boardPinDirections?.signal).toBe("input");
    expect(parsed.manifest?.components?.[0]?.capabilities).toMatchObject({
      visual: { state: "unsupported" },
      simulation: { state: "unsupported" }
    });

    const merged = mergeExtensionManifest(catalog, parsed.manifest!);
    expect(merged.catalog.components.some((component) => component.id === "soil-moisture")).toBe(true);
    expect(merged.warnings).toEqual([]);
  });

  it("rejects malformed packs with useful errors", () => {
    const parsed = parseExtensionManifest({ formatVersion: "2.0.0", id: "Bad Pack", name: "", version: "" });

    expect(parsed.manifest).toBeUndefined();
    expect(parsed.errors).toEqual(
      expect.arrayContaining(["formatVersion must be 1.0.0.", "id must use lowercase pack id syntax.", "name is required.", "version is required."])
    );
  });

  it("rejects unknown board pin directions", () => {
    const parsed = parseExtensionManifest({
      ...soilPack,
      components: [{ ...soilPack.components[0], boardPinDirections: { signal: "sideways" } }]
    });

    expect(parsed.manifest).toBeUndefined();
    expect(parsed.errors).toEqual(["components[0] has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors."]);
  });

  it("validates and preserves explicit visual and simulation capabilities", () => {
    const parsed = parseExtensionManifest({
      ...soilPack,
      components: [
        {
          ...soilPack.components[0],
          capabilities: {
            visual: { state: "supported", features: ["breadboard", "schematic"] },
            simulation: { state: "partial", reason: "Analog voltage only." }
          },
          visual: {
            renderer: "builtin",
            rendererId: "circuit-studio-generic",
            properties: { color: "#7c3f00" }
          },
          simulation: {
            kind: "analog",
            modelId: "community.soil-moisture",
            version: "1.0.0",
            parameters: { minimum: 0, maximum: 1023 }
          }
        }
      ]
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.components?.[0]).toMatchObject({
      capabilities: {
        visual: { state: "supported", features: ["breadboard", "schematic"] },
        simulation: { state: "partial", reason: "Analog voltage only." }
      },
      visual: { renderer: "builtin", rendererId: "circuit-studio-generic" },
      simulation: { kind: "analog", modelId: "community.soil-moisture" }
    });
  });

  it("rejects invalid capability states and descriptors", () => {
    const invalidCapability = parseExtensionManifest({
      ...soilPack,
      components: [
        {
          ...soilPack.components[0],
          capabilities: {
            visual: { state: "magical" },
            simulation: { state: "supported" }
          }
        }
      ]
    });
    const invalidDescriptor = parseExtensionManifest({
      ...soilPack,
      components: [
        {
          ...soilPack.components[0],
          visual: { renderer: "remote-script", rendererId: "unsafe" }
        }
      ]
    });
    const unknownBundledRenderer = parseExtensionManifest({
      ...soilPack,
      components: [
        {
          ...soilPack.components[0],
          visual: { renderer: "web-component", rendererId: "community-soil-probe" }
        }
      ]
    });
    const mismatchedBundledVersion = parseExtensionManifest({
      ...soilPack,
      components: [
        {
          ...soilPack.components[0],
          visual: { renderer: "web-component", rendererId: "wokwi-potentiometer", version: "2.0.0" }
        }
      ]
    });

    expect(invalidCapability.manifest).toBeUndefined();
    expect(invalidCapability.errors).toEqual([
      "components[0] has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors."
    ]);
    expect(invalidDescriptor.manifest).toBeUndefined();
    expect(invalidDescriptor.errors).toEqual([
      "components[0] has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors."
    ]);
    expect(unknownBundledRenderer.manifest).toBeUndefined();
    expect(unknownBundledRenderer.errors).toEqual([
      "components[0] has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors."
    ]);
    expect(mismatchedBundledVersion.manifest).toBeUndefined();
    expect(mismatchedBundledVersion.errors).toEqual([
      "components[0] has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors."
    ]);
  });

  it("declares only locally bundled visual renderers for supported core components", () => {
    const expected = {
      led: ["web-component", "wokwi-led"],
      resistor: ["web-component", "wokwi-resistor"],
      button: ["web-component", "wokwi-pushbutton"],
      potentiometer: ["web-component", "wokwi-potentiometer"],
      servo: ["web-component", "wokwi-servo"],
      "ultrasonic-hcsr04": ["web-component", "wokwi-hc-sr04"],
      dht11: ["web-component", "wokwi-dht22"],
      dht22: ["web-component", "wokwi-dht22"],
      "lcd-1602-i2c": ["web-component", "wokwi-lcd1602"],
      "neopixel-strip": ["custom", "wokwi-neopixel-strip-composite"]
    } as const;

    for (const [componentId, [renderer, rendererId]] of Object.entries(expected)) {
      const component = components.find((candidate) => candidate.id === componentId);
      expect(component?.visual).toMatchObject({ renderer, rendererId, version: "1.9.2" });
    }

    expect(components.find((component) => component.id === "lcd-1602-i2c")?.visual?.properties).toEqual({ pins: "i2c" });
    expect(components.find((component) => component.id === "dht11")?.capabilities?.visual).toMatchObject({
      state: "partial",
      reason: expect.stringContaining("visual approximation only")
    });
  });

  it("warns when a pack replaces an existing definition", () => {
    const parsed = parseExtensionManifest({
      ...soilPack,
      components: [{ ...soilPack.components[0], id: "led", name: "Custom LED" }]
    });

    const merged = mergeExtensionManifest(catalog, parsed.manifest!);
    expect(merged.catalog.components.find((component) => component.id === "led")?.name).toBe("Custom LED");
    expect(merged.warnings).toEqual(["Component led replaced an existing definition."]);
  });

  it("accepts the public soil moisture example pack", () => {
    const sample = JSON.parse(readFileSync(new URL("../../../examples/extensions/soil-moisture-pack.json", import.meta.url), "utf8"));
    const parsed = parseExtensionManifest(sample);

    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.components?.[0]?.id).toBe("soil-moisture");
    expect(parsed.manifest?.lessons?.[0]?.starterProject.name).toBe("Soil Monitor");
    expect(parsed.manifest?.lessons?.[0]?.steps?.[0]?.action).toBe("wire");
    expect(parsed.manifest?.lessons?.[0]?.success?.[0]).toContain("Serial values");
  });

  it("accepts the public classroom sensor example pack", () => {
    const sample = JSON.parse(readFileSync(new URL("../../../examples/extensions/classroom-sensors-pack.json", import.meta.url), "utf8"));
    const parsed = parseExtensionManifest(sample);

    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.components?.map((component) => component.id)).toEqual([
      "water-level-sensor",
      "sound-level-sensor",
      "line-tracking-sensor",
      "tilt-switch"
    ]);
    expect(parsed.manifest?.lessons).toHaveLength(4);

    const merged = mergeExtensionManifest(catalog, parsed.manifest!);
    expect(merged.warnings).toEqual([]);
    expect(merged.catalog.lessons.some((lesson) => lesson.id === "lesson-line-tracker")).toBe(true);
  });

  it("accepts a version 2 starter project when its net list is explicit", () => {
    const parsed = parseExtensionManifest({
      ...soilPack,
      lessons: [
        {
          id: "lesson-v2",
          title: "Version 2 lesson",
          level: "word",
          goal: "Use the circuit net schema.",
          starterProject: {
            schemaVersion: "2.0.0",
            name: "V2 starter",
            boardId: "arduino-uno",
            components: [],
            program: [],
            nets: []
          }
        }
      ]
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.manifest?.lessons?.[0]?.starterProject.schemaVersion).toBe("2.0.0");
  });

  it("rejects invalid guided lesson steps", () => {
    const parsed = parseExtensionManifest({
      ...soilPack,
      lessons: [
        {
          id: "lesson-bad",
          title: "Bad Lesson",
          level: "word",
          goal: "Break parsing.",
          steps: [{ title: "Do it", detail: "Invalid action.", action: "dance" }],
          starterProject: {
            schemaVersion: "1.0.0",
            name: "Bad",
            boardId: "arduino-uno",
            components: [],
            program: []
          }
        }
      ]
    });

    expect(parsed.manifest).toBeUndefined();
    expect(parsed.errors).toEqual(["lessons[0] is missing required lesson or starter project fields."]);
  });
});
