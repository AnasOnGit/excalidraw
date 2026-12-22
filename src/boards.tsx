import { useEffect, useRef, useState, type ReactNode } from "react";
import { exportToSvg } from "@excalidraw/excalidraw";
import { levelOf } from "./level";
import { api, openBoard, setPendingFile } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Doodle } from "./loading";
import { Menu } from "./Menu";
import { ShareDialog } from "./Share";
import { DeleteWorkspace, WorkspaceDialog, WorkspaceMenu, inWorkspace, setWorkspace, useWorkspace, type Team } from "./workspaces";
import { remember } from "./offline";

// What the boards page and the sidebar share: the lists, the menus of a board and a folder, and their dialogs

// A folder's key is its name, with a space in front for a private folder: names never start with one, and a workspace can have both
export type BoardItem = { id: string; name: string; created: number; updated: number; folder: string; pinned: number; shared: number; locked: number; private: number; mine: number; author: string };
export type Folder = { key: string; name: string; emoji: string; private: number };
const keyOf = (name: string, priv: unknown) => (priv && name ? " " + name : name);
const place = (key: string) => ({ folder: key.trim(), private: key.startsWith(" ") }); // what the server calls it
type Open = { kind: "new"; folder: string } | { kind: "newFolder" } | { kind: "move" | "share" | "rename"; board: BoardItem } | { kind: "editFolder"; folder: Folder } | { kind: "newTeam" | "team" | "renameTeam" | "deleteTeam" } | null;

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
    {!!board.locked && <span title="Locked"><Icon name="lock" /><span className="sr-only">Locked</span></span>}
    {!!board.shared && <span title="Has an active share link"><Icon name="link" /><span className="sr-only">Has an active share link</span></span>}
  </span>
);

export type Sort = "updated" | "name" | "created";
export const sortBoards = (boards: BoardItem[], by: Sort = "updated") =>
  [...boards].sort((a, b) => b.pinned - a.pinned || (by === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b[by] - a[by]));

