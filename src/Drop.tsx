import { useEffect, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { Levels } from "./levels";

type Hint = "" | "replace" | "add" | "library" | "image" | "wrong";
const TITLES = { replace: "Drop to replace this drawing", add: "Drop to add to this drawing", library: "Drop to add to your library", image: "Drop the image where you want it", wrong: "This kind of file can't be opened here" };

/** What will happen to a file being dragged over the editor. Newer than the published engine (0.18.1), like adding with Shift; drop this once a release has both. */
export function DropHint({ xapi, levels, view }: { xapi: ExcalidrawImperativeAPI; levels: Levels; view: boolean }) {
  const [hint, setHint] = useState<Hint>("");
  useEffect(() => {
    let timer = 0, now: Hint = "";
    const show = (h: Hint) => { clearTimeout(timer); setHint((now = h)); };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    // Before the drop a browser only tells the type, and none at all for .excalidraw and .excalidrawlib from a folder
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // or the browser leaves the board to open the file
      const at = e.target as Element, type = [...e.dataTransfer!.items].find((i) => i.kind === "file")?.type ?? "";
      if (view || !levels.wrapper?.contains(at) || at.closest("dialog, .Modal")) show("");
      else show(/^image\//.test(type) ? "image" : /excalidrawlib/.test(type) ? "library" : type && !/json|excalidraw/.test(type) ? "wrong" : e.shiftKey ? "add" : "replace");
      e.dataTransfer!.dropEffect = now && now !== "wrong" ? "copy" : "none";
      timer = window.setTimeout(() => show(""), 700); // dragging on repeats this event; Escape or leaving the window ends it
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)) show(""); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      const allowed = now && now !== "wrong", file = e.dataTransfer!.files[0];
      show("");
      const add = allowed && e.shiftKey && file && !/^image\//.test(file.type) && !/\.excalidrawlib$/i.test(file.name);
      if (allowed && !add) return; // the engine takes it
      e.preventDefault();
      e.stopPropagation();
      if (!add) return;
      const s = xapi.getAppState(), zoom = s.zoom.value;
      levels.insert(file, (e.clientX - s.offsetLeft) / zoom - s.scrollX, (e.clientY - s.offsetTop) / zoom - s.scrollY)
        .catch(() => xapi.setToast({ message: "That file couldn't be opened as an Excalidraw drawing.", closable: true, duration: 6000 }));
    };
    const on = [["dragover", over], ["dragleave", leave], ["drop", drop]] as [string, any][];
    for (const [type, fn] of on) document.addEventListener(type, fn, true);
    return () => { clearTimeout(timer); for (const [type, fn] of on) document.removeEventListener(type, fn, true); };
  }, [xapi, levels, view]);

  if (!hint) return null;
  if (hint === "image") return <div className="drop-hint image" dir="ltr" role="status"><p>{TITLES.image}</p></div>;
  return (
    <div className={"drop-hint " + hint} dir="ltr" role="status">
      <div>
        <svg viewBox="0 0 200 130" width="200" aria-hidden="true">
          {["old", "new"].map((sheet) => (
            <g key={sheet} className={sheet}>
              <path className="paper" d="M-33-48c16-2 31-1 46 0l21 21c1 25 1 48-1 73-22 3-44 2-66 0-3-31-2-63 0-94" />
              <path d="M13-48c0 8 0 14 1 20 7 2 13 1 20 1" />
              {sheet === "new" || hint !== "replace" ? <path d="M-20-6c13-2 27-1 40 0M-20 9c14-1 27-2 41 0M-20 24c8-1 16-1 24 0" /> : <path className="cross" d="M-13-9c9 8 17 16 26 26M14-10C5-1-5 8-13 17" />}
            </g>
          ))}
        </svg>
        <h2>{hint === "replace" && levels.level ? "Drop to replace what's in this block" : TITLES[hint]}</h2>
        <p>{hint === "replace" ? <>Hold <kbd>Shift</kbd> to add it instead. Library files are added to your library.</> : hint === "wrong" ? "Drop an .excalidraw file, a library or an image." : "What's already here stays."}</p>
      </div>
    </div>
  );
}
