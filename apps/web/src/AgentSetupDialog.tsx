import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CheckCircle2, CircleDashed, Clipboard, ExternalLink, LoaderCircle, X } from "lucide-react";
import {
  agentSetupDocsUrl,
  agentSetupPlatforms,
  createAgentSetupScript,
  getAgentSetupSteps,
  type AgentSetupPlatform
} from "./agentSetup";

type Props = {
  variant?: "web" | "desktop";
  selectedPlatform: AgentSetupPlatform;
  onPlatformChange: (platform: AgentSetupPlatform) => void;
  onCopy: (text: string, label: string) => void | Promise<void>;
  desktopReadiness?: {
    agentReady: boolean;
    cliReady: boolean;
    coreReady: boolean;
    librariesReady: boolean;
    libraryDetail: string;
    busy: boolean;
    message: string;
  };
  onPrepareArduinoUno?: () => void | Promise<void>;
  onClose: () => void;
};

const focusableSelector = [
  "button:not([disabled]):not([tabindex='-1'])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])"
].join(", ");

export default function AgentSetupDialog({
  variant = "web",
  selectedPlatform,
  onPlatformChange,
  onCopy,
  desktopReadiness,
  onPrepareArduinoUno,
  onClose
}: Props) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const selectedTabRef = useRef<HTMLButtonElement | null>(null);
  const desktopActionRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const steps = getAgentSetupSteps(selectedPlatform);
  const script = createAgentSetupScript(selectedPlatform);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (variant === "desktop") desktopActionRef.current?.focus();
    else selectedTabRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? [])
        .filter((element) => element.getAttribute("aria-hidden") !== "true");
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const activeElement = document.activeElement;
      if (!dialogRef.current?.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose, variant]);

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % agentSetupPlatforms.length;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + agentSetupPlatforms.length) % agentSetupPlatforms.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = agentSetupPlatforms.length - 1;
    if (nextIndex === undefined) return;

    event.preventDefault();
    const platform = agentSetupPlatforms[nextIndex]!;
    onPlatformChange(platform.id);
    requestAnimationFrame(() => tabRefs.current[nextIndex]?.focus());
  }

  if (variant === "desktop") {
    const readiness = desktopReadiness ?? {
      agentReady: false,
      cliReady: false,
      coreReady: false,
      librariesReady: false,
      libraryDetail: "Project library readiness has not been checked.",
      busy: false,
      message: "Checking desktop hardware support."
    };
    const ready = readiness.agentReady && readiness.cliReady && readiness.coreReady && readiness.librariesReady;
    const statuses = [
      {
        id: "helper",
        label: "Secure local helper",
        detail: readiness.agentReady ? "Started automatically by the desktop app." : "The desktop helper is not responding.",
        ready: readiness.agentReady
      },
      {
        id: "cli",
        label: "Arduino CLI 1.5.1 included",
        detail: readiness.cliReady ? "The verified bundled ARM64 tool is available." : "The bundled Arduino CLI could not be verified.",
        ready: readiness.cliReady
      },
      {
        id: "core",
        label: "Arduino Uno compiler",
        detail: readiness.coreReady ? "arduino:avr@1.8.8 was proved by the compiler." : "The app will download and verify arduino:avr@1.8.8.",
        ready: readiness.coreReady
      },
      {
        id: "libraries",
        label: "This project's libraries",
        detail: readiness.libraryDetail,
        ready: readiness.librariesReady
      }
    ];

    return (
      <div className="modal-scrim" role="presentation" onMouseDown={onClose}>
        <section
          ref={dialogRef}
          className="agent-setup-modal desktop-arduino-setup"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agent-setup-title"
          aria-describedby="agent-setup-description"
          tabIndex={-1}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button className="modal-close" type="button" aria-label="Close Arduino Uno setup" onClick={onClose}>
            <X size={24} aria-hidden="true" />
          </button>
          <span className="modal-kicker">Desktop hardware</span>
          <h2 id="agent-setup-title">Prepare Arduino Uno support</h2>
          <p id="agent-setup-description">
            No Terminal, Node.js, or repository clone is needed. The app will prepare the exact Uno compiler and this project's libraries through its secure local helper.
          </p>
          <div className="desktop-setup-statuses" aria-label="Arduino Uno setup checks">
            {statuses.map((status) => (
              <div className={`desktop-setup-status ${status.ready ? "ready" : "pending"}`} key={status.id}>
                {status.ready ? <CheckCircle2 size={19} aria-hidden="true" /> : <CircleDashed size={19} aria-hidden="true" />}
                <span>
                  <strong>{status.label}</strong>
                  {status.detail}
                </span>
              </div>
            ))}
          </div>
          <div className={`desktop-setup-result ${ready ? "ready" : readiness.message.toLocaleLowerCase().includes("failed") ? "error" : "pending"}`} role="status" aria-live="polite" aria-atomic="true">
            {readiness.message}
          </div>
          <button
            ref={desktopActionRef}
            className="desktop-setup-primary"
            type="button"
            disabled={readiness.busy || ready || !readiness.agentReady || !readiness.cliReady || !onPrepareArduinoUno}
            onClick={() => void onPrepareArduinoUno?.()}
          >
            {readiness.busy ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
            {ready ? "Arduino Uno support ready" : readiness.busy ? "Preparing Arduino Uno…" : "Prepare Arduino Uno support"}
          </button>
          <p className="desktop-setup-footnote">
            An internet connection is needed once to download the official Arduino AVR core and any missing project libraries. On Apple Silicon, macOS may separately ask to install Rosetta for Arduino's Intel AVR compiler. Virtual simulation remains available if hardware setup is interrupted.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className="modal-scrim" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialogRef}
        className="agent-setup-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-setup-title"
        aria-describedby="agent-setup-description"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="modal-close" type="button" aria-label="Close agent setup" onClick={onClose}>
          <X size={24} aria-hidden="true" />
        </button>
        <span className="modal-kicker">Local Agent</span>
        <h2 id="agent-setup-title">Program real Arduino boards</h2>
        <p id="agent-setup-description">
          The public web app talks to a tiny localhost helper. Keep the helper running while you detect boards, compile, upload, or use the serial monitor.
        </p>
        <div className="agent-platform-tabs" role="tablist" aria-label="Choose setup platform">
          {agentSetupPlatforms.map((platform, index) => {
            const selected = selectedPlatform === platform.id;
            return (
              <button
                ref={(element) => {
                  tabRefs.current[index] = element;
                  if (selected) selectedTabRef.current = element;
                }}
                className={selected ? "active" : ""}
                id={`agent-setup-tab-${platform.id}`}
                type="button"
                key={platform.id}
                role="tab"
                aria-selected={selected}
                aria-controls={`agent-setup-panel-${platform.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => onPlatformChange(platform.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {platform.label}
              </button>
            );
          })}
        </div>
        <div
          className="agent-setup-panel"
          id={`agent-setup-panel-${selectedPlatform}`}
          role="tabpanel"
          aria-labelledby={`agent-setup-tab-${selectedPlatform}`}
        >
          <div className="agent-copy-all">
            <button type="button" onClick={() => void onCopy(script, `${selectedPlatform} setup commands`)}>
              <Clipboard size={15} aria-hidden="true" />
              Copy all commands
            </button>
            <a href={agentSetupDocsUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={15} aria-hidden="true" />
              Full setup doc
            </a>
          </div>
          <div className="agent-setup-steps">
            {steps.map((step, index) => (
              <article className="agent-setup-step" key={step.id}>
                <em aria-hidden="true">{index + 1}</em>
                <span>
                  <strong>{step.title}</strong>
                  {step.detail}
                  {step.command && <code>{step.command}</code>}
                </span>
                {step.command && (
                  <button
                    type="button"
                    aria-label={`Copy ${step.title} command`}
                    title={`Copy ${step.title}`}
                    onClick={() => void onCopy(step.command!, step.title)}
                  >
                    <Clipboard size={15} aria-hidden="true" />
                  </button>
                )}
              </article>
            ))}
          </div>
        </div>
        <div className="agent-setup-check">
          <strong>When it is running</strong>
          <span>Return to the Board panel and click Check agent. The status should move from offline to Agent + CLI ready.</span>
        </div>
      </section>
    </div>
  );
}
