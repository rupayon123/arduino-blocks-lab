import { BoardVisual } from "./BoardVisual";
export { boardVisualTag } from "./BoardVisual";
import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from "react";
import {
  Cable,
  Copy,
  Grip,
  Hand,
  LocateFixed,
  MousePointer2,
  Plus,
  Redo2,
  RotateCw,
  Search,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import type {
  BoardDefinition,
  CircuitEndpoint,
  CircuitPoint,
  CircuitWire,
  ComponentDefinition,
  ComponentInstance,
  PinValue,
  ProjectDocument
} from "@abl/block-schema";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";
import type { RuntimeBoardInput } from "./boardInputs";
import { idealUnoRailVoltage, lcdWiringIssue, neoPixelWiringIssue, unoAnalogPin } from "./electricalSafety";
import WokwiVisual from "./WokwiVisual";
import { activeLowButtonValue, createWokwiVisualState, isLogicHigh } from "./wokwiVisualModel";

type CanvasBoardInput = Pick<RuntimeBoardInput, "pin" | "componentId" | "wiringIssue">;

export type SelectedCircuitWire = {
  netId: string;
  wireId: string;
};

type WirePatch = Partial<Pick<CircuitWire, "color" | "controlPoints">>;

type Props = {
  project: ProjectDocument;
  board?: BoardDefinition;
  definitions: ComponentDefinition[];
  runtimeSnapshot?: CircuitRuntimeSnapshot;
  showWirePinReadings?: boolean;
  modeledVoltagesByNet?: ReadonlyMap<string, number>;
  runtimeInputPins?: CanvasBoardInput[];
  onSetInput?: (pin: string, value: PinValue) => void;
  onAddComponent?: (definition: ComponentDefinition) => void;
  onMoveComponent?: (instanceId: string, x: number, y: number) => void;
  onRotateComponent?: (instanceId: string) => void;
  onDuplicateComponent?: (instanceId: string) => void;
  onDeleteComponent?: (instanceId: string) => void;
  onConnectTerminals?: (from: CircuitEndpoint, to: CircuitEndpoint) => void;
  onReconnectWire?: (selection: SelectedCircuitWire, end: "from" | "to", endpoint: CircuitEndpoint) => void;
  onUpdateWire?: (selection: SelectedCircuitWire, patch: WirePatch) => void;
  onDeleteWire?: (selection: SelectedCircuitWire) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
};

type CanvasTool = "select" | "wire" | "pan";
type Point = { x: number; y: number };
type ReconnectState = SelectedCircuitWire & { end: "from" | "to" };

const wirePalette = ["#ef4444", "#111827", "#2563eb", "#16a34a", "#f59e0b", "#8b5cf6"];
const boardPowerPins = ["5V", "3.3V", "GND"];
const breadboardHoles = Array.from({ length: 12 }, (_, index) => `a${index + 1}`);
const wireVoltageFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

function runtimePinValue(values: Record<string, PinValue> | undefined, pin: string): PinValue | undefined {
  if (!values) return undefined;
  const normalized = pin.trim().toUpperCase();
  if (values[normalized] !== undefined) return values[normalized];
  const digital = /^(?:D)?(\d{1,2})$/u.exec(normalized)?.[1];
  if (!digital) return undefined;
  return values[`D${digital}`] ?? values[digital];
}

function digitalTerminalName(pin: string): string | undefined {
  const label = pin.trim().toUpperCase();
  const digital = /^(?:D)?(\d{1,2})$/u.exec(label)?.[1];
  return digital !== undefined ? `D${digital}` : /^A\d{1,2}$/u.test(label) ? label : undefined;
}

function cleanId(value: string) {
  return value.replace(/[^a-z0-9_-]+/giu, "-");
}

export function endpointKey(endpoint: CircuitEndpoint): string {
  if (endpoint.kind === "board-pin") {
    const pin = endpoint.pin.trim().toUpperCase();
    const terminal = pin === "3V3" ? "3.3V" : pin === "GROUND" ? "GND"
      : endpoint.boardId === "arduino-uno" ? unoAnalogPin(pin) ?? pin.replace(/^D(\d+)$/u, "$1") : pin;
    return `board:${endpoint.boardId}:${terminal}`;
  }
  if (endpoint.kind === "component-pin") return `component:${endpoint.componentId}:${endpoint.pin}`;
  if (endpoint.kind === "breadboard-hole") return `breadboard:${endpoint.breadboardId}:hole:${endpoint.hole}`;
  if (endpoint.kind === "breadboard-rail") return `breadboard:${endpoint.breadboardId}:rail:${endpoint.rail}:${endpoint.segment ?? "all"}`;
  return `loose:${endpoint.id}`;
}

function terminalId(key: string) {
  return `terminal-${cleanId(key)}`;
}

function boardEndpoint(boardId: string, pin: string): CircuitEndpoint {
  const key = `board:${boardId}:${pin}`;
  return { kind: "board-pin", id: terminalId(key), boardId, pin };
}

function componentEndpoint(componentId: string, pin: string): CircuitEndpoint {
  const key = `component:${componentId}:${pin}`;
  return { kind: "component-pin", id: terminalId(key), componentId, pin };
}

function breadboardHoleEndpoint(hole: string): CircuitEndpoint {
  const key = `breadboard:main-breadboard:hole:${hole}`;
  return { kind: "breadboard-hole", id: terminalId(key), breadboardId: "main-breadboard", hole };
}

function breadboardRailEndpoint(rail: "positive" | "negative"): CircuitEndpoint {
  const key = `breadboard:main-breadboard:rail:${rail}:all`;
  return { kind: "breadboard-rail", id: terminalId(key), breadboardId: "main-breadboard", rail };
}

function boardPinList(board: BoardDefinition | undefined) {
  if (!board) return boardPowerPins;
  return Array.from(
    new Set([
      ...board.digitalPins,
      ...board.analogPins,
      board.i2cPins?.sda,
      board.i2cPins?.scl,
      board.spiPins?.mosi,
      board.spiPins?.miso,
      board.spiPins?.sck,
      ...boardPowerPins
    ].filter((pin): pin is string => Boolean(pin)))
  );
}

function componentPlacement(project: ProjectDocument, instanceId: string, index: number) {
  const placement = project.componentPlacement?.find((candidate) => candidate.componentId === instanceId);
  return {
    x: clamp(placement?.x ?? 14 + (index % 4) * 18, 4, 96),
    y: clamp(placement?.y ?? 20 + Math.floor(index / 4) * 18, 7, 88),
    rotation: placement?.orientation?.rotation ?? placement?.rotation ?? 0,
    locked: placement?.locked ?? false
  };
}

function pointToPercent(point: Point, width: number, height: number): CircuitPoint {
  return {
    x: Number(((point.x / Math.max(1, width)) * 100).toFixed(2)),
    y: Number(((point.y / Math.max(1, height)) * 100).toFixed(2))
  };
}

function pointFromPercent(point: CircuitPoint, width: number, height: number): Point {
  return { x: (point.x / 100) * width, y: (point.y / 100) * height };
}

function wirePath(from: Point, to: Point, controlPoints: CircuitPoint[], width: number, height: number) {
  const controls = controlPoints.map((point) => pointFromPercent(point, width, height));
  return [`M ${from.x} ${from.y}`, ...controls.map((point) => `L ${point.x} ${point.y}`), `L ${to.x} ${to.y}`].join(" ");
}

function ResistorVisual() {
  return createElement("wokwi-resistor", {
    ref: (element: (HTMLElement & { value?: string }) | null) => {
      if (element) element.value = "220";
    },
    "aria-label": "220 ohm resistor"
  });
}

function PartVisual({
  instance,
  definition,
  runtimeState,
  mappedInput,
  inputValue,
  onSetInput,
  showSuggestedResistor
}: {
  instance: ComponentInstance;
  definition: ComponentDefinition | undefined;
  runtimeState: Record<string, PinValue> | undefined;
  mappedInput: CanvasBoardInput | undefined;
  inputValue: PinValue | undefined;
  onSetInput?: (pin: string, value: PinValue) => void;
  showSuggestedResistor: boolean;
}) {
  const mergedRuntime = mappedInput && inputValue !== undefined ? { ...runtimeState, VALUE: inputValue, SIGNAL: inputValue, STATE: inputValue } : runtimeState;
  const visual = createWokwiVisualState(instance, definition, mergedRuntime);

  if (visual.kind === "led" && visual.builtIn) {
    return (
      <span className="built-in-led-note">
        <strong>Board L LED</strong>
        <small>Shown on the Arduino above</small>
      </span>
    );
  }

  return (
    <div className="component-visual-stack">
      <WokwiVisual
        label={instance.label}
        visual={visual}
        onButtonChange={mappedInput && !mappedInput.wiringIssue && onSetInput
          ? (pressed) => onSetInput(mappedInput.pin, activeLowButtonValue(pressed))
          : undefined}
        onPotentiometerChange={mappedInput && !mappedInput.wiringIssue && onSetInput
          ? (value) => onSetInput(mappedInput.pin, value)
          : undefined}
      />
      {visual.kind === "led" && showSuggestedResistor ? (
        <span className="component-resistor-visual">
          <ResistorVisual />
          <small>220 ohm</small>
        </span>
      ) : null}
    </div>
  );
}

export default function CircuitLabCanvas({
  project,
  board,
  definitions,
  runtimeSnapshot,
  showWirePinReadings,
  modeledVoltagesByNet,
  runtimeInputPins = [],
  onSetInput,
  onAddComponent,
  onMoveComponent,
  onRotateComponent,
  onDuplicateComponent,
  onDeleteComponent,
  onConnectTerminals,
  onReconnectWire,
  onUpdateWire,
  onDeleteWire,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false
}: Props) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [partQuery, setPartQuery] = useState("");
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedWire, setSelectedWire] = useState<SelectedCircuitWire | null>(null);
  const [pendingEndpoint, setPendingEndpoint] = useState<CircuitEndpoint | null>(null);
  const [reconnect, setReconnect] = useState<ReconnectState | null>(null);
  const [announcement, setAnnouncement] = useState({ message: "", sequence: 0 });
  const [previewPositions, setPreviewPositions] = useState<Record<string, Point>>({});
  const [terminalPoints, setTerminalPoints] = useState<Record<string, Point>>({});
  const [surfaceSize, setSurfaceSize] = useState({ width: 1000, height: 680 });
  const dragRef = useRef<{ id: string; pointerId: number } | null>(null);
  const panRef = useRef<{ pointerId: number; start: Point; origin: Point } | null>(null);

  const definitionsById = useMemo(() => new Map(definitions.map((definition) => [definition.id, definition])), [definitions]);
  const visibleDefinitions = useMemo(() => {
    const query = partQuery.trim().toLowerCase();
    return definitions
      .filter((definition) => !query || `${definition.name} ${definition.description} ${definition.category}`.toLowerCase().includes(query))
      .slice(0, 18);
  }, [definitions, partQuery]);
  const selectedComponent = project.components.find((component) => component.id === selectedComponentId);
  const selectedDefinition = selectedComponent ? definitionsById.get(selectedComponent.componentId) : undefined;
  const boardPins = boardPinList(board);
  const hasExplicitResistor = project.components.some((instance) => instance.componentId === "resistor");

  const builtInLedOn = isLogicHigh(runtimePinValue(runtimeSnapshot?.pinValues, "13"));

  function announce(message: string) {
    setAnnouncement((current) => ({ message, sequence: current.sequence + 1 }));
  }

  function endpointName(endpoint: CircuitEndpoint) {
    if (endpoint.kind === "board-pin") return `${board?.name ?? endpoint.boardId} ${endpoint.pin}`;
    if (endpoint.kind === "component-pin") {
      const component = project.components.find((candidate) => candidate.id === endpoint.componentId);
      const definition = component ? definitionsById.get(component.componentId) : undefined;
      return `${component?.label ?? endpoint.componentId} ${definition?.pinLabels[endpoint.pin] ?? endpoint.pin}`;
    }
    if (endpoint.kind === "breadboard-hole") return `breadboard hole ${endpoint.hole.toUpperCase()}`;
    if (endpoint.kind === "breadboard-rail") return `breadboard ${endpoint.rail} rail`;
    return "loose wire end";
  }

  useEffect(() => {
    if (selectedComponentId && !project.components.some((component) => component.id === selectedComponentId)) {
      setSelectedComponentId(null);
    }
  }, [project.components, selectedComponentId]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    const measure = () => {
      const surfaceRect = surface.getBoundingClientRect();
      const width = surface.clientWidth;
      const height = surface.clientHeight;
      const points: Record<string, Point> = {};
      surface.querySelectorAll<HTMLElement>("[data-terminal-key]").forEach((element) => {
        const key = element.dataset.terminalKey;
        if (!key) return;
        const rect = element.getBoundingClientRect();
        points[key] = {
          x: ((rect.left + rect.width / 2 - surfaceRect.left) / Math.max(1, surfaceRect.width)) * width,
          y: ((rect.top + rect.height / 2 - surfaceRect.top) / Math.max(1, surfaceRect.height)) * height
        };
      });
      setTerminalPoints(points);
      setSurfaceSize({ width, height });
    };

    const frame = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [pan, previewPositions, project.componentPlacement, project.components, zoom]);

  function chooseTerminal(endpoint: CircuitEndpoint) {
    setTool("wire");
    setSelectedComponentId(null);
    setSelectedWire(null);
    if (reconnect) {
      onReconnectWire?.(reconnect, reconnect.end, endpoint);
      announce(`Wire ${reconnect.end === "from" ? "start" : "end"} reconnected to ${endpointName(endpoint)}.`);
      setReconnect(null);
      setPendingEndpoint(null);
      return;
    }
    if (!pendingEndpoint) {
      setPendingEndpoint(endpoint);
      announce(`Wire start selected: ${endpointName(endpoint)}. Choose the second terminal.`);
      return;
    }
    if (endpointKey(pendingEndpoint) === endpointKey(endpoint)) {
      setPendingEndpoint(null);
      announce("Wire start selection cleared.");
      return;
    }
    onConnectTerminals?.(pendingEndpoint, endpoint);
    announce(`Wire connected between ${endpointName(pendingEndpoint)} and ${endpointName(endpoint)}.`);
    setPendingEndpoint(null);
  }

  function terminalButton(endpoint: CircuitEndpoint, label: string) {
    const key = endpointKey(endpoint);
    const active = pendingEndpoint ? endpointKey(pendingEndpoint) === key : false;
    return (
      <button
        type="button"
        className={`circuit-terminal ${active ? "active" : ""}`}
        data-terminal-key={key}
        aria-pressed={active}
        title={active ? `${label}: selected as wire start` : `Connect wire to ${label}`}
        onClick={(event) => {
          event.stopPropagation();
          chooseTerminal(endpoint);
        }}
      >
        {label}
      </button>
    );
  }

  function dragPosition(event: ReactPointerEvent<HTMLElement>) {
    const surface = surfaceRef.current;
    if (!surface) return null;
    const rect = surface.getBoundingClientRect();
    return {
      x: clamp(((event.clientX - rect.left) / Math.max(1, rect.width)) * 100, 4, 96),
      y: clamp(((event.clientY - rect.top) / Math.max(1, rect.height)) * 100, 7, 88)
    };
  }

  function startComponentDrag(event: ReactPointerEvent<HTMLButtonElement>, instanceId: string) {
    if (tool === "pan") return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { id: instanceId, pointerId: event.pointerId };
    setSelectedComponentId(instanceId);
    setSelectedWire(null);
  }

  function moveComponentDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = dragPosition(event);
    if (next) setPreviewPositions((current) => ({ ...current, [drag.id]: next }));
  }

  function endComponentDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = dragPosition(event) ?? previewPositions[drag.id];
    dragRef.current = null;
    setPreviewPositions((current) => {
      const copy = { ...current };
      delete copy[drag.id];
      return copy;
    });
    if (next) onMoveComponent?.(drag.id, Number(next.x.toFixed(2)), Number(next.y.toFixed(2)));
  }

  function nudgeSelected(event: ReactKeyboardEvent<HTMLButtonElement>, instanceId: string, current: Point) {
    const amount = event.shiftKey ? 5 : 1;
    const delta =
      event.key === "ArrowLeft" ? { x: -amount, y: 0 }
        : event.key === "ArrowRight" ? { x: amount, y: 0 }
          : event.key === "ArrowUp" ? { x: 0, y: -amount }
            : event.key === "ArrowDown" ? { x: 0, y: amount }
              : null;
    if (!delta) return;
    event.preventDefault();
    const next = { x: clamp(current.x + delta.x, 4, 96), y: clamp(current.y + delta.y, 7, 88) };
    onMoveComponent?.(instanceId, next.x, next.y);
    const component = project.components.find((candidate) => candidate.id === instanceId);
    const direction = event.key.replace("Arrow", "").toLowerCase();
    announce(`${component?.label ?? "Part"} moved ${direction} to ${next.x}% across and ${next.y}% down.`);
  }

  function beginReconnect(end: "from" | "to") {
    if (!selectedWire) return;
    setReconnect({ ...selectedWire, end });
    setPendingEndpoint(null);
    announce(`Choose a new terminal for the wire ${end === "from" ? "start" : "end"}.`);
  }

  function undoEdit() {
    onUndo?.();
    announce("Circuit edit undone.");
  }

  function redoEdit() {
    onRedo?.();
    announce("Circuit edit redone.");
  }

  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (tool !== "pan" || event.target !== event.currentTarget) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: pan };
  }

  function movePan(event: ReactPointerEvent<HTMLDivElement>) {
    const active = panRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    setPan({ x: active.origin.x + event.clientX - active.start.x, y: active.origin.y + event.clientY - active.start.y });
  }

  function endPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (panRef.current?.pointerId === event.pointerId) panRef.current = null;
  }

  function routeSelectedWire() {
    if (!selectedWire) return;
    const match = project.nets?.flatMap((net) => net.wires.map((wire) => ({ net, wire }))).find(({ net, wire }) => net.id === selectedWire.netId && wire.id === selectedWire.wireId);
    if (!match) return;
    const endpointById = new Map(match.net.endpoints.map((endpoint) => [endpoint.id, endpoint]));
    const from = endpointById.get(match.wire.fromEndpointId);
    const to = endpointById.get(match.wire.toEndpointId);
    const fromPoint = from ? terminalPoints[endpointKey(from)] : undefined;
    const toPoint = to ? terminalPoints[endpointKey(to)] : undefined;
    if (!fromPoint || !toPoint) return;
    const midpoint = pointToPercent({ x: (fromPoint.x + toPoint.x) / 2, y: Math.max(24, Math.min(surfaceSize.height - 24, (fromPoint.y + toPoint.y) / 2 - 36)) }, surfaceSize.width, surfaceSize.height);
    onUpdateWire?.(selectedWire, { controlPoints: [midpoint] });
  }

  const wireViews = (project.nets ?? []).flatMap((net) => {
    const endpointById = new Map(net.endpoints.map((endpoint) => [endpoint.id, endpoint]));
    return net.wires.flatMap((wire) => {
      const fromEndpoint = endpointById.get(wire.fromEndpointId);
      const toEndpoint = endpointById.get(wire.toEndpointId);
      const from = fromEndpoint ? terminalPoints[endpointKey(fromEndpoint)] : undefined;
      const to = toEndpoint ? terminalPoints[endpointKey(toEndpoint)] : undefined;
      if (!fromEndpoint || !toEndpoint || !from || !to) return [];
      return [{ netId: net.id, wire, from, to,
        description: `${endpointName(fromEndpoint)} to ${endpointName(toEndpoint)}` }];
    });
  });
  const inspectedWire = selectedWire && wireViews.find(
    ({ netId, wire }) => selectedWire.netId === netId && selectedWire.wireId === wire.id
  );
  const inspectedNet = inspectedWire && showWirePinReadings
    ? project.nets?.find(net => net.id === inspectedWire.netId) : undefined;
  const digitalTerminals = new Set(inspectedNet?.endpoints.flatMap(endpoint => {
    if (endpoint.kind !== "board-pin" || endpoint.boardId !== project.boardId) return [];
    const pin = digitalTerminalName(endpoint.pin);
    return pin ? [pin] : [];
  }));
  const wireVoltage = inspectedNet && project.boardId === "arduino-uno"
    ? idealUnoRailVoltage(inspectedNet) ?? modeledVoltagesByNet?.get(inspectedNet.id)
    : undefined;

  return (
    <section className="circuit-lab" aria-label="Direct circuit editor">
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true" data-testid="circuit-announcement">
        <span key={announcement.sequence}>{announcement.message}</span>
      </div>
      <div className="circuit-lab-toolbar" aria-label="Circuit editor tools">
        <div role="group" aria-label="Editor mode">
          <button type="button" className={tool === "select" ? "active" : ""} aria-pressed={tool === "select"} onClick={() => setTool("select")}>
            <MousePointer2 size={15} /> Select
          </button>
          <button type="button" className={tool === "wire" ? "active" : ""} aria-pressed={tool === "wire"} onClick={() => setTool("wire")}>
            <Cable size={15} /> Wire
          </button>
          <button type="button" className={tool === "pan" ? "active" : ""} aria-pressed={tool === "pan"} onClick={() => setTool("pan")}>
            <Hand size={15} /> Pan
          </button>
        </div>
        <div role="group" aria-label="Edit history">
          <button type="button" onClick={undoEdit} disabled={!canUndo} aria-label="Undo circuit edit"><Undo2 size={15} /></button>
          <button type="button" onClick={redoEdit} disabled={!canRedo} aria-label="Redo circuit edit"><Redo2 size={15} /></button>
        </div>
        <div role="group" aria-label="Canvas zoom">
          <button type="button" onClick={() => setZoom((current) => clamp(current - 0.1, 0.65, 1.6))} aria-label="Zoom out"><ZoomOut size={15} /></button>
          <output aria-label="Canvas zoom">{Math.round(zoom * 100)}%</output>
          <button type="button" onClick={() => setZoom((current) => clamp(current + 0.1, 0.65, 1.6))} aria-label="Zoom in"><ZoomIn size={15} /></button>
          <button type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} aria-label="Reset canvas view"><LocateFixed size={15} /></button>
        </div>
        <span className="circuit-tool-status">
          {reconnect ? "Choose a terminal for the wire end." : pendingEndpoint ? "Choose the second terminal." : tool === "wire" ? "Choose two terminals to connect." : tool === "pan" ? "Drag the empty canvas to pan." : "Select or move a part."}
        </span>
      </div>

      <div className="circuit-lab-layout">
        <aside className="circuit-parts-drawer" aria-label="Parts drawer">
          <label>
            <span>Find a part</span>
            <span className="circuit-part-search"><Search size={14} /><input value={partQuery} onChange={(event) => setPartQuery(event.currentTarget.value)} placeholder="LED, sensor, motor..." /></span>
          </label>
          <div className="circuit-part-list">
            {visibleDefinitions.length === 0 ? (
              <p className="circuit-part-empty" role="status" aria-live="polite" aria-atomic="true">
                {partQuery.trim() ? (
                  <>No parts match <strong>“{partQuery.trim()}”</strong>. Try another search.</>
                ) : (
                  "No parts are available."
                )}
              </p>
            ) : (
              visibleDefinitions.map((definition) => (
                <button type="button" key={definition.id} onClick={() => onAddComponent?.(definition)}>
                  <span><strong>{definition.name}</strong><small>{definition.category}</small></span>
                  <Plus size={15} />
                </button>
              ))
            )}
          </div>
        </aside>

        <div
          className={`circuit-canvas-viewport ${tool === "pan" ? "is-panning" : ""}`}
          ref={viewportRef}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
        >
          <div
            className="circuit-canvas-surface"
            ref={surfaceRef}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
            onClick={() => { setSelectedComponentId(null); setSelectedWire(null); }}
          >
            <svg className="direct-wire-layer" viewBox={`0 0 ${surfaceSize.width} ${surfaceSize.height}`} preserveAspectRatio="none" aria-label="Circuit wires">
              {wireViews.map(({ netId, wire, from, to, description }) => {
                const selected = selectedWire?.netId === netId && selectedWire.wireId === wire.id;
                const path = wirePath(from, to, wire.controlPoints, surfaceSize.width, surfaceSize.height);
                return (
                  <g key={`${netId}-${wire.id}`}>
                    <path className="direct-wire-visible" d={path} style={{ stroke: wire.color }} />
                    <path
                      className={`direct-wire-hit ${selected ? "selected" : ""}`}
                      d={path}
                      role="button"
                      aria-label={`Select ${wire.color} wire`}
                      aria-description={description}
                      tabIndex={0}
                      onClick={(event) => { event.stopPropagation(); setSelectedWire({ netId, wireId: wire.id }); setSelectedComponentId(null); }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelectedWire({ netId, wireId: wire.id });
                          setSelectedComponentId(null);
                        }
                      }}
                    />
                  </g>
                );
              })}
            </svg>

            <section className="direct-board-zone" aria-label={board?.name ?? project.boardId}>
              <BoardVisual boardId={board?.id ?? project.boardId} led13={builtInLedOn} />
              <div className="direct-board-terminals" aria-label="Board terminals">
                {boardPins.map((pin) => <span key={pin}>{terminalButton(boardEndpoint(board?.id ?? project.boardId, pin), pin)}</span>)}
              </div>
            </section>

            <section className="direct-breadboard" aria-label="Breadboard terminals">
              <div className="breadboard-rails">
                <span>{terminalButton(breadboardRailEndpoint("positive"), "+ rail")}</span>
                <span>{terminalButton(breadboardRailEndpoint("negative"), "- rail")}</span>
              </div>
              <div className="breadboard-hole-grid">
                {breadboardHoles.map((hole) => <span key={hole}>{terminalButton(breadboardHoleEndpoint(hole), hole.toUpperCase())}</span>)}
              </div>
              <strong>Breadboard</strong>
              <small>Click any hole or rail, then choose another terminal.</small>
            </section>

            {project.components.map((instance, index) => {
              const definition = definitionsById.get(instance.componentId);
              const stored = componentPlacement(project, instance.id, index);
              const position = previewPositions[instance.id] ?? stored;
              const mappedInput = runtimeInputPins.find((entry) => entry.componentId === instance.id);
              const inputValue = mappedInput ? runtimePinValue(runtimeSnapshot?.pinValues, mappedInput.pin) : undefined;
              const displayDisconnected = instance.componentId === "lcd-1602-i2c" && lcdWiringIssue(project, instance.id);
              const stripDisconnected = instance.componentId === "neopixel-strip" && neoPixelWiringIssue(project, instance);
              let partState = runtimeSnapshot?.componentState?.[instance.id];
              if (displayDisconnected) partState = { lastText: "", backlight: false };
              if (stripDisconnected) partState = {};
              const selected = selectedComponentId === instance.id;
              const pins = Object.keys(definition?.pinLabels ?? instance.pins).filter((pin) => definition?.boardPinDirections?.[pin] !== "configuration");
              return (
                <article
                  className={`direct-component ${selected ? "selected" : ""}`}
                  key={instance.id}
                  style={
                    {
                      "--component-x": `${position.x}%`,
                      "--component-y": `${position.y}%`,
                      "--component-rotation": `${stored.rotation}deg`
                    } as CSSProperties
                  }
                  onClick={(event) => { event.stopPropagation(); setSelectedComponentId(instance.id); setSelectedWire(null); setTool("select"); }}
                >
                  <button
                    type="button"
                    className="component-drag-handle"
                    aria-label={`Move ${instance.label}. Use arrow keys for precise movement.`}
                    onPointerDown={(event) => startComponentDrag(event, instance.id)}
                    onPointerMove={moveComponentDrag}
                    onPointerUp={endComponentDrag}
                    onPointerCancel={endComponentDrag}
                    onKeyDown={(event) => nudgeSelected(event, instance.id, position)}
                    disabled={stored.locked}
                  >
                    <Grip size={14} /><span>{instance.label}</span>
                  </button>
                  <div className="direct-component-visual">
                    <PartVisual
                      instance={instance}
                      definition={definition}
                      runtimeState={partState}
                      mappedInput={mappedInput}
                      inputValue={inputValue}
                      onSetInput={onSetInput}
                      showSuggestedResistor={!hasExplicitResistor}
                    />
                  </div>
                  <div className="direct-component-terminals" aria-label={`${instance.label} terminals`}>
                    {pins.map((pin) => <span key={pin}>{terminalButton(componentEndpoint(instance.id, pin), definition?.pinLabels[pin] ?? pin)}</span>)}
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <aside className="circuit-inspector" aria-label="Circuit inspector">
          {selectedComponent ? (
            <>
              <span>Selected part</span>
              <strong>{selectedComponent.label}</strong>
              <small>{selectedDefinition?.name ?? selectedComponent.componentId}</small>
              <dl>
                <div><dt>X</dt><dd>{componentPlacement(project, selectedComponent.id, project.components.indexOf(selectedComponent)).x.toFixed(1)}%</dd></div>
                <div><dt>Y</dt><dd>{componentPlacement(project, selectedComponent.id, project.components.indexOf(selectedComponent)).y.toFixed(1)}%</dd></div>
                <div><dt>Rotation</dt><dd>{componentPlacement(project, selectedComponent.id, project.components.indexOf(selectedComponent)).rotation} deg</dd></div>
              </dl>
              <div className="circuit-inspector-actions">
                <button type="button" onClick={() => onRotateComponent?.(selectedComponent.id)}><RotateCw size={14} /> Rotate</button>
                <button type="button" onClick={() => onDuplicateComponent?.(selectedComponent.id)}><Copy size={14} /> Duplicate</button>
                <button type="button" className="danger" onClick={() => onDeleteComponent?.(selectedComponent.id)}><Trash2 size={14} /> Delete</button>
              </div>
            </>
          ) : selectedWire ? (
            <>
              <span>Selected wire</span>
              <strong>Wire inspector</strong>
              {inspectedWire && <p>{inspectedWire.description}</p>}
              {wireVoltage !== undefined && <dl aria-label="Modeled voltage">
                <div><dt>Modeled voltage to GND</dt><dd>{wireVoltageFormat.format(wireVoltage)} V</dd></div>
              </dl>}
              {inspectedNet && (digitalTerminals.size ? (
                <dl aria-label="Digital pin readings">
                  {[...digitalTerminals].map(pin => {
                    const value = runtimePinValue(runtimeSnapshot?.pinOutputs, pin) ?? runtimePinValue(runtimeSnapshot?.pinValues, pin);
                    const level = value === "HIGH" || value === true ? "HIGH"
                      : value === "LOW" || value === false ? "LOW" : "No digital reading";
                    return <div key={pin}><dt>{pin}</dt><dd>{level}</dd></div>;
                  })}
                </dl>
              ) : wireVoltage === undefined && <p>No digital board pin shares this wire's connection.</p>)}
              <label className="wire-color-field">
                <span>Color</span>
                <input type="color" value={inspectedWire?.wire.color ?? wirePalette[2]} onChange={(event) => onUpdateWire?.(selectedWire, { color: event.currentTarget.value })} />
              </label>
              <div className="wire-palette" aria-label="Wire colors">
                {wirePalette.map((color) => <button type="button" key={color} style={{ backgroundColor: color }} aria-label={`Use wire color ${color}`} onClick={() => onUpdateWire?.(selectedWire, { color })} />)}
              </div>
              <div className="circuit-inspector-actions">
                <button type="button" onClick={routeSelectedWire}><Cable size={14} /> Neaten wire</button>
                <button type="button" onClick={() => beginReconnect("from")}>Reconnect start</button>
                <button type="button" onClick={() => beginReconnect("to")}>Reconnect end</button>
                <button type="button" className="danger" onClick={() => { onDeleteWire?.(selectedWire); setSelectedWire(null); }}><Trash2 size={14} /> Delete</button>
              </div>
            </>
          ) : (
            <>
              <span>Inspector</span>
              <strong>Choose a part or wire</strong>
              <p>Move parts with the grab handle. Connect any two round terminals. Every completed edit is saved with the project.</p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
