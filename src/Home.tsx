import { useEffect, useRef, useState } from "react";
import { exportToSvg } from "@excalidraw/excalidraw";
import { api, setPendingFile, type Me } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { ShareDialog } from "./Share";
import { remember, sendDrafts, useOnline } from "./offline";
import { useTheme } from "./theme";
import { localAsFile, readLocal, removeLocal } from "./local";

const LOCAL_NAME = "My drawing"; // the one made without an account
export type BoardItem = { id: string; name: string; created: number; folder: string };
type Open = { kind: "new" } | { kind: "account" } | { kind: "removeLocal" } | { kind: "delete" | "move" | "share"; board: BoardItem } | { kind: "newFolder" } | { kind: "renameFolder"; folder: string } | null;

const BOARD_DRAG = "application/x-board"; // a board card being dragged
export const countBoards = (n: number) => (n === 1 ? "1 board" : `${n} boards`);
const folderHref = (name: string) => (name ? "#folder=" + encodeURIComponent(name) : "#");

export function Home({ me, onMe, folder: wanted }: { me: Me; onMe: (me: Me) => void; folder: string }) {
  const [boards, setBoards] = useState<BoardItem[] | null>(null);
  const [names, setFolders] = useState<string[] | null>(null);
  const [over, setOver] = useState<string | null>(null); // folder a board is being dragged over
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const [hasLocal, setHasLocal] = useState(() => readLocal().length > 0);
  const [theme, setTheme] = useTheme();
  const [editing, setEditing] = useState(""); // id of the board being renamed
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const online = useOnline();
  const load = () => Promise.all([api("/api/boards"), api("/api/folders")]).then(([b, f]) => { setBoards(b); setFolders(f); for (const { id, name } of b) remember(`/api/boards/${id}`, { id, name, owner: true }); }, (e) => setError(e.message));
  useEffect(() => { load(); if (online) sendDrafts(); }, [online]);

  const create = async (name: string, file?: File) => {
    const b = await api("/api/boards", { name, folder });
    setPendingFile(file ?? null);
    location.hash = "board=" + b.id;
  };
  const openFile = (file?: File) => {
    if (!file) return;
    if (!/\.(excalidraw|json)$/i.test(file.name)) return setError("Choose a file ending in .excalidraw");
    create(file.name.replace(/\.(excalidraw|json)$/i, ""), file).catch((e) => setError(e.message));
  };

  const rename = (board: BoardItem, typed: string) => {
    setEditing("");
    const name = typed.trim();
    if (!name || name === board.name) return;
    const show = (n: string) => setBoards((all) => all!.map((b) => (b.id === board.id ? { ...b, name: n } : b)));
    show(name);
    setError("");
    api(`/api/boards/${board.id}`, { name }, "PATCH").catch((e) => { show(board.name); setError(`“${board.name}” wasn't renamed: ${e.message}`); });
  };

  const folders = [...(names ?? [])].sort((a, b) => a.localeCompare(b));
  const folder = !names || names.includes(wanted) ? wanted : ""; // removed or renamed elsewhere: show the boards page
  const checkNew = (name: string) => { if (folders.includes(name)) throw new Error("You already have a folder with that name"); };
  const newFolder = async (name: string) => {
    checkNew(name);
    await api("/api/folders", { name });
    await load();
    setOpen(null);
  };
  const renameFolder = async (from: string, to: string) => {
    if (to !== from) checkNew(to);
    await api("/api/folders", { from, to }, "PATCH");
    await load();
    setOpen(null);
    if (folder) location.hash = folderHref(to);
  };
  const move = async (board: BoardItem, to: string) => { await api(`/api/boards/${board.id}`, { folder: to }, "PATCH"); await load(); };
  const dropTarget = (to: string) => ({
    "data-over": over === to || undefined,
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(BOARD_DRAG)) { e.preventDefault(); setOver(to); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: React.DragEvent) => {
      const board = boards?.find((b) => b.id === e.dataTransfer.getData(BOARD_DRAG));
      if (!board) return; // a file: the page opens it
      e.preventDefault();
      e.stopPropagation();
      setOver(null);
      move(board, to).catch((x) => setError(`“${board.name}” wasn't moved: ${x.message}`));
    },
  });
  const folderMenu = (f: string) => (
    <Menu label={`Actions for folder ${f}`} icon="dots">
      <button onClick={() => setOpen({ kind: "renameFolder", folder: f })}><Icon name="edit" />Rename</button>
      <button onClick={() => renameFolder(f, "").catch((e) => setError(e.message))}><Icon name="trash" />Remove folder, keep boards</button>
    </Menu>
  );

  const matches = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const searching = !!query.trim(); // searches every folder
  const shownFolders = folders.filter((f) => (searching ? matches(f) : !folder));
  const showLocal = hasLocal && matches(LOCAL_NAME) && (searching || !folder);
  const shown = boards?.filter((b) => matches(b.name) && (searching || b.folder === folder));

  return (
    <div className={"wall" + (dropping ? " dropping" : "")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => { e.preventDefault(); setDropping(false); openFile(e.dataTransfer.files[0]); }}>
      <header className="topbar">
        <img className="logo" src="/favicon.svg" alt="" />
        <h1>Boards</h1>
        {!!boards?.length && (
          <input type="search" placeholder="Search boards" aria-label="Search boards" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <Menu label="Menu" icon="bars">
          <p className="menu-who">{me.name}<span className="hint">{me.email}</span></p>
          <button onClick={() => setOpen({ kind: "account" })}><Icon name="person" />Edit your name</button>
          <button onClick={() => fileInput.current!.click()}><Icon name="folder" />Open file</button>
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}><Icon name={theme === "dark" ? "sun" : "moon"} />{theme === "dark" ? "Light mode" : "Dark mode"}</button>
          <button onClick={() => api("/api/logout", {}).then(() => location.reload(), (e) => setError(e.message))}><Icon name="signOut" />Sign out</button>
        </Menu>
        <input ref={fileInput} type="file" hidden accept=".excalidraw,.json,application/json" onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ""; }} />
      </header>

      <main>
        {!online && <p className="offline-note" role="status"><Icon name="offline" /><span>You're offline. You can keep drawing on boards you've seen on this device, and your changes are sent when you're back online. For something new, <a href="#local">draw in this browser</a>.</span></p>}
        {error && <p className="error" role="alert">{error}</p>}

        {folder && !searching && (
          <nav className="crumbs" aria-label="Folder">
            <a href="#" {...dropTarget("")}>Boards</a>
            <Icon name="folder" />
            <h2>{folder}</h2>
            {folderMenu(folder)}
          </nav>
        )}
        {searching && !shown?.length && !shownFolders.length && !showLocal && <p className="hint">No boards or folders match “{query}”.</p>}

        <ul className="sheets">
          {!searching && (
            <li className="new">
              <button onClick={() => setOpen({ kind: "new" })}>
                <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 9c.6 10 .3 20-.2 30M9 24.4c10-.9 20-.8 30-.2" /></svg>
                New board
              </button>
              {!folder && <button className="new-folder" onClick={() => setOpen({ kind: "newFolder" })}><Icon name="addFolder" />New folder</button>}
            </li>
          )}
          {shownFolders.map((f) => {
            const inside = boards?.filter((b) => b.folder === f) ?? [];
            const count = inside.length ? countBoards(inside.length) + " inside" : "Empty folder";
            return (
              <li key={"folder:" + f} className="folder" {...dropTarget(f)}>
                <a href={folderHref(f)} draggable={false} aria-label={`Open folder ${f}, ${count}`} onClick={() => setQuery("")}>
                  <span className="peek">{inside.slice(0, 3).map((b) => <Preview key={b.id} load={() => api(`/api/boards/${b.id}/scene`)} />)}</span>
                  <span className="pocket"><b title={f}>{f}</b><small>{count}</small></span>
                </a>
                {folderMenu(f)}
              </li>
            );
          })}
          {boards && !boards.length && !hasLocal && (
            <li className="empty">
              <Scribble />
              <p>Your boards will show up here. Share a board's link to draw with other people, or drop an .excalidraw file on this page to open it.</p>
            </li>
          )}
          {folder && !searching && boards && !shown?.length && (
            <li className="empty"><p>This folder is empty. Drag boards onto it, or use “Move to folder” in a board's menu.</p></li>
          )}
          {showLocal && (
            <li>
              <a href="#local" aria-label={`Open ${LOCAL_NAME}`}><Preview load={async () => readLocal()} /></a>
              <div className="sheet-row">
                <span className="sheet-name"><span>{LOCAL_NAME}</span></span>
                <Menu label={`Actions for ${LOCAL_NAME}`} icon="dots">
                  <button onClick={() => localAsFile().then((f) => create(LOCAL_NAME, f)).catch((e) => setError(e.message))}><Icon name="copy" />Copy to my boards</button>
                  <button className="danger" onClick={() => setOpen({ kind: "removeLocal" })}><Icon name="trash" />Remove</button>
                </Menu>
              </div>
              <p className="hint sheet-note">Saved only in this browser</p>
            </li>
          )}
          {shown?.map((b) => (
            <li key={b.id} draggable={editing !== b.id} onDragStart={(e) => { e.dataTransfer.setData(BOARD_DRAG, b.id); e.dataTransfer.effectAllowed = "move"; }}>
              <a draggable={false} href={"#board=" + b.id} aria-label={`Open ${b.name}`}><Preview load={() => api(`/api/boards/${b.id}/scene`)} /></a>
              <div className="sheet-row">
                <BoardName name={b.name} editing={editing === b.id} onEdit={() => setEditing(b.id)} onDone={(name) => rename(b, name)} />
                <Menu label={`Actions for ${b.name}`} icon="dots">
                  <button onClick={() => setOpen({ kind: "share", board: b })}><Icon name="share" />Share</button>
                  <button onClick={() => setEditing(b.id)}><Icon name="edit" />Rename</button>
                  <button onClick={() => setOpen({ kind: "move", board: b })}><Icon name="folder" />Move to folder</button>
                  <button className="danger" onClick={() => setOpen({ kind: "delete", board: b })}><Icon name="trash" />Delete</button>
                </Menu>
              </div>
              <p className="hint sheet-note">{new Date(b.created).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}{searching && b.folder && `, in ${b.folder}`}</p>
            </li>
          ))}
        </ul>
      </main>

      {open?.kind === "new" && (
        <NameDialog title="New board" label="Board name" initial="Untitled" action="Create board" max={100} onClose={() => setOpen(null)} onSave={create} />
      )}
      {open?.kind === "renameFolder" && (
        <NameDialog title="Rename folder" label="Folder name" initial={open.folder} action="Rename folder" max={60} onClose={() => setOpen(null)} onSave={(to) => renameFolder(open.folder, to)} />
      )}
      {open?.kind === "newFolder" && (
        <NameDialog title="New folder" label="Folder name" initial="" action="Create folder" max={60} onClose={() => setOpen(null)} onSave={newFolder} />
      )}
      {open?.kind === "share" && <ShareDialog boardId={open.board.id} name={open.board.name} owner onClose={() => setOpen(null)} />}
      {open?.kind === "move" && (
        <MoveDialog board={open.board} folders={folders} onClose={() => setOpen(null)}
          onMove={(to) => move(open.board, to)} />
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
        <NameDialog title="Your name" label="Your name" initial={me.name} action="Save name" max={40} onClose={() => setOpen(null)}
          note={`Shown on your cursor when you draw with others. You sign in as ${me.email}.`}
          onSave={async (name) => {
            const saved: Me = await api("/api/me", { name }, "PATCH");
            if (!saved.name) throw new Error("Your name wasn't saved. Try again in a minute."); // older server, mid-update
            onMe(saved);
            setOpen(null);
          }} />
      )}
    </div>
  );
}

