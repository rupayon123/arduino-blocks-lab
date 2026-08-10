import { workspaceStepLabels, workspaceSteps, type WorkspaceStep } from "./workspaceFlow";

type WorkspaceFlowNavProps = {
  currentStep: WorkspaceStep;
  onNavigate: (step: WorkspaceStep) => void;
};

export default function WorkspaceFlowNav({ currentStep, onNavigate }: WorkspaceFlowNavProps) {
  return (
    <nav className="workspace-flow" aria-label="Project workflow">
      <ol>
        {workspaceSteps.map((step, index) => {
          const current = step === currentStep;
          return (
            <li key={step}>
              <button
                type="button"
                className={current ? "workspace-flow-step is-current" : "workspace-flow-step"}
                aria-current={current ? "step" : undefined}
                onClick={() => onNavigate(step)}
              >
                <span className="workspace-flow-number" aria-hidden="true">
                  {index + 1}
                </span>
                <span>{workspaceStepLabels[step]}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
