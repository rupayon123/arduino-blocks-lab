import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CheckCircle2, CircleDashed, Clipboard, ExternalLink, LoaderCircle, PlugZap, X } from "lucide-react";
import {
  agentSetupDocsUrl,
  agentSetupPlatforms,
  createAgentSetupScript,
  getAgentSetupSteps,
  type AgentSetupPlatform
} from "./agentSetup";
import { isolateModalBackground } from "./modalA11y";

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
  onCheckLocalHelper?: () => Promise<boolean>;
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
  onCheckLocalHelper,
  onClose
}: Props) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const selectedTabRef = useRef<HTMLButtonElement | null>(null);
  const desktopActionRef = useRef<HTMLButtonElement | null>(null);
  const helperCheckPending = useRef(false);
  const [helperCheck, setHelperCheck] = useState<"idle" | "checking" | "offline">("idle");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const steps = getAgentSetupSteps(selectedPlatform);
  const script = createAgentSetupScript(selectedPlatform);

  async function checkLocalHelper() {
    if (!onCheckLocalHelper || helperCheckPending.current) return;
    helperCheckPending.current = true;
    setHelperCheck("checking");
    try {
      setHelperCheck(await onCheckLocalHelper() ? "idle" : "offline");
    } catch {
      setHelperCheck("offline");
    } finally {
      helperCheckPending.current = false;
    }
  }

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const restoreBackground = isolateModalBackground(scrimRef.current);
    document.body.style.overflow = "hidden";
    if (variant === "desktop") desktopActionRef.current?.focus();
    else selectedTabRef.current?.focus();
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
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
      restoreBackground();
      previousFocus?.focus();
    };
  }, [variant]);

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
    const helperOffline = !readiness.agentReady || helperCheck === "checking";
    const statusMessage = helperOffline
      ? helperCheck === "checking" ? "Checking the local helper…"
        : helperCheck === "offline" ? "The local helper is still offline." : ""
      : readiness.message;
    const statusTone = helperOffline
      ? helperCheck === "offline" ? "error" : "pending"
      : ready ? "ready" : readiness.message.toLocaleLowerCase().includes("failed") ? "error" : "pending";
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
        detail: readiness.coreReady ? "arduino:avr@1.8.8 was proved by the compiler." : "The app can prepare arduino:avr@1.8.8 and verify the compiler.",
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
      <div ref={scrimRef} className="modal-scrim" role="presentation" onMouseDown={onClose}>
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
          <h2 id="agent-setup-title">{helperOffline ? "Local helper offline" : "Prepare Arduino Uno support"}</h2>
          <p id="agent-setup-description">
            {helperOffline ? "The local helper connects the app to the Uno compiler and USB boards. Quick Preview and sketch export are available offline."
              : "No Terminal, Node.js, or repository clone is needed. The app can prepare the Uno compiler and this project’s libraries through its local helper."}
          </p>
          {!helperOffline && <div className="desktop-setup-statuses" aria-label="Arduino Uno setup checks">
            {statuses.map((status) => (
              <div className={`desktop-setup-status ${status.ready ? "ready" : "pending"}`} key={status.id}>
                {status.ready ? <CheckCircle2 size={19} aria-hidden="true" /> : <CircleDashed size={19} aria-hidden="true" />}
                <span>
                  <strong>{status.label}</strong>
                  {status.detail}
                </span>
              </div>
            ))}
          </div>}
          <div className={statusMessage ? `desktop-setup-result ${statusTone}` : undefined}
            role="status" aria-live="polite" aria-atomic="true">
            {statusMessage}
          </div>
          <button
            ref={desktopActionRef}
            className="desktop-setup-primary"
            type="button"
            disabled={helperOffline ? !onCheckLocalHelper : readiness.busy || ready || !readiness.cliReady || !onPrepareArduinoUno}
            aria-disabled={helperCheck === "checking" || undefined}
            onClick={helperOffline ? () => void checkLocalHelper() : () => void onPrepareArduinoUno?.()}
          >
            {helperCheck === "checking" || readiness.busy
              ? <LoaderCircle className="spin" size={18} aria-hidden="true" />
              : helperOffline ? <PlugZap size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
            {helperOffline ? "Check local helper"
              : ready ? "Arduino Uno support ready" : readiness.busy ? "Preparing Arduino Uno…" : "Prepare Arduino Uno support"}
          </button>
          <p className="desktop-setup-footnote">
            {helperOffline
              ? <>On Mac, open <strong>Arduino Blocks Lab → Hardware Setup Status…</strong> for details. If you’re using the classroom kit, save your project, quit, and reopen with <strong>Start Arduino Blocks Lab.command</strong>.</>
              : "The Mac classroom kit includes the native Uno compiler and its reference libraries. Downloading missing cores or project libraries may require internet access."}
          </p>
        </section>
      </div>
    );
  }

  return (
    <div ref={scrimRef} className="modal-scrim" role="presentation" onMouseDown={onClose}>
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
