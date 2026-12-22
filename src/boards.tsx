import { useEffect, useRef, useState, type ReactNode } from "react";
import { exportToSvg } from "@excalidraw/excalidraw";
import { api, openBoard, setPendingFile } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { ShareDialog } from "./Share";
import { remember } from "./offline";

// What the boards page and the sidebar share: the lists, the menus of a board and a folder, and their dialogs

export type BoardItem = { id: string; name: string; created: number; updated: number; folder: string; pinned: number; shared: number };
export type Folder = { name: string; emoji: string };
type Open = { kind: "new"; folder: string } | { kind: "newFolder" } | { kind: "move" | "share" | "rename"; board: BoardItem } | { kind: "editFolder"; folder: Folder } | null;

const BOARD_DRAG = "application/x-board"; // a board being dragged
const EMOJIS = ["⭐", "🚀", "💡", "🎨", "📐", "🗺️", "📚", "🧪", "🛠️", "💼", "🏠", "❤️", "🔥", "🎯", "🌱"];
export const countBoards = (n: number) => (n === 1 ? "1 board" : `${n} boards`);
export const Emoji = ({ children }: { children: string }) => <span className="emoji" aria-hidden="true">{children}</span>;
export const FolderIcon = ({ folder }: { folder?: Folder }) => (folder?.emoji ? <Emoji>{folder.emoji}</Emoji> : <Icon name="folder" />);
export const previewOf = (b: { id: string; updated?: number }) => <Preview version={b.updated} load={() => api(`/api/boards/${b.id}/scene`)} />;

const UNITS = [["year", 31_536e6], ["month", 2_592e6], ["week", 6_048e5], ["day", 864e5], ["hour", 36e5], ["minute", 6e4]] as const;
export function ago(t: number) {
  const past = Date.now() - t;
  const [unit, size] = UNITS.find(([, size]) => past >= size) ?? [];
  return unit ? new Intl.RelativeTimeFormat("en").format(-Math.floor(past / size!), unit) : "just now";
}

// Next to a board's name or time
export const Badges = ({ board }: { board: BoardItem }) => (
  <span className="badges">
    {!!board.pinned && <span title="Pinned"><Icon name="pin" /><span className="sr-only">Pinned</span></span>}
    {!!board.shared && <span title="Has an active share link"><Icon name="link" /><span className="sr-only">Has an active share link</span></span>}
  </span>
);

export type Sort = "updated" | "name" | "created";
export const sortBoards = (boards: BoardItem[], by: Sort = "updated") =>
  [...boards].sort((a, b) => b.pinned - a.pinned || (by === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b[by] - a[by]));

