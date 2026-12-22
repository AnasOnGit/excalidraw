import { useEffect, useRef, useState, type RefObject } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useViewport } from "./Comments";
import { Dialog } from "./Dialog";

// Your cursor looks the same to you as to the others on a board: Excalidraw's arrow and name tag, in the color you picked.
// Excalidraw has 37 colors, one per 10 degrees of hue. These are easy to tell apart.
const COLORS: [hue: number, name: string][] = [[0, "Red"], [30, "Orange"], [50, "Yellow"], [90, "Lime"], [140, "Green"], [180, "Turquoise"], [210, "Blue"], [250, "Violet"], [290, "Purple"], [330, "Pink"]];
const colorOf = (hue: number) => `hsl(${hue}, 100%, 83%)`;
const arrowUrl = (hue: number) => `data:image/svg+xml,${encodeURIComponent(arrow(hue))}`;
const arrow = (hue: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="24" viewBox="-4 -4 20 24" stroke-linejoin="round"><path d="M0 0v14l4-5 7-1z" fill="#fff" stroke="#fff" stroke-width="6"/><path d="M0 0v14l4-5 7-1z" fill="${colorOf(hue)}" stroke="${colorOf(hue)}" stroke-width="2"/></svg>`;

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

// The other people's cursors. Excalidraw's own are part of its canvas, which dark mode inverts, so nobody would see the color that was picked.
export type Person = { pointer?: { x: number; y: number }; button?: string; username?: string; hue: number };
export function OtherCursors({ xapi }: { xapi: ExcalidrawImperativeAPI }) {
  const view = useViewport(xapi);
  const [people, setPeople] = useState(() => xapi.getAppState().collaborators);
  useEffect(() => xapi.onChange((_, s) => setPeople(s.collaborators)), [xapi]);
  return (
    <div className="others" aria-hidden="true">
      {[...people as unknown as Map<string, Person>].map(([id, { pointer, button, username, hue }]) => {
        if (!pointer) return null;
        const x = (pointer.x + view.x) * view.zoom, y = (pointer.y + view.y) * view.zoom;
        const left = Math.min(Math.max(x, 0), view.width - 11), top = Math.min(Math.max(y, 0), view.height - 14);
        const away = x !== left || y !== top; // outside the screen: a faint arrow at its edge
        return (
          <div key={id} className={(button === "down" ? "down" : "") + (away ? " away" : "")} style={{ translate: `${left}px ${top}px` }}>
            <img src={arrowUrl(hue)} alt="" />{username && !away && <span className="cursor-tag" style={{ background: colorOf(hue) }}>{username}</span>}
          </div>
        );
      })}
    </div>
  );
}

type Look = { hue: number; tag: boolean };
const read = (): Look => {
  try {
    localStorage.cursorHue ??= COLORS[Math.floor(Math.random() * COLORS.length)][0]; // kept, so others see the same color every time
    return { hue: Number(localStorage.cursorHue), tag: localStorage.cursorTag !== "off" };
  } catch { return { hue: 210, tag: true }; } // storage blocked
};

// onName is left out where there is no name to change, off where others can't see this person's cursor
export function useCursor(wrapper: RefObject<HTMLDivElement | null>, { name = "", onName, off = false }: { name?: string; onName?: (name: string) => Promise<unknown>; off?: boolean }) {
  const [look, setLook] = useState(read);
  const [open, setOpen] = useState(false);
  const tag = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (off) return;
    const el = wrapper.current;
    el?.style.setProperty("--cursor", `url("${arrowUrl(look.hue)}") 4 4, auto`);
    return () => { el?.style.removeProperty("--cursor"); };
  }, [look.hue, off]);

  // The arrow is the browser's own cursor, so it never lags. Only the name follows along.
  useEffect(() => {
    const el = wrapper.current;
    if (!el || off || !look.tag || !name) return;
    const move = (e: PointerEvent) => {
      const at = tag.current;
      if (!at) return;
      at.hidden = e.pointerType !== "mouse" || !(e.target as Element).matches?.("canvas.interactive");
      const box = el.getBoundingClientRect();
      at.style.translate = `${e.clientX - box.left}px ${e.clientY - box.top}px`;
    };
    const hide = () => { if (tag.current) tag.current.hidden = true; };
    el.addEventListener("pointermove", move, true);
    el.addEventListener("pointerleave", hide);
    return () => { hide(); el.removeEventListener("pointermove", move, true); el.removeEventListener("pointerleave", hide); };
  }, [look.tag, name, off]);

  const save = (next: Look) => {
    setLook(next);
    try { localStorage.cursorHue = next.hue; localStorage.cursorTag = next.tag ? "on" : "off"; } catch { /* storage blocked: lasts until reload */ }
  };
  const node = (
    <>
      {!off && name && <span ref={tag} className="cursor-tag" style={{ background: colorOf(look.hue) }} aria-hidden="true" hidden>{name}</span>}
      {open && <CursorDialog look={look} name={name} onName={onName} onSave={save} onClose={() => setOpen(false)} />}
    </>
  );
  return [look.hue, () => setOpen(true), node] as const;
}

function CursorDialog({ look, name, onName, onSave, onClose }: { look: Look; name: string; onName?: (name: string) => Promise<unknown>; onSave: (look: Look) => void; onClose: () => void }) {
  const [hue, setHue] = useState(look.hue);
  const [text, setText] = useState(name);
  const [tag, setTag] = useState(look.tag);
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
          onSave({ hue, tag });
          onClose();
        } catch (x: any) { setError(x.message); setBusy(false); }
      }}>
        <div className="cursor-preview" aria-hidden="true">
          <div><img src={arrowUrl(hue)} alt="" />{text.trim() && <span className="cursor-tag" style={{ background: colorOf(hue) }}>{text}</span>}</div>
        </div>
        <p className="hint">{onName ? "This is how others see you when you draw together." : "Others see this color when you draw together on a shared board."}</p>
        {onName && <label>Your name<input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} required /></label>}
        <fieldset className="emojis">
          <legend>Color</legend>
          {COLORS.map(([h, label]) => <label key={h} title={label}><input type="radio" name="hue" aria-label={label} checked={h === hue} onChange={() => setHue(h)} /><span className="swatch" style={{ background: colorOf(h) }} /></label>)}
        </fieldset>
        {onName && <label className="check"><input type="checkbox" checked={tag} onChange={(e) => setTag(e.target.checked)} />Show my name next to my own cursor</label>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button className="primary" disabled={busy}>Save</button></footer>
      </form>
    </Dialog>
  );
}
