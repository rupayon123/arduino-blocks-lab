import { Cable, Cpu, Download, FileCode2, PlugZap, ScanLine, Upload } from "lucide-react";
import type { ReactNode } from "react";
import type { DeviceWorkflow } from "./deviceWorkflow";
import "./physicalUpload.css";

type Props = {
  board: string;
  desktop?: boolean;
  workflow: DeviceWorkflow;
  canRun: boolean;
  onRun: () => void;
  usbStatus: string;
  canScan: boolean;
  scanning?: boolean;
  onScan: () => void;
  portPicker?: ReactNode;
  compilerStatus: string;
  nativeUploaderReady?: boolean;
  onSetup: () => void;
  onExport: () => void;
  onViewCode?: () => void;
  awaitingApproval: boolean;
};

export default function PhysicalUploadOverview(props: Props) {
  const { workflow } = props;
  const searching = workflow.nextAction === "detect";
  const transfer = workflow.nextAction === "upload";
  const needsUploaderSetup = transfer && props.nativeUploaderReady === false;
  const showHardwareSetup = needsUploaderSetup || (props.desktop && workflow.nextAction === "check-agent");
  const scan = () => {
    if (props.canScan && !props.scanning) props.onScan();
  };
  const nextTitle = {
    "check-agent": "Check the local helper",
    "add-package-index": "Add this board family",
    "detect": "Connect your board",
    "search-target": "Choose your board",
    "install-core": "Prepare the board compiler",
    "install-libraries": "Prepare project libraries",
    "compile": "Compile the sketch",
    "prove-firmware": "Test the compiled firmware",
    "upload": "Send firmware to the board",
    "monitor": "Open the serial monitor",
    "none": workflow.title.replace(/^Next: /, "")
  }[workflow.nextAction];
  const ActionIcon = searching ? ScanLine : transfer && !needsUploaderSetup ? Upload : PlugZap;
  return <section className="classroom-hardware physical-upload-overview" aria-label="USB board and sketch export">
    <div className="physical-upload-main">
      <div className="physical-upload-device"><Cable size={18} aria-hidden="true" />{props.board}</div>
      <h3>{props.awaitingApproval ? "Review the board change" : needsUploaderSetup ? "Check native upload setup" : nextTitle}</h3>
      <p>{props.awaitingApproval ? "Review the local approval request below before sending firmware."
        : needsUploaderSetup ? "Check Hardware setup before sending your sketch."
        : searching ? "Plug in the board with a USB data cable, then check its port." : workflow.detail}</p>
      {!props.awaitingApproval && workflow.nextAction !== "none" && <button type="button" className={transfer && !needsUploaderSetup ? "transfer-action" : "workshop-action"}
        disabled={!showHardwareSetup && (!props.canRun || (searching && !props.canScan))}
        aria-disabled={searching && props.scanning ? true : undefined}
        onClick={showHardwareSetup ? props.onSetup : searching ? scan : props.onRun}>
        <ActionIcon size={17} aria-hidden="true" />{showHardwareSetup ? "Hardware setup" : searching ? "Check USB boards" : workflow.nextLabel}
      </button>}
    </div>
    <div className="physical-upload-checks">
      <div><Cable size={18} aria-hidden="true" /><div><h4>USB connection</h4><p role="status">{props.usbStatus}</p>
        {props.portPicker}
        {!searching && <button className="upload-text-button" type="button" disabled={!props.canScan}
          aria-disabled={props.scanning || undefined} onClick={scan}>Check USB boards</button>}
      </div></div>
      <div><Cpu size={18} aria-hidden="true" /><div><h4>Compiler</h4><p>{props.compilerStatus}</p>
        {!showHardwareSetup && <button className="upload-text-button" type="button" onClick={props.onSetup}>Hardware setup</button>}
      </div></div>
      {props.nativeUploaderReady !== undefined && (
        <div><PlugZap size={18} aria-hidden="true" /><div>
          <h4>Native upload tool</h4>
          <p>{props.nativeUploaderReady ? "AVRDUDE startup verified." : "AVRDUDE needs a setup check."}</p>
        </div></div>
      )}
    </div>
    <div className="physical-upload-export">
      <FileCode2 size={22} aria-hidden="true" />
      <div>
        <h4>Sketch export</h4>
        <p>{props.onViewCode ? "If downloads are blocked, open Arduino C++ to copy the sketch."
          : "Save the generated Arduino C++ offline or open the file in Arduino IDE."}</p>
      </div>
      <div className="physical-upload-export-actions">
        <button type="button" onClick={props.onExport}><Download size={16} aria-hidden="true" />Download sketch (.ino)</button>
        {props.onViewCode && <button type="button" onClick={props.onViewCode}><FileCode2 size={16} aria-hidden="true" />View Arduino C++</button>}
      </div>
    </div>
  </section>;
}
