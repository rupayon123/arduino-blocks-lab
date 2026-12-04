import { useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { toolbox } from "./blocklyBlocks";

export default function BlockFinder({ onAdd }: { onAdd: (type: string, label: string) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = toolbox.contents.flatMap((category) => category.contents
    .filter(({ label, type }) => {
      const words = [category.name, label, type.replaceAll("_", " ")].join(" ").toLowerCase();
      return terms.every((term) => words.includes(term));
    })
    .map((item) => ({ ...item, category: category.name })));

  function add(item: (typeof matches)[number]) {
    dialog.current?.close();
    onAdd(item.type, item.label);
  }

  return <>
    <button ref={trigger} type="button" className="editor-find-trigger" aria-haspopup="dialog" onClick={() => {
      setQuery("");
      dialog.current?.showModal();
      input.current?.focus();
    }}><Search size={16} aria-hidden="true" />Find blocks</button>
    <dialog ref={dialog} className="editor-block-finder" aria-labelledby="block-finder-title" onClose={() => trigger.current?.focus()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dialog.current?.close();
        }
      }}>
      <div className="editor-finder-heading">
        <h2 id="block-finder-title">Add to end of program</h2>
        <button type="button" aria-label="Close block search" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </div>
      <label className="editor-finder-input"><Search size={17} aria-hidden="true" />
        <input ref={input} type="search" aria-label="Search blocks" placeholder="Search by block or category" value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && matches[0]) {
              event.preventDefault();
              add(matches[0]);
            }
          }} />
      </label>
      <div className="editor-finder-results" key={query}>
        {matches.map((item) => <button type="button" key={item.type} onClick={() => add(item)}>
          <span>{item.label}<small>{item.category}</small></span><Plus size={16} aria-hidden="true" />
        </button>)}
        {!matches.length && <p role="status">No matching blocks. Try a part name or category.</p>}
      </div>
    </dialog>
  </>;
}
