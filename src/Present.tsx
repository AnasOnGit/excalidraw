import { useEffect, useRef, useState } from "react";
import { exportToSvg } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { withDates } from "./Notes";

// Each frame is a slide, in reading order: rows from the top, left to right within a row.
// A frame belongs to the current row if its middle is above the bottom of the row's first frame.
type Box = { x: number; y: number; height: number };
export function slideOrder<T extends Box>(frames: T[]): T[] {
  const rows: T[][] = [];
  for (const f of [...frames].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && f.y + f.height / 2 < row[0].y + row[0].height) row.push(f);
    else rows.push([f]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}
const framesOf = (xapi: ExcalidrawImperativeAPI) =>
  slideOrder(xapi.getSceneElements().filter((e) => e.type === "frame" || e.type === "magicframe") as any[]);

export function usePresent(xapi: ExcalidrawImperativeAPI | null) {
  const [on, setOn] = useState(false);
  const start = () => {
    if (!xapi) return;
    if (framesOf(xapi).length) setOn(true);
    else xapi.setToast({ message: "Slides are made from frames. Press F, draw a frame around each slide, then present.", duration: 6000 });
  };
  return [start, on && xapi && <Present xapi={xapi} onClose={() => setOn(false)} />] as const;
}

function Present({ xapi, onClose }: { xapi: ExcalidrawImperativeAPI; onClose: () => void }) {
  // The drawing as it was when presenting started, so slides don't jump while someone else edits
  const [scene] = useState(() => ({ frames: framesOf(xapi), elements: xapi.getSceneElements(), files: xapi.getFiles(), app: xapi.getAppState() }));
  const [at, setAt] = useState(0);
  const [images, setImages] = useState<Record<number, string>>({});
  const asked = useRef(new Set<number>());
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const last = scene.frames.length - 1;
  const go = (to: number) => setAt(Math.max(0, Math.min(last, to)));

  useEffect(() => {
    dialog.current!.showModal();
    stage.current!.focus();
    // Not available everywhere (iPhone): the slides then fill the window instead
    stage.current!.requestFullscreen?.().catch(() => {});
    let full = false; // Escape leaves full screen without a key press reaching us
    const onChange = () => { if (document.fullscreenElement) full = true; else if (full) dialog.current?.close(); };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  // This slide and the next one, so moving on is instant
  useEffect(() => {
    for (const i of [at, at + 1]) {
      const frame = scene.frames[i];
      if (!frame || asked.current.has(i)) continue;
      asked.current.add(i);
      const { viewBackgroundColor, theme } = scene.app;
      exportToSvg({
        elements: withDates(scene.elements) as any, files: scene.files, exportingFrame: frame as any, exportPadding: 0,
        appState: { exportBackground: true, viewBackgroundColor, exportWithDarkMode: theme === "dark" },
      }).then((svg: SVGSVGElement) => setImages((all) => ({ ...all, [i]: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML) })),
        () => asked.current.delete(i));
    }
  }, [at]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const pressing = e.target instanceof HTMLButtonElement && (e.key === " " || e.key === "Enter");
    const to = pressing ? undefined : {
      ArrowRight: at + 1, ArrowDown: at + 1, PageDown: at + 1, " ": at + 1, Enter: at + 1,
      ArrowLeft: at - 1, ArrowUp: at - 1, PageUp: at - 1, Backspace: at - 1, Home: 0, End: last,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  };

  return (
    <dialog ref={dialog} dir="ltr" className="present" aria-label="Presentation" onClose={onClose} onKeyDown={onKeyDown}>
      <div ref={stage} className="stage" tabIndex={-1}>
        {images[at] && <img src={images[at]} alt={scene.frames[at].name || `Slide ${at + 1}`} onClick={() => go(at + 1)} />}
        <div className="present-bar">
          <button onClick={() => go(at - 1)} disabled={at === 0}>Back</button>
          <span role="status">Slide {at + 1} of {last + 1}</span>
          <button onClick={() => go(at + 1)} disabled={at === last}>Next</button>
          <button onClick={() => dialog.current!.close()}>Exit</button>
        </div>
      </div>
    </dialog>
  );
}