function NameDialog({ title, label, initial, action, note, max, onSave, onClose }: {
  title: string; label: string; initial: string; action: string; note?: string; max: number;
  onSave: (name: string) => Promise<void>; onClose: () => void;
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
        <footer><button className="primary" disabled={busy}>{action}</button></footer>
      </form>
    </Dialog>
  );
}

// Pick a folder to move there right away, or name a new one
function MoveDialog({ board, folders, onMove, onClose }: { board: BoardItem; folders: string[]; onMove: (folder: string) => Promise<void>; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const move = async (to: string) => {
    if (to === board.folder) return onClose();
    setBusy(true);
    try { await onMove(to); onClose(); } catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`Move “${board.name}”`} onClose={onClose}>
      {folders.length > 0 && (
        <ul className="choices">
          {["", ...folders].map((f) => (
            <li key={f}><button disabled={busy} aria-current={f === board.folder || undefined} onClick={() => move(f)}>
              <Icon name={f ? "folder" : "close"} /><span>{f || "No folder"}</span>{f === board.folder && <Icon name="check" />}
            </button></li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get("name")).trim(); name ? move(name) : setError("Enter a folder name"); }}>
        <label htmlFor="new-folder">New folder</label>
        <div className="row"><input id="new-folder" name="name" maxLength={60} required placeholder="Folder name" /><button className="primary" disabled={busy}>Create and move</button></div>
        {error && <p className="error" role="alert">{error}</p>}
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

// Click to rename. Enter or clicking away saves, Escape cancels.
function BoardName({ name, editing, onEdit, onDone }: { name: string; editing: boolean; onEdit: () => void; onDone: (name: string) => void }) {
  const refocus = useRef(false); // finished with the keyboard: keep focus here
  if (!editing) return (
    <button className="sheet-name" title={`${name}\nClick to rename`} aria-label={`Rename ${name}`} onClick={onEdit}
      ref={(el) => { if (el && refocus.current) { refocus.current = false; el.focus(); } }}><span>{name}</span></button>
  );
  return (
    <input className="sheet-name" aria-label="Board name" defaultValue={name} maxLength={100} autoFocus onFocus={(e) => e.target.select()}
      onBlur={(e) => onDone(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        if (e.key === "Escape") e.currentTarget.value = name;
        e.preventDefault(); // or the same Enter would press the name button that takes focus next
        refocus.current = true;
        e.currentTarget.blur();
      }} />
  );
}

// Draws the board's actual contents, once it scrolls into view. Shown as an <img> so nothing inside it can run or be clicked.
export function Preview({ load }: { load: () => Promise<any[]> }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    const seen = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      try {
        const elements = await load();
        if (!elements.length) return;
        const svg = await exportToSvg({ elements, files: null, exportPadding: 24, appState: { exportBackground: false } });
        setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML));
      } catch { /* a blank sheet is fine */ }
    }, { rootMargin: "200px" });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, []);
  return <span ref={ref} className="sheet">{src && <img src={src} alt="" draggable={false} />}</span>;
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
      <g className="cursor one"><path d="M176 164l5 21 6-8 10-2z" /><text x="200" y="190">A</text></g>
      <g className="cursor two"><path d="M352 168l5 21 6-8 10-2z" /><text x="376" y="194">Nas</text></g>
    </svg>
  );
}
