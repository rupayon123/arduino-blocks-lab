import { useEffect, useRef, useState } from "react";

type BuzzerReading = {
  part: { id: string; label: string };
  pin?: string;
  issue?: string;
  tone?: { frequencyHz: number; periodUs?: number };
};

type AudioPlayback = { context: AudioContext; oscillator: OscillatorNode; volume: GainNode };

const signalFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const playbackGain = 0.04;
const rampSeconds = 0.01;

function createPlayback(): AudioPlayback {
  const context = new AudioContext();
  try {
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    volume.gain.value = 0;
    oscillator.connect(volume);
    volume.connect(context.destination);
    oscillator.start();
    return { context, oscillator, volume };
  } catch (error) {
    void context.close().catch(() => undefined);
    throw error;
  }
}

function closePlayback(playback: AudioPlayback | null) {
  if (!playback) return;
  playback.volume.gain.value = 0;
  void playback.context.close().catch(() => undefined);
}

export default function BuzzerSignalPanel({ readings, mode = "firmware", prepared, running }: {
  readings: readonly BuzzerReading[];
  mode?: "quick" | "firmware";
  prepared: boolean;
  running: boolean;
}) {
  const audio = useRef<AudioPlayback | null>(null);
  const [listeningTo, setListeningTo] = useState<string | null>(null);
  const [audioError, setAudioError] = useState("");
  const audioAvailable = mode === "firmware" && prepared;
  const frequency = running && audioAvailable
    ? readings.find(reading => reading.part.id === listeningTo && !reading.issue)?.tone?.frequencyHz
    : undefined;

  useEffect(() => () => {
    const playback = audio.current;
    audio.current = null;
    closePlayback(playback);
  }, []);

  useEffect(() => {
    const playback = audio.current;
    if (!playback) return;
    const now = playback.context.currentTime;
    const playable = frequency !== undefined && frequency <= 20_000;
    if (playable) {
      playback.oscillator.frequency.setTargetAtTime(frequency, now, rampSeconds);
    }
    playback.volume.gain.setTargetAtTime(playable ? playbackGain : 0, now, rampSeconds);
  }, [frequency, listeningTo]);

  async function toggleSound(partId: string) {
    setAudioError("");
    if (listeningTo === partId) {
      const playback = audio.current;
      audio.current = null;
      closePlayback(playback);
      setListeningTo(null);
      return;
    }

    let playback: AudioPlayback | null = null;
    try {
      playback = audio.current ?? createPlayback();
      audio.current = playback;
      setListeningTo(partId);
      // Resume as part of the user's button gesture.
      await playback.context.resume();
    } catch {
      if (audio.current !== playback) return;
      audio.current = null;
      closePlayback(playback);
      setListeningTo(null);
      setAudioError("Audio could not start. Check your output device and try again.");
    }
  }

  return (
    <section className="circuit-card test-card" aria-label="Buzzer signal">
      <div className="circuit-card-heading"><h3>Buzzer signal</h3></div>
      {readings.map(({ part, pin, issue, tone }) => (
        <figure key={part.id} className="test-component-readout">
          <figcaption>{part.label}{pin ? ` · ${pin}` : ""}</figcaption>
          {issue ? <p className="simulator-wiring-hint">{issue}</p> : tone ? <dl>
            <div><dt>{mode === "quick" ? "Block frequency" : "Frequency"}</dt><dd>{signalFormat.format(tone.frequencyHz)} Hz</dd></div>
            {tone.periodUs !== undefined && <div><dt>Period</dt><dd>{signalFormat.format(tone.periodUs / 1_000)} ms</dd></div>}
          </dl> : <p>{mode === "quick" ? "Buzzer is quiet." :
            prepared ? "No steady tone signal." : "Compile and run to measure the signal."}</p>}
          {!issue && audioAvailable && (
            <button type="button" className="buzzer-audio-toggle"
              aria-label={`${listeningTo === part.id ? "Mute sound" : "Enable sound"} for ${part.label}`}
              onClick={() => void toggleSound(part.id)}>
              {listeningTo === part.id ? "Mute sound" : "Enable sound"}
            </button>
          )}
        </figure>
      ))}
      {audioError && <p role="status">{audioError}</p>}
    </section>
  );
}