// onFolder: a folder was renamed, or removed (""), and the page may be showing it. From null: another workspace, so whichever it shows
export function useBoards({ current, onFolder }: { current?: string; onFolder: (from: string | null, to: string) => void }) {
  const workspace = useWorkspace();
  const [lists, setLists] = useState<{ of: string; boards: BoardItem[]; folders: Folder[] } | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [personal, setPersonal] = useState("Personal"); // what this person calls their own workspace
  const { boards, folders } = lists?.of === workspace ? lists : { boards: null, folders: null }; // not those of the workspace just left
  const team = teams.find((t) => t.id === workspace);
  const canAdd = !workspace || (!!team && team.role !== "viewer");
  const manages = (b: BoardItem) => canAdd || !!b.private;
  const owns = (b: BoardItem) => !workspace || !!b.private || team?.role === "owner" || (canAdd && !!b.mine);
  const [error, setError] = useState("");
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [over, setOver] = useState<string | null>(null); // folder a board is being dragged over

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 10_000);
    return () => clearTimeout(t);
  }, [note]);

  const load = () => Promise.all([api(inWorkspace("/api/boards", workspace)), api(inWorkspace("/api/folders", workspace)), api("/api/workspaces")]).then(([b, f, t]: [BoardItem[], Folder[], Team[]]) => {
    const role = t.find((x) => x.id === workspace)?.role ?? "owner";
    const items = b.map((x) => ({ ...x, folder: keyOf(x.folder, x.private) }));
    setLists({ of: workspace, boards: items, folders: f.map((x) => ({ ...x, key: keyOf(x.name, x.private) })).sort((x, y) => x.name.localeCompare(y.name)) });
    setTeams(t.filter((x) => x.id));
    setPersonal(t.find((x) => !x.id)?.name ?? "Personal");
    // What the server answers for each board, so it opens offline too
    for (const x of b) {
      const edit = role !== "viewer" || !!x.private;
      remember(`/api/boards/${x.id}`, { id: x.id, name: x.name, owner: edit, edit, locked: x.locked, own: role === "owner" || !!x.private || (edit && !!x.mine), workspace, workspaceName: t.find((y) => y.id === workspace)?.name, private: !!x.private });
    }
  }, (e) => {
    if (workspace && e.status === 403) setWorkspace(""); // no longer a member
    else setError(e.message);
  });

  const run = (what: string, job: () => Promise<unknown>) => {
    setError("");
    return job().catch((e) => setError(`${what}: ${e.message}`));
  };
  const change = (id: string, patch: Partial<BoardItem>) => setLists((all) => all && { ...all, boards: all.boards.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
  // Shown right away, and put back if the server says no
  const patch = (board: BoardItem, to: Partial<Pick<BoardItem, "name" | "pinned" | "locked">>) => {
    change(board.id, to);
    return run(`“${board.name}” wasn't changed`, () => api(`/api/boards/${board.id}`, to, "PATCH").catch((e) => { change(board.id, board); throw e; }));
  };
  const rename = (board: BoardItem, typed: string) => {
    const name = typed.trim();
    return name && name !== board.name ? patch(board, { name }) : Promise.resolve();
  };
  const create = async (name: string, folder: string, file?: File) => {
    const b = await api("/api/boards", { name, workspace, ...place(folder) });
    setPendingFile(file ?? null);
    setOpen(null);
    location.hash = "board=" + b.id;
    load(); // so the copy kept for offline has it too
  };
  const move = async (board: BoardItem, folder: string, to = workspace) => {
    if (team && to === workspace && board.private && !folder.startsWith(" ") && !confirm(`Everyone in “${team.name}” will be able to open “${board.name}”. Move it?`)) return;
    if (board.id === current) await openBoard.save();
    await api(`/api/boards/${board.id}`, { workspace: to, ...place(folder) }, "PATCH");
    await load();
    if (to !== workspace) setNote({ text: `Moved “${board.name}” to ${teams.find((t) => t.id === to)?.name ?? personal}` });
  };
  const lock = async (board: BoardItem) => { if (board.id === current) await openBoard.save(); await patch(board, { locked: board.locked ? 0 : 1 }); };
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
  const saveFolder = async (from: Folder | null, name: string, emoji: string, priv: boolean) => {
    const key = keyOf(name, priv);
    if (key !== from?.key && folders?.some((f) => f.key === key)) throw new Error("There is already a folder with that name");
    await (from ? api("/api/folders", { workspace, private: priv, from: from.name, to: name, emoji }, "PATCH") : api("/api/folders", { workspace, private: priv, name, emoji }));
    await load();
    setOpen(null);
    if (from) onFolder(from.key, key);
  };
  const removeFolder = (f: Folder) => run(`“${f.name}” wasn't removed`, async () => {
    await api("/api/folders", { workspace, private: !!f.private, from: f.name, to: "" }, "PATCH");
    await load();
    onFolder(f.key, "");
  });

  const dragBoard = (b: BoardItem) => ({
    draggable: manages(b),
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

  const boardMenu = (b: BoardItem, onRename = () => setOpen({ kind: "rename", board: b })) => manages(b) && (
    <Menu label={`Actions for ${b.name}`} icon="dots">
      <button onClick={() => patch(b, { pinned: b.pinned ? 0 : 1 })}><Icon name="pin" />{b.pinned ? "Unpin" : "Pin to top"}</button>
      <button onClick={async () => { if (b.id === current) await openBoard.save(); setOpen({ kind: "share", board: b }); }}><Icon name="share" />Share</button>
      <button onClick={onRename}><Icon name="edit" />Rename</button>
      <button onClick={() => duplicate(b)}><Icon name="copy" />Duplicate</button>
      <button onClick={() => setOpen({ kind: "move", board: b })}><Icon name="folder" />Move</button>
      {owns(b) && <button onClick={() => lock(b)}><Icon name={b.locked ? "unlock" : "lock"} />{b.locked ? "Unlock" : "Lock"}</button>}
      {(!b.locked || owns(b)) && <button className="danger" onClick={() => trash(b)}><Icon name="trash" />Move to Trash</button>}
    </Menu>
  );
  const folderMenu = (f: Folder) => (canAdd || !!f.private) && (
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
          onClose={() => setOpen(null)} onSave={(name, form) => saveFolder(editing, name, String(form.get("emoji")), editing ? !!editing.private : form.get("who") === "me")}>
          {team && !editing && (
            <fieldset className="who">
              <legend>Who can see it</legend>
              <div className="segments">
                <label><input type="radio" name="who" value="all" defaultChecked /><Icon name="people" />Everyone here</label>
                <label><input type="radio" name="who" value="me" /><Icon name="person" />Only you</label>
              </div>
            </fieldset>
          )}
          <EmojiPicker initial={editing?.emoji ?? ""} />
        </NameDialog>
      )}
      {open?.kind === "share" && <ShareDialog boardId={open.board.id} name={open.board.name} owner members={team && (open.board.private ? "Only you" : `Members of ${team.name}`)} onClose={() => { setOpen(null); load(); }} />}
      {open?.kind === "move" && <MoveDialog board={open.board} folders={(folders ?? []).filter((f) => !f.private || open.board.mine)} everyone={team?.name}
        places={open.board.mine ? [{ id: "", name: personal, role: "owner" as const }, ...teams].filter((t) => t.id !== workspace && t.role !== "viewer") : []} onClose={() => setOpen(null)} onMove={(to, place) => move(open.board, to, place)} />}
      {open?.kind === "newTeam" && (
        <NameDialog title="New workspace" label="Workspace name" initial="" action="Create workspace" max={60} note="Boards and folders in it are shared with the people you invite." onClose={() => setOpen(null)}
          onSave={async (name) => { const { id } = await api("/api/workspaces", { name }); setTeams((all) => [...all, { id, name, role: "owner" }]); onFolder(null, ""); setWorkspace(id); setOpen({ kind: "team" }); }} />
      )}
      {open?.kind === "renameTeam" && (
        <NameDialog title="Rename workspace" label="Workspace name" initial={team?.name ?? personal} action="Rename workspace" max={60} note={team ? "Everyone in it sees the new name." : "Only you see this name."} onClose={() => setOpen(null)}
          onSave={async (name) => { await api("/api/workspaces" + (team ? "/" + team.id : ""), { name }, "PATCH"); await load(); setOpen(null); }} />
      )}
      {open?.kind === "deleteTeam" && team && <DeleteWorkspace team={team} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onFolder(null, ""); }} />}
      {open?.kind === "team" && team && <WorkspaceDialog key={team.id} team={team} onChange={load} onClose={() => setOpen(null)} />}
    </>
  );
  const messages = (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {note && <p className="note" role="status"><span>{note.text}</span>{note.undo && <button className="link" onClick={note.undo}>Undo</button>}</p>}
    </>
  );
  const switcher = <WorkspaceMenu teams={teams} personal={personal} workspace={workspace} onSwitch={() => onFolder(null, "")} onOpen={(kind) => setOpen({ kind })} />;
  const byline = (b: BoardItem) => (team && !b.private ? `${b.mine ? "You" : b.author}, ` : "");
  return { workspace, canAdd, manages, switcher, byline, boards, folders, loading: !boards && !error, load, change, rename, create, dragBoard, dropTarget, boardMenu, folderMenu, dialogs, messages, setOpen, setError };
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

