import { createElement, useEffect, useRef } from "react";

export function boardVisualTag(boardId: string | undefined) {
  if (boardId === "arduino-uno") return "wokwi-arduino-uno";
  if (boardId === "arduino-nano") return "wokwi-arduino-nano";
  if (boardId === "arduino-mega") return "wokwi-arduino-mega";
  return null;
}

export function BoardVisual({ boardId, led13 }: { boardId: string | undefined; led13: boolean }) {
  const tag = boardVisualTag(boardId);
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (ref.current) Object.assign(ref.current, { led13, ledPower: true });
  }, [tag, led13]);

  if (!tag) {
    return (
      <div className="circuit-board-fallback" role="img" aria-label="Board visual unavailable">
        <strong>{boardId ?? "Arduino board"}</strong>
        <small>Pin controls remain available below.</small>
      </div>
    );
  }
  return createElement(tag, { ref, className: "circuit-board-element", "aria-label": boardId });
}
