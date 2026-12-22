import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { api } from "./api";
import { Icon } from "./Icon";
import type { Levels } from "./levels";

type Comment = { id: string; parent: string | null; level: string; author: string; x: number; y: number; text: string; created: number; resolved: number; canDelete: boolean };
type Props = {
  xapi: ExcalidrawImperativeAPI;
  levels: Levels;
  url: string; // where this board's comments live
  revision: number; // goes up whenever they may have changed
  username: string;
  canComment: boolean;
  panel: boolean;
  onPanel: (open: boolean) => void;
};
const CARD = { width: 300, height: 400 };
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>;
const when = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Pins over the drawing, the open thread, and the list of all threads
// Which part of the drawing is on screen, for things placed on top of it
export function useViewport(xapi: ExcalidrawImperativeAPI) {
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1, width: 0, height: 0 });
  useEffect(() => {
    const read = () => {
      const s = xapi.getAppState();
      const next = { x: s.scrollX, y: s.scrollY, zoom: s.zoom.value, width: s.width, height: s.height };
      setView((v) => (Object.keys(next).every((k) => (next as any)[k] === (v as any)[k]) ? v : next));
    };
    read();
    const stop = [xapi.onChange(read), xapi.onScrollChange(() => queueMicrotask(read))];
    return () => stop.forEach((f) => f());
  }, [xapi]);
  return view;
}

