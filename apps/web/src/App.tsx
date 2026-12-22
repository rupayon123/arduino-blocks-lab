import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from "react";
import {
  Cable,
  CheckCircle2,
  CircuitBoard,
  Code2,
  Cpu,
  Download,
  Eraser,
  ExternalLink,
  FilePlus,
  FileText,
  FolderOpen,
  Gauge,
  Globe2,
  Library,
  LockKeyhole,
  Medal,
  Moon,
  PackagePlus,
  Play,
  PlugZap,
  RadioTower,
  RotateCcw,
  Save,
  Search,
  Send,
  MessageSquareText,
  Share2,
  Sparkles,
  SquareStack,
  Text,
  Sun,
  Terminal,
  Trash2,
  Upload,
  AlertTriangle
} from "lucide-react";
import type {
  Catalog,
  ComponentDefinition,
  ComponentInstance,
  ExtensionManifest,
  LessonDefinition,
  LessonStep,
  CircuitConnection,
  CircuitEndpoint,
  CircuitWire,
  BoardDefinition,
  PinAssignment,
  PinValue,
  ProjectDocument,
  ProgramStep
} from "@abl/block-schema";
import {
  boards as defaultBoards,
  catalog as defaultCatalog,
  createComponentInstance,
  mergeExtensionManifest,
  parseExtensionManifest,
  starterProjects
} from "@abl/catalog";
import { generateSketch } from "@abl/codegen";
import LandingPage from "./LandingPage";
import ReportIssueLink from "./ReportIssueLink";
import WorkshopGuide from "./WorkshopGuide";
import PhysicalUploadOverview from "./PhysicalUploadOverview";
import { AGENT_STATUS_URL, agentHealth, agentRpc, openAgentEvents } from "./agentClient";
import { projectToBlocklyXml } from "./projectXml";
import { collectWiringDiagnostics } from "./wiringDiagnostics";
import { createWokwiDiagram, unsupportedWokwiBoard, unsupportedWokwiComponents } from "./wokwiExport";
import { importedPackFromManifest, serializeExtensionPacks, type ImportedExtensionPack } from "./extensionPacks";
import { collectUploadReadiness, nativeUnoUploadReady, type AgentCliStatus, type UploadChecklistState } from "./uploadReadiness";
import { appendSerialLineEnding, commonBaudRates, lineEndingLabel, normalizeBaudRate, type SerialLineEnding } from "./serialConsole";
import { autoAssignProjectPins, collectBoardPinUsage } from "./pinPlanner";
import { projectFromShareHash, projectShareHashPrefix, shareUrlForProject } from "./projectShare";
import { collectProjectCoach, type CoachStepState } from "./projectCoach";
import { describeProgramStep } from "./programDescriptions";
import { createBuildGuide } from "./buildGuide";
import { normalizePackUrl } from "./packUrls";
import { parsePackGallery, resolveGalleryPackUrl, type PackGalleryEntry } from "./packGallery";
import { createWiringCanvasModel } from "./wiringCanvas";
import { nextThemePreference, type ThemePreference } from "./theme";
import { createCircuitStudioModel } from "./circuitStudio";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";
import IconBlocksPanel from "./IconBlocksPanel";
import WorkspaceFlowNav from "./WorkspaceFlowNav";
import { browserPlatform } from "./platform/browserPlatform";
import type { AppPlatform } from "./platform/contracts";
import { OrderedProjectStore, StorageProjectStore, type ProjectStore } from "./platform/projectStore";
import {
  extensionPacksStorageKey,
  missionProgressStorageKey,
  themePreferenceStorageKey
} from "./platform/appPreferences";
import {
  createWorkspaceFlow,
  navigateWorkspaceStep,
  openAuxiliaryView,
  workspaceStepLabels,
  type AuxiliaryView,
  type WorkspaceStep
} from "./workspaceFlow";
import { coreFromFqbn } from "./arduinoCore";
import { boardInputsFromConnections, resolveRuntimeBoardInputValues } from "./boardInputs";
import { idealUnoVoltageDividers, lcdWiringIssue, neoPixelWiringIssue } from "./electricalSafety";
import { boardForFqbn, fqbnForBoard, resolveBoardTarget } from "./boardTarget";
import {
  packageIndexPresetForCore,
  parsePackageIndexInput,
  searchPackageIndexPresets,
  type BoardPackageIndexPreset
} from "./boardPackageIndexes";
import { createProjectIdeaMatches, type ProjectIdea } from "./ideaBuilder";
import type { BlocklyWorkspaceHandle } from "./BlocklyWorkspace";
import { createLessonGuide, lessonActionLabel, lessonLevelLabel, simulatorExerciseButtonLabel, simulatorExerciseEngine } from "./lessonGuide";
import { collectDeviceWorkflow, type DeviceWorkflowAction, type DeviceWorkflowRunState, type DeviceWorkflowStepState } from "./deviceWorkflow";
import type { AgentSetupPlatform } from "./agentSetup";
import { collectConnectionDoctor, type ConnectionDoctorAction, type ConnectionDoctorSeverity } from "./connectionDoctor";
import { collectWiringRepairPlan, type WiringRepairTone } from "./wiringRepair";
import { createMissionProgression, missionStatusLabel } from "./missionProgression";
import { createUnitPlan, createUnitPlanMarkdown, unitPlanFilename } from "./unitPlan";
import { migrateProjectToCurrentVersion, parseStoredProjectResult, synchronizeLegacyWiringToNets } from "./projectStorage";
import {
  addCircuitComponent,
  addCircuitWire,
  circuitHistoryForProject,
  commitCircuitHistory,
  createCircuitHistory,
  deleteCircuitComponent,
  deleteCircuitWire,
  duplicateCircuitComponent,
  moveCircuitComponent,
  reconnectCircuitWire,
  redoCircuitHistory,
  rotateCircuitComponent,
  simulationWiringTopology,
  undoCircuitHistory,
  updateCircuitWire,
  type CircuitHistory
} from "./circuitDocument";
import type { SelectedCircuitWire } from "./CircuitLabCanvas";
import { simulationSeedFromKey, useSimulationRuntime } from "./useSimulationRuntime";
import type { SimulationSessionConfig } from "./simulation";
import { useCompiledFirmwareRuntime } from "./useCompiledFirmwareRuntime";
import { isExactFirmwareExecutionProven } from "./exactFirmwareEligibility";
import NewProjectDialog, { type NewProjectStarter } from "./NewProjectDialog";
import AgentSetupDialog from "./AgentSetupDialog";
import { createBlankProject } from "./newProject";
import {
  chooseRecognizedPort,
  boardPortStatus,
  portMatchesTarget,
  detectedPortsMessage,
  parseDetectedPorts,
  type DetectedPort
} from "./detectedPorts";
import {
  UploadFault,
  uploadFirmwareArtifact,
  type FirmwareUploadReceipt
} from "./firmwareUploadAdapter";
import { describeLocalAgentCompiler, NATIVE_UNO_TOOLCHAIN_PROFILE, type LocalAgentCompilerCapabilities } from "./compilerAdapter";
import {
  DESKTOP_SETUP_RPC_TIMEOUT_MS,
  DESKTOP_UNO_CORE,
  DESKTOP_UNO_FQBN,
  hasExactDesktopArduinoLibraries,
  hasExactDesktopArduinoUnoProfile,
  isDesktopAppUrl,
  prepareDesktopArduinoUno
} from "./desktopArduinoSetup";
import {
  collectLibraryReadiness,
  exactCompilerLibraries,
  normalizeLibraryRequirements,
  type LibraryDiscoveryState
} from "./libraryReadiness";

const BlocklyWorkspace = lazy(() => import("./BlocklyWorkspace"));
const CircuitStudioPanel = lazy(() => import("./CircuitStudioPanel"));
const CodeEditor = lazy(() => import("./LocalCodeEditor"));

type Mode = "blocks" | "code" | "circuit" | "lessons";
export type CodeView = "cpp" | "python" | "javascript";
type ProjectStyle = "icon" | "blocks" | "code";
type SimulationEngine = "quick" | "firmware";

type WorkspaceMoreMenuProps = {
  isDesktopApp?: boolean;
  onGeneratedCode: () => void;
  onLessons: () => void;
  onDownloadSketch: () => void;
  onBuildGuide: () => void;
  onWokwiExport: () => void;
  onHardwarePacks: () => void;
};

export function WorkspaceMoreMenu({
  isDesktopApp,
  onGeneratedCode,
  onLessons,
  onDownloadSketch,
  onBuildGuide,
  onWokwiExport,
  onHardwarePacks
}: WorkspaceMoreMenuProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const summaryRef = useRef<HTMLElement | null>(null);

  function runAction(action: () => void) {
    if (detailsRef.current) {
      detailsRef.current.open = false;
      const scrollContainer = detailsRef.current.parentElement;
      if (scrollContainer) scrollContainer.scrollTop = 0;
    }
    summaryRef.current?.focus({ preventScroll: true });
    action();
  }

  return (
    <details
      className="more-menu"
      name="workshop-menu"
      ref={detailsRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.preventDefault();
          event.currentTarget.open = false;
          summaryRef.current?.focus();
        }
      }}
    >
      <summary ref={summaryRef}>More</summary>
      <div className="more-menu-popover">
        <button type="button" onClick={() => runAction(onGeneratedCode)}>
          <Code2 size={16} aria-hidden="true" />
          Generated code
        </button>
        <button type="button" onClick={() => runAction(onLessons)}>
          <Gauge size={16} aria-hidden="true" />
          Lessons
        </button>
        <button type="button" onClick={() => runAction(onDownloadSketch)}>
          <Download size={16} aria-hidden="true" />
          Download sketch
        </button>
        <button type="button" onClick={() => runAction(onBuildGuide)}>
          <FileText size={16} aria-hidden="true" />
          Build guide
        </button>
        <button type="button" onClick={() => runAction(onWokwiExport)}>
          <Globe2 size={16} aria-hidden="true" />
          Wokwi export
        </button>
        <button type="button" onClick={() => runAction(onHardwarePacks)}>
          <PackagePlus size={16} aria-hidden="true" />
          Hardware packs
        </button>
        <ReportIssueLink source={isDesktopApp ? "macos" : "web"} />
      </div>
    </details>
  );
}

const codeViewOptions: Array<{ id: CodeView; label: string }> = [
  { id: "cpp", label: "Arduino C++" },
  { id: "python", label: "Python Preview" },
  { id: "javascript", label: "JavaScript Preview" }
];

type CodeViewTabsProps = {
  selected: CodeView;
  onChange: (view: CodeView) => void;
  children: ReactNode;
};