// The last emoji in a text, whole: some are several characters
const lastEmoji = (text: string) => [...new Intl.Segmenter().segment(text)].map((s) => s.segment).filter((s) => /^(\p{Extended_Pictographic}|\p{Regional_Indicator}{2})/u.test(s)).at(-1);

// A folder's icon, sent with the form as "emoji". Emoji typed or pasted join the choices.
function EmojiPicker({ initial }: { initial: string }) {
  const [picked, setPicked] = useState(initial);
  const [own, setOwn] = useState(EMOJIS.includes(initial) ? "" : initial);
  const [typed, setTyped] = useState("");
  return (
    <>
      <fieldset className="emojis">
        <legend>Icon</legend>
        {["", ...EMOJIS, ...(own ? [own] : [])].map((e) => (
          <label key={e} title={e ? undefined : "Folder"}><input type="radio" name="emoji" value={e} aria-label={e || "Folder"} checked={e === picked} onChange={() => setPicked(e)} />{e ? <Emoji>{e}</Emoji> : <Icon name="folder" />}</label>
        ))}
      </fieldset>
      <label>Or use any emoji<input value={typed} placeholder="Type or paste an emoji" autoComplete="off" aria-describedby="emoji-hint" onChange={(e) => {
        const emoji = lastEmoji(e.target.value);
        setTyped(emoji ?? e.target.value);
        if (!emoji) return;
        if (!EMOJIS.includes(emoji)) setOwn(emoji);
        setPicked(emoji);
      }} /></label>
      <p className="hint" id="emoji-hint" role="status">{typed && !lastEmoji(typed) ? "That isn't an emoji." : /Mac/.test(navigator.platform) ? "Press Control, Command and Space to see all emoji." : /Win/.test(navigator.platform) ? "Press the Windows key and the period to see all emoji." : ""}</p>
    </>
  );
}

