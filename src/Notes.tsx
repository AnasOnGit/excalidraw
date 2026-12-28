import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CaptureUpdateAction, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Icon } from "./Icon";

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
    const stop = [xapi.onChange(read), xapi.onPointerUp((tool, down) => {
      if (tool.type !== "custom" || tool.customType !== NOTE) return;
      const { x, y } = down.origin;
      setTimeout(() => add(xapi, x, y)); // the engine is still busy with this click
    })];
    return () => { removeEventListener("keydown", key); stop.forEach((f) => f()); host.remove(); };
  }, [xapi]);
  return place && createPortal(
    <button type="button" className="ToolIcon_type_button" aria-pressed={active} title="Sticky note — N" aria-label="Sticky note" onClick={() => pick(xapi)}><Icon name="note" /><span className="ToolIcon__keybinding">N</span></button>, place);
}

const pick = (xapi: ExcalidrawImperativeAPI) => { xapi.setActiveTool({ type: "custom", customType: NOTE }); xapi.setCursor("crosshair"); };

function add(xapi: ExcalidrawImperativeAPI, x: number, y: number) {
  const [note] = convertToExcalidrawElements([{ type: "rectangle", x: x - SIZE / 2, y: y - SIZE / 2, width: SIZE, height: SIZE, backgroundColor: "#ffec99", strokeColor: "transparent", fillStyle: "solid", strokeWidth: 1, roughness: 0, roundness: null }]);
  xapi.setActiveTool({ type: "selection" });
  xapi.updateScene({ elements: [...xapi.getSceneElementsIncludingDeleted(), note], appState: { selectedElementIds: { [note.id]: true }, selectedGroupIds: {}, editingGroupId: null }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  // Enter on a selected shape starts its label
  setTimeout(() => document.querySelector(".editor .excalidraw")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), 50);
}
