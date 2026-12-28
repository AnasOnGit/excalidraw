import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CaptureUpdateAction, convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useViewport } from "./Comments";
import { measure } from "./components";
import { Icon } from "./Icon";
import { draggedTo, enlarged, MIN, reattached } from "./note";

type El = any;
const NOTE = "note", SIZE = 250;

/** Sticky notes: press N or the toolbar button, then click. Like the engine's own, which are newer than the published one (0.18.1); drop this once a release has them.
    A note is a filled rectangle with a label, so everything that works on shapes works on it, in any Excalidraw. */
export function Notes({ xapi }: { xapi: ExcalidrawImperativeAPI }) {
  const [place, setPlace] = useState<Element | null>(null); // the engine can't take more tools, so the button is put next to its own
  const [active, setActive] = useState(false);
  useEffect(() => {
    const host = document.createElement("div");
    host.className = "note-tool";
    const read = () => {
      const tool = xapi.getAppState().activeTool, last = document.querySelector('.editor .App-toolbar [data-testid="toolbar-text"]')?.closest("label");
      if (last && host.previousSibling !== last) last.parentNode!.insertBefore(host, last.nextSibling); // the toolbar is another one on phones
      setActive(tool.type === "custom" && tool.customType === NOTE);
    };
    // Keeps the notes you resize or write in large enough. Undone together with that.
    let before = new Map<string, El>(), written = "", from = [0, 0], to = [0, 0];
    const track = (e: PointerEvent) => {
      const s = xapi.getAppState(), at = [(e.clientX - s.offsetLeft) / s.zoom.value - s.scrollX, (e.clientY - s.offsetTop) / s.zoom.value - s.scrollY];
      if (e.type === "pointerdown") from = at;
      to = at;
    };
    const fit = () => {
      const s = xapi.getAppState();
      if (s.editingTextElement) written = (s.editingTextElement as El).containerId ?? "";
      if (s.editingTextElement || s.newElement) return;
      const all = xapi.getSceneElementsIncludingDeleted() as readonly El[];
      const mine = all.filter((e) => !e.isDeleted && e.customData?.created && (s.selectedElementIds[e.id] || e.id === written)), changed = new Map<string, El>();
      if (!s.isResizing) before = new Map(mine.map((e) => [e.id, { x: e.x, y: e.y, width: e.width, height: e.height, angle: e.angle }]));
      for (const note of mine) {
        const label = all.find((e) => e.containerId === note.id && !e.isDeleted);
        const was = before.get(note.id) ?? note, next = enlarged(note, label, was, measure, s.isResizing ? draggedTo(was, from, to, 6 / s.zoom.value) : undefined);
        if (!next) continue;
        next.forEach((to, i) => { const e = i ? label : note; changed.set(e.id, newElementWith(e, to)); });
        for (const arrow of all) {
          if (arrow.isDeleted || (arrow.startBinding?.elementId !== note.id && arrow.endBinding?.elementId !== note.id)) continue;
          const e = changed.get(arrow.id) ?? arrow, to = reattached(e, note, changed.get(note.id));
          if (to) changed.set(e.id, newElementWith(e, to));
        }
      }
      written = "";
      if (changed.size) xapi.updateScene({ elements: all.map((e) => changed.get(e.id) ?? e), captureUpdate: CaptureUpdateAction.EVENTUALLY });
    };
    read();
    setPlace(host);
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement, s = xapi.getAppState();
      if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || at.closest("input, textarea, select, [contenteditable], dialog, .Modal")) return;
      if (s.viewModeEnabled || s.openDialog || s.editingTextElement || s.newElement) return;
      e.preventDefault();
      pick(xapi);
    };
    addEventListener("keydown", key);
    for (const type of ["pointerdown", "pointermove"] as const) addEventListener(type, track, true);
    const stop = [xapi.onChange(read), xapi.onChange(fit), xapi.onPointerUp((tool, down) => {
      if (tool.type !== "custom" || tool.customType !== NOTE) return;
      const { x, y } = down.origin;
      setTimeout(() => add(xapi, x, y)); // the engine is still busy with this click
    })];
    return () => { removeEventListener("keydown", key); for (const type of ["pointerdown", "pointermove"] as const) removeEventListener(type, track, true); stop.forEach((f) => f()); host.remove(); };
  }, [xapi]);
  return place && createPortal(
    <button type="button" className="ToolIcon_type_button" aria-pressed={active} title="Sticky note — N" aria-label="Sticky note" onClick={() => pick(xapi)}><Icon name="note" /><span className="ToolIcon__keybinding">N</span></button>, place);
}

const pick = (xapi: ExcalidrawImperativeAPI) => { xapi.setActiveTool({ type: "custom", customType: NOTE }); xapi.setCursor("crosshair"); };

