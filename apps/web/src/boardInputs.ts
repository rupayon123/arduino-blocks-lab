import type {
  BoardPinDirection,
  ComponentDefinition,
  ComponentInstance,
  PinValue,
  ProjectDocument
} from "@abl/block-schema";

export type RuntimeBoardInputControl =
  | {
      kind: "analog";
      min: 0;
      max: 1023;
      step: 1;
      defaultValue: 512;
    }
  | {
      kind: "digital";
      lowValue: "LOW";
      highValue: "HIGH";
      defaultValue: "LOW";
    }
  | {
      kind: "input-pullup";
      pressedValue: "LOW";
      releasedValue: "HIGH";
      defaultValue: "HIGH";
    }
  | {
      kind: "ultrasonic-distance";
      min: 2;
      max: 400;
      step: 1;
      defaultValue: 42;
      unit: "cm";
    }
  | {
      kind: "component-range";
      label: string;
      min: number;
      max: number;
      step: number;
      defaultValue: number;
      unit: string;
    };

export type RuntimeBoardInputComponentTarget = {
  kind: "component";
  componentId: string;
  key: string;
};

export type RuntimeBoardInputTarget = string | RuntimeBoardInputComponentTarget;

export type RuntimeBoardInput = {
  pin: string;
  componentId: string;
  componentLabel: string;
  pinName: string;
  target?: RuntimeBoardInputComponentTarget;
  control: RuntimeBoardInputControl;
};

export type BoardInputPin = RuntimeBoardInput;

export type RuntimeBoardInputValue = {
  pin: string;
  target?: RuntimeBoardInputComponentTarget;
  value: PinValue;
};

function normalizeBoardPin(value: string) {
  return value.trim().toUpperCase().replace(/^D(\d+)$/i, "$1");
}

function existingPinValue(values: Record<string, PinValue>, pin: string): PinValue | undefined {
  const normalized = normalizeBoardPin(pin);
  return values[normalized] ?? values[`D${normalized}`];
}

export function resolveRuntimeBoardInputValues(
  inputs: readonly RuntimeBoardInput[],
  persistedPinValues: Record<string, PinValue> = {}
): RuntimeBoardInputValue[] {
  return inputs.map((input) => {
    const persisted = input.target
      ? undefined
      : existingPinValue(persistedPinValues, input.pin);
    const value = input.control.kind === "analog" ||
      input.control.kind === "ultrasonic-distance" ||
      input.control.kind === "component-range"
      ? typeof persisted === "number" && Number.isFinite(persisted)
        ? Math.max(input.control.min, Math.min(input.control.max, Math.round(persisted)))
        : input.control.defaultValue
      : persisted ?? input.control.defaultValue;
    return {
      pin: input.pin,
      ...(input.target ? { target: input.target } : {}),
      value
    };
  });
}

function isPowerPin(pin: string) {
  const upper = pin.toUpperCase();
  return upper === "GND" || upper === "5V" || upper === "3V3" || upper === "3.3V" || upper === "VIN" || upper === "VCC";
}

function inferredBoardPinDirection(
  definition: ComponentDefinition | undefined,
  pinName: string
): BoardPinDirection | undefined {
  const direction = definition?.boardPinDirections?.[pinName];
  if (direction) return direction;

  const pinToken = `{{pins.${pinName}}}`;
  if (
    definition?.runtime?.setup?.some(
      (line) => line.includes(pinToken) && /\bINPUT_PULLUP\b/u.test(line)
    )
  ) {
    return "input-pullup";
  }

  return undefined;
}

function isInteractiveBoardInput(definition: ComponentDefinition | undefined, pinName: string) {
  // DHT sensors own a timed bidirectional wire protocol in compiled firmware.
  // Exposing that wire as a raw HIGH/LOW toggle would override the peripheral
  // responder and make the visible control disagree with the sensor reading.
  if (definition?.id === "dht11" || definition?.id === "dht22") return false;
  const direction = inferredBoardPinDirection(definition, pinName);
  const interactiveCategory =
    definition?.category === "input" ||
    definition?.category === "sensor" ||
    definition?.category === "communication";
  if (direction === "input" || direction === "input-pullup") return true;
  if (direction === "bidirectional") return interactiveCategory;
  if (direction) return false;

  // Extension packs created before direction metadata remain useful, while
  // output/display/motion components never become virtual input controls.
  return interactiveCategory;
}

function isAnalogInputPin(
  pin: string,
  definition: ComponentDefinition | undefined,
  pinName: string
) {
  const defaultPin = definition?.defaultPins[pinName];
  return (
    /^A\d+$/u.test(pin) ||
    (typeof defaultPin === "string" && /^A\d+$/iu.test(defaultPin.trim())) ||
    definition?.simulation?.kind === "analog"
  );
}

