import { useState } from "react";
import { ArrowRight, BookOpen } from "lucide-react";

export default function WorkshopGuide({ projectName, hidden, blinkDelay, onTest, onUpload, onCode }: {
  projectName: string;
  hidden: boolean;
  blinkDelay?: number;
  onCode: () => void;
  onTest: () => void;
  onUpload: () => void;
}) {
  const [index, setIndex] = useState(0);
  const isBlink = blinkDelay !== undefined;
  const pages = [
    {
      title: isBlink ? "Change the rhythm" : "Edit your program",
      body: isBlink
        ? `Select the ${blinkDelay} in the first wait block. Try ${blinkDelay === 250 ? 1000 : 250} ms to change how long the LED stays on.`
        : "Use Find blocks to choose an instruction. Select a field on the block to change its value.",
      action: "View generated code",
      go: onCode
    },
    {
      title: "Try Quick Preview",
      body: isBlink
        ? "Open Test and press Run. Watch the pin 13 reading. Change the wait again to see what happens."
        : "Open Test and press Run. Inspect the board readings as your program steps through its blocks.",
      action: "Open Test",
      go: onTest
    },
    {
      title: "Try a physical board",
      body: "Connect a compatible Arduino by USB. Open Upload, select its port and check the sketch. You can also export the sketch for Arduino IDE.",
      action: "Open Upload",
      go: onUpload
    }
  ] as const;
  const page = pages[index] ?? pages[0];
  return <aside className="workshop-guide" hidden={hidden} aria-label="Project guide">
    <div className="guide-heading"><BookOpen size={18} /> Project guide</div>
    <p className="guide-project">{projectName}</p>
    <div aria-live="polite"><small>Step {index + 1} of {pages.length}</small>
      <h2>{page.title}</h2><p>{page.body}</p>
    </div>
    <button className="guide-action" onClick={page.go}>{page.action} <ArrowRight size={15} /></button>
    <div className="guide-pager"><button disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>
      <button disabled={index === pages.length - 1} onClick={() => setIndex(index + 1)}>Next tip</button></div>
  </aside>;
}