// onFolder: a folder was renamed, or removed (""), and the page may be showing it
export function useBoards({ current, onFolder }: { current?: string; onFolder: (from: string, to: string) => void }) {
  const [boards, setBoards] = useState<BoardItem[] | null>(null);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [over, setOver] = useState<string | null>(null); // folder a board is being dragged over

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 10_000);
    return () => clearTimeout(t);
  }, [note]);

  const load = () => Promise.all([api("/api/boards"), api("/api/folders")]).then(([b, f]) => {
    setBoards(b);
    // A copy kept from before folders had emoji is a list of names
    setFolders(f.map((x: Folder | string) => (typeof x === "string" ? { name: x, emoji: "" } : x)).sort((x: Folder, y: Folder) => x.name.localeCompare(y.name)));
    for (const { id, name } of b) remember(`/api/boards/${id}`, { id, name, owner: true });
  }, (e) => setError(e.message));

  const run = (what: string, job: () => Promise<unknown>) => {
    setError("");
    return job().catch((e) => setError(`${what}: ${e.message}`));
  };
  const change = (id: string, patch: Partial<BoardItem>) => setBoards((all) => all && all.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  // Shown right away, and put back if the server says no
  const patch = (board: BoardItem, to: Partial<Pick<BoardItem, "name" | "pinned">>) => {
    change(board.id, to);
    return run(`“${board.name}” wasn't changed`, () => api(`/api/boards/${board.id}`, to, "PATCH").catch((e) => { change(board.id, board); throw e; }));
  };
  const rename = (board: BoardItem, typed: string) => {
    const name = typed.trim();
    return name && name !== board.name ? patch(board, { name }) : Promise.resolve();
  };
  const create = async (name: string, folder: string, file?: File) => {
    const b = await api("/api/boards", { name, folder });
    setPendingFile(file ?? null);
    setOpen(null);
    location.hash = "board=" + b.id;
    load(); // so the copy kept for offline has it too
  };
  const move = async (board: BoardItem, folder: string) => { await api(`/api/boards/${board.id}`, { folder }, "PATCH"); await load(); };
  const duplicate = (board: BoardItem) => run(`“${board.name}” wasn't duplicated`, async () => {
    if (board.id === current) await openBoard.save();
    const { name } = await api(`/api/boards/${board.id}/duplicate`, {});
    await load();
    setNote({ text: `Created “${name}”` });
  });
  const trash = (board: BoardItem) => run(`“${board.name}” wasn't deleted`, async () => {
    if (board.id === current) await openBoard.save();
    await api(`/api/boards/${board.id}`, undefined, "DELETE");
    if (board.id === current) { location.hash = "trash"; return; }
    await load();
    setNote({ text: `Moved “${board.name}” to Trash`, undo: () => { setNote(null); run(`“${board.name}” wasn't restored`, async () => { await api(`/api/trash/${board.id}`, {}); await load(); }); } });
  });
  const saveFolder = async (from: Folder | null, name: string, emoji: string) => {
    if (name !== from?.name && folders?.some((f) => f.name === name)) throw new Error("You already have a folder with that name");
    await (from ? api("/api/folders", { from: from.name, to: name, emoji }, "PATCH") : api("/api/folders", { name, emoji }));
    await load();
    setOpen(null);
    if (from) onFolder(from.name, name);
  };
  const removeFolder = (f: Folder) => run(`“${f.name}” wasn't removed`, async () => {
    await api("/api/folders", { from: f.name, to: "" }, "PATCH");
    await load();
    onFolder(f.name, "");
  });

  const dragBoard = (b: BoardItem) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(BOARD_DRAG, b.id); e.dataTransfer.effectAllowed = "move"; },
  });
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
      if (board.folder !== to) run(`“${board.name}” wasn't moved`, () => move(board, to));
    },
  });

  const boardMenu = (b: BoardItem, onRename = () => setOpen({ kind: "rename", board: b })) => (
    <Menu label={`Actions for ${b.name}`} icon="dots">
      <button onClick={() => patch(b, { pinned: b.pinned ? 0 : 1 })}><Icon name="pin" />{b.pinned ? "Unpin" : "Pin to top"}</button>
      <button onClick={async () => { if (b.id === current) await openBoard.save(); setOpen({ kind: "share", board: b }); }}><Icon name="share" />Share</button>
      <button onClick={onRename}><Icon name="edit" />Rename</button>
      <button onClick={() => duplicate(b)}><Icon name="copy" />Duplicate</button>
      <button onClick={() => setOpen({ kind: "move", board: b })}><Icon name="folder" />Move to folder</button>
      <button className="danger" onClick={() => trash(b)}><Icon name="trash" />Move to Trash</button>
    </Menu>
  );
  const folderMenu = (f: Folder) => (
    <Menu label={`Actions for folder ${f.name}`} icon="dots">
      <button onClick={() => setOpen({ kind: "editFolder", folder: f })}><Icon name="edit" />Edit name and icon</button>
      <button onClick={() => removeFolder(f)}><Icon name="trash" />Remove folder, keep boards</button>
    </Menu>
  );

  const editing = open?.kind === "editFolder" ? open.folder : null;
  const dialogs = (
    <>
      {open?.kind === "new" && (
        <NameDialog title="New board" label="Board name" initial="Untitled" action="Create board" max={100} onClose={() => setOpen(null)} onSave={(name) => create(name, open.folder)} />
      )}
      {open?.kind === "rename" && (
        <NameDialog title="Rename board" label="Board name" initial={open.board.name} action="Rename board" max={100} onClose={() => setOpen(null)} onSave={async (name) => { setOpen(null); rename(open.board, name); }} />
      )}
      {(open?.kind === "newFolder" || editing) && (
        <NameDialog title={editing ? "Edit folder" : "New folder"} label="Folder name" initial={editing?.name ?? ""} action={editing ? "Save folder" : "Create folder"} max={60}
          onClose={() => setOpen(null)} onSave={(name, form) => saveFolder(editing, name, String(form.get("emoji")))}>
          <fieldset className="emojis">
            <legend>Icon</legend>
            {["", ...EMOJIS, ...(editing?.emoji && !EMOJIS.includes(editing.emoji) ? [editing.emoji] : [])].map((e) => (
              <label key={e} title={e ? undefined : "Folder"}><input type="radio" name="emoji" value={e} aria-label={e || "Folder"} defaultChecked={e === (editing?.emoji ?? "")} />{e ? <Emoji>{e}</Emoji> : <Icon name="folder" />}</label>
            ))}
          </fieldset>
        </NameDialog>
      )}
      {open?.kind === "share" && <ShareDialog boardId={open.board.id} name={open.board.name} owner onClose={() => { setOpen(null); load(); }} />}
      {open?.kind === "move" && <MoveDialog board={open.board} folders={folders ?? []} onClose={() => setOpen(null)} onMove={(to) => move(open.board, to)} />}
    </>
  );
  const messages = (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {note && <p className="note" role="status"><span>{note.text}</span>{note.undo && <button className="link" onClick={note.undo}>Undo</button>}</p>}
    </>
  );
  return { boards, folders, load, change, rename, create, dragBoard, dropTarget, boardMenu, folderMenu, dialogs, messages, setOpen, setError };
}