function add(xapi: ExcalidrawImperativeAPI, x: number, y: number) {
  const [note] = convertToExcalidrawElements([{ type: "rectangle", x: x - SIZE / 2, y: y - SIZE / 2, width: SIZE, height: SIZE, backgroundColor: "#ffec99", strokeColor: "transparent", fillStyle: "solid", strokeWidth: 1, roughness: 0, roundness: null, customData: { created: Date.now() } }]);
  xapi.setActiveTool({ type: "selection" });
  xapi.updateScene({ elements: [...xapi.getSceneElementsIncludingDeleted(), note], appState: { selectedElementIds: { [note.id]: true }, selectedGroupIds: {}, editingGroupId: null }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  // Enter on a selected shape starts its label
  setTimeout(() => document.querySelector(".editor .excalidraw")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), 50);
}

// The day a note was made, in its bottom right corner like the engine's own notes have it. Kept in customData.created.
const EDGE = 16, SIZE_OF_DATE = 12, WIDTH = 72, INK = "#1e1e1e";
const dated = (e: El) => !e.isDeleted && Number.isFinite(e.customData?.created) && e.width >= MIN && e.height >= MIN;
const dateOf = (e: El) => {
  const made = new Date(e.customData.created);
  return made.toLocaleDateString([], { day: "numeric", month: "short", ...(made.getFullYear() !== new Date().getFullYear() && e.width >= WIDTH + 2 * EDGE && { year: "numeric" }) });
};
/** The middle of a w by h box in the bottom right corner, turned along with the note */
const corner = (e: El, w: number, h: number) => {
  const x = e.width / 2 - EDGE - w / 2, y = e.height / 2 - EDGE + 4 - h / 2, cos = Math.cos(e.angle), sin = Math.sin(e.angle);
  return [e.x + e.width / 2 + x * cos - y * sin, e.y + e.height / 2 + x * sin + y * cos];
};
// These lie over the drawing, so a date is left out when its note's text or something filled on top reaches it
const covered = (note: El, above: El[]) => {
  const [x, y] = corner(note, WIDTH, SIZE_OF_DATE);
  return above.some((e) => (e.type === "text" || e.type === "image" || (/rectangle|ellipse|diamond/.test(e.type) && e.backgroundColor !== "transparent"))
    && e.x < x + WIDTH / 2 && e.x + e.width > x - WIDTH / 2 && e.y < y + SIZE_OF_DATE / 2 && e.y + e.height > y - SIZE_OF_DATE / 2);
};

export function NoteDates({ xapi }: { xapi: ExcalidrawImperativeAPI }) {
  const view = useViewport(xapi);
  const [notes, setNotes] = useState<El[]>([]);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const read = () => {
      const all = xapi.getSceneElements() as El[];
      const next = all.flatMap((e, i) => (dated(e) && !covered(e, all.slice(i + 1)) ? [{ id: e.id, x: e.x, y: e.y, width: e.width, height: e.height, angle: e.angle, opacity: e.opacity, date: dateOf(e) }] : []));
      setNotes((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      setDark(xapi.getAppState().theme === "dark");
    };
    read();
    return xapi.onChange(read);
  }, [xapi]);
  return (
    <div className="note-dates" dir="ltr">
      {view.zoom * SIZE_OF_DATE > 4 && notes.map((n) => (
        <div key={n.id} style={{ width: n.width, height: n.height, opacity: n.opacity / 100, color: INK, filter: dark ? "invert(93%) hue-rotate(180deg)" : undefined,
          transform: `translate(${(n.x + view.x) * view.zoom}px, ${(n.y + view.y) * view.zoom}px) scale(${view.zoom}) translate(${n.width / 2}px, ${n.height / 2}px) rotate(${n.angle}rad) translate(${-n.width / 2}px, ${-n.height / 2}px)` }}>
          <time style={{ right: EDGE, bottom: EDGE - 4, fontSize: SIZE_OF_DATE }}>{n.date}</time>
        </div>
      ))}
    </div>
  );
}

/** For pictures: the dates as texts, each right above its note */
export const withDates = (elements: readonly El[]): El[] => elements.flatMap((e) => {
  if (!dated(e)) return [e];
  const [text] = convertToExcalidrawElements([{ type: "text", x: 0, y: 0, text: dateOf(e), fontSize: SIZE_OF_DATE, fontFamily: 2 as any, strokeColor: INK, opacity: e.opacity }]);
  const [x, y] = corner(e, text.width, SIZE_OF_DATE);
  return [e, { ...text, x: x - text.width / 2, y: y - text.height / 2, angle: e.angle, frameId: e.frameId }];
});