export function CodeViewTabs({ selected, onChange, children }: CodeViewTabsProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % codeViewOptions.length;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + codeViewOptions.length) % codeViewOptions.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = codeViewOptions.length - 1;
    if (nextIndex === undefined) return;

    event.preventDefault();
    onChange(codeViewOptions[nextIndex]!.id);
    tabRefs.current[nextIndex]?.focus();
  }

  return (
    <>
      <div className="code-view-tabs" role="tablist" aria-label="Code language views">
        {codeViewOptions.map((option, index) => {
          const active = selected === option.id;
          return (
            <button
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              className={active ? "active" : ""}
              id={`code-view-tab-${option.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="code-view-panel"
              tabIndex={active ? 0 : -1}
              key={option.id}
              onClick={() => onChange(option.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <div
        className="code-view-panel"
        id="code-view-panel"
        role="tabpanel"
        aria-labelledby={`code-view-tab-${selected}`}
      >
        {children}
      </div>
    </>
  );
}

type BoardTargetSearchInputProps = {
  value: string;
  onChange: (value: string) => void;
};

export function BoardTargetSearchInput({ value, onChange }: BoardTargetSearchInputProps) {
  return (
    <input
      aria-label="Search Arduino board targets"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search boards, e.g. nano esp32 mega"
    />
  );
}

export function componentPinAccessibleName(componentLabel: string, pinLabel: string) {
  return `${componentLabel}: ${pinLabel} pin setting`;
}

export function boardConnectionPinAccessibleName(componentLabel: string, pinLabel: string) {
  return `Board pin for ${componentLabel}: ${pinLabel}`;
}

export function serialEventClosesActiveMonitor(
  payload: { type?: string; port?: string },
  activePort: string
) {
  return payload.type === "serial.closed" && (!payload.port || payload.port === activePort);
}

type AutosaveStatusProps = {
  error: string | null;
  savedAt: Date | null;
};

export function AutosaveStatus({ error, savedAt }: AutosaveStatusProps) {
  return (
    <span className={`autosave-status${error ? " has-error warning" : ""}`} role="status" aria-live="polite" aria-atomic="true">
      {error ? <AlertTriangle size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
      {error
        ? `Autosave needs attention: ${error}`
        : savedAt
          ? `Autosaved ${savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
          : "Autosave ready"}
    </span>
  );
}

type StarterCard = NewProjectStarter;

type BoardTarget = {
  fqbn: string;
  name: string;
};

type PackageIndexResponse = {
  urls?: string[];
  added?: string[];
  alreadyConfigured?: string[];
  configured?: string[];
};

const projectStyleOptions: Array<{
  id: ProjectStyle;
  title: string;
  kicker: string;
  detail: string;
}> = [
  {
    id: "icon",
    title: "Icon Blocks",
    kicker: "picture-first",
    detail: "Build with picture-first block cards and guided steps."
  },
  {
    id: "blocks",
    title: "Blocks",
    kicker: "blocks-first",
    detail: "Build with text-style blocks and live Arduino C++ preview."
  },
  {
    id: "code",
    title: "Arduino C++",
    kicker: "real code",
    detail: "Open the generated sketch as the main workspace."
  }
];

const buildStyleOptions = projectStyleOptions.filter((option) => option.id !== "code");

const ignoredPinKeys = new Set(["ground", "power", "type", "address", "count", "columns", "rows", "width", "height", "resistance"]);

function boardPinFromValue(pinValue: unknown): string | null {
  if (typeof pinValue === "boolean" || pinValue === undefined || pinValue === null) return null;
  const text = String(pinValue).trim();
  return text.length ? text : null;
}

function makePinAssignmentId(componentId: string, pinName: string, fallback: number) {
  return `${componentId}-${pinName}-${fallback}`;
}

function normalizePinAssignments(components: ProjectDocument["components"]): PinAssignment[] {
  const assignments: PinAssignment[] = [];
  const seen = new Set<string>();

  components.forEach((component, componentIndex) => {
    Object.entries(component.pins).forEach(([pinName, pinValue]) => {
      if (ignoredPinKeys.has(pinName)) return;
      const boardPin = boardPinFromValue(pinValue);
      if (!boardPin) return;

      const key = `${component.id}:${pinName}`;
      if (seen.has(key)) return;
      seen.add(key);

      assignments.push({
        id: makePinAssignmentId(component.id, pinName, componentIndex),
        componentId: component.id,
        pin: pinName,
        boardPin
      });
    });
  });

  return assignments;
}

function mergeProjectWiring(project: ProjectDocument): ProjectDocument {
  const pinAssignments = normalizePinAssignments(project.components);
  const knownLayers = new Set(["board", "breadboard", "three-d"] as const);
  const componentPlacementById = new Map(project.componentPlacement?.map((placement) => [placement.componentId, placement]));

  const merged: ProjectDocument = {
    ...project,
    pinAssignments,
    connections: pinAssignments.map((assignment, index) => ({
      ...assignment,
      id: assignment.id || `${project.boardId}-${assignment.componentId}-${assignment.pin}-${index}`,
      boardPin: assignment.boardPin.trim()
    })),
    componentPlacement: project.components.map((component, index) => {
      const existing = componentPlacementById.get(component.id);
      if (!existing || !Number.isFinite(existing.x) || !Number.isFinite(existing.y)) {
        return {
          componentId: component.id,
          x: 16 + (index % 4) * 18,
          y: 20 + Math.floor(index / 4) * 20,
          rotation: 0,
          layer: "board"
        };
      }
      return {
        ...existing,
        componentId: component.id,
        x: existing.x,
        y: existing.y,
        rotation: existing.rotation ?? 0,
        layer: knownLayers.has(existing.layer ?? "board") ? existing.layer ?? "board" : "board",
        orientation: existing.orientation
          ? {
              ...existing.orientation,
              rotation: existing.orientation.rotation ?? existing.rotation ?? 0
            }
          : undefined,
        label: existing.label
          ? {
              ...existing.label,
              offset: existing.label.offset ? { ...existing.label.offset } : undefined
            }
          : undefined
      };
    })
  };

  return synchronizeLegacyWiringToNets(migrateProjectToCurrentVersion(merged));
}

function cloneProject(project: ProjectDocument): ProjectDocument {
  const cloned = JSON.parse(JSON.stringify(project)) as ProjectDocument;
  cloned.blocksXml = cloned.blocksXml ?? projectToBlocklyXml(cloned);
  return cloned;
}

let fallbackCircuitId = 0;

function makeCircuitEditorId(prefix: string) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  fallbackCircuitId += 1;
  return `${prefix}-${Date.now()}-${fallbackCircuitId}`;
}

function byCategory(components: ComponentDefinition[], category: ComponentDefinition["category"]) {
  return components.filter((component) => component.category === category);
}

function componentDefinition(instance: ComponentInstance, components: ComponentDefinition[]) {
  return components.find((component) => component.id === instance.componentId);
}

function boardName(boardId: string, catalog: Catalog) {
  return catalog.boards.find((board) => board.id === boardId)?.name ?? boardId;
}

function targetLabel(boardId: string, fqbn: string, catalog: Catalog) {
  return fqbn.trim() || catalog.boards.find((board) => board.id === boardId)?.fqbn || boardId;
}

function flattenBoardTargets(data: unknown): BoardTarget[] {
  const candidates: unknown[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const item = value as { fqbn?: unknown; name?: unknown; boards?: unknown; platforms?: unknown };
    if (typeof item.fqbn === "string") {
      candidates.push(item);
    }
    if (item.boards) visit(item.boards);
    if (item.platforms) visit(item.platforms);
  };
  visit(data);
  const seen = new Set<string>();
  return candidates
    .map((candidate) => {
      const item = candidate as { fqbn?: unknown; name?: unknown };
      return typeof item.fqbn === "string"
        ? {
            fqbn: item.fqbn,
            name: typeof item.name === "string" ? item.name : item.fqbn
          }
        : null;
    })
    .filter((target): target is BoardTarget => {
      if (!target || seen.has(target.fqbn)) return false;
      seen.add(target.fqbn);
      return true;
    })
    .slice(0, 80);
}

function coercePinValue(value: string) {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function normalizeBoardPinInput(raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^d(\d+)$/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed.toUpperCase();
}

function ensureConnectionEntry(
  connection: Partial<CircuitConnection> | undefined,
  fallbackId: string
): CircuitConnection {
  const boardPin = String(connection?.boardPin ?? "").trim();
  return {
    id: String(connection?.id ?? "").trim() || fallbackId,
    componentId: String(connection?.componentId ?? "").trim(),
    pin: String(connection?.pin ?? "").trim(),
    boardPin: boardPin
  };
}

function boardPinOptions(board: BoardDefinition | undefined) {
  if (!board) return [];
  const optional = Array.from(new Set(["5V", "3V3", "3.3V", "GND", "VIN", "VCC"]));
  const busPins = ["SDA", "SCL", "SCK", "MOSI", "MISO"];
  const i2cPins = board.i2cPins ? [board.i2cPins.sda, board.i2cPins.scl] : [];
  const spiPins = board.spiPins ? [board.spiPins.mosi, board.spiPins.miso, board.spiPins.sck] : [];

  return Array.from(
    new Set([...board.digitalPins, ...board.analogPins, ...i2cPins, ...spiPins, ...busPins, ...optional])
  ).filter((value) => value.length > 0);
}

function loadSharedProject(platform: AppPlatform): ProjectDocument | undefined {
  return projectFromShareHash(platform.navigation.currentHash());
}

function loadInitialProject(platform: AppPlatform, storedProject?: ProjectDocument): ProjectDocument {
  const raw = loadSharedProject(platform) ?? storedProject ?? starterProjects.blink;
  return mergeProjectWiring(cloneProject(raw));
}

function shouldShowLandingPage(platform: AppPlatform) {
  const hash = platform.navigation.currentHash();
  return hash !== "#workspace" && !hash.startsWith(projectShareHashPrefix);
}

function learningPreview(project: ProjectDocument, language: Exclude<CodeView, "cpp">, catalog: Catalog): string {
  const board = boardName(project.boardId, catalog);
  const steps = project.program.map((step) =>
    describeProgramStep(step)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
  );
  if (language === "python") {
    return [
      `# ${project.name}`,
      "# Learning preview. Upload target for V1 is generated Arduino C++.",
      `board = ArduinoBoard(${JSON.stringify(board)})`,
      "",
      "def loop():",
      ...(steps.length > 0 ? steps.map((step) => `    ${step.replaceAll(" ", "_")}()`) : ["    pass"]),
      "",
      "while True:",
      "    loop()"
    ].join("\n");
  }

  return [
    `// ${project.name}`,
    "// Learning preview. Upload target for V1 is generated Arduino C++.",
    `const board = new ArduinoBoard(${JSON.stringify(board)});`,
    "",
    "function loop() {",
    ...(steps.length > 0 ? steps.map((step) => `  ${step.replaceAll(" ", "_")}();`) : ["  // Add blocks to build your program."]),
    "}",
    "",
    "while (true) {",
    "  loop();",
    "}"
  ].join("\n");
}

const starterCards: StarterCard[] = [
  {
    id: "blink",
    tag: "First upload",
    goal: "Blink the built-in LED and see the generated C++ immediately.",
    project: starterProjects.blink
  },
  {
    id: "external-led",
    tag: "First circuit",
    goal: "Wire an LED through a safe current-limiting resistor.",
    project: starterProjects.externalLed
  },
  {
    id: "button-led",
    tag: "Input",
    goal: "Wire a button, read it safely, and control an LED.",
    project: starterProjects.buttonLed
  },
  {
    id: "servo-knob",
    tag: "Motion",
    goal: "Map a potentiometer to a hobby servo angle.",
    project: starterProjects.servoKnob
  },
  {
    id: "distance-meter",
    tag: "Sensor",
    goal: "Measure ultrasonic distance and stream readings over serial.",
    project: starterProjects.ultrasonicDistance
  },
  {
    id: "weather-lcd",
    tag: "Display",
    goal: "Read a DHT sensor and show status on an LCD.",
    project: starterProjects.dhtDisplay
  },
  {
    id: "neopixel-glow",
    tag: "Color",
    goal: "Animate a NeoPixel strip with a tiny color loop.",
    project: starterProjects.neopixelAnimation
  },
  {
    id: "serial-echo",
    tag: "Virtual serial",
    goal: "Send text to a compiled sketch and see the virtual Uno echo it.",
    project: starterProjects.serialEcho,
    preferredStyle: "blocks"
  },
  {
    id: "voltage-divider",
    tag: "Analog input",
    goal: "Measure a two-resistor voltage divider with the virtual Uno.",
    project: starterProjects.voltageDivider,
    preferredStyle: "blocks"
  },
  {
    id: "tone-timing",
    tag: "Digital signal",
    goal: "Measure the frequencies a compiled sketch sends to a piezo buzzer.",
    project: starterProjects.toneTiming,
    preferredStyle: "blocks"
  }
];

const projectIdeas: ProjectIdea[] = [
  {
    id: "blink",
    title: "Blink a light",
    tag: "First upload",
    prompt: "I want to make the board prove it is alive.",
    outcome: "Built-in LED turns on and off once per second.",
    keywords: ["blink", "led", "light", "first", "starter", "hello"],
    project: starterProjects.blink
  },
  {
    id: "external-led",
    title: "Breadboard light",
    tag: "First circuit",
    prompt: "I want to wire my first safe external light.",
    outcome: "An external LED blinks through a current-limiting resistor.",
    keywords: ["external", "led", "light", "resistor", "breadboard", "first circuit"],
    project: starterProjects.externalLed
  },
  {
    id: "button-led",
    title: "Button switch",
    tag: "Input",
    prompt: "I want a button to control a light.",
    outcome: "A pushbutton reads input and switches an LED.",
    keywords: ["button", "switch", "press", "led", "input"],
    project: starterProjects.buttonLed
  },
  {
    id: "servo-knob",
    title: "Servo knob",
    tag: "Motion",
    prompt: "I want a knob to move something.",
    outcome: "A potentiometer maps to a servo angle.",
    keywords: ["servo", "knob", "motion", "angle", "potentiometer", "robot arm"],
    project: starterProjects.servoKnob
  },
  {
    id: "distance-meter",
    title: "Distance meter",
    tag: "Sensor",
    prompt: "I want to measure how far away something is.",
    outcome: "Ultrasonic sensor prints distance in centimeters.",
    keywords: ["distance", "ultrasonic", "sensor", "measure", "robot eyes", "avoid"],
    project: starterProjects.ultrasonicDistance
  },
  {
    id: "weather-lcd",
    title: "Weather display",
    tag: "Display",
    prompt: "I want to show temperature and humidity.",
    outcome: "DHT sensor reads weather and an LCD shows status text.",
    keywords: ["weather", "temperature", "humidity", "dht", "lcd", "display", "screen"],
    project: starterProjects.dhtDisplay
  },
  {
    id: "neopixel-glow",
    title: "Color animation",
    tag: "Color",
    prompt: "I want a colorful LED animation.",
    outcome: "NeoPixel strip switches between glowing colors.",
    keywords: ["color", "neopixel", "animation", "strip", "rgb", "light"],
    project: starterProjects.neopixelAnimation
  }
];

type AppProps = {
  platform?: AppPlatform;
  projectStore?: ProjectStore;
  initialStoredProject?: ProjectDocument;
  initialExtensionPacks?: ImportedExtensionPack[];
  initialMissionProgress?: Record<string, boolean>;
  initialThemePreference?: ThemePreference;
  bootstrapWarnings?: string[];
  initialAutosaveBlocked?: boolean;
};

export default function App({
  platform = browserPlatform(),
  projectStore,
  initialStoredProject,
  initialExtensionPacks = [],
  initialMissionProgress = {},
  initialThemePreference = "light",
  bootstrapWarnings = [],
  initialAutosaveBlocked = false
}: AppProps) {
  const activeProjectStore = useMemo(
    () => projectStore ?? new OrderedProjectStore(new StorageProjectStore(platform.storage)),
    [platform, projectStore]
  );
  const isDesktopApp = useMemo(() => isDesktopAppUrl(platform.navigation.currentUrl()), [platform]);
  const productExperience = isDesktopApp ? "desktop" : "web";
  const [extensionPacks, setExtensionPacks] = useState<ImportedExtensionPack[]>(initialExtensionPacks);
  const [project, setProject] = useState<ProjectDocument>(() => cloneProject(loadInitialProject(platform, initialStoredProject)));
  const circuitHistoryRef = useRef<CircuitHistory>(createCircuitHistory(project));
  const circuitHistory = circuitHistoryForProject(circuitHistoryRef.current, project);
  const [, refreshCircuitHistory] = useState(0);
  const [projectSavedAt, setProjectSavedAt] = useState<Date | null>(null);
  const [projectSaveError, setProjectSaveError] = useState<string | null>(null);
  const [projectImportError, setProjectImportError] = useState<string | null>(null);
  const [autosaveBlocked, setAutosaveBlocked] = useState(initialAutosaveBlocked);
  const [shareStatus, setShareStatus] = useState(() => (loadSharedProject(platform) ? "Shared link loaded" : "Share link ready"));
  const [mode, setMode] = useState<Mode>("blocks");
  const [workspaceFlow, setWorkspaceFlow] = useState(() => createWorkspaceFlow("build"));
  const [codeView, setCodeView] = useState<CodeView>("cpp");
  const [buildPanel, setBuildPanel] = useState<"Guide" | "Hardware" | "Checks" | null>(() =>
    initialStoredProject || globalThis.matchMedia?.("(max-width: 720px)").matches ? null : "Guide"
  );
  const [projectStyle, setProjectStyle] = useState<ProjectStyle>("blocks");
  const [landingOpen, setLandingOpen] = useState(() => shouldShowLandingPage(platform));
  const [hasResumableProject, setHasResumableProject] = useState(() => Boolean(initialStoredProject));
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const closeNewProjectDialog = useCallback(() => setNewProjectOpen(false), []);
  const [newProjectStyle, setNewProjectStyle] = useState<ProjectStyle>("blocks");
  const [agentSetupOpen, setAgentSetupOpen] = useState(false);
  const closeAgentSetupDialog = useCallback(() => setAgentSetupOpen(false), []);
  const [agentSetupPlatform, setAgentSetupPlatform] = useState<AgentSetupPlatform>("mac");
  const [desktopSetupState, setDesktopSetupState] = useState<DeviceWorkflowRunState>("idle");
  const [desktopSetupMessage, setDesktopSetupMessage] = useState("Ready to check Arduino Uno support.");
  const [themePreference, setThemePreference] = useState<ThemePreference>(initialThemePreference);
  const [reloadKey, setReloadKey] = useState(() => crypto.randomUUID());
  const [projectLoadVersion, setProjectLoadVersion] = useState(0);
  const [agentOnline, setAgentOnline] = useState(false);
  const [cliStatus, setCliStatus] = useState<AgentCliStatus | null>(null);
  const [agentLog, setAgentLog] = useState<string[]>(() =>
    bootstrapWarnings.length > 0 ? [...bootstrapWarnings, "Agent not checked yet."] : ["Agent not checked yet."]
  );
  const [portScan, setPortScan] = useState<"idle" | "checking" | "done" | "busy" | "error">("idle");
  const portScanInFlight = useRef(false);
  const latestDetectedPorts = useRef<DetectedPort[]>([]);
  const [ports, setPorts] = useState<DetectedPort[]>([]);
  const [selectedPort, setSelectedPort] = useState("");
  const [selectedFqbn, setSelectedFqbn] = useState(() => fqbnForBoard(project.boardId, defaultBoards));
  const [boardSearch, setBoardSearch] = useState("");
  const [boardTargets, setBoardTargets] = useState<BoardTarget[]>([]);
  const [configuredPackageIndexes, setConfiguredPackageIndexes] = useState<string[]>([]);
  const [packageIndexInput, setPackageIndexInput] = useState("");
  const [packageIndexState, setPackageIndexState] = useState<DeviceWorkflowRunState>("idle");
  const [packageIndexActionTarget, setPackageIndexActionTarget] = useState("");
  const [preparedCores, setPreparedCores] = useState<string[]>([]);
  const [coreActionTarget, setCoreActionTarget] = useState("");
  const [coreState, setCoreState] = useState<DeviceWorkflowRunState>("idle");
  const [librariesReady, setLibrariesReady] = useState(true);
  const [libraryDiscovery, setLibraryDiscovery] = useState<LibraryDiscoveryState>("idle");
  const [compilerCapabilities, setCompilerCapabilities] = useState<LocalAgentCompilerCapabilities | null>(null);
  const [libraryDiscoveryError, setLibraryDiscoveryError] = useState("");
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);
  const [compileState, setCompileState] = useState<DeviceWorkflowRunState>("idle");
  const [uploadState, setUploadState] = useState<DeviceWorkflowRunState>("idle");
  const [firmwareUploadReceipt, setFirmwareUploadReceipt] = useState<FirmwareUploadReceipt | null>(null);
  const [pendingFirmwareConfirmation, setPendingFirmwareConfirmation] = useState<{
    url: string;
    expiresAt: number;
    artifactHash: string;
    port: string;
  } | null>(null);
  const [serialOpen, setSerialOpen] = useState(false);
  const [serialBaudRate, setSerialBaudRate] = useState("9600");
  const [serialLineEnding, setSerialLineEnding] = useState<SerialLineEnding>("newline");
  const [serialInput, setSerialInput] = useState("");
  const [serialTranscript, setSerialTranscript] = useState<string[]>(["Serial monitor is closed."]);
  const [selectedCategory, setSelectedCategory] = useState<ComponentDefinition["category"]>("output");
  const [componentSearch, setComponentSearch] = useState("");
  const [ideaQuery, setIdeaQuery] = useState("");
  const [missionProgress, setMissionProgress] = useState<Record<string, boolean>>(initialMissionProgress);
  const [lessonFocusId, setLessonFocusId] = useState<string | undefined>(undefined);
  const [selectedSimulatorExercise, setSelectedSimulatorExercise] = useState<LessonStep>();
  const [packUrl, setPackUrl] = useState("");
  const [packUrlBusy, setPackUrlBusy] = useState(false);
  const [packGallery, setPackGallery] = useState<PackGalleryEntry[]>([]);
  const [packGalleryStatus, setPackGalleryStatus] = useState("Loading gallery");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectImportRequestRef = useRef(0);
  const projectToolsRef = useRef<HTMLDetailsElement | null>(null);
  const newProjectButtonRef = useRef<HTMLButtonElement | null>(null);
  const extensionInputRef = useRef<HTMLInputElement | null>(null);
  const blocklyWorkspaceRef = useRef<BlocklyWorkspaceHandle>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const lessonGuideHeadingRef = useRef<HTMLElement | null>(null);
  const [headingFocus, setHeadingFocus] = useState<{ target: "workspace" | "lesson" | "landing" }>();
  useLayoutEffect(() => {
    switch (headingFocus?.target) {
      case "workspace":
        stepHeadingRef.current?.focus();
        break;
      case "lesson":
        lessonGuideHeadingRef.current?.focus();
        break;
      case "landing":
        document.getElementById("landing-title")?.focus();
        break;
    }
  }, [headingFocus]);
  const serialMonitorRef = useRef({ open: serialOpen, port: selectedPort });
  const autosaveVersionRef = useRef(0);
  const latestProjectRef = useRef<ProjectDocument>(project);
  const [simulationSpeed, setSimulationSpeed] = useState(1);
  const [simulationEngine, setSimulationEngine] = useState<SimulationEngine>("quick");
  const activeCatalog = useMemo(() => {
    return extensionPacks.reduce((current, pack) => mergeExtensionManifest(current, pack.manifest).catalog, defaultCatalog);
  }, [extensionPacks]);
  const runtimeInputPins = useMemo(
    () => boardInputsFromConnections(project, project.components, activeCatalog.components),
    [activeCatalog.components, project]
  );
  const compiledInitialInputs = useMemo(
    () => resolveRuntimeBoardInputValues(runtimeInputPins, project.simulationState?.pinValues, project.simulationState?.componentState),
    [project.simulationState?.pinValues, project.simulationState?.componentState, runtimeInputPins]
  );
  const disconnectedInputPins = runtimeInputPins.filter((entry) => entry.wiringIssue)
    .map((entry) => `${entry.pin}:${entry.fixedValue ?? ""}`).sort().join(",");
  const installedPackIds = useMemo(() => new Set(extensionPacks.map((pack) => pack.id)), [extensionPacks]);
  const generated = useMemo(() => generateSketch(project, activeCatalog), [project, activeCatalog]);
  const editorCode = codeView === "cpp" ? generated.code : learningPreview(project, codeView, activeCatalog);
  const editorLanguage = codeView === "cpp" ? "cpp" : codeView;
  const selectedBoard = activeCatalog.boards.find((board) => board.id === project.boardId) ?? activeCatalog.boards[0];
  const boardPinsForWiring = useMemo(() => boardPinOptions(selectedBoard), [selectedBoard]);
  const effectiveFqbn = targetLabel(project.boardId, selectedFqbn, activeCatalog);

  useEffect(() => {
    setSelectedFqbn((current) => {
      const matchingBoard = boardForFqbn(current, activeCatalog.boards);
      if (matchingBoard?.id === project.boardId) return current.trim();
      return fqbnForBoard(project.boardId, activeCatalog.boards) || current;
    });
  }, [activeCatalog.boards, project.boardId]);
  useEffect(() => {
    const port = ports.find((candidate) => candidate.address === selectedPort);
    if (port?.recognized && !portMatchesTarget(port, effectiveFqbn)) setSelectedPort("");
  }, [effectiveFqbn, ports, selectedPort]);
  const selectedCoreTarget = useMemo(() => coreFromFqbn(effectiveFqbn), [effectiveFqbn]);
  const selectedCore = selectedCoreTarget?.core ?? "";
  const selectedPackageIndexPreset = useMemo(() => packageIndexPresetForCore(selectedCore), [selectedCore]);
  const packageIndexNeeded = Boolean(selectedPackageIndexPreset);
  const packageIndexUrl = selectedPackageIndexPreset?.url ?? "";
  const packageIndexReady = !packageIndexNeeded || configuredPackageIndexes.includes(packageIndexUrl);
  const activePackageIndexState = packageIndexUrl && packageIndexActionTarget === packageIndexUrl ? packageIndexState : "idle";
  const packageIndexSuggestions = useMemo(() => searchPackageIndexPresets(boardSearch, selectedCore, 3), [boardSearch, selectedCore]);
  const packageIndexInputUrls = useMemo(() => parsePackageIndexInput(packageIndexInput), [packageIndexInput]);
  const unoCompilerReady = agentOnline && Boolean(cliStatus?.available) &&
    libraryDiscovery === "ready" && hasExactDesktopArduinoUnoProfile(compilerCapabilities);
  const unoCompilerChecking = libraryDiscovery === "checking";
  const unoCompilerDetail = unoCompilerReady
    ? "The pinned compiler built the Uno setup sketch."
    : libraryDiscoveryError || (unoCompilerChecking
      ? "Checking whether the Uno compiler can run…"
      : "Check the local helper and Uno compiler. You can keep using Quick Preview during setup.");
  const coreReady = effectiveFqbn === DESKTOP_UNO_FQBN
    ? unoCompilerReady
    : Boolean(selectedCore && preparedCores.includes(selectedCore));
  const activeCoreState = selectedCore && coreActionTarget === selectedCore ? coreState : "idle";
  const libraryRequirements = useMemo(() => normalizeLibraryRequirements(generated.libraries), [generated.libraries]);
  const exactLibraries = useMemo(() => exactCompilerLibraries(libraryRequirements), [libraryRequirements]);
  const externalLibraries = useMemo(
    () => libraryRequirements.map((library) => library.version ? `${library.name}@${library.version}` : library.name),
    [libraryRequirements]
  );
  const libraryReadiness = useMemo(
    () => collectLibraryReadiness({
      fqbn: effectiveFqbn,
      dependencies: generated.libraries,
      discovery: libraryDiscovery,
      capabilities: compilerCapabilities,
      discoveryError: libraryDiscoveryError,
      legacyInstallConfirmed: librariesReady
    }),
    [compilerCapabilities, effectiveFqbn, generated.libraries, librariesReady, libraryDiscovery, libraryDiscoveryError]
  );
  const wiringDiagnostics = useMemo(() => collectWiringDiagnostics(project, selectedBoard, activeCatalog.components), [project, selectedBoard, activeCatalog.components]);
  const wiringRepairPlan = useMemo(() => collectWiringRepairPlan(project, selectedBoard, activeCatalog.components), [project, selectedBoard, activeCatalog.components]);
  const boardPinUsage = useMemo(() => collectBoardPinUsage(project, selectedBoard, activeCatalog.components), [project, selectedBoard, activeCatalog.components]);
  const wiringCanvas = useMemo(() => createWiringCanvasModel(project, selectedBoard, activeCatalog.components), [project, selectedBoard, activeCatalog.components]);
  const circuitStudio = useMemo(
    () =>
      createCircuitStudioModel({
        project,
        board: selectedBoard,
        definitions: activeCatalog.components,
        wiringCanvas,
        wiringDiagnostics
      }),
    [activeCatalog.components, project, selectedBoard, wiringCanvas, wiringDiagnostics]
  );
  const circuitRuntimeSeed = useMemo(
    () =>
      JSON.stringify({
        boardId: project.boardId,
        components: project.components,
        program: project.program,
        connections: project.connections?.length ? project.connections : project.pinAssignments ?? [],
        wiringTopology: simulationWiringTopology(project.nets),
        disconnectedInputPins,
        dividerInputs: idealUnoVoltageDividers(project),
        outputWiring: project.components.map((component) => {
          if (component.componentId === "lcd-1602-i2c") return lcdWiringIssue(project, component.id);
          if (component.componentId === "neopixel-strip") return neoPixelWiringIssue(project, component);
          return undefined;
        })
      }),
    [project.boardId, project.components, project.program, project.connections, project.pinAssignments, project.nets, disconnectedInputPins]
  );
  const circuitRuntimeKey = `${projectLoadVersion}\u0000${circuitRuntimeSeed}`;
  const simulationConfig = useMemo<SimulationSessionConfig>(
    () => ({
      project: {
        boardId: project.boardId,
        nets: project.nets,
        components: project.components,
        program: project.program,
        pinAssignments: project.pinAssignments,
        connections: project.connections
      },
      // A saved snapshot lacks the execution stack. Restore inputs separately below.
      definitions: activeCatalog.components,
      seed: simulationSeedFromKey(circuitRuntimeSeed)
    }),
    [activeCatalog.components, circuitRuntimeSeed]
  );
  const simulationActive = mode === "circuit" && workspaceFlow.step === "test" && workspaceFlow.auxiliaryView === null;
  const {
    runtimeSnapshot: behavioralRuntimeSnapshot,
    diagnostics: behavioralRuntimeDiagnostics,
    isRunning: behavioralSimulationRunning,
    run: runBehavioralSimulation,
    pause: pauseBehavioralSimulation,
    step: stepBehavioralSimulation,
    finishWait: finishBehavioralWait,
    reset: resetBehavioralSimulation,
    restart: restartQuickPreview,
    setInput: setBehavioralRuntimeInput,
    setDividerResistance: setQuickDividerResistance
  } = useSimulationRuntime({
    config: simulationConfig,
    runtimeKey: circuitRuntimeKey,
    initialInputs: compiledInitialInputs,
    active: simulationActive && simulationEngine === "quick",
    speed: simulationSpeed,
    lifecycle: platform.lifecycle,
    onPersistSnapshot: persistRuntimeSnapshot,
    onError: (message) => {
      setAgentLog((current) => [`Circuit simulation unavailable: ${message}`, ...current].slice(0, 80));
    },
    onBackgroundPaused: () => {
      if (autosaveBlocked) return;
      void activeProjectStore.save(latestProjectRef.current).catch((error) => {
        setProjectSaveError(error instanceof Error ? error.message : "Background save failed");
      });
    }
  });
  const compilerProfile = compilerCapabilities?.targets.find((target) => target.fqbn === effectiveFqbn)?.toolchainProfile;
  const compiledRuntimeKey = useMemo(
    () => `${circuitRuntimeKey}\u0000${effectiveFqbn}\u0000${externalLibraries.join("\u0000")}\u0000${compilerProfile ?? ""}\u0000${generated.code}`,
    [circuitRuntimeKey, effectiveFqbn, externalLibraries, compilerProfile, generated.code]
  );
  const {
    artifact: compiledFirmwareArtifact,
    runtimeSnapshot: compiledRuntimeSnapshot,
    diagnostics: compiledRuntimeDiagnostics,
    executionProof: compiledExecutionProof,
    isRunning: compiledSimulationRunning,
    prepare: prepareCompiledSimulation,
    run: runCompiledSimulation,
    runToAdc: runCompiledSimulationToAdc,
    runToSerial: runCompiledSimulationToSerial,
    queueSerialText: queueCompiledSerialText,
    pause: pauseCompiledSimulation,
    step: stepCompiledSimulation,
    reset: resetCompiledSimulation,
    restartWithLcdAddress: restartCompiledWithLcdAddress,
    scheduleButtonPulse: scheduleCompiledButtonPulse,
    scheduleAnalogStep: scheduleCompiledAnalogStep,
    setDividerResistance: setCompiledDividerResistance,
    readPendingNumericInput,
    setInput: setCompiledRuntimeInput
  } = useCompiledFirmwareRuntime({
    project,
    source: generated.code,
    fqbn: effectiveFqbn,
    libraries: exactLibraries,
    toolchainProfile: compilerProfile,
    runtimeKey: compiledRuntimeKey,
    initialInputs: compiledInitialInputs,
    active: simulationActive && simulationEngine === "firmware",
    speed: simulationSpeed,
    lifecycle: platform.lifecycle,
    onPersistSnapshot: persistRuntimeSnapshot,
    onError: (message, code) => {
      setPendingFirmwareConfirmation(null);
      setAgentLog((current) => [`Compiled firmware simulation unavailable: ${message}`, ...current].slice(0, 80));
      if (code === "compiler-unavailable") {
        setCompilerCapabilities(null);
        setLibraryDiscovery("error");
        setLibraryDiscoveryError(message);
      }
    }
  });
  const shouldCheckCompiler = !isDesktopApp || agentSetupOpen ||
    (workspaceFlow.step === "upload" && workspaceFlow.auxiliaryView === null) ||
    (simulationActive && simulationEngine === "firmware" && !compiledFirmwareArtifact);
  const exactFirmwareReady = Boolean(
    compiledFirmwareArtifact &&
    compiledRuntimeDiagnostics.artifactHash &&
    compiledRuntimeDiagnostics.sourceHash === compiledFirmwareArtifact.manifest.sourceHash &&
    compiledFirmwareArtifact.manifest.fqbn === effectiveFqbn &&
    (!compilerProfile || compiledFirmwareArtifact.manifest.toolchainProfile === compilerProfile)
  );
  const usesNativeUnoUploader = effectiveFqbn === DESKTOP_UNO_FQBN &&
    (compilerProfile === NATIVE_UNO_TOOLCHAIN_PROFILE ||
      compiledFirmwareArtifact?.manifest.toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE);
  const nativeUploaderReady = agentOnline && nativeUnoUploadReady(cliStatus);
  const nativeUploaderBlock = usesNativeUnoUploader && !nativeUploaderReady;
  const exactFirmwareProven = isExactFirmwareExecutionProven({
    artifact: compiledFirmwareArtifact,
    artifactHash: compiledRuntimeDiagnostics.artifactHash,
    sourceHash: compiledRuntimeDiagnostics.sourceHash,
    fqbn: effectiveFqbn,
    runtimeKey: compiledRuntimeKey,
    runtimeStatus: compiledRuntimeDiagnostics.status,
    executionProof: compiledExecutionProof
  });
  const activeFirmwareConfirmation = pendingFirmwareConfirmation?.port === selectedPort &&
    pendingFirmwareConfirmation.artifactHash === compiledRuntimeDiagnostics.artifactHash &&
    exactFirmwareReady && exactFirmwareProven
    ? pendingFirmwareConfirmation
    : null;
  const effectiveCompileState: DeviceWorkflowRunState = exactFirmwareReady
    ? "success"
    : compiledRuntimeDiagnostics.status === "discovering" || compiledRuntimeDiagnostics.status === "compiling"
      ? "running"
      : effectiveFqbn === "arduino:avr:uno" && compiledRuntimeDiagnostics.status === "error"
        ? "error"
        : compileState;

  useEffect(() => {
    setCompileState("idle");
    setUploadState("idle");
    setFirmwareUploadReceipt(null);
    setPendingFirmwareConfirmation(null);
  }, [compiledRuntimeKey]);

  useEffect(() => {
    if (!exactFirmwareReady) return;
    setLibrariesReady(true);
    if (selectedCore) {
      setCoreActionTarget(selectedCore);
      setPreparedCores((current) => (current.includes(selectedCore) ? current : [...current, selectedCore]));
      setCoreState("success");
    }
  }, [exactFirmwareReady, selectedCore]);

  const runtimeSnapshot = simulationEngine === "firmware" ? compiledRuntimeSnapshot ?? undefined : behavioralRuntimeSnapshot;
  const runtimeDiagnostics = simulationEngine === "firmware" ? compiledRuntimeDiagnostics : behavioralRuntimeDiagnostics;
  const simulationRunning = simulationEngine === "firmware" ? compiledSimulationRunning : behavioralSimulationRunning;
  const runSimulation = simulationEngine === "firmware" ? runCompiledSimulation : runBehavioralSimulation;
  const pauseSimulation = simulationEngine === "firmware" ? pauseCompiledSimulation : pauseBehavioralSimulation;
  const stepSimulation = simulationEngine === "firmware" ? stepCompiledSimulation : stepBehavioralSimulation;
  const resetSimulationRuntime = simulationEngine === "firmware" ? resetCompiledSimulation : resetBehavioralSimulation;
  const setRuntimeInput = simulationEngine === "firmware" ? setCompiledRuntimeInput : setBehavioralRuntimeInput;

  const uploadReadiness = useMemo(
    () =>
      collectUploadReadiness({
        experience: productExperience,
        agentOnline,
        cliStatus,
        packageIndexNeeded,
        packageIndexReady,
        packageIndexLabel: selectedPackageIndexPreset?.label ?? "Arduino",
        fqbn: effectiveFqbn,
        core: selectedCore,
        coreReady,
        unoCompiler: { ready: unoCompilerReady, detail: unoCompilerDetail },
        selectedPort,
        libraryReadiness,
        wiringDiagnostics
      }),
    [
      agentOnline,
      cliStatus,
      coreReady,
      unoCompilerReady,
      unoCompilerDetail,
      effectiveFqbn,
      libraryReadiness,
      packageIndexNeeded,
      packageIndexReady,
      productExperience,
      selectedCore,
      selectedPackageIndexPreset?.label,
      selectedPort,
      wiringDiagnostics
    ]
  );
  const deviceWorkflow = useMemo(
    () =>
      collectDeviceWorkflow({
        experience: productExperience,
        agentOnline,
        cliStatus,
        packageIndexNeeded,
        packageIndexReady,
        packageIndexState: activePackageIndexState,
        packageIndexLabel: selectedPackageIndexPreset?.label ?? "Arduino",
        fqbn: effectiveFqbn,
        core: selectedCore,
        coreReady,
        coreState: activeCoreState,
        selectedPort,
        libraryReadiness,
        uploadReadiness,
        compileState: effectiveCompileState,
        firmwareProofRequired: effectiveFqbn === "arduino:avr:uno",
        firmwareProven: exactFirmwareProven,
        uploadState,
        serialOpen,
        wiringDiagnostics
      }),
    [
      agentOnline,
      cliStatus,
      effectiveCompileState,
      exactFirmwareProven,
      coreReady,
      activePackageIndexState,
      activeCoreState,
      effectiveFqbn,
      libraryReadiness,
      packageIndexNeeded,
      packageIndexReady,
      productExperience,
      selectedCore,
      selectedPackageIndexPreset?.label,
      selectedPort,
      serialOpen,
      uploadReadiness,
      uploadState,
      wiringDiagnostics
    ]
  );
  const connectionDoctor = useMemo(
    () =>
      collectConnectionDoctor({
        experience: productExperience,
        agentOnline,
        cliStatus,
        packageIndexNeeded,
        packageIndexReady,
        packageIndexState: activePackageIndexState,
        packageIndexLabel: selectedPackageIndexPreset?.label ?? "Arduino",
        packageIndexUrl,
        fqbn: effectiveFqbn,
        core: selectedCore,
        coreReady,
        coreState: activeCoreState,
        selectedPort,
        libraries: externalLibraries,
        librariesReady: libraryReadiness.ready,
        uploadReadiness,
        compileState: effectiveCompileState,
        uploadState,
        serialOpen,
        wiringDiagnostics,
        recentMessages: agentLog
      }),
    [
      agentLog,
      agentOnline,
      cliStatus,
      effectiveCompileState,
      coreReady,
      activePackageIndexState,
      activeCoreState,
      effectiveFqbn,
      externalLibraries,
      libraryReadiness.ready,
      packageIndexNeeded,
      packageIndexReady,
      packageIndexUrl,
      productExperience,
      selectedCore,
      selectedPackageIndexPreset?.label,
      selectedPort,
      serialOpen,
      uploadReadiness,
      uploadState,
      wiringDiagnostics
    ]
  );
  const projectCoach = useMemo(
    () =>
      collectProjectCoach({
        project,
        boardName: boardName(project.boardId, activeCatalog),
        wiringDiagnostics,
        generatedWarnings: generated.warnings,
        uploadReadiness
      }),
    [activeCatalog, generated.warnings, project, uploadReadiness, wiringDiagnostics]
  );
  const desktopUnoProfileReady = unoCompilerReady;
  const desktopLibrariesReady =
    libraryRequirements.length === exactLibraries.length &&
    hasExactDesktopArduinoLibraries(compilerCapabilities, exactLibraries);
  const desktopUnoSupportReady = desktopUnoProfileReady && desktopLibrariesReady;
  const readyToMonitor = agentOnline && Boolean(cliStatus?.available) && Boolean(selectedPort.trim());
  const criticalWiringCount = wiringDiagnostics.filter((diagnostic) => diagnostic.severity !== "tip").length;
  const wiringRepairTone: WiringRepairTone = wiringRepairPlan.autoFixAvailable
    ? "fix"
    : wiringRepairPlan.items.some((item) => item.tone === "fix")
      ? "fix"
      : wiringRepairPlan.items.some((item) => item.tone === "check")
        ? "check"
        : wiringRepairPlan.items.some((item) => item.tone === "ready")
          ? "ready"
          : "info";
  const wiringCanvasSummary =
    wiringCanvas.summary.total === 0
      ? "No wires"
      : wiringCanvas.summary.error > 0
        ? `${wiringCanvas.summary.error} error${wiringCanvas.summary.error === 1 ? "" : "s"}`
        : wiringCanvas.summary.warning > 0
          ? `${wiringCanvas.summary.warning} warning${wiringCanvas.summary.warning === 1 ? "" : "s"}`
          : `${wiringCanvas.summary.total} ready`;
  const missionProgression = useMemo(() => createMissionProgression(activeCatalog.lessons, missionProgress), [activeCatalog.lessons, missionProgress]);
  const teacherUnitPlan = useMemo(() => createUnitPlan(activeCatalog.lessons, activeCatalog), [activeCatalog]);
  const nextMission = missionProgression.recommended?.lesson ?? activeCatalog.lessons[0];
  const focusedLesson =
    activeCatalog.lessons.find((lesson) => lesson.id === (lessonFocusId ?? project.lessonId)) ?? nextMission ?? activeCatalog.lessons[0];
  const focusedMissionItem = focusedLesson ? missionProgression.items.find((item) => item.lesson.id === focusedLesson.id) : undefined;
  const focusedLessonGuide = useMemo(() => (focusedLesson ? createLessonGuide(focusedLesson, activeCatalog) : undefined), [activeCatalog, focusedLesson]);
  const simulatorExercises = project.lessonId
    ? activeCatalog.lessons.find((lesson) => lesson.id === project.lessonId)?.steps?.filter((step) => simulatorExerciseEngine(step.action))
    : undefined;
  const visibleComponents = useMemo(() => {
    const query = componentSearch.trim().toLowerCase();
    const pool = query ? activeCatalog.components : byCategory(activeCatalog.components, selectedCategory);
    if (!query) return pool;
    return pool.filter((component) =>
      [component.name, component.description, component.category, component.id].join(" ").toLowerCase().includes(query)
    );
  }, [activeCatalog.components, componentSearch, selectedCategory]);
  const ideaMatches = useMemo(() => createProjectIdeaMatches(projectIdeas, ideaQuery, activeCatalog.components, 4), [activeCatalog.components, ideaQuery]);

  const updateFromBlocks = useCallback((program: ProgramStep[], blocksXml: string) => {
    try {
      setProject((current) => ({
        ...current,
        program,
        blocksXml,
        generatedSketch: generateSketch({ ...current, program, blocksXml }, activeCatalog).code
      }));
    } catch (error) {
      console.error("Failed to generate sketch from blocks", error);
      setProject((current) => ({
        ...current,
        program,
        blocksXml,
        generatedSketch: current.generatedSketch
      }));
      setAgentLog((current) => [`Blockly sync skipped: failed to regenerate sketch.`, ...current]);
    }
  }, [activeCatalog]);

  const updateFromIconBlocks = useCallback((program: ProgramStep[]) => {
    setReloadKey(crypto.randomUUID());
    setProject((current) => {
      const nextProject = { ...current, program };
      const blocksXml = projectToBlocklyXml(nextProject);
      return {
        ...nextProject,
        blocksXml,
        generatedSketch: generateSketch({ ...nextProject, blocksXml }, activeCatalog).code
      };
    });
  }, [activeCatalog]);

  function persistRuntimeSnapshot(snapshot: CircuitRuntimeSnapshot) {
    const simulationState = {
      pinValues: snapshot.pinValues,
      componentState: snapshot.componentState,
      serialLog: snapshot.serialLog,
      running: snapshot.running,
      stepIndex: snapshot.stepIndex,
      delayRemainingMs: snapshot.delayRemainingMs
    };
    latestProjectRef.current = {
      ...latestProjectRef.current,
      simulationState
    };
    setProject((current) => ({
      ...current,
      simulationState
    }));
  }

  function resetSimulation() {
    resetSimulationRuntime();
    setAgentLog((current) => ["Circuit simulation reset.", ...current].slice(0, 80));
  }
  useEffect(() => {
    void refreshAgent();
  }, []);

  useEffect(() => {
    setLibrariesReady(externalLibraries.length === 0);
  }, [externalLibraries]);

  useEffect(() => {
    if (effectiveFqbn !== DESKTOP_UNO_FQBN) {
      setLibraryDiscovery("idle");
      setCompilerCapabilities(null);
      setLibraryDiscoveryError("");
      return;
    }
    if (!agentOnline || !cliStatus?.available) {
      setLibraryDiscovery("idle");
      setCompilerCapabilities(null);
      setLibraryDiscoveryError("");
      setPreparedCores((current) => current.filter((core) => core !== DESKTOP_UNO_CORE));
      return;
    }

    if (!shouldCheckCompiler) return;

    const controller = new AbortController();
    setLibraryDiscovery("checking");
    setLibraryDiscoveryError("");
    void describeLocalAgentCompiler(undefined, { signal: controller.signal }).then(
      (capabilities) => {
        if (controller.signal.aborted) return;
        if (hasExactDesktopArduinoUnoProfile(capabilities)) {
          setCompilerCapabilities(capabilities);
          setLibraryDiscovery("ready");
          setPreparedCores((current) => current.includes(DESKTOP_UNO_CORE) ? current : [...current, DESKTOP_UNO_CORE]);
          setCoreActionTarget(DESKTOP_UNO_CORE);
          setCoreState("success");
        } else {
          setCompilerCapabilities(null);
          setLibraryDiscoveryError("The exact Arduino CLI 1.5.1 / Arduino AVR 1.8.8 profile is not installed.");
          setLibraryDiscovery("error");
          setPreparedCores((current) => current.filter((core) => core !== DESKTOP_UNO_CORE));
        }
      },
      (error) => {
        if (controller.signal.aborted) return;
        setCompilerCapabilities(null);
        setLibraryDiscoveryError(error instanceof Error ? error.message : String(error));
        setLibraryDiscovery("error");
        setPreparedCores((current) => current.filter((core) => core !== DESKTOP_UNO_CORE));
      }
    );
    return () => controller.abort();
  }, [agentOnline, cliStatus?.available, effectiveFqbn, libraryRefreshKey, shouldCheckCompiler]);

  useEffect(() => {
    setCompileState("idle");
    setUploadState("idle");
  }, [effectiveFqbn, generated.code]);

  useEffect(() => {
    setUploadState("idle");
  }, [selectedPort]);

  async function refreshAgent() {
    setAgentLog((current) => ["Checking local agent and Arduino CLI.", ...current].slice(0, 80));
    const ok = await agentHealth();
    setAgentOnline(ok);
    if (!ok) {
      setAgentLog([
        isDesktopApp
          ? "The desktop hardware helper is offline. Reopen Arduino Blocks Lab and check Hardware Setup Status."
          : "Agent is offline. Run npm run agent from the repo folder."
      ]);
      return false;
    }
    const status = await agentRpc<AgentCliStatus>("agent.status");
    setCliStatus(status.ok && status.data ? status.data : { available: false, cli: "arduino-cli", error: status.error });
    if (status.ok && status.data?.available) {
      setLibraryRefreshKey((current) => current + 1);
      const indexes = await agentRpc<PackageIndexResponse>("indexes.list");
      if (indexes.ok && indexes.data?.urls) {
        setConfiguredPackageIndexes(indexes.data.urls);
      }
    }
    setAgentLog([
      status.ok && status.data?.available
        ? `Agent connected. Arduino CLI ready at ${status.data.cli}.`
        : `Agent connected, but Arduino CLI is not ready: ${status.error ?? status.data?.error ?? "unknown error"}`
    ]);
    return true;
  }

  useEffect(() => {
    document.documentElement.dataset.theme = themePreference;
    void platform.storage.setItem(themePreferenceStorageKey, themePreference).catch((error) => {
      setAgentLog((current) => [`Theme preference could not be saved: ${error instanceof Error ? error.message : String(error)}`, ...current].slice(0, 80));
    });
  }, [platform, themePreference]);

  useEffect(() => {
    serialMonitorRef.current = { open: serialOpen, port: selectedPort };
  }, [selectedPort, serialOpen]);

  useEffect(() => {
    if (!agentOnline) return;
    const connection = openAgentEvents(
      (message) => {
        const payload = message as { type?: string; data?: string; port?: string };
        if (payload.type?.startsWith("serial.")) {
          const line = `${payload.port ?? "serial"}: ${payload.data ?? payload.type}`.trim();
          setAgentLog((current) => [line, ...current].slice(0, 80));
          setSerialTranscript((current) => [line, ...current].slice(0, 120));
          if (serialEventClosesActiveMonitor(payload, serialMonitorRef.current.port)) {
            serialMonitorRef.current = { ...serialMonitorRef.current, open: false };
            setSerialOpen(false);
          }
        }
      },
      {
        onStateChange(state) {
          if (state.state === "reconnecting") {
            setAgentLog((current) => [
              `Agent event stream interrupted. Reconnecting (attempt ${state.attempt})…`,
              ...current
            ].slice(0, 80));
          } else if (state.state === "open" && state.reconnected) {
            setAgentLog((current) => ["Agent event stream reconnected.", ...current].slice(0, 80));
          } else if (state.state === "failed") {
            const monitor = serialMonitorRef.current;
            setSerialOpen(false);
            setAgentOnline(false);
            setCliStatus(null);
            setAgentLog((current) => [
              monitor.open && monitor.port
                ? `Agent event stream could not reconnect: ${state.reason} Closing the serial monitor to release ${monitor.port}.`
                : `Agent event stream could not reconnect: ${state.reason}`,
              ...current
            ].slice(0, 80));
            if (monitor.open && monitor.port) {
              void agentRpc("serial.close", { port: monitor.port }).then((response) => {
                setAgentLog((current) => [
                  response.ok
                    ? `Closed the serial monitor on ${monitor.port}. Check the agent to reconnect events.`
                    : `Could not confirm serial cleanup on ${monitor.port}: ${response.error}. Restart the local helper before reusing the port.`,
                  ...current
                ].slice(0, 80));
              });
            }
          }
        }
      }
    );
    return () => connection.close();
  }, [agentOnline]);

  useEffect(() => {
    void platform.storage.setItem(missionProgressStorageKey, JSON.stringify(missionProgress)).catch((error) => {
      setAgentLog((current) => [`Lesson progress could not be saved: ${error instanceof Error ? error.message : String(error)}`, ...current].slice(0, 80));
    });
  }, [missionProgress, platform]);

  useEffect(() => {
    void platform.storage.setItem(extensionPacksStorageKey, serializeExtensionPacks(extensionPacks)).catch((error) => {
      setAgentLog((current) => [`Hardware packs could not be saved: ${error instanceof Error ? error.message : String(error)}`, ...current].slice(0, 80));
    });
  }, [extensionPacks, platform]);

  useEffect(() => {
    let cancelled = false;
    async function loadPackGallery() {
      try {
        const response = await fetch(new URL("packs/index.json", platform.navigation.currentUrl()).toString(), {
          headers: { Accept: "application/json" }
        });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        const entries = parsePackGallery(JSON.parse(await response.text()));
        if (cancelled) return;
        setPackGallery(entries);
        setPackGalleryStatus(entries.length === 0 ? "Gallery empty" : `${entries.length} pack${entries.length === 1 ? "" : "s"}`);
      } catch (error) {
        if (!cancelled) setPackGalleryStatus(`Gallery unavailable: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    void loadPackGallery();
    return () => {
      cancelled = true;
    };
  }, [platform]);

  useEffect(() => {
    const handleHashChange = () => {
      if (platform.navigation.currentHash() === "#workspace") {
        setLandingOpen(false);
        return;
      }
      const shared = loadSharedProject(platform);
      if (!shared) return;
      setLandingOpen(false);
      loadProject(shared);
      setShareStatus("Shared link loaded");
    };
    return platform.navigation.onHashChange(handleHashChange);
  }, [platform]);

  useEffect(() => {
    if (autosaveBlocked) {
      setProjectSavedAt(null);
      setProjectSaveError("A newer saved project is protected. Create or import a project to replace it.");
      return;
    }
    if (landingOpen) return;
    const projectToSave = { ...project, generatedSketch: generated.code };
    latestProjectRef.current = projectToSave;
    const saveVersion = ++autosaveVersionRef.current;
    void activeProjectStore.save(projectToSave).then(
      () => {
        if (saveVersion !== autosaveVersionRef.current) return;
        setHasResumableProject(true);
        setProjectSavedAt(new Date());
        setProjectSaveError(null);
      },
      (error) => {
        if (saveVersion !== autosaveVersionRef.current) return;
        setProjectSavedAt(null);
        setProjectSaveError(error instanceof Error ? error.message : "Autosave failed");
      }
    );
  }, [activeProjectStore, autosaveBlocked, generated.code, landingOpen, project]);

  function applyProjectStyle(nextStyle: ProjectStyle) {
    setProjectStyle(nextStyle);
    if (nextStyle === "code") {
      setCodeView("cpp");
      setMode("code");
      setWorkspaceFlow((current) => openAuxiliaryView(current, "code"));
      return;
    }
    setMode("blocks");
    setWorkspaceFlow((current) => navigateWorkspaceStep(current, "build"));
  }

  function openMode(nextMode: Mode, options: { forceBlocksStyle?: boolean } = {}) {
    if (nextMode !== "blocks") blocklyWorkspaceRef.current?.syncPendingEdits();

    if (nextMode === "code") {
      setProjectStyle("code");
      setCodeView("cpp");
      setMode("code");
      setWorkspaceFlow((current) => openAuxiliaryView(current, "code"));
      return;
    }

    if (nextMode === "blocks") {
      if (options.forceBlocksStyle || projectStyle === "code") {
        setProjectStyle("blocks");
      }
      setMode("blocks");
      setWorkspaceFlow((current) => navigateWorkspaceStep(current, "build"));
      return;
    }

    if (nextMode === "circuit") {
      setMode("circuit");
      setWorkspaceFlow((current) => navigateWorkspaceStep(current, current.step === "test" ? "test" : "wire"));
      return;
    }

    setWorkspaceFlow((current) => openAuxiliaryView(current, "lessons"));
    setMode(nextMode);
  }

  function focusWorkspaceHeading() {
    setHeadingFocus({ target: "workspace" });
  }

  function navigateToWorkspaceStep(step: WorkspaceStep) {
    if (step === "test" || step === "wire" || step === "start") {
      blocklyWorkspaceRef.current?.syncPendingEdits();
    }
    setWorkspaceFlow((current) => navigateWorkspaceStep(current, step));

    if (step === "start") {
      setLandingOpen(true);
      const url = new URL(platform.navigation.currentUrl());
      url.hash = "";
      platform.navigation.replace(url.toString());
      setHeadingFocus({ target: "landing" });
      return;
    }

    setLandingOpen(false);
    if (step === "wire" || step === "test") {
      setMode("circuit");
    } else {
      if (projectStyle === "code") setProjectStyle("blocks");
      setMode("blocks");
    }

    if (step === "upload" && (!agentOnline || !cliStatus?.available)) void refreshAgent();
    focusWorkspaceHeading();
  }

  function showAuxiliaryView(view: Extract<AuxiliaryView, "code" | "lessons">) {
    blocklyWorkspaceRef.current?.syncPendingEdits();
    setWorkspaceFlow((current) => openAuxiliaryView(current, view));
    if (view === "code") {
      setCodeView("cpp");
      setMode("code");
    } else {
      setMode("lessons");
    }
    focusWorkspaceHeading();
  }

  function loadProject(nextProject: ProjectDocument, nextStyle: ProjectStyle = projectStyle) {
    const loadedProject = mergeProjectWiring(cloneProject(nextProject));
    setProjectLoadVersion((version) => version + 1);
    setProject(loadedProject);
    setSelectedFqbn(fqbnForBoard(loadedProject.boardId, activeCatalog.boards));
    setReloadKey(crypto.randomUUID());
    setAutosaveBlocked(false);
    applyProjectStyle(nextStyle);
  }

  function selectProjectBoard(boardId: string) {
    setProject((current) => mergeProjectWiring({ ...current, boardId }));
    setSelectedFqbn(fqbnForBoard(boardId, activeCatalog.boards));
  }

  function selectUploadTarget(nextFqbn: string) {
    if (!nextFqbn.trim()) {
      setSelectedFqbn("");
      return;
    }

    const target = resolveBoardTarget(project.boardId, nextFqbn, activeCatalog.boards);
    setSelectedFqbn(target.fqbn);
    if (target.boardId !== project.boardId) {
      setProject((current) => mergeProjectWiring({ ...current, boardId: target.boardId }));
    }
  }

  function launchLesson(lessonId: string) {
    const lesson = activeCatalog.lessons.find((candidate) => candidate.id === lessonId);
    if (!lesson) return;
    setLessonFocusId(lesson.id);
    loadProject({ ...lesson.starterProject, lessonId: lesson.id });
    if (!globalThis.matchMedia?.("(max-width: 720px)").matches) setBuildPanel("Guide");
    focusWorkspaceHeading();
    setAgentLog((current) => [`Mission launched: ${lesson.title}.`, ...current]);
  }

  function openSimulatorExercise(lesson: LessonDefinition, step: LessonStep, engine: SimulationEngine) {
    if (project.lessonId !== lesson.id) loadProject({ ...lesson.starterProject, lessonId: lesson.id });
    setSelectedSimulatorExercise(step);
    setSimulationEngine(engine);
    navigateToWorkspaceStep("test");
  }

  function finishNewProjectSetup() {
    const projectTools = projectToolsRef.current;
    if (projectTools) projectTools.open = false;
    setNewProjectOpen(false);
    focusWorkspaceHeading();
  }

  function createNewProject() {
    loadProject(createBlankProject(), newProjectStyle);
    finishNewProjectSetup();
    setAgentLog((current) => [
      `Created Project 1 in ${projectStyleOptions.find((option) => option.id === newProjectStyle)?.title ?? "Blocks"}.`,
      ...current
    ]);
  }

  function loadStarterFromDialog(starter: NewProjectStarter) {
    loadProject(starter.project, starter.preferredStyle ?? newProjectStyle);
    finishNewProjectSetup();
    setAgentLog((current) => [`Loaded starter: ${starter.project.name}.`, ...current]);
  }

  function loadIdeaProject(idea: ProjectIdea) {
    const nextStyle = projectStyle === "code" ? "blocks" : projectStyle;
    loadProject(idea.project, nextStyle);
    if (mode !== "circuit") openMode("blocks");
    setAgentLog((current) => [`Idea loaded: ${idea.title}.`, ...current]);
  }

  function removeExtensionPack(packId: string) {
    setExtensionPacks((current) => current.filter((pack) => pack.id !== packId));
    setAgentLog((current) => [`Removed hardware pack ${packId}.`, ...current]);
  }

  function resetExtensionPacks() {
    setExtensionPacks([]);
    setAgentLog((current) => ["Removed all imported hardware packs.", ...current]);
  }

  function completeMission(lessonId: string) {
    setLessonFocusId(lessonId);
    setMissionProgress((current) => ({ ...current, [lessonId]: true }));
  }

  function resetMissionProgress() {
    setMissionProgress({});
  }

  function installExtensionManifest(manifest: ExtensionManifest, sourceLabel: string) {
    const replacement = extensionPacks.some((pack) => pack.id === manifest.id);
    const warnings = mergeExtensionManifest(activeCatalog, manifest).warnings;
    setExtensionPacks((current) => [
      ...current.filter((pack) => pack.id !== manifest.id),
      importedPackFromManifest(manifest)
    ]);
    setAgentLog((current) => [
      `${replacement ? "Updated" : "Imported"} hardware pack ${manifest.name} from ${sourceLabel} (${manifest.components?.length ?? 0} component${manifest.components?.length === 1 ? "" : "s"}).`,
      ...warnings,
      ...current
    ]);
  }

  function commitCircuitEdit(edit: (current: ProjectDocument) => ProjectDocument, failureLabel = "Circuit edit") {
    try {
      const edited = edit(project);
      if (edited === project) return;
      const nextProject = mergeProjectWiring(edited);
      const nextHistory = commitCircuitHistory(circuitHistory, nextProject);
      circuitHistoryRef.current = nextHistory;
      setProject(nextHistory.present);
      refreshCircuitHistory((current) => current + 1);
    } catch (error) {
      setAgentLog((current) => [
        `${failureLabel} failed: ${error instanceof Error ? error.message : String(error)}`,
        ...current
      ].slice(0, 80));
    }
  }

  function addCircuitCanvasComponent(definition: ComponentDefinition) {
    const instance = createComponentInstance(definition);
    commitCircuitEdit(
      (current) => addCircuitComponent(current, instance, {
        x: 14 + (current.components.length % 4) * 18,
        y: 20 + Math.floor(current.components.length / 4) * 18,
        bounds: { minX: 4, minY: 7, maxX: 96, maxY: 88 }
      }),
      `Add ${definition.name}`
    );
  }

  function moveCircuitCanvasComponent(instanceId: string, x: number, y: number) {
    commitCircuitEdit(
      (current) => moveCircuitComponent(current, instanceId, { x, y }, { minX: 4, minY: 7, maxX: 96, maxY: 88 }),
      "Move part"
    );
  }

  function rotateCircuitCanvasComponent(instanceId: string) {
    commitCircuitEdit((current) => rotateCircuitComponent(current, instanceId, 90), "Rotate part");
  }

  function duplicateCircuitCanvasComponent(instanceId: string) {
    const nextId = makeCircuitEditorId("part");
    commitCircuitEdit(
      (current) => duplicateCircuitComponent(current, instanceId, nextId, {
        offset: { x: 6, y: 6 },
        bounds: { minX: 4, minY: 7, maxX: 96, maxY: 88 }
      }),
      "Duplicate part"
    );
  }

  function deleteCircuitCanvasComponent(instanceId: string) {
    commitCircuitEdit((current) => deleteCircuitComponent(current, instanceId), "Delete part");
  }

  function connectCircuitTerminals(from: CircuitEndpoint, to: CircuitEndpoint) {
    commitCircuitEdit(
      (current) => addCircuitWire(current, {
        netId: makeCircuitEditorId("net"),
        wireId: makeCircuitEditorId("wire"),
        fromEndpoint: { ...from, id: makeCircuitEditorId("endpoint") },
        toEndpoint: { ...to, id: makeCircuitEditorId("endpoint") },
        color: "#2563eb",
        controlPoints: []
      }),
      "Connect wire"
    );
  }

  function reconnectCircuitCanvasWire(selection: SelectedCircuitWire, end: "from" | "to", endpoint: CircuitEndpoint) {
    const replacement = { ...endpoint, id: makeCircuitEditorId("endpoint") };
    commitCircuitEdit(
      (current) => reconnectCircuitWire(
        current,
        selection.wireId,
        end === "from" ? { fromEndpoint: replacement } : { toEndpoint: replacement }
      ),
      "Reconnect wire"
    );
  }

  function updateCircuitCanvasWire(
    selection: SelectedCircuitWire,
    patch: Partial<Pick<CircuitWire, "color" | "controlPoints">>
  ) {
    commitCircuitEdit((current) => updateCircuitWire(current, selection.wireId, patch), "Update wire");
  }

  function deleteCircuitCanvasWire(selection: SelectedCircuitWire) {
    commitCircuitEdit((current) => deleteCircuitWire(current, selection.wireId), "Delete wire");
  }

  function undoCircuitEdit() {
    const nextHistory = undoCircuitHistory(circuitHistory);
    if (nextHistory.present === project) return;
    circuitHistoryRef.current = nextHistory;
    setProject(nextHistory.present);
    refreshCircuitHistory((current) => current + 1);
  }

  function redoCircuitEdit() {
    const nextHistory = redoCircuitHistory(circuitHistory);
    if (nextHistory.present === project) return;
    circuitHistoryRef.current = nextHistory;
    setProject(nextHistory.present);
    refreshCircuitHistory((current) => current + 1);
  }

  function addComponent(definition: ComponentDefinition) {
    const instance = createComponentInstance(definition);
    setProject((current) =>
      mergeProjectWiring({
        ...current,
        components: [...current.components, instance]
      })
    );
  }

  function removeComponent(instanceId: string) {
    setProject((current) =>
      mergeProjectWiring({
        ...current,
        components: current.components.filter((component) => component.id !== instanceId)
      })
    );
  }

  function updateComponentPin(instanceId: string, pinName: string, value: string) {
    const next = coercePinValue(value);
    setProject((current) =>
      mergeProjectWiring({
        ...current,
        components: current.components.map((component) =>
          component.id === instanceId ? {
            ...component,
            pins: { ...component.pins, [pinName]: next },
            ...(component.configuration && Object.hasOwn(component.configuration, pinName)
              ? { configuration: { ...component.configuration, [pinName]: next } } : {}),
            ...(component.values && Object.hasOwn(component.values, pinName)
              ? { values: { ...component.values, [pinName]: next } } : {}),
          } : component
        )
      })
    );
  }

  function updateConnectionPin(instanceId: string, pinName: string, value: string) {
    const nextPin = normalizeBoardPinInput(value);
    setProject((current) => {
      const connectionSeed = `${current.boardId}-${instanceId}-${pinName}`;
      const existingConnections = [...(current.connections ?? current.pinAssignments ?? [])];
      const nextConnections: CircuitConnection[] = existingConnections.map((connection, index) =>
        ensureConnectionEntry(connection, `${connectionSeed}-${index}`)
      );
      const assignmentIndex = nextConnections.findIndex(
        (connection) => connection.componentId === instanceId && connection.pin === pinName
      );

      if (nextPin) {
        if (assignmentIndex >= 0) {
          const currentConnection = nextConnections[assignmentIndex]!;
          nextConnections[assignmentIndex] = {
            id: currentConnection.id,
            componentId: currentConnection.componentId,
            pin: currentConnection.pin,
            boardPin: nextPin,
          };
        } else {
          const generatedId = typeof crypto === "undefined"
            ? `${connectionSeed}-${Date.now()}`
            : `${connectionSeed}-${crypto.randomUUID()}`;

          nextConnections.push(ensureConnectionEntry(
            {
              componentId: instanceId,
              pin: pinName,
              boardPin: nextPin
            },
            generatedId
          ));
        }
      } else if (assignmentIndex >= 0) {
        nextConnections.splice(assignmentIndex, 1);
      }

      return mergeProjectWiring({
        ...current,
        components: current.components.map((component) =>
          component.id === instanceId
            ? { ...component, pins: nextPin ? { ...component.pins, [pinName]: nextPin } : { ...component.pins, [pinName]: "" } }
            : component
        ),
        connections: nextConnections
      });
    });
  }

  function applyAutoPins() {
    const result = autoAssignProjectPins(project, selectedBoard, activeCatalog.components);
    setProject(mergeProjectWiring(result.project));
    const summary =
      result.changes.length > 0
        ? `Auto pins updated ${result.changes.length} connection${result.changes.length === 1 ? "" : "s"}.`
        : "Auto pins found no changes to make.";
    setAgentLog((current) => [
      summary,
      ...result.changes.slice(0, 3).map((change) => `${change.componentLabel} ${change.pinName}: ${String(change.from)} -> ${String(change.to)}`),
      ...result.skipped.slice(0, 2).map((item) => `${item.componentLabel} ${item.pinName}: ${item.reason}`),
      ...current
    ]);
  }

  async function detectBoards() {
    if (portScanInFlight.current) return;
    portScanInFlight.current = true;
    latestDetectedPorts.current = [];
    setPortScan("checking");
    try {
      const response = await agentRpc("boards.detect");
      if (!response.ok) {
        setPortScan(response.code === "AGENT_BUSY" ? "busy" : "error");
        setPorts([]);
        setSelectedPort("");
        setPendingFirmwareConfirmation(null);
        setAgentLog((current) => [`Board detection failed: ${response.error}`, ...current]);
        if (!response.method && !response.code) setAgentOnline(false);
        return;
      }
      const detected = parseDetectedPorts(response.data);
      latestDetectedPorts.current = detected;
      setPorts(detected);
      setPortScan("done");
      const detectedSelection = chooseRecognizedPort(detected, selectedPort, effectiveFqbn);
      const nextPort = detectedSelection?.address ?? "";
      if (nextPort !== selectedPort) setPendingFirmwareConfirmation(null);
      setSelectedPort(nextPort);
      setAgentLog((current) => [detectedPortsMessage(detected), ...current]);
    } finally {
      portScanInFlight.current = false;
    }
  }

  async function searchBoards() {
    const response = await agentRpc("boards.search", { query: boardSearch.trim() || undefined });
    if (!response.ok) {
      setAgentLog((current) => [`Board search failed: ${response.error}`, ...current]);
      return;
    }
    const targets = flattenBoardTargets(response.data);
    setBoardTargets(targets);
    setAgentLog((current) => [`Found ${targets.length} board target(s).`, ...current]);
  }

  async function addPackageIndexes(urls: string[], label = "custom board package") {
    if (urls.length === 0) {
      setAgentLog((current) => ["Paste a Boards Manager package JSON URL before adding an index.", ...current]);
      return;
    }

    const target = urls[0] ?? "";
    setPackageIndexState("running");
    setPackageIndexActionTarget(target);
    const response = await agentRpc<PackageIndexResponse>("indexes.add", { urls });
    setPackageIndexState(response.ok ? "success" : "error");
    if (response.ok) {
      const configured = response.data?.configured ?? urls;
      setConfiguredPackageIndexes(configured);
      setPackageIndexInput("");
      setAgentLog((current) => [
        `Added ${label}: ${urls.length} package URL${urls.length === 1 ? "" : "s"}. Arduino board indexes updated.`,
        ...current
      ]);
      return;
    }
    setAgentLog((current) => [`Package index failed for ${label}: ${response.error}`, ...current]);
  }

  function addPackageIndexPreset(preset: BoardPackageIndexPreset) {
    return addPackageIndexes([preset.url], preset.label);
  }

  async function installCore() {
    if (!selectedCore) {
      setAgentLog((current) => ["Choose a full FQBN like arduino:avr:uno before preparing the board core.", ...current]);
      return;
    }

    setCoreState("running");
    setCoreActionTarget(selectedCore);
    if (effectiveFqbn === DESKTOP_UNO_FQBN) {
      try {
        const capabilities = await prepareDesktopArduinoUno({ installCore: true, libraries: [] });
        setCompilerCapabilities(capabilities);
        setLibraryDiscovery("ready");
        setLibraryDiscoveryError("");
        setPreparedCores((current) => current.includes(DESKTOP_UNO_CORE) ? current : [...current, DESKTOP_UNO_CORE]);
        setCoreState("success");
        setAgentLog((current) => ["Prepared and verified board core: arduino:avr@1.8.8", ...current]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setCoreState("error");
        setPreparedCores((current) => current.filter((core) => core !== DESKTOP_UNO_CORE));
        setAgentLog((current) => [`Board core install failed for ${selectedCore}: ${message}`, ...current]);
      }
      return;
    }

    const response = await agentRpc(
      "cores.install",
      { core: selectedCore },
      { timeoutMs: DESKTOP_SETUP_RPC_TIMEOUT_MS, maxAttempts: 1 }
    );
    setCoreState(response.ok ? "success" : "error");
    if (response.ok) {
      setPreparedCores((current) => (current.includes(selectedCore) ? current : [...current, selectedCore]));
    }
    setAgentLog((current) => [
      response.ok ? `Prepared board core: ${selectedCore}` : `Board core install failed for ${selectedCore}: ${response.error}`,
      ...current
    ]);
  }

  async function installLibraries() {
    const names = libraryReadiness.installSpecs;
    if (libraryReadiness.requirements.length > names.length) {
      setLibrariesReady(false);
      setAgentLog((current) => [libraryReadiness.detail, ...current]);
      return;
    }
    if (names.length === 0) {
      setLibrariesReady(true);
      setAgentLog((current) => ["No external libraries needed for this sketch.", ...current]);
      return;
    }
    const response = await agentRpc(
      "libraries.install",
      { libraries: names },
      { timeoutMs: DESKTOP_SETUP_RPC_TIMEOUT_MS, maxAttempts: 1 }
    );
    setLibrariesReady(response.ok);
    if (response.ok && effectiveFqbn === "arduino:avr:uno") {
      setLibraryRefreshKey((current) => current + 1);
    }
    setAgentLog((current) => [response.ok ? `Installed libraries: ${names.join(", ")}` : `Library install failed: ${response.error}`, ...current]);
  }

  async function prepareDesktopArduinoSupport() {
    if (!isDesktopApp) return;
    if (!agentOnline || !cliStatus?.available) {
      setDesktopSetupState("error");
      setDesktopSetupMessage("Setup failed: the bundled desktop helper or Arduino CLI is not ready.");
      return;
    }
    if (libraryRequirements.length !== exactLibraries.length) {
      setDesktopSetupState("error");
      setDesktopSetupMessage(`Setup failed: ${libraryReadiness.detail}`);
      return;
    }

    setDesktopSetupState("running");
    setDesktopSetupMessage("Downloading and verifying official Arduino Uno support…");
    setCoreState("running");
    setCoreActionTarget(DESKTOP_UNO_CORE);
    try {
      const capabilities = await prepareDesktopArduinoUno({
        installCore: !hasExactDesktopArduinoUnoProfile(compilerCapabilities),
        libraries: exactLibraries
      });
      setCompilerCapabilities(capabilities);
      setLibraryDiscovery("ready");
      setLibraryDiscoveryError("");
      setLibrariesReady(true);
      setPreparedCores((current) => current.includes(DESKTOP_UNO_CORE) ? current : [...current, DESKTOP_UNO_CORE]);
      setCoreState("success");
      setDesktopSetupState("success");
      setDesktopSetupMessage("Arduino Uno compiler and this project's libraries are verified.");
      setAgentLog((current) => ["Arduino Uno support is prepared and compiler-verified.", ...current]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setLibrariesReady(false);
      setLibraryDiscovery("error");
      setLibraryDiscoveryError(message);
      setCoreState(hasExactDesktopArduinoUnoProfile(compilerCapabilities) ? "success" : "error");
      setDesktopSetupState("error");
      setDesktopSetupMessage(`Setup failed: ${message}`);
      setAgentLog((current) => [`Arduino Uno setup failed: ${message}`, ...current]);
    }
  }

  async function compileSketch() {
    setCompileState("running");
    setUploadState("idle");
    setFirmwareUploadReceipt(null);
    setPendingFirmwareConfirmation(null);

    if (effectiveFqbn === "arduino:avr:uno") {
      setSimulationEngine("firmware");
      await prepareCompiledSimulation();
      return;
    }

    const response = await agentRpc("sketch.compile", {
      name: project.name,
      boardId: project.boardId,
      fqbn: effectiveFqbn,
      libraries: externalLibraries,
      code: generated.code
    });
    setCompileState(response.ok ? "success" : "error");
    if (response.ok) {
      setLibrariesReady(true);
      if (selectedCore) {
        setCoreActionTarget(selectedCore);
        setPreparedCores((current) => (current.includes(selectedCore) ? current : [...current, selectedCore]));
        setCoreState("success");
      }
      if (packageIndexUrl) {
        setConfiguredPackageIndexes((current) => (current.includes(packageIndexUrl) ? current : [...current, packageIndexUrl]));
      }
    }
    setAgentLog((current) => [response.ok ? "Compile finished." : `Compile failed: ${response.error}`, ...current]);
  }

  function openCompiledFirmwareProof() {
    if (!exactFirmwareReady) {
      setAgentLog((current) => ["Compile the exact Uno firmware before opening its simulator proof.", ...current]);
      return;
    }
    setSimulationEngine("firmware");
    navigateToWorkspaceStep("test");
    setAgentLog((current) => ["Exact firmware is ready in Test. Choose Run or Step once to prove these upload bytes.", ...current]);
  }

  function selectedUploadPortIsCurrent(detected: readonly DetectedPort[]) {
    return detected.some((port) => port.address === selectedPort && (!port.recognized || portMatchesTarget(port, effectiveFqbn)));
  }

  function uploadAfterApproval() {
    if (!activeFirmwareConfirmation || workflowActionDisabled("upload")) return;
    return uploadSketch();
  }

  async function uploadSketch() {
    if (portScanInFlight.current || !selectedUploadPortIsCurrent(latestDetectedPorts.current)) {
      setAgentLog((current) => ["Upload blocked: finish checking USB boards and choose a current port.", ...current]);
      return;
    }
    if (nativeUploaderBlock) {
      setAgentLog((current) => ["Native AVRDUDE needs a setup check before transfer.", ...current]);
      return;
    }
    setUploadState("running");
    setPendingFirmwareConfirmation(null);

    if (effectiveFqbn === "arduino:avr:uno") {
      const artifactHash = compiledRuntimeDiagnostics.artifactHash;
      if (!compiledFirmwareArtifact || !artifactHash || !exactFirmwareReady || !exactFirmwareProven) {
        setUploadState("error");
        setAgentLog((current) => [
          "Upload blocked: compile this exact Uno firmware, then choose Run or Step once in the simulator.",
          ...current
        ]);
        return;
      }

      try {
        const receipt = await uploadFirmwareArtifact({
          source: generated.code,
          artifact: compiledFirmwareArtifact,
          artifactHash,
          port: selectedPort
        });
        setFirmwareUploadReceipt(receipt);
        setUploadState("success");
        setCompileState("success");
        setLibrariesReady(true);
        setAgentLog((current) => [
          `Uploaded verified firmware ${receipt.artifactHash.slice(0, 12)} to ${receipt.port}.`,
          ...current
        ]);
        return;
      } catch (error) {
        if (error instanceof UploadFault && error.code === "confirmation-required" && error.confirmationUrl && error.expiresAt) {
          setPendingFirmwareConfirmation({
            url: error.confirmationUrl,
            expiresAt: error.expiresAt,
            artifactHash,
            port: selectedPort
          });
          setUploadState("idle");
          setAgentLog((current) => [
            `Review the local confirmation for firmware ${artifactHash.slice(0, 12)}, then choose Upload again.`,
            ...current
          ]);
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        setUploadState("error");
        setAgentLog((current) => [`Verified firmware upload failed: ${message}`, ...current]);
        return;
      }
    }

    const response = await agentRpc("sketch.upload", {
      name: project.name,
      boardId: project.boardId,
      fqbn: effectiveFqbn,
      libraries: externalLibraries,
      port: selectedPort,
      code: generated.code
    });
    setUploadState(response.ok ? "success" : "error");
    if (response.ok) {
      setFirmwareUploadReceipt(null);
      setCompileState("success");
      setLibrariesReady(true);
      if (selectedCore) {
        setCoreActionTarget(selectedCore);
        setPreparedCores((current) => (current.includes(selectedCore) ? current : [...current, selectedCore]));
        setCoreState("success");
      }
      if (packageIndexUrl) {
        setConfiguredPackageIndexes((current) => (current.includes(packageIndexUrl) ? current : [...current, packageIndexUrl]));
      }
    }
    setAgentLog((current) => [response.ok ? `Upload finished on ${selectedPort}.` : `Upload failed: ${response.error}`, ...current]);
  }

  async function toggleSerialMonitor() {
    if (!selectedPort) return;
    const baudRate = normalizeBaudRate(serialBaudRate);
    const response = await agentRpc(serialOpen ? "serial.close" : "serial.open", {
      port: selectedPort,
      fqbn: effectiveFqbn,
      baudRate
    });
    if (response.ok) {
      const nextOpen = !serialOpen;
      setSerialOpen(nextOpen);
      setSerialTranscript((current) => [
        nextOpen ? `Opened ${selectedPort} at ${baudRate} baud.` : `Closed ${selectedPort}.`,
        ...current
      ].slice(0, 120));
    }
    setAgentLog((current) => [
      response.ok ? `${serialOpen ? "Closed" : "Opened"} serial monitor on ${selectedPort} at ${baudRate} baud.` : `Serial monitor failed: ${response.error}`,
      ...current
    ]);
  }

  async function sendSerialMessage() {
    const message = serialInput;
    if (!serialOpen || !message) return;
    const response = await agentRpc("serial.write", {
      port: selectedPort,
      data: appendSerialLineEnding(message, serialLineEnding)
    });
    if (response.ok) {
      setSerialInput("");
      setSerialTranscript((current) => [`> ${message}`, ...current].slice(0, 120));
    }
    setAgentLog((current) => [
      response.ok ? `Sent serial message using ${lineEndingLabel(serialLineEnding).toLowerCase()}.` : `Serial send failed: ${response.error}`,
      ...current
    ]);
  }

  function readinessIcon(state: UploadChecklistState) {
    if (state === "ready") return <CheckCircle2 size={15} />;
    if (state === "warning" || state === "blocked") return <AlertTriangle size={15} />;
    return <Sparkles size={15} />;
  }

  function workflowIcon(state: DeviceWorkflowStepState) {
    if (state === "done") return <CheckCircle2 size={15} />;
    if (state === "blocked" || state === "warning") return <AlertTriangle size={15} />;
    if (state === "current") return <Play size={15} />;
    return <Sparkles size={15} />;
  }

  function doctorIcon(severity: ConnectionDoctorSeverity) {
    if (severity === "ready") return <CheckCircle2 size={16} />;
    if (severity === "blocked" || severity === "warning") return <AlertTriangle size={16} />;
    return <Sparkles size={16} />;
  }

  function workflowActionDisabled(action: DeviceWorkflowAction) {
    if (activePackageIndexState === "running" || activeCoreState === "running" || effectiveCompileState === "running" || uploadState === "running") return true;
    if (action === "none") return true;
    if (action === "add-package-index") return !agentOnline || !cliStatus?.available || !packageIndexUrl || packageIndexReady;
    if (action === "detect") return !agentOnline || !cliStatus?.available;
    if (action === "search-target") return !agentOnline || !cliStatus?.available;
    if (action === "install-core") return !agentOnline || !cliStatus?.available || !selectedCore || coreReady;
    if (action === "install-libraries") {
      return !agentOnline || !cliStatus?.available || libraryReadiness.installSpecs.length === 0 || libraryReadiness.ready || libraryReadiness.status === "checking";
    }
    if (action === "compile") return !uploadReadiness.readyToCompile;
    if (action === "prove-firmware") return effectiveFqbn !== "arduino:avr:uno" || !exactFirmwareReady || exactFirmwareProven;
    if (action === "upload") {
      return portScan === "checking" || !selectedUploadPortIsCurrent(ports) ||
        nativeUploaderBlock || !uploadReadiness.readyToUpload || effectiveCompileState !== "success" ||
        (effectiveFqbn === "arduino:avr:uno" && !exactFirmwareProven);
    }
    if (action === "monitor") return !readyToMonitor && !serialOpen;
    return false;
  }

  function runWorkflowAction(action: DeviceWorkflowAction) {
    if (action === "check-agent") return void refreshAgent();
    if (action === "add-package-index" && selectedPackageIndexPreset) return void addPackageIndexPreset(selectedPackageIndexPreset);
    if (action === "detect") return void detectBoards();
    if (action === "search-target") return void searchBoards();
    if (action === "install-core") return void installCore();
    if (action === "install-libraries") return void installLibraries();
    if (action === "compile") return void compileSketch();
    if (action === "prove-firmware") return openCompiledFirmwareProof();
    if (action === "upload") return void uploadSketch();
    if (action === "monitor") return void toggleSerialMonitor();
  }

  function doctorActionDisabled(action: ConnectionDoctorAction) {
    if (action === "open-setup" || action === "open-code") return false;
    return workflowActionDisabled(action);
  }

  function runDoctorAction(action: ConnectionDoctorAction) {
    if (action === "open-setup") {
      setAgentSetupOpen(true);
      return;
    }
    if (action === "open-code") {
      openMode("code");
      return;
    }
    return runWorkflowAction(action);
  }

  async function copyAgentSetupText(text: string, label: string) {
    try {
      await platform.clipboard.writeText(text);
      setAgentLog((current) => [`Copied ${label}.`, ...current].slice(0, 80));
    } catch {
      setAgentLog((current) => [`Copy failed for ${label}. Select the command text and copy it manually.`, ...current].slice(0, 80));
    }
  }

  function coachIcon(state: CoachStepState) {
    if (state === "done") return <CheckCircle2 size={15} />;
    if (state === "warning" || state === "blocked") return <AlertTriangle size={15} />;
    return <Sparkles size={15} />;
  }

  function wiringRepairIcon(tone: WiringRepairTone) {
    if (tone === "ready") return <CheckCircle2 size={15} />;
    if (tone === "fix") return <AlertTriangle size={15} />;
    if (tone === "check") return <Cable size={15} />;
    return <Sparkles size={15} />;
  }

  function saveFile(filename: string, contents: string | Blob, mimeType: string) {
    void platform.files.save({ filename, contents, mimeType }).catch((error) => {
      setAgentLog((current) => [
        `Could not save ${filename}: ${error instanceof Error ? error.message : String(error)}`,
        ...current
      ].slice(0, 80));
    });
  }

  function snapshotForExport() {
    const blocks = blocklyWorkspaceRef.current?.syncPendingEdits();
    if (blocks === null) return undefined;
    if (!blocks) return { ...project, generatedSketch: generated.code };

    const currentProject = { ...project, ...blocks };
    return { ...currentProject, generatedSketch: generateSketch(currentProject, activeCatalog).code };
  }

  function exportProject() {
    const snapshot = snapshotForExport();
    if (!snapshot) return;
    saveFile(
      `${snapshot.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.ablk.json`,
      JSON.stringify(snapshot, null, 2),
      "application/json"
    );
  }

  function exportSketch() {
    const snapshot = snapshotForExport();
    if (!snapshot) return;
    saveFile(`${snapshot.name.replace(/[^a-zA-Z0-9_-]/g, "_")}.ino`, snapshot.generatedSketch, "text/x-arduino");
  }

  function exportBuildGuide() {
    const snapshot = snapshotForExport();
    if (!snapshot) return;
    const guide = createBuildGuide(snapshot, activeCatalog, { experience: productExperience });
    saveFile(`${snapshot.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-build-guide.md`, guide, "text/markdown");
    setAgentLog((current) => ["Build guide exported with parts, wiring, checks, and generated sketch.", ...current]);
  }

  function exportLessonBuildGuide(lessonId: string) {
    const lesson = activeCatalog.lessons.find((candidate) => candidate.id === lessonId);
    if (!lesson) return;
    const lessonProject = { ...lesson.starterProject, lessonId: lesson.id };
    const guide = createBuildGuide(lessonProject, activeCatalog, { experience: productExperience });
    saveFile(`${lesson.title.replace(/[^a-zA-Z0-9_-]/g, "_")}-lesson-guide.md`, guide, "text/markdown");
    setLessonFocusId(lesson.id);
    setAgentLog((current) => [`Exported lesson guide: ${lesson.title}.`, ...current]);
  }

  function exportUnitPlan() {
    saveFile(unitPlanFilename(teacherUnitPlan), createUnitPlanMarkdown(teacherUnitPlan), "text/markdown");
    setAgentLog((current) => ["Exported teacher unit plan with pacing, materials, libraries, and lesson path.", ...current]);
  }

  async function copyShareLink() {
    const snapshot = snapshotForExport();
    if (!snapshot) return;
    const url = shareUrlForProject(snapshot, platform.navigation.currentUrl());
    platform.navigation.replace(url);
    try {
      await platform.clipboard.writeText(url);
      setShareStatus("Share link copied");
      setAgentLog((current) => ["Copied project share link.", ...current]);
    } catch {
      setShareStatus("Share link in address bar");
      setAgentLog((current) => ["Share link is ready in the address bar.", ...current]);
    }
  }

  async function exportWokwiProject() {
    const uploadBoard = boardForFqbn(effectiveFqbn, activeCatalog.boards);
    if (!uploadBoard || uploadBoard.id !== project.boardId) {
      setAgentLog((current) => [
        `Wokwi export cannot map upload target ${effectiveFqbn} to the selected project board. Choose Uno, Nano, or Mega first.`,
        ...current
      ]);
      return;
    }

    const unsupportedBoard = unsupportedWokwiBoard(project);
    if (unsupportedBoard) {
      setAgentLog((current) => [`Wokwi export is not available for board ${unsupportedBoard}. Choose Uno, Nano, or Mega.`, ...current]);
      return;
    }

    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    const unsupported = unsupportedWokwiComponents(project, activeCatalog.components);
    zip.file("sketch.ino", generated.code);
    zip.file("diagram.json", JSON.stringify(createWokwiDiagram(project), null, 2));
    zip.file("BUILD_GUIDE.md", createBuildGuide(
      { ...project, generatedSketch: generated.code },
      activeCatalog,
      { includeSketch: false, experience: productExperience }
    ));
    const libraries = externalLibraries;
    if (libraries.length) zip.file("libraries.txt", `${libraries.join("\n")}\n`);
    zip.file(
      "README.md",
      [
        `# ${project.name}`,
        "",
        "Generated by Arduino Blocks Lab.",
        "",
        "Open these files in Wokwi or use the diagram as a simulator starting point.",
        "",
        unsupported.length ? `Unsupported in the Wokwi diagram helper: ${unsupported.join(", ")}.` : "All components in this project have Wokwi diagram hints."
      ].join("\n")
    );
    const blob = await zip.generateAsync({ type: "blob" });
    saveFile(`${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-wokwi.zip`, blob, "application/zip");
    setAgentLog((current) => [
      unsupported.length ? `Wokwi export created; add manually: ${unsupported.join(", ")}.` : "Wokwi project export created.",
      ...current
    ]);
  }

  async function importProject(file: File) {
    const request = ++projectImportRequestRef.current;
    setProjectImportError(null);
    try {
      const contents = await platform.files.readText(file);
      if (request !== projectImportRequestRef.current) return;
      const result = parseStoredProjectResult(contents);
      if (!result.project) {
        setProjectImportError(result.status === "unsupported-version"
          ? "This project needs a newer version of Arduino Blocks Lab."
          : "This file could not be opened. Choose an Arduino Blocks Lab project (.ablk.json).");
        setAgentLog((current) => [`Project import failed: ${result.error ?? file.name}`, ...current].slice(0, 80));
        return;
      }
      loadProject(result.project);
      const projectTools = projectToolsRef.current;
      if (projectTools?.open) {
        const active = document.activeElement;
        const shouldFocusWorkspace = active === document.body || projectTools.contains(active);
        projectTools.open = false;
        if (shouldFocusWorkspace) focusWorkspaceHeading();
      }
      setAgentLog((current) => [`Imported project ${file.name}.`, ...result.warnings, ...current].slice(0, 80));
    } catch (error) {
      if (request !== projectImportRequestRef.current) return;
      setProjectImportError("This file could not be read. Try opening it again or choose another copy.");
      setAgentLog((current) => [
        `Project import failed: ${error instanceof Error ? error.message : "the file is not a valid Arduino Blocks Lab project"}`,
        ...current
      ].slice(0, 80));
    }
  }

  async function importExtensionPack(file: File) {
    try {
      const result = parseExtensionManifest(JSON.parse(await platform.files.readText(file)));
      if (!result.manifest) {
        setAgentLog((current) => [`Hardware pack import failed: ${result.errors.join(" ")}`, ...current]);
        return;
      }
      installExtensionManifest(result.manifest, file.name);
    } catch (error) {
      setAgentLog((current) => [`Hardware pack import failed: ${error instanceof Error ? error.message : "invalid JSON"}`, ...current]);
    }
  }

  async function importExtensionPackFromUrl(urlInput = packUrl) {
    let normalized: string;
    try {
      normalized = normalizePackUrl(urlInput, platform.navigation.currentUrl());
    } catch (error) {
      setAgentLog((current) => [`Hardware pack URL failed: ${error instanceof Error ? error.message : String(error)}`, ...current]);
      return;
    }

    setPackUrlBusy(true);
    try {
      const response = await fetch(normalized, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      const result = parseExtensionManifest(JSON.parse(await response.text()));
      if (!result.manifest) {
        setAgentLog((current) => [`Hardware pack URL failed: ${result.errors.join(" ")}`, ...current]);
        return;
      }
      installExtensionManifest(result.manifest, normalized);
      setPackUrl("");
    } catch (error) {
      setAgentLog((current) => [`Hardware pack URL failed: ${error instanceof Error ? error.message : String(error)}`, ...current]);
    } finally {
      setPackUrlBusy(false);
    }
  }

  function importGalleryPack(entry: PackGalleryEntry) {
    const url = resolveGalleryPackUrl(entry, platform.navigation.currentUrl());
    setPackUrl(url);
    void importExtensionPackFromUrl(url);
  }

  function enterWorkspace(nextMode: Mode = "blocks") {
    setLandingOpen(false);
    if (!platform.navigation.currentHash().startsWith(projectShareHashPrefix)) {
      platform.navigation.replace("#workspace");
    }
    openMode(nextMode, { forceBlocksStyle: nextMode === "blocks" });
  }

  const buildVisible = workspaceFlow.step === "build" && !workspaceFlow.auxiliaryView;
  const builtInLed = project.components.find((component) => component.values?.builtIn === true && component.pins.signal === 13);
  const [ledOn, onDelay, ledOff, offDelay] = project.program;
  const blinkDelay = project.boardId === "arduino-uno" && builtInLed && project.program.length === 4 &&
    ledOn?.kind === "digital-write" && ledOn.componentId === builtInLed.id && ledOn.value === "HIGH" &&
    ledOff?.kind === "digital-write" && ledOff.componentId === builtInLed.id && ledOff.value === "LOW" &&
    onDelay?.kind === "delay" && offDelay?.kind === "delay" ? onDelay.ms : undefined;
  const designVisible = buildVisible || workspaceFlow.auxiliaryView === "code" || (workspaceFlow.step === "wire" && !workspaceFlow.auxiliaryView);

  const usbPortPicker = (
    <label className="usb-port-picker">
      USB port
      <select
        disabled={!ports.length}
        aria-label="Detected port"
        value={selectedPort}
        onChange={(event) => {
          const nextPort = event.target.value;
          if (nextPort !== selectedPort) setPendingFirmwareConfirmation(null);
          setSelectedPort(nextPort);
        }}
      >
        <option value="">{ports.length ? "Select port" : "No ports detected"}</option>
        {ports.map((port) => (
          <option value={port.address} key={port.address} disabled={port.recognized && !portMatchesTarget(port, effectiveFqbn)}>
            {port.address} · {port.label}{port.recognized ? "" : " · unidentified (manual choice)"}
          </option>
        ))}
      </select>
    </label>
  );

  if (landingOpen) {
    return (
      <LandingPage
        isDesktopApp={isDesktopApp}
        projectName={project.name}
        projectBoard={{ id: project.boardId, label: boardName(project.boardId, activeCatalog) }}
        onStart={() => {
          enterWorkspace("blocks");
          if (hasResumableProject || autosaveBlocked) setNewProjectOpen(true);
        }}
        onResume={hasResumableProject ? () => enterWorkspace("blocks") : undefined}
        onOpenLessons={() => enterWorkspace("lessons")}
      />
    );
  }

  return (
    <main className={`app-shell workshop style-${projectStyle}`} data-theme={themePreference}>
      {workspaceFlow.step === "build" && mode === "blocks" && (
        <button type="button" className="skip-to-editor" onClick={() => {
          if (!blocklyWorkspaceRef.current?.focusEditor()) document.getElementById("workspace-editor")?.focus();
        }}>
          Skip to block editor
        </button>
      )}
      <header className="topbar">
        <button type="button" className="workshop-brand" onClick={() => navigateToWorkspaceStep("start")} aria-label="Arduino Blocks Lab home">
          <CircuitBoard aria-hidden="true" /><span>Arduino Blocks Lab<small>{project.name}</small></span>
        </button>
        <WorkspaceFlowNav currentStep={workspaceFlow.auxiliaryView === "code" ? "build" : workspaceFlow.step} onNavigate={navigateToWorkspaceStep} />
        <div className="topbar-utilities">
          <div className="mode-stack">
            <WorkspaceMoreMenu
              isDesktopApp={isDesktopApp}
              onGeneratedCode={() => showAuxiliaryView("code")}
              onLessons={() => showAuxiliaryView("lessons")}
              onDownloadSketch={exportSketch}
              onBuildGuide={exportBuildGuide}
              onWokwiExport={() => void exportWokwiProject()}
              onHardwarePacks={() => extensionInputRef.current?.click()}
            />
          </div>

          <details ref={projectToolsRef} className="workshop-tools" name="workshop-menu" onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}>
            <summary>Project tools</summary>
            <div className="toolbar">
              <button ref={newProjectButtonRef} aria-label="New project" title="New project" onClick={() => setNewProjectOpen(true)}>
                <FilePlus size={18} aria-hidden="true" /> New project
              </button>
              <label className="tool-board">Board<select
                aria-label="Board"
                value={project.boardId}
                onChange={(event) => selectProjectBoard(event.target.value)}
              >
                {activeCatalog.boards.map((board) => (
                  <option key={board.id} value={board.id}>
                    {board.name}
                  </option>
                ))}
              </select></label>
              <button aria-label="Open project" title="Open project"
                aria-describedby={projectImportError ? "project-import-error" : undefined}
                onClick={() => fileInputRef.current?.click()}>
                <FolderOpen size={18} aria-hidden="true" /> Open project
              </button>
              {projectImportError && <p id="project-import-error" className="project-import-error" role="alert">{projectImportError}</p>}
              <button aria-label="Save project" title="Save project" onClick={exportProject}>
                <Save size={18} aria-hidden="true" /> Save project
              </button>
              <button aria-label="Copy share link" title="Copy share link" onClick={() => void copyShareLink()}>
                <Share2 size={18} aria-hidden="true" /> Copy share link
              </button>
              <button
                aria-label={themePreference === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                title={themePreference === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                onClick={() => setThemePreference((current) => nextThemePreference(current))}
              >
                {themePreference === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
                {themePreference === "dark" ? "Light mode" : "Dark mode"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ablk.json,application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importProject(file);
                  event.currentTarget.value = "";
                }}
              />
              <input
                ref={extensionInputRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importExtensionPack(file);
                  event.currentTarget.value = "";
                }}
              />
            </div>
          </details>
        </div>
      </header>

      <section className="status-strip">
        {designVisible && <div className="bench-views" role="group" aria-label="Workspace views">
          <button aria-pressed={buildVisible && projectStyle === "blocks"} onClick={() => applyProjectStyle("blocks")}><SquareStack size={16} />Blocks</button>
          <button aria-pressed={workspaceFlow.auxiliaryView === "code"} onClick={() => showAuxiliaryView("code")}><Code2 size={16} />Arduino C++</button>
          <button aria-pressed={workspaceFlow.step === "wire" && !workspaceFlow.auxiliaryView} onClick={() => navigateToWorkspaceStep("wire")}><Cable size={16} />Circuit</button>
          <button aria-pressed={buildVisible && projectStyle === "icon"} onClick={() => applyProjectStyle("icon")}><Text size={16} />Icon blocks</button>
        </div>}
        {buildVisible && <div className="bench-panels" role="group" aria-label="Canvas panels">
          {(["Guide", "Hardware", "Checks"] as const).map((panel) => <button key={panel} aria-pressed={buildPanel === panel}
            onClick={() => setBuildPanel(buildPanel === panel ? null : panel)}>{panel}</button>)}
        </div>}
        <AutosaveStatus error={projectSaveError} savedAt={projectSavedAt} />
        <details className="status-advanced">
          <summary>Advanced</summary>
          <div>
            <span>Target {effectiveFqbn}</span>
            <span>{generated.libraries.length === 0 ? "No external libraries" : generated.libraries.map((library) => library.name).join(", ")}</span>
            <span>{agentOnline ? (cliStatus?.available ? "Agent + CLI ready" : "Agent online") : "Agent offline"}</span>
            <span>{criticalWiringCount > 0 ? `${criticalWiringCount} wiring note${criticalWiringCount === 1 ? "" : "s"}` : "Wiring clear"}</span>
            <span>{extensionPacks.length === 0 ? "Built-in pack" : `${extensionPacks.length + 1} packs`}</span>
            <span>{shareStatus}</span>
            {generated.warnings.map((warning) => <span className="warning" key={warning}>{warning}</span>)}
          </div>
        </details>
      </section>

      <h2 className="visually-hidden workspace-step-heading" tabIndex={-1} ref={stepHeadingRef}>
        {workspaceFlow.auxiliaryView ? `${workspaceFlow.auxiliaryView} view` : `${workspaceStepLabels[workspaceFlow.step]} step`}
      </h2>

      <div data-panel={buildVisible ? buildPanel ?? "none" : undefined} className={`workspace-grid mode-${mode} style-${projectStyle} step-${workspaceFlow.step} view-${workspaceFlow.auxiliaryView ?? "workflow"}`}>
        <WorkshopGuide key={reloadKey} projectName={project.name}
          hidden={!buildVisible || buildPanel !== "Guide"} blinkDelay={blinkDelay}
          onTest={() => navigateToWorkspaceStep("test")} onUpload={() => navigateToWorkspaceStep("upload")} onCode={() => showAuxiliaryView("code")} />
        <aside className="left-panel">
          <section className="panel-section idea-section">
            <div className="section-heading">
              <h2>Make</h2>
              <span>{ideaMatches.length}</span>
            </div>
            <label className="idea-search">
              <Sparkles size={15} />
              <input
                aria-label="Describe what you want to build"
                value={ideaQuery}
                onChange={(event) => setIdeaQuery(event.target.value)}
                placeholder="Try distance, weather, button"
              />
            </label>
            <div className="idea-list">
              {ideaMatches.map((idea) => (
                <button
                  className="idea-card"
                  key={idea.id}
                  onClick={() => loadIdeaProject(idea)}
                  title={`Build ${idea.title}`}
                >
                  <span className="idea-topline">
                    <span>{idea.tag}</span>
                    <span>{idea.partNames.length} parts</span>
                  </span>
                  <strong>{idea.title}</strong>
                  <p>{idea.prompt}</p>
                  <span className="idea-outcome">{idea.outcome}</span>
                  <span className="idea-meta">
                    <span>{idea.blockCount} blocks</span>
                    <span>{idea.wiringCount} wires</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section starter-section">
            <div className="section-heading">
              <h2>Starters</h2>
              <span>{starterCards.length}</span>
            </div>
            <div className="starter-list">
              {starterCards.map((starter) => {
                const active = project.name === starter.project.name;
                return (
                  <button
                    className={`starter-card ${active ? "active" : ""}`}
                    key={starter.id}
                    onClick={() => loadProject(starter.project)}
                    title={`Load ${starter.project.name}`}
                  >
                    <span className="starter-topline">
                      <span>{starter.tag}</span>
                      <span>{starter.project.components.length} parts</span>
                    </span>
                    <strong>{starter.project.name}</strong>
                    <p>{starter.goal}</p>
                    <span className="starter-foot">
                      <Play size={14} />
                      Load
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel-section">
            <div className="section-heading">
              <h2>Hardware</h2>
              <span>{visibleComponents.length}</span>
            </div>
            <label className="component-search">
              <Search size={15} />
              <input
                aria-label="Search hardware"
                value={componentSearch}
                onChange={(event) => setComponentSearch(event.target.value)}
                placeholder="Search sensors, motors, displays"
              />
            </label>
            <div className="category-tabs" role="group" aria-label="Hardware categories">
              {(["output", "input", "sensor", "motion", "display", "power", "communication"] as const).map((category) => (
                <button
                  key={category}
                  className={selectedCategory === category ? "active" : ""}
                  aria-pressed={selectedCategory === category}
                  onClick={() => setSelectedCategory(category)}
                >
                  {category}
                </button>
              ))}
            </div>
            <div className="catalog-list">
              {visibleComponents.length === 0 ? (
                <div className="empty-row">No hardware matches.</div>
              ) : (
                visibleComponents.map((definition) => (
                  <button className="catalog-row" key={definition.id} onClick={() => addComponent(definition)}>
                    <span>{definition.name}</span>
                    <small>{definition.category}</small>
                    <Upload size={16} />
                  </button>
                ))
              )}
            </div>
          </section>

          <section className="panel-section">
            <div className="section-heading">
              <h2>Build</h2>
              <span>{project.components.length}</span>
            </div>
            <div className="component-list">
              {project.components.map((instance) => {
                const definition = componentDefinition(instance, activeCatalog.components);
                return (
                  <div className="component-row" key={instance.id}>
                    <div>
                      <strong>{instance.label}</strong>
                      <span>{definition?.name ?? instance.componentId}</span>
                    </div>
                    <button title="Remove component" onClick={() => removeComponent(instance.id)}>
                      <Trash2 size={16} />
                    </button>
                    {definition && (
                      <div className="pin-grid">
                        {Object.entries(instance.pins).map(([pinName, pinValue]) => (
                          <label key={`${instance.id}-${pinName}`}>
                            <span>{definition.pinLabels[pinName] ?? pinName}</span>
                            <input
                              aria-label={componentPinAccessibleName(instance.label, definition.pinLabels[pinName] ?? pinName)}
                              value={String(pinValue)}
                              onChange={(event) => updateComponentPin(instance.id, pinName, event.target.value)}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </aside>

        <section id="workspace-editor" className="main-panel" tabIndex={-1} aria-label="Workspace editor">
          {mode === "blocks" && (
            projectStyle === "icon" ? (
              <IconBlocksPanel
                project={project}
                componentDefinitions={activeCatalog.components}
                onProgramChange={updateFromIconBlocks}
                onOpenWire={() => navigateToWorkspaceStep("wire")}
                onTestProject={() => navigateToWorkspaceStep("test")}
                onOpenCode={() => showAuxiliaryView("code")}
              />
            ) : (
              <Suspense fallback={<div className="workspace-loading" role="status">Opening the block editor…</div>}>
                <BlocklyWorkspace
                  ref={blocklyWorkspaceRef}
                  components={project.components}
                  componentDefinitions={activeCatalog.components}
                  xml={project.blocksXml ?? projectToBlocklyXml(project)}
                  reloadKey={reloadKey}
                  themePreference={themePreference}
                  onChange={updateFromBlocks}
                />
              </Suspense>
            )
          )}

          {mode === "code" && (
            <div className="code-panel">
              <CodeViewTabs selected={codeView} onChange={setCodeView}>
                <Suspense fallback={<div className="workspace-loading" role="status">Opening generated code…</div>}>
                  <CodeEditor
                    height="100%"
                    language={editorLanguage}
                    value={editorCode}
                    theme={themePreference === "dark" ? "vs-dark" : "vs-light"}
                    options={{
                      minimap: { enabled: false },
                      readOnly: true,
                      domReadOnly: true,
                      tabFocusMode: true,
                      ariaLabel: codeViewOptions.find(({ id }) => id === codeView)?.label,
                      // Expose the generated text even when screen-reader detection is unavailable.
                      accessibilitySupport: "on",
                      editContext: false,
                      fontSize: 14,
                      lineNumbersMinChars: 3,
                      scrollBeyondLastLine: false
                    }}
                  />
                </Suspense>
              </CodeViewTabs>
            </div>
          )}

          {mode === "circuit" && (
            <Suspense fallback={<div className="workspace-loading" role="status">Opening the circuit workbench…</div>}>
              <CircuitStudioPanel
              focus={workspaceFlow.step === "test" ? "test" : "wire"}
              model={circuitStudio}
              project={project}
              board={selectedBoard}
              definitions={activeCatalog.components}
              generatedCode={generated.code}
              runtimeSnapshot={runtimeSnapshot}
              runtimeDiagnostics={runtimeDiagnostics}
              runtimeInputPins={runtimeInputPins}
              readPendingNumericInput={simulationEngine === "firmware" ? readPendingNumericInput : undefined}
              simulationEngine={simulationEngine}
              onSimulationEngineChange={setSimulationEngine}
              onRestartQuickPreview={restartQuickPreview}
              onPrepareFirmwareSimulation={() => void prepareCompiledSimulation()}
              firmwareCompilerAvailable={effectiveFqbn === DESKTOP_UNO_FQBN && unoCompilerReady}
              firmwareCompilerBlock={effectiveFqbn === DESKTOP_UNO_FQBN && !unoCompilerReady ? {
                checking: unoCompilerChecking,
                detail: unoCompilerDetail,
                recheck: () => void refreshAgent(),
                openSetup: () => setAgentSetupOpen(true)
              } : undefined}
              compiledFirmwareArtifact={compiledFirmwareArtifact}
              firmwareSnapshot={compiledRuntimeSnapshot ?? undefined}
              onRunToEdge={runCompiledSimulation}
              onRunToAdc={runCompiledSimulationToAdc}
              onRunToSerial={runCompiledSimulationToSerial}
              onQueueSerialText={queueCompiledSerialText}
              onRestartWithLcdAddress={restartCompiledWithLcdAddress}
              onScheduleButtonPulse={scheduleCompiledButtonPulse}
              onScheduleAnalogStep={scheduleCompiledAnalogStep}
              onSetDividerResistance={simulationEngine === "quick" ? setQuickDividerResistance : setCompiledDividerResistance}
              simulatorExercises={simulatorExercises}
              selectedSimulatorExercise={selectedSimulatorExercise}
              onExportPinCapture={(captureName, capture, format) => saveFile(
                `${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-${captureName}-timing.${format}`,
                capture,
                format === "csv" ? "text/csv" : "text/plain"
              )}
              onExportSerialLog={(contents) => saveFile(
                `${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-serial.txt`,
                contents,
                "text/plain"
              )}
              onExportAdcChanges={(contents) => saveFile(
                `${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-adc-changes.csv`,
                contents,
                "text/csv"
              )}
              onExportServoCommands={(componentId, contents) => saveFile(
                `${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-${componentId.replace(/[^a-zA-Z0-9_-]/g, "_")}-servo-commands.csv`,
                contents,
                "text/csv"
              )}
              onExportI2cCapture={(contents) => saveFile(
                `${project.name.replace(/[^a-zA-Z0-9_-]/g, "_")}-i2c.csv`,
                contents,
                "text/csv"
              )}
              onRunSimulation={runSimulation}
              onPauseSimulation={pauseSimulation}
              onSpeedChange={setSimulationSpeed}
              simulationSpeed={simulationSpeed}
              isSimulationRunning={simulationRunning}
              onStepSimulation={stepSimulation}
              onFinishWait={finishBehavioralWait}
              onResetSimulation={resetSimulation}
              onSetInput={setRuntimeInput}
              onAddComponent={addCircuitCanvasComponent}
              onMoveComponent={moveCircuitCanvasComponent}
              onRotateComponent={rotateCircuitCanvasComponent}
              onDuplicateComponent={duplicateCircuitCanvasComponent}
              onDeleteComponent={deleteCircuitCanvasComponent}
              onConnectTerminals={connectCircuitTerminals}
              onReconnectWire={reconnectCircuitCanvasWire}
              onUpdateWire={updateCircuitCanvasWire}
              onDeleteWire={deleteCircuitCanvasWire}
              onUndo={undoCircuitEdit}
              onRedo={redoCircuitEdit}
              canUndo={circuitHistory.past.length > 0}
              canRedo={circuitHistory.future.length > 0}
              wiring={wiringCanvas}
              boardPinOptions={boardPinsForWiring}
              onUpdateConnectionPin={updateConnectionPin}
              onExportWokwiProject={() => void exportWokwiProject()}
              onOpenCode={() => {
                openMode("code");
              }}
              />
            </Suspense>
          )}

          {mode === "lessons" && (
            <div className="lessons-panel mission-panel">
              <div className="mission-hero">
                <div>
                  <h2>Choose a lesson</h2>
                  <strong>
                    {missionProgression.completedCount}/{missionProgression.totalCount} complete
                  </strong>
                </div>
                <div className="mission-progress" aria-label="Mission progress">
                  <span style={{ width: `${missionProgression.progressPercent}%` }} />
                </div>
                <div className="mission-pacing" aria-label="Class pacing">
                  <span>
                    <strong>{missionProgression.remainingMinutes}</strong>
                    min left
                  </span>
                  <span>
                    <strong>{missionProgression.recommended?.lesson.title ?? "Path complete"}</strong>
                    next mission
                  </span>
                </div>
                <div className="mission-actions">
                  <button disabled={!missionProgression.recommended} onClick={() => missionProgression.recommended && launchLesson(missionProgression.recommended.lesson.id)}>
                    <Play size={16} />
                    Start next lesson
                  </button>
                  <button onClick={resetMissionProgress}>
                    <RotateCcw size={16} />
                    Reset
                  </button>
                </div>
              </div>

              <details className="lesson-teacher-tools"><summary>Teacher unit plan and materials</summary><section className="unit-plan-card">
                <div className="unit-plan-copy">
                  <span>Teacher unit plan</span>
                  <strong>
                    {teacherUnitPlan.sessionCount} class period{teacherUnitPlan.sessionCount === 1 ? "" : "s"} · {teacherUnitPlan.totalMinutes} min
                  </strong>
                  <p>
                    {teacherUnitPlan.totalLessons} missions with {teacherUnitPlan.totalParts} parts, {teacherUnitPlan.totalWires} wires, and {teacherUnitPlan.totalBlocks} blocks.
                  </p>
                </div>
                <div className="unit-plan-metrics">
                  <span>
                    <strong>{teacherUnitPlan.materials.length}</strong>
                    materials
                  </span>
                  <span>
                    <strong>{teacherUnitPlan.concepts.length}</strong>
                    concepts
                  </span>
                  <span>
                    <strong>{teacherUnitPlan.libraries.length}</strong>
                    libraries
                  </span>
                </div>
                <div className="unit-plan-chip-row" aria-label="Unit plan highlights">
                  {teacherUnitPlan.materials.slice(0, 3).map((material) => (
                    <span key={material}>{material}</span>
                  ))}
                  {teacherUnitPlan.concepts.slice(0, 3).map((concept) => (
                    <span key={concept}>{concept}</span>
                  ))}
                </div>
                <button onClick={exportUnitPlan}>
                  <FileText size={16} />
                  Export plan
                </button>
              </section>

              </details>
              <div className="mission-workbench">
                <div className="mission-track">
                  {missionProgression.items.map((item) => {
                    const lesson = item.lesson;
                    const complete = item.status === "complete";
                    const locked = item.status === "locked";
                    const active = focusedLesson?.id === lesson.id;
                    const loaded = project.lessonId === lesson.id;
                    return (
                      <div className={`mission-card ${item.status} ${active ? "active" : ""}`} key={lesson.id}>
                        <button className="mission-node" aria-label={`Preview ${lesson.title}`} title={`Preview ${lesson.title}`} onClick={() => {
                          setLessonFocusId(lesson.id);
                          setHeadingFocus({ target: "lesson" });
                        }}>
                          {complete ? <Medal size={20} /> : locked ? <LockKeyhole size={18} /> : <span>{item.index + 1}</span>}
                        </button>
                        <div className="mission-copy">
                          <span>
                            {lessonLevelLabel(lesson.level)}
                            {" · "}
                            {missionStatusLabel(item.status)}
                            {loaded ? " · loaded" : ""}
                          </span>
                          <strong>{lesson.title}</strong>
                          <p>{lesson.goal}</p>
                          {locked && item.lockedBy && <small>Finish {item.lockedBy.title} to unlock.</small>}
                        </div>
                        <div className="mission-card-actions">
                          <button disabled={locked} onClick={() => launchLesson(lesson.id)}>
                            {locked ? <LockKeyhole size={16} /> : <Play size={16} />}
                            {locked ? "Locked" : "Launch"}
                          </button>
                          <button onClick={() => exportLessonBuildGuide(lesson.id)}>
                            <FileText size={16} />
                            Guide
                          </button>
                          <button disabled={complete || locked} onClick={() => completeMission(lesson.id)}>
                            <CheckCircle2 size={16} />
                            {complete ? "Done" : "Mark"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {focusedLessonGuide && (
                  <aside className="mission-guide">
                    <div className="mission-guide-heading">
                      <span>{lessonLevelLabel(focusedLessonGuide.lesson.level)}</span>
                      <strong role="heading" aria-level={3} tabIndex={-1} ref={lessonGuideHeadingRef}>
                        {focusedLessonGuide.lesson.title}
                      </strong>
                      <p>{focusedLessonGuide.lesson.goal}</p>
                    </div>
                    {focusedMissionItem?.status === "locked" && focusedMissionItem.lockedBy && (
                      <div className="mission-unlock-note">
                        <LockKeyhole size={16} />
                        <span>
                          <strong>Locked in the student path</strong>
                          Finish {focusedMissionItem.lockedBy.title} before launching this mission.
                          {focusedLessonGuide.steps.some((step) => simulatorExerciseEngine(step.action)) &&
                            " You can preview its simulator exercise now."}
                        </span>
                      </div>
                    )}
                    <div className="mission-guide-stats">
                      <span>
                        <strong>{focusedLessonGuide.minutes}</strong>
                        min
                      </span>
                      <span>
                        <strong>{focusedLessonGuide.partCount}</strong>
                        parts
                      </span>
                      <span>
                        <strong>{focusedLessonGuide.wiringCount}</strong>
                        wires
                      </span>
                      <span>
                        <strong>{focusedLessonGuide.blockCount}</strong>
                        blocks
                      </span>
                    </div>
                    <div className="mission-guide-actions">
                      <button disabled={focusedMissionItem?.status === "locked"} onClick={() => launchLesson(focusedLessonGuide.lesson.id)}>
                        {focusedMissionItem?.status === "locked" ? <LockKeyhole size={16} /> : <Play size={16} />}
                        {focusedMissionItem?.status === "locked" ? "Locked" : "Launch"}
                      </button>
                      <button onClick={() => exportLessonBuildGuide(focusedLessonGuide.lesson.id)}>
                        <FileText size={16} />
                        Build guide
                      </button>
                    </div>
                    <div className="mission-guide-grid">
                      <section>
                        <h3>Materials</h3>
                        <ul>
                          {focusedLessonGuide.materials.map((material) => (
                            <li key={material}>{material}</li>
                          ))}
                        </ul>
                      </section>
                      <section>
                        <h3>Concepts</h3>
                        <div className="mission-chip-list">
                          {focusedLessonGuide.concepts.map((concept) => (
                            <span key={concept}>{concept}</span>
                          ))}
                        </div>
                      </section>
                    </div>
                    {focusedLessonGuide.libraries.length > 0 && (
                      <section className="mission-guide-section">
                        <h3>Libraries</h3>
                        <div className="mission-chip-list">
                          {focusedLessonGuide.libraries.map((library) => (
                            <span key={library}>{library}</span>
                          ))}
                        </div>
                      </section>
                    )}
                    <section className="mission-guide-section">
                      <h3>Activity Steps</h3>
                      <div className="mission-step-list">
                        {focusedLessonGuide.steps.map((step, index) => {
                          const engine = simulatorExerciseEngine(step.action);
                          const loaded = project.lessonId === focusedLessonGuide.lesson.id;
                          const openLabel = simulatorExerciseButtonLabel(step.action, loaded);
                          const repeatedEngine = engine && focusedLessonGuide.steps.some(
                            (other) => other !== step && simulatorExerciseEngine(other.action) === engine
                          );
                          return (
                            <article className={`mission-step ${step.action ?? "step"}`} key={`${step.title}-${index}`}>
                              <span>{lessonActionLabel(step.action)}</span>
                              <strong>{step.title}</strong>
                              <p>{step.detail}</p>
                              {step.checklist && step.checklist.length > 0 && (
                                <ul>
                                  {step.checklist.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              )}
                              {engine && (
                                <button type="button"
                                  aria-label={repeatedEngine ? `${openLabel} for ${step.title}` : undefined}
                                  onClick={() => openSimulatorExercise(focusedLessonGuide.lesson, step, engine)}>
                                  {openLabel}
                                </button>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                    <section className="mission-guide-section">
                      <h3>Success Looks Like</h3>
                      <ul>
                        {focusedLessonGuide.success.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </section>
                    {focusedLessonGuide.teacherNotes.length > 0 && (
                      <section className="mission-guide-section teacher-note">
                        <h3>Teacher Notes</h3>
                        <ul>
                          {focusedLessonGuide.teacherNotes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </aside>
                )}
              </div>
            </div>
          )}
        </section>

        <aside className="right-panel">
          {mode === "blocks" && (
            <section className="panel-section launchpad-panel">
              <button className="launchpad-help" onClick={() => openMode("lessons")}>
                <span className="launchpad-play">
                  <Play size={17} />
                </span>
                <span>
                  <strong>New to Arduino Blocks?</strong>
                  <small>Open the first guided build and make the board do something real.</small>
                </span>
              </button>
              <div className="example-heading">
                <strong>Example projects</strong>
                <span>{starterCards.length}</span>
              </div>
              <div className="example-project-list">
                {starterCards.map((starter, index) => {
                  const active = project.name === starter.project.name;
                  return (
                    <button
                      className={`example-project-card ${active ? "active" : ""}`}
                      key={`example-${starter.id}`}
                      onClick={() => loadProject(starter.project)}
                    >
                      <span className="example-swatch">{index + 1}</span>
                      <span>
                        <strong>{starter.project.name}</strong>
                        <small>{starter.goal}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="panel-section coach-panel">
            <div className="section-heading">
              <h2>{projectCoach.title}</h2>
              <span>
                {projectCoach.doneCount}/{projectCoach.totalCount}
              </span>
            </div>
            <div className="coach-summary">
              <strong>{projectCoach.detail}</strong>
              <div className="coach-progress" aria-label="Project coach progress">
                <span style={{ width: `${projectCoach.progressPercent}%` }} />
              </div>
            </div>
            <div className="coach-steps">
              {projectCoach.steps.map((step) => (
                <div className={`coach-step ${step.state}`} key={step.id}>
                  {coachIcon(step.state)}
                  <span>
                    <strong>{step.label}</strong>
                    {step.detail}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="panel-section wiring">
            <div className="section-heading wiring-heading">
              <h2>Wiring</h2>
              <div className="heading-actions">
                <button className="mini-action" disabled={!selectedBoard || project.components.length === 0} onClick={applyAutoPins}>
                  <Sparkles size={14} />
                  Auto pins
                </button>
                <span>{selectedBoard?.name}</span>
              </div>
            </div>
            <div className={`repair-card ${wiringRepairTone}`}>
              <div className="repair-card-heading">
                <span className="repair-badge">{wiringRepairIcon(wiringRepairTone)}</span>
                <span className="repair-title">
                  <strong>{wiringRepairPlan.title}</strong>
                  {wiringRepairPlan.detail}
                </span>
                {wiringRepairPlan.autoFixAvailable && (
                  <button className="mini-action repair-action" onClick={applyAutoPins}>
                    <Sparkles size={14} />
                    Repair pins
                  </button>
                )}
              </div>
              <div className="repair-items">
                {wiringRepairPlan.items.slice(0, 4).map((item) => (
                  <div className={`repair-item ${item.tone}`} key={item.id}>
                    {wiringRepairIcon(item.tone)}
                    <span>
                      <strong>{item.title}</strong>
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className={`diagnostics-block ${criticalWiringCount > 0 ? "has-warnings" : ""}`}>
              <div className="diagnostics-heading">
                <strong>Checks</strong>
                <span>{criticalWiringCount > 0 ? `${criticalWiringCount} note${criticalWiringCount === 1 ? "" : "s"}` : "ready"}</span>
              </div>
              {wiringDiagnostics.length === 0 ? (
                <div className="diagnostic-row ok">
                  <Sparkles size={16} />
                  <span>Pin map ready.</span>
                </div>
              ) : (
                wiringDiagnostics.slice(0, 5).map((diagnostic) => (
                  <div className={`diagnostic-row ${diagnostic.severity}`} key={`${diagnostic.title}-${diagnostic.message}`}>
                    {diagnostic.severity === "tip" ? <Sparkles size={16} /> : <AlertTriangle size={16} />}
                    <span>
                      <strong>{diagnostic.title}</strong>
                      {diagnostic.message}
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="wiring-canvas-card" aria-label="Visual wiring canvas">
              <div className="canvas-heading">
                <strong>Wire view</strong>
                <span>{wiringCanvasSummary}</span>
              </div>
              {wiringCanvas.connections.length === 0 ? (
                <div className="empty-row">No wires yet.</div>
              ) : (
                <div className="wire-rows">
                  {wiringCanvas.connections.map((connection) => (
                    <div
                      className={`wire-row ${connection.status} ${connection.boardPinKind}`}
                      key={connection.id}
                      title={`${connection.boardPinLabel} -> ${connection.componentLabel} ${connection.wireLabel}${connection.note ? `: ${connection.note}` : ""}`}
                    >
                      {connection.editable ? (
                        <label className={`board-terminal wire-pin-label ${connection.boardPinKind}`}>
                          <input
                            aria-label={boardConnectionPinAccessibleName(connection.componentLabel, connection.wireLabel)}
                            value={connection.boardPinId}
                            list={`wire-pin-options-${connection.id}`}
                            className="wire-pin-input"
                            onChange={(event) => updateConnectionPin(connection.componentId, connection.pinKey, event.target.value)}
                          />
                          <datalist id={`wire-pin-options-${connection.id}`}>
                            {boardPinOptions(selectedBoard).map((pin) => (
                              <option key={`${connection.id}-${pin}`} value={pin} />
                            ))}
                          </datalist>
                        </label>
                      ) : (
                        <span className={`board-terminal ${connection.boardPinKind}`}>{connection.boardPinLabel}</span>
                      )}
                      <span className="wire-line" aria-hidden="true">
                        <span />
                      </span>
                      <span className="component-terminal">
                        <strong>{connection.componentLabel}</strong>
                        <small>
                          {connection.wireLabel}: {connection.wireFrom}
                        </small>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="pin-map" aria-label="Board pin usage">
              {boardPinUsage.map((pin) => (
                <span
                  className={`pin-chip ${pin.kind} ${pin.usedBy.length > 0 ? "used" : ""} ${pin.conflict ? "conflict" : ""} ${pin.reserved ? "reserved" : ""}`}
                  key={`${pin.kind}-${pin.pin}`}
                  title={pin.usedBy.length > 0 ? pin.usedBy.join(", ") : pin.reserved ? "Serial pin; avoid when possible." : "Free pin"}
                >
                  <strong>{pin.label}</strong>
                  {pin.usedBy.length > 0 && <small>{pin.usedBy.length}</small>}
                </span>
              ))}
            </div>
            {project.components.map((instance) => {
              const definition = componentDefinition(instance, activeCatalog.components);
              return (
                <div className="wiring-block" key={instance.id}>
                  <strong>{instance.label}</strong>
                  {(definition?.wiring ?? []).slice(0, 4).map((wire) => (
                    <span key={`${instance.id}-${wire.label}`}>
                      {wire.label}: {wire.to.replace(/\{\{pins\.([a-zA-Z0-9_]+)\}\}/g, (_, pin: string) => String(instance.pins[pin] ?? ""))}
                    </span>
                  ))}
                </div>
              );
            })}
          </section>

          <section className="panel-section pack-panel">
            <div className="section-heading">
              <h2>Packs</h2>
              <span>{extensionPacks.length + 1}</span>
            </div>
            <div className="pack-list">
              <div className="pack-row builtin">
                <div>
                  <strong>Built-in Starter Kit</strong>
                  <span>Uno, Nano, Mega · {defaultCatalog.components.length} parts</span>
                </div>
              </div>
              {extensionPacks.map((pack) => (
                <div className="pack-row" key={pack.id}>
                  <div>
                    <strong>{pack.name}</strong>
                    <span>
                      {pack.version} · {pack.manifest.components?.length ?? 0} parts
                    </span>
                  </div>
                  <button title={`Remove ${pack.name}`} onClick={() => removeExtensionPack(pack.id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <div className="gallery-block">
              <div className="gallery-heading">
                <strong>Gallery</strong>
                <span>{packGalleryStatus}</span>
              </div>
              <div className="gallery-list">
                {packGallery.length === 0 ? (
                  <div className="empty-row">{packGalleryStatus}</div>
                ) : (
                  packGallery.map((entry) => {
                    const installed = installedPackIds.has(entry.id);
                    return (
                      <div className={`gallery-card ${installed ? "installed" : ""}`} key={entry.id}>
                        <div>
                          <strong>{entry.name}</strong>
                          <p>{entry.description}</p>
                          <span>
                            {entry.componentCount ?? 0} parts · {entry.lessonCount ?? 0} lessons
                          </span>
                          {entry.tags.length > 0 && (
                            <div className="gallery-tags">
                              {entry.tags.slice(0, 3).map((tag) => (
                                <small key={`${entry.id}-${tag}`}>{tag}</small>
                              ))}
                            </div>
                          )}
                        </div>
                        <button disabled={packUrlBusy || installed} onClick={() => importGalleryPack(entry)} title={`Install ${entry.name}`}>
                          {installed ? <CheckCircle2 size={15} /> : <PackagePlus size={15} />}
                          {installed ? "Installed" : "Install"}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            <label className="pack-url-field">
              <span>Pack URL</span>
              <div className="pack-url-row">
                <input
                  aria-label="Hardware pack URL"
                  value={packUrl}
                  disabled={packUrlBusy}
                  onChange={(event) => setPackUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void importExtensionPackFromUrl();
                  }}
                  placeholder="GitHub or raw JSON URL"
                />
                <button title="Install pack from URL" disabled={packUrlBusy || !packUrl.trim()} onClick={() => void importExtensionPackFromUrl()}>
                  <PackagePlus size={15} />
                </button>
              </div>
            </label>
            <div className="pack-actions">
              <button onClick={() => extensionInputRef.current?.click()}>
                <PackagePlus size={16} />
                Import
              </button>
              <button disabled={extensionPacks.length === 0} onClick={resetExtensionPacks}>
                <RotateCcw size={16} />
                Reset
              </button>
            </div>
          </section>

          <section className={`panel-section agent${workspaceFlow.step === "upload" ? " physical-upload" : ""}`}>
            <div className="section-heading">
              <h2>{workspaceFlow.step === "upload" ? "Upload to a physical board" : "Board"}</h2>
              <span>{agentOnline ? "Helper connected" : "Helper offline"}</span>
            </div>
            {workspaceFlow.step === "upload" && (
              <PhysicalUploadOverview
                board={boardForFqbn(effectiveFqbn, activeCatalog.boards)?.name ?? effectiveFqbn}
                desktop={isDesktopApp}
                workflow={deviceWorkflow}
                canRun={!workflowActionDisabled(deviceWorkflow.nextAction)}
                onRun={() => runWorkflowAction(deviceWorkflow.nextAction)}
                canScan={agentOnline && Boolean(cliStatus?.available)}
                scanning={portScan === "checking"}
                onScan={() => void detectBoards()}
                portPicker={usbPortPicker}
                usbStatus={!agentOnline ? "USB detection requires the local helper."
                  : portScan === "checking" ? "Checking available USB boards…"
                  : portScan === "busy" ? "The helper is busy with another setup check. Check USB boards again in a moment."
                  : portScan === "error" ? "Board detection failed. Check the helper and try again."
                  : portScan === "done" || selectedPort ? boardPortStatus(ports, selectedPort, effectiveFqbn)
                  : "Waiting for a board check."}
                compilerStatus={!agentOnline ? "Compiler check unavailable while the helper is offline."
                  : effectiveFqbn === DESKTOP_UNO_FQBN ? unoCompilerDetail
                  : coreReady ? "The board core is prepared." : "The selected board core needs preparation."}
                nativeUploaderReady={usesNativeUnoUploader ? nativeUploaderReady : undefined}
                onSetup={() => setAgentSetupOpen(true)}
                onExport={exportSketch}
                onViewCode={isDesktopApp ? undefined : () => showAuxiliaryView("code")}
                awaitingApproval={Boolean(activeFirmwareConfirmation)}
              />
            )}
            {activeFirmwareConfirmation && (
              <div className="upload-confirmation-card" role="status">
                <LockKeyhole size={19} />
                <span>
                  <strong>Approve this exact board change locally</strong>
                  Firmware <code>{activeFirmwareConfirmation.artifactHash.slice(0, 12)}</code> is waiting for one-time approval until{" "}
                  {new Date(activeFirmwareConfirmation.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
                </span>
                <a href={activeFirmwareConfirmation.url} target="_blank" rel="noreferrer">
                  Review upload
                  <ExternalLink size={15} />
                </a>
                <button type="button" disabled={workflowActionDisabled("upload")} onClick={() => void uploadAfterApproval()}>
                  Upload after approval
                </button>
              </div>
            )}
            {firmwareUploadReceipt && (
              <div className="firmware-receipt-card" role="status">
                <CheckCircle2 size={19} />
                <span>
                  <strong>Verified upload complete</strong>
                  Firmware <code>{firmwareUploadReceipt.artifactHash.slice(0, 12)}</code> with toolchain manifest{" "}
                  <code>{firmwareUploadReceipt.manifestHash.slice(0, 12)}</code> was verified on {firmwareUploadReceipt.port}.
                </span>
              </div>
            )}
            {workspaceFlow.step !== "upload" && <div className="upload-primary-action">
              <span>
                <strong>{deviceWorkflow.title}</strong>
                {deviceWorkflow.detail}
              </span>
              <button
                disabled={workflowActionDisabled(deviceWorkflow.nextAction)}
                onClick={() => runWorkflowAction(deviceWorkflow.nextAction)}
              >
                <Play size={17} />
                {deviceWorkflow.nextLabel}
              </button>
              <div
                className="device-flow-progress"
                role="progressbar"
                aria-label="Connect and upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={deviceWorkflow.progress}
              >
                <span style={{ width: `${deviceWorkflow.progress}%` }} />
              </div>
            </div>
            }
            <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
              {agentLog[0] ?? "Upload status ready."}
            </div>
            <div className="visually-hidden" role="log" aria-live="polite" aria-atomic="true" aria-label="Latest serial message">
              {serialTranscript[0] ?? "No serial messages yet."}
            </div>
            <details className="upload-advanced">
              <summary>Advanced setup and diagnostics</summary>
              <div className="upload-advanced-content">
            <div className="agent-setup-card">
              <span>
                <strong>{isDesktopApp ? "Arduino Uno support" : "Local agent setup"}</strong>
                {isDesktopApp
                  ? "Arduino CLI and the secure helper are included. Prepare the Uno compiler and project libraries here."
                  : "Compile, upload, detect USB boards, and read serial from the public site."}
              </span>
              <div className="agent-setup-actions">
                <button onClick={() => setAgentSetupOpen(true)}>
                  <Cable size={15} />
                  {isDesktopApp ? desktopUnoSupportReady ? "Ready" : "Prepare" : "Setup"}
                </button>
                <a href={AGENT_STATUS_URL} target="_blank" rel="noreferrer">
                  <ExternalLink size={15} />
                  Status
                </a>
              </div>
            </div>
            {effectiveFqbn === "arduino:avr:uno" && (
              <div className={`exact-firmware-card ${exactFirmwareProven ? "ready" : "pending"}`}>
                <span className="exact-firmware-icon">
                  {exactFirmwareProven ? <CheckCircle2 size={18} /> : <Cpu size={18} />}
                </span>
                <span>
                  <strong>
                    {exactFirmwareProven
                      ? "Firmware verified in the simulator"
                      : exactFirmwareReady
                        ? "Compiled firmware awaits a test run"
                        : "Uno firmware verification"}
                  </strong>
                  {exactFirmwareProven && compiledRuntimeDiagnostics.artifactHash ? (
                    <>
                      Simulator execution and board upload are bound to SHA-256
                      <code title={compiledRuntimeDiagnostics.artifactHash}>{compiledRuntimeDiagnostics.artifactHash.slice(0, 12)}</code>.
                    </>
                  ) : exactFirmwareReady ? (
                    <>
                      Open the exact compiled firmware in Test, then choose Run or Step once.
                      <button className="exact-firmware-proof-action" type="button" onClick={openCompiledFirmwareProof}>
                        <Play size={15} aria-hidden="true" />
                        Simulate & prove
                      </button>
                    </>
                  ) : (
                    "Compile the generated sketch to validated Uno HEX. The browser simulator and physical upload will reuse those exact bytes."
                  )}
                </span>
              </div>
            )}

            <div className={`upload-readiness ${uploadReadiness.readyToUpload ? "ready" : uploadReadiness.readyToCompile ? "compile" : "blocked"}`}>
              <div className="readiness-summary">
                <strong>{uploadReadiness.title}</strong>
                <span>{uploadReadiness.detail}</span>
              </div>
              <div className="readiness-list">
                {uploadReadiness.items.map((item) => (
                  <div className={`readiness-item ${item.state}`} key={item.id}>
                    {readinessIcon(item.state)}
                    <span>
                      <strong>{item.label}</strong>
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="device-flow">
              <div className="device-flow-heading">
                <span>
                  <strong>{deviceWorkflow.title}</strong>
                  {deviceWorkflow.detail}
                </span>
                <button disabled={workflowActionDisabled(deviceWorkflow.nextAction)} onClick={() => runWorkflowAction(deviceWorkflow.nextAction)}>
                  <Play size={15} />
                  {deviceWorkflow.nextLabel}
                </button>
              </div>
              <div
                className="device-flow-progress"
                role="progressbar"
                aria-label="Real board setup progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={deviceWorkflow.progress}
              >
                <span style={{ width: `${deviceWorkflow.progress}%` }} />
              </div>
              <div className="device-flow-steps">
                {deviceWorkflow.steps.map((step) => (
                  <div className={`device-flow-step ${step.state}`} key={step.id}>
                    {workflowIcon(step.state)}
                    <span>
                      <strong>{step.label}</strong>
                      {step.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className={`connection-doctor ${connectionDoctor.severity}`}>
              <div className="connection-doctor-heading">
                <span className="doctor-badge">{doctorIcon(connectionDoctor.severity)}</span>
                <span>
                  <strong>Connection Doctor</strong>
                  {connectionDoctor.title}
                </span>
                <button disabled={doctorActionDisabled(connectionDoctor.action)} onClick={() => runDoctorAction(connectionDoctor.action)}>
                  <Play size={15} />
                  {connectionDoctor.actionLabel}
                </button>
              </div>
              <p>{connectionDoctor.summary}</p>
              <div className="doctor-fix">
                <Sparkles size={14} />
                <span>{connectionDoctor.fix}</span>
              </div>
              {connectionDoctor.evidence && <code>{connectionDoctor.evidence}</code>}
            </div>
            <label className="fqbn-field">
              <span>Upload target FQBN</span>
              <input value={selectedFqbn} onChange={(event) => selectUploadTarget(event.target.value)} placeholder="arduino:avr:uno" />
            </label>
            <div className={`board-core-note ${coreReady ? "ready" : selectedCore ? "pending" : "blocked"}`}>
              <Cpu size={16} />
              <span>
                <strong>{selectedCore || "Board core"}</strong>
                {selectedCore
                  ? coreReady
                    ? "Prepared for this computer."
                    : "Prepare before class, or let compile install it automatically."
                  : "Use a full target like arduino:avr:uno."}
              </span>
            </div>
            <div className="package-index-panel">
              <div className="package-index-heading">
                <span>
                  <strong>Board package indexes</strong>
                  {packageIndexNeeded
                    ? packageIndexReady
                      ? `${selectedPackageIndexPreset?.label} is configured.`
                      : `${selectedPackageIndexPreset?.label} needs an extra Boards Manager URL.`
                    : "Add ESP32, Pico, Adafruit, or other board families."}
                </span>
                <span>{configuredPackageIndexes.length}</span>
              </div>
              {packageIndexSuggestions.length > 0 && (
                <div className="package-index-presets">
                  {packageIndexSuggestions.map((preset) => {
                    const configured = configuredPackageIndexes.includes(preset.url);
                    const running = activePackageIndexState === "running" && packageIndexActionTarget === preset.url;
                    return (
                      <button
                        className={configured ? "ready" : ""}
                        disabled={!agentOnline || !cliStatus?.available || configured || activePackageIndexState === "running"}
                        key={preset.id}
                        onClick={() => void addPackageIndexPreset(preset)}
                        title={preset.url}
                      >
                        <Globe2 size={15} />
                        <span>
                          <strong>{preset.label}</strong>
                          {preset.maker}
                        </span>
                        <small>{configured ? "Ready" : running ? "Adding" : "Add"}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="package-index-custom">
                <input
                  aria-label="Custom Boards Manager package URL"
                  value={packageIndexInput}
                  onChange={(event) => setPackageIndexInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void addPackageIndexes(packageIndexInputUrls);
                  }}
                  placeholder="Paste package JSON URL"
                />
                <button
                  disabled={!agentOnline || !cliStatus?.available || packageIndexInputUrls.length === 0 || activePackageIndexState === "running"}
                  onClick={() => void addPackageIndexes(packageIndexInputUrls)}
                  title="Add custom Boards Manager URL"
                >
                  <PackagePlus size={15} />
                </button>
              </div>
            </div>
            <div className="board-search">
              <BoardTargetSearchInput value={boardSearch} onChange={setBoardSearch} />
              <button disabled={workflowActionDisabled("search-target")} title="Search all Arduino CLI boards" onClick={searchBoards}>
                <Search size={16} />
              </button>
            </div>
            {boardTargets.length > 0 && (
              <select aria-label="Board target search results" value="" onChange={(event) => selectUploadTarget(event.target.value)}>
                <option value="">Use searched board target</option>
                {boardTargets.map((target) => (
                  <option value={target.fqbn} key={target.fqbn}>
                    {target.name} · {target.fqbn}
                  </option>
                ))}
              </select>
            )}
            <div className="agent-actions">
              <button disabled={workflowActionDisabled("detect")} onClick={detectBoards}>
                <PlugZap size={16} />
                Detect
              </button>
              <button disabled={workflowActionDisabled("install-core")} title={selectedCore ? `Prepare ${selectedCore}` : "Choose a full FQBN first"} onClick={installCore}>
                <Cpu size={16} />
                {coreReady ? "Core ready" : activeCoreState === "running" ? "Preparing" : "Core"}
              </button>
              <button disabled={workflowActionDisabled("install-libraries")} onClick={installLibraries}>
                <Library size={16} />
                Libraries
              </button>
              <button disabled={workflowActionDisabled("compile")} onClick={compileSketch}>
                <Terminal size={16} />
                Compile
              </button>
              <button disabled={workflowActionDisabled("upload")} onClick={uploadSketch}>
                <Send size={16} />
                Upload
              </button>
              <button disabled={workflowActionDisabled("monitor")} onClick={toggleSerialMonitor}>
                <RadioTower size={16} />
                {serialOpen ? "Close" : "Monitor"}
              </button>
            </div>
            {workspaceFlow.step !== "upload" && usbPortPicker}
            <div className="serial-console">
              <div className="serial-console-heading">
                <strong>
                  <MessageSquareText size={15} />
                  Serial console
                </strong>
                <span>{serialOpen ? "open" : "closed"}</span>
              </div>
              <div className="serial-settings">
                <label>
                  <span>Baud</span>
                  <input
                    list="serial-baud-rates"
                    inputMode="numeric"
                    value={serialBaudRate}
                    onChange={(event) => setSerialBaudRate(event.target.value)}
                    disabled={serialOpen}
                  />
                </label>
                <datalist id="serial-baud-rates">
                  {commonBaudRates.map((rate) => (
                    <option value={rate} key={rate} />
                  ))}
                </datalist>
                <label>
                  <span>Ending</span>
                  <select value={serialLineEnding} onChange={(event) => setSerialLineEnding(event.target.value as SerialLineEnding)}>
                    <option value="newline">Newline</option>
                    <option value="both">Both NL + CR</option>
                    <option value="carriage-return">Carriage return</option>
                    <option value="none">No ending</option>
                  </select>
                </label>
              </div>
              <div className="serial-send-row">
                <input
                  aria-label="Serial message"
                  value={serialInput}
                  onChange={(event) => setSerialInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void sendSerialMessage();
                  }}
                  placeholder="Send command"
                  disabled={!serialOpen}
                />
                <button title="Send serial message" disabled={!serialOpen || !serialInput} onClick={() => void sendSerialMessage()}>
                  <Send size={15} />
                </button>
                <button title="Clear serial transcript" onClick={() => setSerialTranscript([])}>
                  <Eraser size={15} />
                </button>
              </div>
              <div className="serial-transcript" aria-label="Serial transcript">
                {serialTranscript.length === 0 ? (
                  <span>No serial messages yet.</span>
                ) : (
                  serialTranscript.map((line, index) => <span key={`${line}-${index}`}>{line}</span>)
                )}
              </div>
            </div>
            <div className="agent-log" aria-label="Agent activity log">
              {agentLog.map((line, index) => (
                <span key={`${line}-${index}`}>{line}</span>
              ))}
            </div>
              </div>
            </details>
          </section>
        </aside>
      </div>

      {newProjectOpen && (
        <NewProjectDialog
          starters={starterCards}
          styles={buildStyleOptions}
          selectedStyle={newProjectStyle}
          onStyleChange={setNewProjectStyle}
          onSelectStarter={loadStarterFromDialog}
          onCreateBlank={createNewProject}
          onClose={closeNewProjectDialog}
          returnFocusRef={newProjectButtonRef}
        />
      )}

      {agentSetupOpen && (
        <AgentSetupDialog
          variant={isDesktopApp ? "desktop" : "web"}
          selectedPlatform={agentSetupPlatform}
          onPlatformChange={setAgentSetupPlatform}
          onCopy={copyAgentSetupText}
          desktopReadiness={isDesktopApp ? {
            agentReady: agentOnline,
            cliReady: Boolean(cliStatus?.available),
            coreReady: desktopUnoProfileReady,
            librariesReady: desktopLibrariesReady,
            libraryDetail: libraryRequirements.length === 0
              ? "No external libraries are needed for this project."
              : libraryReadiness.detail,
            busy: desktopSetupState === "running",
            message: desktopUnoSupportReady
              ? "Arduino Uno compiler and this project's libraries are verified."
              : desktopSetupState === "running" ? desktopSetupMessage : libraryDiscoveryError || desktopSetupMessage
          } : undefined}
          onPrepareArduinoUno={isDesktopApp ? prepareDesktopArduinoSupport : undefined}
          onCheckLocalHelper={isDesktopApp ? refreshAgent : undefined}
          onClose={closeAgentSetupDialog}
        />
      )}
    </main>
  );
}