export function NameDialog({ title, label, initial, action, note, max, children, onSave, onClose }: {
  title: string; label: string; initial: string; action: string; note?: string; max: number;
  children?: ReactNode;
  onSave: (name: string, form: FormData) => Promise<unknown>; onClose: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const name = String(form.get("name")).trim();
        if (!name) return setError("Enter a name");
        setBusy(true);
        try { await onSave(name, form); } catch (x: any) { setError(x.message); setBusy(false); }
      }}>
        <label>{label}<input name="name" defaultValue={initial} maxLength={max} required onFocus={(e) => e.target.select()} /></label>
        {note && <p className="hint">{note}</p>}
        {children}
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button className="primary" disabled={busy}>{action}</button></footer>
      </form>
    </Dialog>
  );
}

// Pick a folder to move there right away, or name a new one
function MoveDialog({ board, folders, onMove, onClose }: { board: BoardItem; folders: Folder[]; onMove: (folder: string) => Promise<void>; onClose: () => void }) {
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
          {[{ name: "", emoji: "" }, ...folders].map(({ name: f, emoji }) => (
            <li key={f}><button disabled={busy} aria-current={f === board.folder || undefined} onClick={() => move(f)}>
              {emoji ? <Emoji>{emoji}</Emoji> : <Icon name={f ? "folder" : "close"} />}<span>{f || "No folder"}</span>{f === board.folder && <Icon name="check" />}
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

// Draws the board's actual contents, once it scrolls into view and again when its version changes. Shown as an <img> so nothing inside it can run or be clicked.
export function Preview({ load, version }: { load: () => Promise<any[]>; version?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    const seen = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      try {
        const elements = await load();
        if (!elements.length) return setSrc("");
        const svg = await exportToSvg({ elements, files: null, exportPadding: 24, appState: { exportBackground: false } });
        setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML));
      } catch { /* a blank sheet is fine */ }
    }, { rootMargin: "200px" });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [version]);
  return <span ref={ref} className="sheet">{src && <img src={src} alt="" draggable={false} />}</span>;
}
