import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { SquareStack, Text, X } from "lucide-react";
import type { ProjectDocument } from "@abl/block-schema";
import { isolateModalBackground } from "./modalA11y";

export type NewProjectStyle = "icon" | "blocks" | "code";

export type NewProjectStarter = {
  id: string;
  tag: string;
  goal: string;
  project: ProjectDocument;
  preferredStyle?: NewProjectStyle;
};

export type NewProjectStyleOption = {
  id: NewProjectStyle;
  title: string;
  kicker: string;
  detail: string;
};

type Props = {
  starters: readonly NewProjectStarter[];
  styles: readonly NewProjectStyleOption[];
  selectedStyle: NewProjectStyle;
  onStyleChange: (style: NewProjectStyle) => void;
  onSelectStarter: (starter: NewProjectStarter) => void;
  onCreateBlank: () => void;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

const focusableSelector = [
  "button:not([disabled]):not([tabindex='-1'])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])"
].join(", ");

export default function NewProjectDialog({
  starters,
  styles,
  selectedStyle,
  onStyleChange,
  onSelectStarter,
  onCreateBlank,
  onClose,
  returnFocusRef
}: Props) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLButtonElement | null>(null);
  const styleCardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const selectedStyleIndex = styles.findIndex((option) => option.id === selectedStyle);
  const activeStyleIndex = selectedStyleIndex >= 0 ? selectedStyleIndex : 0;

  // Release the workspace's inert state before a parent layout effect moves focus.
  useLayoutEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const restoreBackground = isolateModalBackground(scrimRef.current);
    document.body.style.overflow = "hidden";
    initialFocusRef.current?.focus();
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter(
        (element) => element.getAttribute("aria-hidden") !== "true"
      );
      if (focusable.length === 0) return;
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
      const focusTarget =
        previousFocus && previousFocus !== document.body && previousFocus.isConnected
          ? previousFocus
          : returnFocusRef?.current;
      focusTarget?.focus();
    };
  }, [returnFocusRef]);

  function handleStyleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIndex = (index + 1) % styles.length;
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIndex = (index - 1 + styles.length) % styles.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = styles.length - 1;

    const nextStyle = nextIndex === undefined ? undefined : styles[nextIndex];
    if (nextIndex === undefined || !nextStyle) return;

    event.preventDefault();
    onStyleChange(nextStyle.id);
    styleCardRefs.current[nextIndex]?.focus();
  }

  return (
    <div ref={scrimRef} className="modal-scrim" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialogRef}
        className="new-project-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="modal-close" type="button" aria-label="Close new project" onClick={onClose}>
          <X size={24} aria-hidden="true" />
        </button>
        <span className="modal-kicker">New Project</span>
        <h2 id="new-project-title">Choose a starting point</h2>

        <section className="new-project-section" aria-labelledby="starter-projects-title">
          <div className="new-project-section-heading">
            <div>
              <h3 id="starter-projects-title">Start with a working example</h3>
              <p>Load a complete circuit and change it one block at a time.</p>
            </div>
            <span>{starters.length} examples</span>
          </div>
          <div className="new-project-starters">
            {starters.map((starter, index) => (
              <button
                ref={index === 0 ? initialFocusRef : undefined}
                className="new-project-starter"
                type="button"
                key={starter.id}
                aria-label={`Use ${starter.project.name} starter`}
                onClick={() => onSelectStarter(starter)}
              >
                <span className="new-project-starter-number">{index + 1}</span>
                <span>
                  <small>{starter.tag}</small>
                  <strong>{starter.project.name}</strong>
                  <span>{starter.goal}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="new-project-section new-project-blank" aria-labelledby="blank-project-title">
          <div className="new-project-section-heading">
            <div>
              <h3 id="blank-project-title">Or start empty</h3>
              <p id="coding-style-description">Choose how you want to build. You can switch styles later.</p>
            </div>
          </div>
          <div
            className="project-style-cards"
            role="radiogroup"
            aria-label="Choose coding style"
            aria-describedby="coding-style-description"
          >
            {styles.map((option, index) => {
              const active = index === activeStyleIndex;
              return (
                <button
                  ref={(element) => {
                    styleCardRefs.current[index] = element;
                  }}
                  className={`project-style-card ${active ? "active" : ""}`}
                  type="button"
                  key={option.id}
                  onClick={() => onStyleChange(option.id)}
                  onKeyDown={(event) => handleStyleKeyDown(event, index)}
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                >
                  <span className="project-style-icon" aria-hidden="true">
                    {option.id === "icon" ? <Text size={30} /> : <SquareStack size={30} />}
                  </span>
                  <strong>{option.title}</strong>
                  <small>{option.kicker}</small>
                  <span>{option.detail}</span>
                </button>
              );
            })}
          </div>
          <button className="create-project-button" type="button" onClick={onCreateBlank}>
            Create blank project
          </button>
        </section>
      </section>
    </div>
  );
}