function inputControl(
  pin: string,
  definition: ComponentDefinition | undefined,
  pinName: string
): RuntimeBoardInputControl {
  if (definition?.id === "ultrasonic-hcsr04" && pinName.trim().toLowerCase() === "echo") {
    return {
      kind: "ultrasonic-distance",
      min: 2,
      max: 400,
      step: 1,
      defaultValue: 42,
      unit: "cm"
    };
  }

  if (inferredBoardPinDirection(definition, pinName) === "input-pullup") {
    return {
      kind: "input-pullup",
      defaultValue: "HIGH",
      pressedValue: "LOW",
      releasedValue: "HIGH"
    };
  }

  if (isAnalogInputPin(pin, definition, pinName)) {
    return { kind: "analog", min: 0, max: 1023, step: 1, defaultValue: 512 };
  }

  return {
    kind: "digital",
    defaultValue: "LOW",
    lowValue: "LOW",
    highValue: "HIGH"
  };
}

function configuredComponentNumber(
  component: ComponentInstance,
  keys: readonly string[],
  fallback: number,
  min: number,
  max: number
) {
  const value = keys
    .map((key) => component.values?.[key] ?? component.configuration?.[key] ?? component.pins[key])
    .find((candidate) => candidate !== undefined);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}

function dhtBoardInputs(
  pin: string,
  component: ComponentInstance,
  componentLabel: string,
  definition: ComponentDefinition
): RuntimeBoardInput[] {
  const isDht11 = definition.id === "dht11";
  const temperatureMin = isDht11 ? 0 : -40;
  const temperatureMax = isDht11 ? 50 : 80;
  const temperatureC = configuredComponentNumber(
    component,
    ["temperatureC", "tempC", "temperature"],
    22,
    temperatureMin,
    temperatureMax
  );
  const humidity = configuredComponentNumber(component, ["humidity"], 45, 0, 100);

  return [
    {
      pin,
      componentId: component.id,
      componentLabel,
      pinName: "temperature",
      target: { kind: "component", componentId: component.id, key: "temperatureC" },
      control: {
        kind: "component-range",
        label: "Temperature",
        min: temperatureMin,
        max: temperatureMax,
        step: 1,
        defaultValue: temperatureC,
        unit: "°C"
      }
    },
    {
      pin,
      componentId: component.id,
      componentLabel,
      pinName: "humidity",
      target: { kind: "component", componentId: component.id, key: "humidity" },
      control: {
        kind: "component-range",
        label: "Humidity",
        min: 0,
        max: 100,
        step: 1,
        defaultValue: humidity,
        unit: "% RH"
      }
    }
  ];
}

export function boardInputsFromConnections(
  project: ProjectDocument,
  components: ComponentInstance[],
  definitions: ComponentDefinition[]
): RuntimeBoardInput[] {
  const seen = new Set<string>();
  const componentNames = new Map(components.map((instance) => [instance.id, instance.label]));
  const componentsById = new Map(components.map((instance) => [instance.id, instance]));
  const definitionsById = new Map(definitions.map((definition) => [definition.id, definition]));
  const componentDefinitions = new Map(
    components.map((instance) => [instance.id, definitionsById.get(instance.componentId)])
  );

  const base = project.connections && project.connections.length > 0 ? project.connections : project.pinAssignments ?? [];
  return base
    .map((assignment) => ({
      pin: normalizeBoardPin(assignment.boardPin),
      componentId: assignment.componentId,
      componentLabel: componentNames.get(assignment.componentId) ?? assignment.componentId,
      pinName: assignment.pin,
      definition: componentDefinitions.get(assignment.componentId),
      component: componentsById.get(assignment.componentId)
    }))
    .filter((entry) => !isPowerPin(entry.pin) && Boolean(entry.pin))
    .flatMap(({ definition, component, ...entry }) => {
      const normalizedPinName = entry.pinName.trim().toLowerCase();
      if (
        component &&
        definition &&
        (definition.id === "dht11" || definition.id === "dht22") &&
        normalizedPinName === "signal"
      ) {
        const key = `dht:${component.id}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return dhtBoardInputs(entry.pin, component, entry.componentLabel, definition);
      }
      if (!isInteractiveBoardInput(definition, entry.pinName)) return [];
      if (seen.has(entry.pin)) return [];
      seen.add(entry.pin);
      const control = inputControl(entry.pin, definition, entry.pinName);
      return [{
        ...entry,
        ...(control.kind === "ultrasonic-distance"
          ? {
              target: {
                kind: "component" as const,
                componentId: entry.componentId,
                key: "targetDistanceCm"
              }
            }
          : {}),
        control
      }];
    });
}
