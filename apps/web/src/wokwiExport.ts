import type { ComponentDefinition, ComponentInstance, ProjectDocument, PinValue } from "@abl/block-schema";
import { components as defaultComponents } from "@abl/catalog";

export type WokwiPart = {
  type: string;
  id: string;
  top: number;
  left: number;
  rotate?: number;
  attrs: Record<string, string | number | boolean>;
};

export type WokwiDiagram = {
  version: 1;
  author: string;
  editor: "wokwi";
  parts: WokwiPart[];
  connections: Array<[string, string, string, string[]]>;
};

const signalColors = ["green", "orange", "blue", "purple", "magenta", "cyan"];

type WokwiBoardTarget = {
  type: "wokwi-arduino-uno" | "wokwi-arduino-nano" | "wokwi-arduino-mega";
  id: "uno" | "nano" | "mega";
};

const wokwiBoards: Record<string, WokwiBoardTarget> = {
  "arduino-uno": { type: "wokwi-arduino-uno", id: "uno" },
  "arduino-nano": { type: "wokwi-arduino-nano", id: "nano" },
  "arduino-mega": { type: "wokwi-arduino-mega", id: "mega" }
};

function normalizePin(value: PinValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  const raw = String(value).trim();
  const digital = raw.match(/^D(\d+)$/i);
  return digital?.[1] ?? raw;
}

function digitalBoardPin(board: WokwiBoardTarget, value: PinValue | undefined) {
  const pin = normalizePin(value);
  return pin ? `${board.id}:${pin}` : undefined;
}

function analogBoardPin(board: WokwiBoardTarget, value: PinValue | undefined) {
  const pin = normalizePin(value);
  return pin ? `${board.id}:${pin}` : undefined;
}

function boardGround(board: WokwiBoardTarget) {
  return `${board.id}:GND.1`;
}

function boardPower(board: WokwiBoardTarget) {
  return `${board.id}:5V`;
}

function componentId(instance: ComponentInstance) {
  return instance.id.replace(/[^a-zA-Z0-9_]/g, "_");
}

function projectPlacement(project: ProjectDocument, instance: ComponentInstance, index: number) {
  const placement = project.componentPlacement?.find((candidate) => candidate.componentId === instance.id);
  if (!placement) {
    return {
      left: 260 + (index % 2) * 190,
      top: -120 + Math.floor(index / 2) * 150,
      rotate: 0
    };
  }

  // The direct editor stores positions as percentages on a 1000x680 logical
  // surface. Wokwi's diagram format stores the same scene in pixels.
  return {
    left: Math.round(Math.max(0, Math.min(100, placement.x)) * 10),
    top: Math.round(Math.max(0, Math.min(100, placement.y)) * 6.8),
    rotate: placement.orientation?.rotation ?? placement.rotation ?? 0
  };
}

function pushConnection(connections: WokwiDiagram["connections"], from: string | undefined, to: string | undefined, color: string) {
  if (from && to) connections.push([from, to, color, []]);
}

