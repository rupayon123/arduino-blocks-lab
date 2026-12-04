import { Blocks, Play, Upload } from "lucide-react";
import { workspaceStepLabels, type WorkspaceStep } from "./workspaceFlow";

const stages = [
  { step: "build", Icon: Blocks },
  { step: "test", Icon: Play },
  { step: "upload", Icon: Upload }
] as const;

export default function WorkspaceFlowNav({ currentStep, onNavigate }: {
  currentStep: WorkspaceStep;
  onNavigate: (step: WorkspaceStep) => void;
}) {
  return <nav className="workspace-flow" aria-label="Project workflow"><ol>
    {stages.map(({ step, Icon }) => {
      const current = step === currentStep || (step === "build" && currentStep === "wire");
      return <li key={step}><button type="button" className={current ? "workspace-flow-step is-current" : "workspace-flow-step"}
        aria-current={current ? "step" : undefined} onClick={() => onNavigate(step)}>
        <Icon size={17} aria-hidden="true" />{workspaceStepLabels[step]}
      </button></li>;
    })}
  </ol></nav>;
}
