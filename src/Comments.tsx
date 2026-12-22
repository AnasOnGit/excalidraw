import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { api } from "./api";

type Comment = { id: string; parent: string | null; author: string; x: number; y: number; text: string; created: number; resolved: number; canDelete: boolean };
type Props = {
  xapi: ExcalidrawImperativeAPI;
  url: string; // where this board's comments live
  revision: number; // goes up whenever they may have changed
  username: string;
  canComment: boolean;
  panel: boolean;
  onPanel: (open: boolean) => void;
};
const CARD = { width: 300, height: 400 };
const when = (t: number) => new Date(t).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// Pins over the drawing, the open thread, and the list of all threads
export function Comments({ xapi, url, revision, username, canComment, panel, onPanel }: Props) {
  const [all, setAll] = useState<Comment[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(""); // id of the open thread
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null); // where a new thread will go
  const [showResolved, setShowResolved] = useState(false);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1, width: 0, height: 0 });

  useEffect(() => { if (revision) api(url).then(setAll, (e) => setError(e.message)); }, [revision]);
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
  const toScreen = (p: { x: number; y: number }) => ({ left: (p.x + view.x) * view.zoom, top: (p.y + view.y) * view.zoom });
  const beside = (p: { x: number; y: number }) => {
    const { left, top } = toScreen(p);
    const fits = left + 24 + CARD.width < view.width;
    return {
      left: Math.max(8, Math.min(view.width - CARD.width - 8, fits ? left + 24 : left - CARD.width - 24)),
      top: Math.max(view.width > 1100 ? 64 : 148, Math.min(view.height - CARD.height - 8, top - 24)), // clear of the toolbars
    };
  };
  const show = (c: Comment) => {
    setOpen(c.id);
    setDraft(null);
    xapi.updateScene({ appState: { scrollX: view.width / 2 / view.zoom - c.x, scrollY: view.height / 2 / view.zoom - c.y } });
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
        {threads.map((c) => (
          <button key={c.id} className={"pin" + (c.resolved ? " done" : "")} style={toScreen(c)} aria-label={`Comment by ${c.author}: ${c.text.slice(0, 60)}`}
            aria-expanded={open === c.id} onClick={(e) => { e.stopPropagation(); setPlacing(false); setDraft(null); setOpen(open === c.id ? "" : c.id); }}>
            {[...c.author][0]?.toUpperCase()}
          </button>
        ))}
        {draft && <span className="pin" style={toScreen(draft)} aria-hidden="true">+</span>}
      </div>
      {placing && <p className="banner place-hint" role="status">Click where the comment should go. Escape cancels.</p>}

      {draft && (
        <section className="card" style={beside(draft)} aria-label="New comment">
          <Write label="Comment" action="Add comment" onCancel={() => setDraft(null)}
            onSend={async (text) => { await send("", { ...draft, text, name: username }, "POST"); setDraft(null); }} />
        </section>
      )}

      {thread && !draft && (
        <section className="card" style={beside(thread)} aria-label={`Comments started by ${thread.author}`}
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(""); }}>
          <header>
            {canComment && <button className="link" onClick={() => { act("/" + thread.id, { resolved: !thread.resolved }, "PATCH"); if (!thread.resolved) setOpen(""); }}>{thread.resolved ? "Reopen" : "Resolve"}</button>}
            <button className="link" onClick={() => setOpen("")}>Close</button>
          </header>
          <ul>
            {[thread, ...all.filter((c) => c.parent === thread.id)].map((c) => (
              <li key={c.id}>
                <p className="hint"><strong>{c.author}</strong> {when(c.created)}</p>
                <p className="text" dir="auto">{c.text}</p>
                {canComment && c.canDelete && (
                  <button className="link danger" onClick={() => {
                    if (c.parent || confirm("Delete this comment and its replies?")) act("/" + c.id, undefined, "DELETE");
                  }}>Delete</button>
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
          <header><h2>Comments</h2><button className="link" onClick={() => onPanel(false)}>Close</button></header>
          {canComment && <button className="primary" onClick={() => { setPlacing(true); setOpen(""); setDraft(null); if (view.width < 760) onPanel(false); }}>Add comment</button>}
          {error && <p className="error" role="alert">{error}</p>}
          {!threads.length && <p className="hint">{canComment ? "No open comments. Add one to point at something in the drawing." : "No open comments."}</p>}
          <ul>
            {threads.map((c) => {
              const replies = all.filter((r) => r.parent === c.id).length;
              return (
                <li key={c.id}>
                  <button onClick={() => show(c)}>
                    <span className="hint"><strong>{c.author}</strong> {when(c.created)}{!!c.resolved && ", resolved"}</span>
                    <span className="text" dir="auto">{c.text}</span>
                    {replies > 0 && <span className="hint">{replies === 1 ? "1 reply" : `${replies} replies`}</span>}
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
      <textarea ref={box} aria-label={label} placeholder={label} dir="auto" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
          else if (e.key === "Escape" && onCancel) onCancel();
        }} />
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
        <button className="primary" disabled={busy || !text.trim()}>{action}</button>
      </footer>
    </form>
  );
}
