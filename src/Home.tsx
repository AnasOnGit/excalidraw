import { useEffect, useRef, useState } from "react";
import { exportToSvg } from "@excalidraw/excalidraw";
import { api, setPendingFile, type Me } from "./api";
import { Dialog } from "./Dialog";
import { localAsFile, readLocal, removeLocal } from "./local";

type BoardItem = { id: string; name: string; created: number };
type Open = { kind: "new" } | { kind: "account" } | { kind: "removeLocal" } | { kind: "rename" | "delete"; board: BoardItem } | null;

export function Home({ me, onMe }: { me: Me; onMe: (me: Me) => void }) {
  const [boards, setBoards] = useState<BoardItem[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const [hasLocal, setHasLocal] = useState(() => readLocal().length > 0);
  const [dropping, setDropping] = useState(false);
  const load = () => api("/api/boards").then(setBoards, (e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const create = async (name: string, file?: File) => {
    const b = await api("/api/boards", { name });
    setPendingFile(file ?? null);
    location.hash = "board=" + b.id;
  };
  const openFile = (file?: File) => {
    if (!file) return;
    if (!/\.(excalidraw|json)$/i.test(file.name)) return setError("Choose a file ending in .excalidraw");
    create(file.name.replace(/\.(excalidraw|json)$/i, ""), file).catch((e) => setError(e.message));
  };

  const shown = boards?.filter((b) => b.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className={"wall" + (dropping ? " dropping" : "")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => { e.preventDefault(); setDropping(false); openFile(e.dataTransfer.files[0]); }}>
      <header className="topbar">
        <h1>Boards</h1>
        {!!boards?.length && (
          <input type="search" placeholder="Search boards" aria-label="Search boards" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <button className="account" onClick={() => setOpen({ kind: "account" })} aria-label={`Account: ${me.name}`}>
          <span className="avatar" aria-hidden="true">{[...me.name][0]?.toUpperCase()}</span>
          <span className="account-name">{me.name}</span>
        </button>
      </header>

      <main>
        <div className="actions">
          <button className="primary" onClick={() => setOpen({ kind: "new" })}>New board</button>
          <label className="button">
            Open file
            <input type="file" className="sr-only" accept=".excalidraw,.json,application/json" onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <span className="hint">You can also drop an .excalidraw file anywhere on this page.</span>
        </div>
        {error && <p className="error" role="alert">{error}</p>}

        {hasLocal && (
          <section className="local-note" aria-label="Drawing in this browser">
            <p>You have a drawing saved only in this browser.</p>
            <button onClick={() => localAsFile().then((f) => create("My drawing", f)).catch((e) => setError(e.message))}>Copy to my boards</button>
            <a className="button" href="#local">Open</a>
            <button className="link danger" onClick={() => setOpen({ kind: "removeLocal" })}>Remove</button>
          </section>
        )}

        {boards && !boards.length && (
          <div className="empty">
            <Scribble />
            <p>Your boards will hang here. Start one and share its link to draw with other people.</p>
          </div>
        )}
        {!!boards?.length && !shown?.length && <p className="hint">No boards match “{query}”.</p>}

        <ul className="sheets">
          {shown?.map((b) => (
            <li key={b.id}>
              <a href={"#board=" + b.id}>
                <Preview id={b.id} />
                <span className="sheet-name">{b.name}</span>
              </a>
              <div className="sheet-meta">
                <span>{new Date(b.created).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}</span>
                <button className="link" onClick={() => setOpen({ kind: "rename", board: b })} aria-label={`Rename ${b.name}`}>Rename</button>
                <button className="link danger" onClick={() => setOpen({ kind: "delete", board: b })} aria-label={`Delete ${b.name}`}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </main>

      {open?.kind === "new" && (
        <NameDialog title="New board" label="Board name" initial="Untitled" action="Create board" max={100} onClose={() => setOpen(null)} onSave={create} />
      )}
      {open?.kind === "rename" && (
        <NameDialog title="Rename board" label="Board name" initial={open.board.name} action="Rename board" max={100} onClose={() => setOpen(null)}
          onSave={async (name) => { await api(`/api/boards/${open.board.id}`, { name }, "PATCH"); setOpen(null); load(); }} />
      )}
      {open?.kind === "delete" && (
        <DeleteDialog board={open.board} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />
      )}
      {open?.kind === "removeLocal" && (
        <Dialog title="Remove drawing" onClose={() => setOpen(null)}>
          <p>This removes the drawing from this browser. Copies in your boards stay. You can't undo this.</p>
          <footer>
            <button onClick={() => setOpen(null)}>Keep drawing</button>
            <button className="destructive" onClick={() => removeLocal().then(() => { setHasLocal(false); setOpen(null); }, (e) => setError(e.message))}>Remove drawing</button>
          </footer>
        </Dialog>
      )}
      {open?.kind === "account" && (
        <NameDialog title="Account" label="Your name" initial={me.name} action="Save name" max={40} onClose={() => setOpen(null)}
          note={`Shown on your cursor when you draw with others. You sign in as ${me.email}.`}
          onSave={async (name) => {
            const saved: Me = await api("/api/me", { name }, "PATCH");
            if (!saved.name) throw new Error("Your name wasn't saved. Try again in a minute."); // older server, mid-update
            onMe(saved);
            setOpen(null);
          }}>
          <button type="button" onClick={() => api("/api/logout", {}).then(() => location.reload())}>Sign out</button>
        </NameDialog>
      )}
    </div>
  );
}

function NameDialog({ title, label, initial, action, note, max, onSave, onClose, children }: {
  title: string; label: string; initial: string; action: string; note?: string; max: number;
  onSave: (name: string) => Promise<void>; onClose: () => void; children?: React.ReactNode;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name")).trim();
        if (!name) return setError("Enter a name");
        setBusy(true);
        try { await onSave(name); } catch (x: any) { setError(x.message); setBusy(false); }
      }}>
        <label>{label}<input name="name" defaultValue={initial} maxLength={max} required onFocus={(e) => e.target.select()} /></label>
        {note && <p className="hint">{note}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <footer>{children}<button className="primary" disabled={busy}>{action}</button></footer>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ board, onClose, onDone }: { board: BoardItem; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState("");
  return (
    <Dialog title="Delete board" onClose={onClose}>
      <p>“{board.name}” and its share links will be gone for everyone. You can't undo this.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        <button onClick={onClose}>Keep board</button>
        <button className="destructive" onClick={() => api(`/api/boards/${board.id}`, undefined, "DELETE").then(() => { localStorage.removeItem("draft:" + board.id); onDone(); }, (e) => setError(e.message))}>Delete board</button>
      </footer>
    </Dialog>
  );
}

// Draws the board's actual contents, once it scrolls into view. Shown as an <img> so nothing inside it can run or be clicked.
function Preview({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    const seen = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      try {
        const elements = await api(`/api/boards/${id}/scene`);
        if (!elements.length) return;
        const svg = await exportToSvg({ elements, files: null, exportPadding: 24, appState: { exportBackground: false } });
        setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML));
      } catch { /* a blank sheet is fine */ }
    }, { rootMargin: "200px" });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [id]);
  return <span ref={ref} className="sheet">{src && <img src={src} alt="" />}</span>;
}

// Two people drawing on one board
export function Scribble() {
  return (
    <svg className="scribble" viewBox="0 0 420 300" role="img" aria-label="Two people sketching on the same board">
      <g className="strokes">
        <path pathLength="1" d="M42 62c48-5 108-3 141 0 3 30 2 62-1 92-46 4-96 3-139-1-4-30-3-62 0-92" />
        <path pathLength="1" d="M186 108c28-10 50-8 78 4m-14-14c6 5 10 9 15 14-7 3-13 6-20 11" />
        <path pathLength="1" d="M330 66c34-2 58 19 57 49-1 29-26 47-57 46-32-1-56-20-55-48 1-27 24-46 57-47" />
        <path pathLength="1" d="M112 158c-3 24 4 44 26 58m-18-3c7 2 12 3 19 4-1-7-2-13-5-20" />
        <path pathLength="1" d="M146 196c42-4 92-3 132 1 2 20 1 42-1 60-44 4-90 3-131-1-2-20-2-40 0-60" />
        <path pathLength="1" d="M66 96c26-3 60-2 90 0M66 120c20-2 40-2 62 0" />
      </g>
      <g className="cursor one"><path d="M176 164l5 21 6-8 10-2z" /><text x="200" y="190">Anas</text></g>
      <g className="cursor two"><path d="M352 168l5 21 6-8 10-2z" /><text x="376" y="194">Nas</text></g>
    </svg>
  );
}
