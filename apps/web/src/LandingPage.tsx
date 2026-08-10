import {
  ArrowRight,
  BookOpen,
  Cable,
  CheckCircle2,
  CircuitBoard,
  Clock3,
  Cpu,
  Gauge,
  Lightbulb,
  Play,
  SquareStack,
  Upload
} from "lucide-react";

type Props = {
  boardCount: number;
  componentCount: number;
  lessonCount: number;
  onStart: () => void;
  onResume?: () => void;
  onOpenLessons: () => void;
};

export default function LandingPage({ boardCount, componentCount, lessonCount, onStart, onResume, onOpenLessons }: Props) {
  return (
    <main className="landing-shell">
      <section className="landing-hero" aria-labelledby="landing-title">
        <header className="landing-nav">
          <div className="landing-brand">
            <span className="landing-brand-mark">
              <Cpu size={22} aria-hidden="true" />
            </span>
            <span>
              <strong>Arduino Blocks Lab</strong>
              <small>Build it. Test it. Make it real.</small>
            </span>
          </div>
        </header>

        <div className="landing-hero-layout">
          <div className="landing-hero-copy">
            <span className="landing-kicker">
              <CircuitBoard size={16} aria-hidden="true" />
              A beginner-friendly Arduino studio
            </span>
            <h1 id="landing-title">Build your first Arduino, one clear step at a time.</h1>
            <p>
              Snap together the program, follow the wiring, and try it safely in your browser. When it works, send the same sketch to
              your Arduino.
            </p>
            <div className="landing-actions">
              {onResume ? (
                <button type="button" className="landing-primary" onClick={onResume}>
                  Continue my project
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
              ) : null}
              <button type="button" className={onResume ? "landing-secondary" : "landing-primary"} onClick={onStart}>
                <Play size={18} aria-hidden="true" />
                {onResume ? "Start another project" : "Start with Blink"}
              </button>
              <button type="button" className="landing-secondary" onClick={onOpenLessons}>
                <BookOpen size={18} aria-hidden="true" />
                Browse lessons
              </button>
            </div>
            <ul className="landing-trust-line">
              <li>
                <CheckCircle2 size={17} aria-hidden="true" />
                No extra parts needed for your first project
              </li>
              <li>
                <CheckCircle2 size={17} aria-hidden="true" />
                Test the real Arduino sketch in your browser
              </li>
              <li>
                <CheckCircle2 size={17} aria-hidden="true" />
                See the generated Arduino C++ whenever you want
              </li>
            </ul>
          </div>

          <aside className="landing-project-preview" aria-label="First project preview">
            <div className="landing-preview-heading">
              <div>
                <span>Recommended first project</span>
                <h2>Blink the built-in LED</h2>
              </div>
              <span className="landing-preview-time">
                <Clock3 size={16} aria-hidden="true" />
                About 10 minutes
              </span>
            </div>
            <div className="landing-preview-board">
              <span className="landing-preview-board-icon">
                <Cpu size={24} aria-hidden="true" />
              </span>
              <span>
                <strong>Arduino Uno</strong>
                <small>Uses the built-in LED on pin 13</small>
              </span>
            </div>
            <ol className="landing-preview-steps">
              <li>
                <span>1</span>
                <div>
                  <strong>Build the pattern</strong>
                  <small>LED on, wait, LED off, wait.</small>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Check pin 13</strong>
                  <small>No breadboard or loose wires needed.</small>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Watch it blink</strong>
                  <small>Run the exact sketch in the virtual Uno.</small>
                </div>
              </li>
              <li>
                <span>4</span>
                <div>
                  <strong>Send it to your board</strong>
                  <small>Upload only after the test passes.</small>
                </div>
              </li>
            </ol>
            <div className="landing-preview-note">
              <Lightbulb size={18} aria-hidden="true" />
              <span>
                <strong>You will know it worked</strong>
                <small>The small “L” light turns on and off every second.</small>
              </span>
            </div>
          </aside>
        </div>
      </section>

      <section className="landing-band" aria-labelledby="landing-path-title">
        <div className="landing-band-heading">
          <span>Your project stays together</span>
          <h2 id="landing-path-title">Move from idea to a working board without losing your place.</h2>
        </div>
        <div className="landing-stat-row">
          <span>
            <strong>{boardCount}</strong>
            boards
          </span>
          <span>
            <strong>{componentCount}</strong>
            parts
          </span>
          <span>
            <strong>{lessonCount}</strong>
            lessons
          </span>
        </div>
        <ol className="landing-trust-line" aria-label="Project workflow">
          <li>
            <SquareStack size={18} aria-hidden="true" />
            <span><strong>1. Build.</strong> Create the program with friendly icon blocks or standard blocks.</span>
          </li>
          <li>
            <Cable size={18} aria-hidden="true" />
            <span><strong>2. Wire.</strong> Follow the circuit and fix any connection warnings.</span>
          </li>
          <li>
            <Gauge size={18} aria-hidden="true" />
            <span><strong>3. Test.</strong> Try the sketch in the browser and see the expected result.</span>
          </li>
          <li>
            <Upload size={18} aria-hidden="true" />
            <span><strong>4. Upload.</strong> Connect your Arduino with a USB data cable and send the tested sketch.</span>
          </li>
        </ol>
      </section>
    </main>
  );
}
