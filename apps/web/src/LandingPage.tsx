import { ArrowRight, BookOpen, CircuitBoard, Clock3 } from "lucide-react";
import { BoardVisual } from "./BoardVisual";
import ReportIssueLink from "./ReportIssueLink";

type Props = {
  projectName: string;
  isDesktopApp?: boolean;
  projectBoard: { id: string; label: string };
  onStart: () => void;
  onResume?: () => void;
  onOpenLessons: () => void;
};

export default function LandingPage({ projectName, projectBoard, isDesktopApp, onStart, onResume, onOpenLessons }: Props) {
  const board = onResume ? projectBoard : { id: "arduino-uno", label: "Arduino Uno" };
  return (
    <main className="workshop-home">
      <header>
        <CircuitBoard className="workshop-home-logo" aria-hidden="true" />
        <strong>Arduino Blocks Lab</strong>
        <ReportIssueLink source={isDesktopApp ? "macos" : "web"} />
      </header>
      <section className="workshop-intro" aria-labelledby="landing-title">
        <div className="intro-copy">
          <span className="lesson-label">{onResume ? "Your workspace" : "First lesson"} <span aria-hidden="true">/</span> {onResume ? "Saved project" : "Arduino Uno"}</span>
          <h1 id="landing-title" tabIndex={-1}>{onResume ? projectName : <>Blink the<br />built-in LED.</>}</h1>
          <p>{onResume ? "Pick up where you left off. Your blocks and circuit are saved on this device." : "Make a light blink with four blocks. Change the timing, then watch the Uno’s built-in LED respond in Quick Preview."}</p>
          {!onResume && <small><Clock3 size={16} /> About 10 minutes <span>·</span> No board needed</small>}
          <div className="intro-actions">
            <button type="button" className="landing-primary" onClick={onResume ?? onStart}>{onResume ? "Continue my project" : "Start with Blink"} <ArrowRight size={18} /></button>
            {onResume && <button type="button" onClick={onStart}>Start another project</button>}
            <button type="button" onClick={onOpenLessons}><BookOpen size={17} /> Browse lessons</button>
          </div>
        </div>
        <figure className="intro-board" aria-label={`${board.label} board illustration`}>
          <div className="intro-board-top">{board.label} <CircuitBoard size={20} /></div>
          <div className="intro-device"><BoardVisual boardId={board.id} led13={false} /></div>
          {!onResume && <figcaption><b>L</b><span>Built-in LED <small>Digital pin 13</small></span></figcaption>}
        </figure>
      </section>
    </main>
  );
}
