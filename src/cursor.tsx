import { useEffect, useState, useSyncExternalStore } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useViewport } from "./Comments";
import { Dialog } from "./Dialog";

// The site's cursors: Excalidraw's arrow for other people on a board, in the color you picked, and one in the same style for each thing you can do.
// Excalidraw has 37 colors, one per 10 degrees of hue. These are easy to tell apart.
const COLORS: [hue: number, name: string][] = [[0, "Red"], [30, "Orange"], [50, "Yellow"], [90, "Lime"], [140, "Green"], [180, "Turquoise"], [210, "Blue"], [250, "Violet"], [290, "Purple"], [330, "Pink"]];
export const colorOf = (hue: number) => `hsl(${hue}, 100%, 83%)`;

// Drawn around the point that clicks. [shape, width of its colored line, filled, creases drawn on top]
const DOUBLE = "M-8 0H8M-5-3-8 0l3 3M5-3 8 0 5 3";
const SHAPES: Record<string, [d: string, width: number, filled?: boolean, creases?: string]> = {
  arrow: ["M0 0v14l4-5 7-1z", 2, true],
  pointer: ["M0 1V11L-2.5 8.5a1.6 1.6 0 0 0-2.5 2L-1 16.5a4 4 0 0 0 3.4 2H6a4 4 0 0 0 4-4V8.5a1.5 1.5 0 0 0-3 0 1.5 1.5 0 0 0-3-1 1.5 1.5 0 0 0-3-.5V1a.5.5 0 0 0-1 0z", 2, true, "M4 8v3.5M7 8.5v3"],
  text: ["M-3-8Q0-8 0-5.5V5.5Q0 8-3 8M3-8Q0-8 0-5.5M0 5.5Q0 8 3 8", 2],
  crosshair: ["M0-10V-5M0 5V10M-10 0H-5M5 0H10", 2],
  move: ["M0-8V8M-3-5 0-8l3 3M-3 5 0 8l3-3" + DOUBLE, 2],
  grab: ["M-5 2V-4a1.5 1.5 0 0 1 3 0V-6.5a1.5 1.5 0 0 1 3 0V-5.5a1.5 1.5 0 0 1 3 0V-3a1.5 1.5 0 0 1 3 0V4a5 5 0 0 1-5 5H0a5 5 0 0 1-4-2L-8 2a1.5 1.5 0 0 1 2.5-1.5z", 2, true, "M-2-4V0M1-6V0M4-5V0"],
  grabbing: ["M-5 1V-1a1.5 1.5 0 0 1 3-1 1.5 1.5 0 0 1 3-.5 1.5 1.5 0 0 1 3 .5 1.5 1.5 0 0 1 3 1V4a5 5 0 0 1-5 5H0a5 5 0 0 1-5-5z", 2, true, "M-2-1V1.5M1-1.5V1.5M4-1V1.5"],
  "not-allowed": ["M0-7A7 7 0 1 0 0 7 7 7 0 1 0 0-7M-5-5 5 5", 2],
  "ew-resize": [DOUBLE, 2], "ns-resize": [DOUBLE, 2], "nwse-resize": [DOUBLE, 2], "nesw-resize": [DOUBLE, 2],
};
const TURNS: Record<string, number> = { "ns-resize": 90, "nwse-resize": 45, "nesw-resize": -45 };
// Kept at 32px or less: browsers drop a bigger cursor near the edge of the window. The dark outline shows on light drawings, the thin white one around it on dark ones.
function cursorUrl(name: string, hue: number) {
  const [d, width, filled, creases] = SHAPES[name];
  const line = (color: string, w: number, fill = filled ? color : "none") => `<path d="${d}" fill="${fill}" stroke="${color}" stroke-width="${w}"/>`;
  return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="${VIEW[name] ?? "-16 -16"} 32 32" stroke-linejoin="round" stroke-linecap="round"><g transform="rotate(${TURNS[name] ?? 0}) scale(.8)">`
    + line("#fff", width + 5) + line("#17324d", width + 3, name === "not-allowed" ? "#17324d" : undefined) + line(colorOf(hue), width) + (creases ? `<path d="${creases}" stroke="#17324d"/>` : "") + "</g></svg>");
}
const VIEW: Record<string, string> = { arrow: "-5 -5", pointer: "-12 -5" };

// Excalidraw picks someone's color from their id, so this makes an id that gets the color they chose
export function idForHue(person: string, hue: number) {
  for (let i = 0; i < 1000; i++) {
    const id = `${person} ${i}`;
    let hash = 0;
    for (let c = 0; c < id.length; c++) hash = (hash << 5) - hash + id.charCodeAt(c); // the same sum as Excalidraw's
    if (Math.abs(hash) % 37 === hue / 10) return id;
  }
  return person; // no such color, or none sent: Excalidraw picks one
}

/** What someone has on screen: the middle, the size and which drawing */
export type Seen = { x: number; y: number; w: number; h: number; level: string };

// The other people's cursors. Excalidraw's own are part of its canvas, which dark mode inverts, so nobody would see the color that was picked.
export type Person = { view?: Seen; pointer?: { x: number; y: number; level?: string }; button?: string; username?: string; hue: number };
export function OtherCursors({ xapi, level }: { xapi: ExcalidrawImperativeAPI; level: string }) {
  const view = useViewport(xapi);
  const [people, setPeople] = useState(() => xapi.getAppState().collaborators);
  useEffect(() => xapi.onChange((_, s) => setPeople(s.collaborators)), [xapi]);
  return (
    <div className="others" aria-hidden="true">
      {[...people as unknown as Map<string, Person>].map(([id, { pointer, button, username, hue }]) => {
        if (!pointer || (pointer.level ?? "") !== level) return null; // or they are inside another block
        const x = (pointer.x + view.x) * view.zoom, y = (pointer.y + view.y) * view.zoom;
        const left = Math.min(Math.max(x, 0), view.width - 11), top = Math.min(Math.max(y, 0), view.height - 14);
        const away = x !== left || y !== top; // outside the screen: a faint arrow at its edge
        return (
          <div key={id} className={(button === "down" ? "down" : "") + (away ? " away" : "")} style={{ translate: `${left}px ${top}px` }}>
            <img src={cursorUrl("arrow", hue)} alt="" />{username && !away && <span className="cursor-tag" style={{ background: colorOf(hue) }}>{username}</span>}
          </div>
        );
      })}
    </div>
  );
}

let hue = COLORS[Math.floor(Math.random() * COLORS.length)][0];
try { hue = Number(localStorage.cursorHue ??= hue); } catch { /* storage blocked: another color each visit */ }
const listeners = new Set<() => void>();
export const useHue = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => hue);
// app.css says which cursor goes where
const apply = () => {
  for (const name in SHAPES) {
    const [x, y] = (VIEW[name] ?? "-16 -16").split(" ").map((n) => -Number(n));
    document.documentElement.style.setProperty(`--cursor-${name}`, `url("${cursorUrl(name, hue)}") ${x} ${y}, ${name === "arrow" ? "default" : name}`);
  }
};
apply();
function setHue(next: number) {
  hue = next;
  apply();
  listeners.forEach((fn) => fn());
  try { localStorage.cursorHue = next; } catch { /* storage blocked: lasts until reload */ }
}

// onName is left out where there is no name to change
export function CursorDialog({ name = "", onName, onClose }: { name?: string; onName?: (name: string) => Promise<unknown>; onClose: () => void }) {
  const color = useHue(); // a new color applies right away, here and for the others on the board
  const [text, setText] = useState(name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Your cursor" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const next = text.trim();
        if (onName && !next) return setError("Enter a name");
        setBusy(true);
        try {
          if (onName && next !== name) await onName(next);
          onClose();
        } catch (x: any) { setError(x.message); setBusy(false); }
      }}>
        <div className="cursor-preview" aria-hidden="true">
          <div><img src={cursorUrl("arrow", color)} alt="" />{onName && text.trim() && <span className="cursor-tag" style={{ background: colorOf(color) }}>{text}</span>}</div>
          {["pointer", "text", "grab"].map((n) => <img key={n} src={cursorUrl(n, color)} alt="" />)}
        </div>
        <p className="hint">{onName ? "Others see your arrow and name when you draw together." : "Others see this color when you draw together on a shared board."}</p>
        {onName && <label>Your name<input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} required /></label>}
        <fieldset className="emojis">
          <legend>Color</legend>
          {COLORS.map(([h, label]) => <label key={h} title={label}><input type="radio" name="hue" aria-label={label} checked={h === color} onChange={() => setHue(h)} /><span className="swatch" style={{ background: colorOf(h) }} /></label>)}
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button className="primary" disabled={busy}>Done</button></footer>
      </form>
    </Dialog>
  );
}