export function Comments({ xapi, levels, url, revision, username, canComment, panel, onPanel }: Props) {
  const [all, setAll] = useState<Comment[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(""); // id of the open thread
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null); // where a new thread will go
  const [showResolved, setShowResolved] = useState(false);
  const view = useViewport(xapi);

  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null); // a thread being dragged, until the server has its new place
  const grab = useRef<{ active: boolean; moved: boolean; px: number; py: number; x: number; y: number } | null>(null);

  useEffect(() => { if (revision) api(url).then(setAll, (e) => setError(e.message)); }, [revision]);
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setPlacing(false); } };
    addEventListener("keydown", onKey, { capture: true });
    return () => removeEventListener("keydown", onKey, { capture: true });
  }, [placing]);

  // Every change answers with the new list. Throws so forms can keep what was typed.
  const send = async (path: string, body: unknown, method: string) => { setAll(await api(url + path, body, method)); setError(""); };
  const act = (path: string, body: unknown, method: string) => { send(path, body, method).catch((e) => setError(e.message)); };

  const threads = all.filter((c) => !c.parent && (showResolved || !c.resolved));
  const thread = all.find((c) => c.id === open);
  const at = (c: Comment) => (moving?.id === c.id ? moving : c);
  const place = (id: string, p: { x: number; y: number }) => {
    send("/" + id, { x: p.x, y: p.y }, "PATCH").catch((e) => xapi.setToast({ message: `Comment not moved: ${e.message}` })).finally(() => setMoving(null));
  };
  // Drag a thread by its pin or by the top of its card
  const draggable = (c: Comment) => canComment ? {
    onPointerDown: (e: React.PointerEvent) => {
      const button = (e.target as Element).closest("button");
      if (e.button || (button && button !== e.currentTarget)) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      grab.current = { active: true, moved: false, px: e.clientX, py: e.clientY, x: at(c).x, y: at(c).y };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const g = grab.current;
      if (!g?.active) return;
      const dx = e.clientX - g.px, dy = e.clientY - g.py;
      if (!g.moved && Math.hypot(dx, dy) < 4) return; // still a click
      g.moved = true;
      setMoving({ id: c.id, x: g.x + dx / view.zoom, y: g.y + dy / view.zoom });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const g = grab.current;
      if (!g?.active) return;
      grab.current = g.moved && e.currentTarget.matches(".pin") ? { ...g, active: false } : null; // the pin's click still has to see it moved
      if (g.moved) place(c.id, { x: g.x + (e.clientX - g.px) / view.zoom, y: g.y + (e.clientY - g.py) / view.zoom });
    },
    onPointerCancel: () => { grab.current = null; setMoving(null); },
  } : {};
  const arrowKeys = (c: Comment) => canComment ? {
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = ARROWS[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation(); // or the editor moves the selected shapes too
      setMoving({ id: c.id, x: at(c).x + (step[0] * 10) / view.zoom, y: at(c).y + (step[1] * 10) / view.zoom });
    },
    onKeyUp: (e: React.KeyboardEvent) => { if (ARROWS[e.key] && moving?.id === c.id) place(c.id, moving); },
  } : {};

  const toScreen = (p: { x: number; y: number }) => ({ left: (p.x + view.x) * view.zoom, top: (p.y + view.y) * view.zoom });
  // Next to its pin, clear of the toolbars, and moved up by just enough to stay inside the window
  const beside = (p: { x: number; y: number }) => {
    const { left, top } = toScreen(p);
    const fits = left + 40 + CARD.width < view.width;
    const above = view.width > 1000 ? 64 : 148, bottom = view.height - (view.width < 760 ? 76 : 8);
    const y = Math.max(above, top - 32);
    return {
      left: Math.max(8, Math.min(view.width - CARD.width - 8, fits ? left + 40 : left - CARD.width - 8)),
      top: y,
      translate: `0 min(0px, ${bottom - y}px - 100%)`,
      maxHeight: Math.min(CARD.height, bottom - above),
    };
  };
  const show = (c: Comment) => {
    if (c.level !== levels.level) {
      if (c.level && !levels.has(c.level)) return xapi.setToast({ message: "The block this comment was in has been deleted." });
      levels.go(c.level, { x: c.x, y: c.y, zoom: 1 });
    }
    else xapi.updateScene({ appState: { scrollX: view.width / 2 / view.zoom - c.x, scrollY: view.height / 2 / view.zoom - c.y } });
    setOpen(c.id);
    setDraft(null);
    if (view.width < 760) onPanel(false); // no room for both
  };

  return (
    <div className="comments" dir="ltr">
      <div className={"pins" + (placing ? " placing" : "")} onClick={(e) => {
        if (!placing) return;
        const r = e.currentTarget.getBoundingClientRect();
        setDraft({ x: (e.clientX - r.left) / view.zoom - view.x, y: (e.clientY - r.top) / view.zoom - view.y });
        setPlacing(false);
      }}>
        {threads.filter((c) => c.level === levels.level).map((c) => (
          <button key={c.id} className={"pin" + (c.resolved ? " done" : "") + (moving?.id === c.id ? " moving" : "")} style={toScreen(at(c))} {...draggable(c)} {...arrowKeys(c)}
            title={canComment ? "Drag to move" : undefined} aria-description={canComment ? "Press the arrow keys to move it" : undefined} aria-label={`Comment by ${c.author}: ${c.text.slice(0, 60)}`}
            aria-expanded={open === c.id} onClick={(e) => { e.stopPropagation(); if (grab.current?.moved) { grab.current = null; return; } setPlacing(false); setDraft(null); setOpen(open === c.id ? "" : c.id); }}>
            {[...c.author][0]?.toUpperCase()}
          </button>
        ))}
        {draft && <span className="pin" style={toScreen(draft)} aria-hidden="true">+</span>}
      </div>
      {placing && <p className="banner place-hint" role="status">Click where the comment should go. Escape cancels.</p>}

      {draft && (
        <section className="card" style={beside(draft)} aria-label="New comment">
          <header><h3>New comment</h3><button className="icon" title="Cancel" aria-label="Cancel" onClick={() => setDraft(null)}><Icon name="close" /></button></header>
          <Write label="Write a comment" action="Add comment" onCancel={() => setDraft(null)}
            onSend={async (text) => { await send("", { ...draft, level: levels.level, text, name: username }, "POST"); setDraft(null); }} />
        </section>
      )}

      {thread && !draft && thread.level === levels.level && (
        <section className="card" style={beside(at(thread))} aria-label={`Comments started by ${thread.author}`}
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(""); }}>
          <header className={canComment ? "handle" : undefined} {...draggable(thread)}>
            <h3>{thread.resolved ? "Resolved" : "Comment"}</h3>
            {canComment && <button className="icon" title={thread.resolved ? "Reopen" : "Resolve"} aria-label={thread.resolved ? "Reopen" : "Resolve"}
              onClick={() => { act("/" + thread.id, { resolved: !thread.resolved }, "PATCH"); if (!thread.resolved) setOpen(""); }}><Icon name={thread.resolved ? "reopen" : "resolve"} /></button>}
            <button className="icon" title="Close" aria-label="Close" onClick={() => setOpen("")}><Icon name="close" /></button>
          </header>
          <ul>
            {[thread, ...all.filter((c) => c.parent === thread.id)].map((c) => (
              <li key={c.id}>
                <Avatar name={c.author} />
                <p className="who"><strong>{c.author}</strong><time>{when(c.created)}</time></p>
                <p className="text" dir="auto">{c.text}</p>
                {canComment && c.canDelete && (
                  <button className="icon remove" title="Delete" aria-label={c.parent ? "Delete reply" : "Delete comment"} onClick={() => {
                    if (c.parent || confirm("Delete this comment and its replies?")) act("/" + c.id, undefined, "DELETE");
                  }}><Icon name="trash" /></button>
                )}
              </li>
            ))}
          </ul>
          {error && <p className="error" role="alert">{error}</p>}
          {canComment && <Write key={thread.id} label="Reply" action="Reply" onSend={(text) => send("", { parent: thread.id, text, name: username }, "POST")} />}
        </section>
      )}

      {panel && (
        <aside className="panel-list" aria-label="Comments">
          <header>
            <h2>Comments</h2>
            {canComment && <button className="icon" title="Add comment" aria-label="Add comment" aria-pressed={placing}
              onClick={() => { setPlacing(!placing); setOpen(""); setDraft(null); if (view.width < 760) onPanel(false); }}><Icon name="addComment" /></button>}
            <button className="icon" title="Close" aria-label="Close" onClick={() => onPanel(false)}><Icon name="close" /></button>
          </header>
          {error && <p className="error" role="alert">{error}</p>}
          {!threads.length && <div className="none">
            <p className="hint">No open comments.{canComment && " Add one to point at something in the drawing."}</p>
            {canComment && <button onClick={() => { setPlacing(true); if (view.width < 760) onPanel(false); }}><Icon name="addComment" />Add comment</button>}
          </div>}
          <ul>
            {threads.map((c) => {
              const replies = all.filter((r) => r.parent === c.id).length;
              return (
                <li key={c.id}>
                  <button aria-current={open === c.id || undefined} onClick={() => show(c)}>
                    <Avatar name={c.author} />
                    <span className="who"><strong>{c.author}</strong><time>{when(c.created)}</time></span>
                    <span className="text" dir="auto">{c.text}</span>
                    {(replies > 0 || !!c.resolved) && <span className="hint">{[replies > 0 && (replies === 1 ? "1 reply" : `${replies} replies`), !!c.resolved && "Resolved"].filter(Boolean).join(", ")}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {all.some((c) => c.resolved) && (
            <label className="check"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />Show resolved</label>
          )}
        </aside>
      )}
    </div>
  );
}

function Write({ label, action, onSend, onCancel }: { label: string; action: string; onSend: (text: string) => Promise<void>; onCancel?: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current!.focus({ preventScroll: true }); }, []);
  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try { await onSend(text); setText(""); setError(""); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="compose">
      <textarea ref={box} aria-label={label} placeholder={label} dir="auto" rows={1} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
          else if (e.key === "Escape" && onCancel) onCancel();
        }} />
        <button className="icon send" title={action} aria-label={action} disabled={busy || !text.trim()}><Icon name="send" /></button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