// Pick a folder to move there right away, or name a new one
function MoveDialog({ board, folders, everyone, places, onMove, onClose }: { board: BoardItem; folders: Folder[]; everyone?: string; places: Team[]; onMove: (folder: string, workspace?: string) => Promise<void>; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const move = async (to: string, workspace?: string) => {
    if (to === board.folder && workspace === undefined) return onClose();
    setBusy(true);
    try { await onMove(to, workspace); onClose(); } catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <Dialog title={`Move “${board.name}”`} onClose={onClose}>
      {folders.length > 0 && (
        <ul className="choices">
          {[{ key: "", name: "", emoji: "", private: 0 }, ...folders].map(({ key: f, name, emoji, private: priv }) => (
            <li key={f}><button disabled={busy} aria-current={f === board.folder || undefined} onClick={() => move(f)}>
              {emoji ? <Emoji>{emoji}</Emoji> : <Icon name={f ? "folder" : "close"} />}<span>{name || "No folder"}{everyone && !!priv && <small>Only you</small>}</span>{f === board.folder && <Icon name="check" />}
            </button></li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get("name")).trim(); name ? move(name) : setError("Enter a folder name"); }}>
        <label htmlFor="new-folder">New folder</label>
        <div className="row"><input id="new-folder" name="name" maxLength={60} required placeholder="Folder name" /><button className="primary" disabled={busy}>Create and move</button></div>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      {places.length > 0 && (
        <section>
          <h3>Another workspace</h3>
          <ul className="choices">
            {places.map((t) => <li key={t.id}><button disabled={busy} onClick={() => move("", t.id)}><Icon name={t.id ? "people" : "person"} /><span>{t.name}</span></button></li>)}
          </ul>
        </section>
      )}
    </Dialog>
  );
}

// Draws the board's actual contents, once it scrolls into view and again when its version changes. Shown as an <img> so nothing inside it can run or be clicked.
export function Preview({ load, version }: { load: () => Promise<any[]>; version?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const seen = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      try {
        const elements = (await load()).filter((e) => !levelOf(e));
        if (!elements.length) return setSrc("");
        const svg = await exportToSvg({ elements, files: null, exportPadding: 24, appState: { exportBackground: false } });
        setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML));
      } catch { /* a blank sheet is fine */ } finally { setLoading(false); }
    }, { rootMargin: "200px" });
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, [version]);
  return <span ref={ref} className="sheet">{src ? <img src={src} alt="" draggable={false} /> : loading && <Doodle />}</span>;
}