function emitComponent(
  instance: ComponentInstance,
  index: number,
  project: ProjectDocument,
  board: WokwiBoardTarget,
  connections: WokwiDiagram["connections"],
  synthesizeLedResistor = true
): WokwiPart[] {
  const id = componentId(instance);
  const { left, top, rotate } = projectPlacement(project, instance, index);
  const rotated = rotate ? { rotate } : {};
  const color = signalColors[index % signalColors.length] ?? "green";

  switch (instance.componentId) {
    case "led": {
      if (instance.values?.builtIn === true) {
        return [];
      }
      if (!synthesizeLedResistor) {
        return [{ type: "wokwi-led", id, top, left, ...rotated, attrs: { color: "red" } }];
      }
      const resistorId = `${id}_resistor`;
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${resistorId}:1`, color);
      pushConnection(connections, `${resistorId}:2`, `${id}:A`, color);
      pushConnection(connections, boardGround(board), `${id}:C`, "black");
      return [
        { type: "wokwi-led", id, top, left: left + 70, ...rotated, attrs: { color: "red" } },
        { type: "wokwi-resistor", id: resistorId, top: top + 7, left, ...rotated, attrs: { value: "220" } }
      ];
    }
    case "resistor":
      return [
        {
          type: "wokwi-resistor",
          id,
          top,
          left,
          ...rotated,
          attrs: { value: String(instance.values?.resistance ?? instance.configuration?.resistance ?? instance.pins.resistance ?? 220) }
        }
      ];
    case "rgb-led":
      pushConnection(connections, digitalBoardPin(board, instance.pins.red), `${id}:R`, "red");
      pushConnection(connections, digitalBoardPin(board, instance.pins.green), `${id}:G`, "green");
      pushConnection(connections, digitalBoardPin(board, instance.pins.blue), `${id}:B`, "blue");
      pushConnection(connections, boardGround(board), `${id}:COM`, "black");
      return [{ type: "wokwi-rgb-led", id, top, left, ...rotated, attrs: { common: "cathode" } }];
    case "button":
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${id}:1.l`, color);
      pushConnection(connections, boardGround(board), `${id}:2.l`, "black");
      return [{ type: "wokwi-pushbutton", id, top, left, ...rotated, attrs: {} }];
    case "potentiometer":
      pushConnection(connections, analogBoardPin(board, instance.pins.signal), `${id}:SIG`, color);
      pushConnection(connections, boardPower(board), `${id}:VCC`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{ type: "wokwi-potentiometer", id, top, left, ...rotated, attrs: {} }];
    case "buzzer":
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${id}:1`, color);
      pushConnection(connections, boardGround(board), `${id}:2`, "black");
      return [{ type: "wokwi-buzzer", id, top, left, ...rotated, attrs: {} }];
    case "servo":
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${id}:PWM`, color);
      pushConnection(connections, boardPower(board), `${id}:V+`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{ type: "wokwi-servo", id, top, left, ...rotated, attrs: {} }];
    case "ultrasonic-hcsr04":
      pushConnection(connections, digitalBoardPin(board, instance.pins.trigger), `${id}:TRIG`, "green");
      pushConnection(connections, digitalBoardPin(board, instance.pins.echo), `${id}:ECHO`, "blue");
      pushConnection(connections, boardPower(board), `${id}:VCC`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{ type: "wokwi-hc-sr04", id, top, left, ...rotated, attrs: {} }];
    case "dht11":
    case "dht22":
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${id}:SDA`, color);
      pushConnection(connections, boardPower(board), `${id}:VCC`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{
        type: "wokwi-dht22",
        id,
        top,
        left,
        ...rotated,
        attrs: {
          temperature: String(instance.values?.temperatureC ?? instance.configuration?.temperatureC ?? 22),
          humidity: String(instance.values?.humidity ?? instance.configuration?.humidity ?? 45)
        }
      }];
    case "lcd-1602-i2c":
      pushConnection(connections, analogBoardPin(board, instance.pins.sda ?? "A4"), `${id}:SDA`, "blue");
      pushConnection(connections, analogBoardPin(board, instance.pins.scl ?? "A5"), `${id}:SCL`, "purple");
      pushConnection(connections, boardPower(board), `${id}:VCC`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{
        type: "wokwi-lcd1602",
        id,
        top,
        left,
        ...rotated,
        attrs: { pins: "i2c", i2cAddress: String(instance.pins.address ?? "0x27") }
      }];
    case "neopixel-strip":
      pushConnection(connections, digitalBoardPin(board, instance.pins.signal), `${id}:DIN`, color);
      pushConnection(connections, boardPower(board), `${id}:VCC`, "red");
      pushConnection(connections, boardGround(board), `${id}:GND`, "black");
      return [{ type: "wokwi-neopixel", id, top, left, ...rotated, attrs: { pixels: Number(instance.pins.count ?? 8) } }];
    default:
      return [];
  }
}

function boardEndpoint(board: WokwiBoardTarget, pin: string) {
  const normalized = normalizePin(pin);
  if (["GND", "GROUND"].includes(normalized.toUpperCase())) return boardGround(board);
  if (["5V", "VCC"].includes(normalized.toUpperCase())) return boardPower(board);
  return normalized ? `${board.id}:${normalized}` : undefined;
}

function componentEndpoint(instance: ComponentInstance, pin: string) {
  const id = componentId(instance);
  switch (instance.componentId) {
    case "led":
      return `${id}:${pin === "ground" ? "C" : "A"}`;
    case "resistor":
      return `${id}:${pin === "b" || pin === "2" ? "2" : "1"}`;
    case "rgb-led":
      return `${id}:${pin === "ground" ? "COM" : pin === "red" ? "R" : pin === "green" ? "G" : "B"}`;
    case "button":
      return `${id}:${pin === "ground" ? "2.l" : "1.l"}`;
    case "potentiometer":
      return `${id}:${pin === "power" ? "VCC" : pin === "ground" ? "GND" : "SIG"}`;
    case "buzzer":
      return `${id}:${pin === "ground" ? "2" : "1"}`;
    case "servo":
      return `${id}:${pin === "power" ? "V+" : pin === "ground" ? "GND" : "PWM"}`;
    case "ultrasonic-hcsr04":
      return `${id}:${pin === "trigger" ? "TRIG" : pin === "echo" ? "ECHO" : pin === "power" ? "VCC" : "GND"}`;
    case "dht11":
    case "dht22":
      return `${id}:${pin === "signal" ? "SDA" : pin === "power" ? "VCC" : "GND"}`;
    case "lcd-1602-i2c":
      return `${id}:${pin === "sda" ? "SDA" : pin === "scl" ? "SCL" : pin === "power" ? "VCC" : "GND"}`;
    case "neopixel-strip":
      return `${id}:${pin === "signal" ? "DIN" : pin === "power" ? "VCC" : "GND"}`;
    default:
      return undefined;
  }
}

function emitCanonicalConnections(
  project: ProjectDocument,
  board: WokwiBoardTarget,
  connections: WokwiDiagram["connections"]
) {
  const instancesById = new Map(project.components.map((instance) => [instance.id, instance]));
  for (const net of project.nets ?? []) {
    const endpointsById = new Map(net.endpoints.map((endpoint) => [endpoint.id, endpoint]));
    for (const wire of net.wires) {
      const fromEndpoint = endpointsById.get(wire.fromEndpointId);
      const toEndpoint = endpointsById.get(wire.toEndpointId);
      if (!fromEndpoint || !toEndpoint) continue;
      const endpointPin = (endpoint: typeof fromEndpoint) => {
        if (endpoint.kind === "board-pin") return boardEndpoint(board, endpoint.pin);
        if (endpoint.kind === "component-pin") {
          const instance = instancesById.get(endpoint.componentId);
          return instance ? componentEndpoint(instance, endpoint.pin) : undefined;
        }
        return undefined;
      };
      pushConnection(connections, endpointPin(fromEndpoint), endpointPin(toEndpoint), wire.color || "green");
    }
  }
}

export function createWokwiDiagram(project: ProjectDocument): WokwiDiagram {
  const board = wokwiBoards[project.boardId];
  if (!board) {
    throw new Error(`Wokwi export does not support board ${project.boardId}.`);
  }

  const connections: WokwiDiagram["connections"] = [];
  const usesCanonicalNets = Boolean(project.nets?.length);
  const hasExplicitResistor = project.components.some((instance) => instance.componentId === "resistor");
  const parts: WokwiPart[] = [
    {
      type: board.type,
      id: board.id,
      top: 18,
      left: 680,
      attrs: {}
    }
  ];

  project.components.forEach((instance, index) => {
    parts.push(
      ...emitComponent(
        instance,
        index,
        project,
        board,
        usesCanonicalNets ? [] : connections,
        !usesCanonicalNets && !hasExplicitResistor
      )
    );
  });
  if (usesCanonicalNets) emitCanonicalConnections(project, board, connections);

  return {
    version: 1,
    author: "Arduino Blocks Lab",
    editor: "wokwi",
    parts,
    connections
  };
}

export function unsupportedWokwiBoard(project: ProjectDocument): string | undefined {
  return wokwiBoards[project.boardId] ? undefined : project.boardId;
}

export function unsupportedWokwiComponents(project: ProjectDocument, definitions: ComponentDefinition[] = defaultComponents): string[] {
  const supported = new Set(["led", "resistor", "rgb-led", "button", "potentiometer", "buzzer", "servo", "ultrasonic-hcsr04", "dht11", "dht22", "lcd-1602-i2c", "neopixel-strip"]);
  return project.components
    .filter((instance) => !supported.has(instance.componentId))
    .map((instance) => definitions.find((component) => component.id === instance.componentId)?.name ?? instance.componentId);
}
