// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import BuzzerSignalPanel from "./BuzzerSignalPanel";

it("plays a simulated tone only after opt-in and silences it on idle, pause, or teardown", async () => {
  const resume = vi.fn(async () => undefined);
  const close = vi.fn(async () => undefined);
  const pitch = vi.fn();
  const gain = vi.fn();
  const createAudio = vi.fn();
  const gainParam = { setTargetAtTime: gain, value: 1 };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("AudioContext", class {
    currentTime = 1;
    destination = {};
    resume = resume;
    close = close;
    constructor() { createAudio(); }
    createOscillator() { return { frequency: { setTargetAtTime: pitch }, connect: vi.fn(), start: vi.fn() }; }
    createGain() { return { gain: gainParam, connect: vi.fn() }; }
  });

  const parent = document.createElement("div");
  document.body.append(parent);
  const root = createRoot(parent);
  const render = (frequencyHz: number | undefined, running: boolean) => {
    act(() => root.render(<BuzzerSignalPanel prepared running={running}
      readings={[{ part: { id: "piezo", label: "Piezo" }, pin: "D8",
        tone: frequencyHz ? { frequencyHz, periodUs: 1_000_000 / frequencyHz } : undefined }]} />));
  };

  try {
    render(440, true);
    expect(createAudio).not.toHaveBeenCalled();
    await act(async () => parent.querySelector("button")?.click());
    expect(createAudio).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(pitch).toHaveBeenLastCalledWith(440, 1, expect.any(Number));
    expect(gain).toHaveBeenLastCalledWith(expect.any(Number), 1, expect.any(Number));
    expect(gain.mock.lastCall?.[0]).toBeGreaterThan(0);

    render(undefined, true);
    expect(gain).toHaveBeenLastCalledWith(0, 1, expect.any(Number));
    render(880, true);
    expect(pitch).toHaveBeenLastCalledWith(880, 1, expect.any(Number));
    render(880, false);
    expect(gain).toHaveBeenLastCalledWith(0, 1, expect.any(Number));
    await act(async () => parent.querySelector("button")?.click());
    expect(close).toHaveBeenCalledTimes(1);
    expect(gainParam.value).toBe(0);

    await act(async () => parent.querySelector("button")?.click());
    expect(createAudio).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    parent.remove();
    vi.unstubAllGlobals();
  }
  expect(close).toHaveBeenCalledTimes(2);
});
