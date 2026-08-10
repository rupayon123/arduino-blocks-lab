export type WorkspaceStep = "start" | "build" | "wire" | "test" | "upload";
export type AuxiliaryView = "code" | "lessons" | "packs" | "teacher";
export type LegacyWorkspaceMode = "blocks" | "code" | "circuit" | "lessons";

export interface WorkspaceFlowState {
  step: WorkspaceStep;
  auxiliaryView: AuxiliaryView | null;
  returnStep: WorkspaceStep;
}

export const workspaceSteps: readonly WorkspaceStep[] = ["start", "build", "wire", "test", "upload"];

export const workspaceStepLabels: Record<WorkspaceStep, string> = {
  start: "Start",
  build: "Build",
  wire: "Wire",
  test: "Test",
  upload: "Upload"
};

export function createWorkspaceFlow(step: WorkspaceStep = "start"): WorkspaceFlowState {
  return { step, auxiliaryView: null, returnStep: step };
}

export function navigateWorkspaceStep(state: WorkspaceFlowState, step: WorkspaceStep): WorkspaceFlowState {
  return { step, auxiliaryView: null, returnStep: step };
}

export function openAuxiliaryView(state: WorkspaceFlowState, auxiliaryView: AuxiliaryView): WorkspaceFlowState {
  return {
    ...state,
    auxiliaryView,
    returnStep: state.auxiliaryView ? state.returnStep : state.step
  };
}

export function closeAuxiliaryView(state: WorkspaceFlowState): WorkspaceFlowState {
  return { step: state.returnStep, auxiliaryView: null, returnStep: state.returnStep };
}

export function nextWorkspaceStep(step: WorkspaceStep): WorkspaceStep {
  const index = workspaceSteps.indexOf(step);
  return workspaceSteps[Math.min(index + 1, workspaceSteps.length - 1)] ?? step;
}

export function previousWorkspaceStep(step: WorkspaceStep): WorkspaceStep {
  const index = workspaceSteps.indexOf(step);
  return workspaceSteps[Math.max(index - 1, 0)] ?? step;
}

export function legacyModeForFlow(state: WorkspaceFlowState): LegacyWorkspaceMode {
  if (state.auxiliaryView === "code") return "code";
  if (state.auxiliaryView === "lessons" || state.auxiliaryView === "packs" || state.auxiliaryView === "teacher") {
    return "lessons";
  }
  if (state.step === "wire" || state.step === "test") return "circuit";
  return "blocks";
}

export function initialFlowForLegacyMode(mode: LegacyWorkspaceMode): WorkspaceFlowState {
  if (mode === "code") return openAuxiliaryView(createWorkspaceFlow("build"), "code");
  if (mode === "lessons") return openAuxiliaryView(createWorkspaceFlow("start"), "lessons");
  if (mode === "circuit") return createWorkspaceFlow("wire");
  return createWorkspaceFlow("build");
}
