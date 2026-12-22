import { CursorDialog } from "./cursor";
import { FontDialog } from "./font";
import { Fragment, useEffect, useRef, useState } from "react";
import { api, type Me } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { Badges, FolderIcon, NameDialog, Preview, ago, countBoards, previewOf, sortBoards, useBoards } from "./boards";
import { sendDrafts, useOnline } from "./offline";
import { GhostSheets } from "./loading";
import { useTheme } from "./theme";
import { localAsFile, readLocal, removeLocal } from "./local";

const LOCAL_NAME = "My drawing"; // the one made without an account
type Open = "account" | "font" | "removeLocal" | "";

const folderHref = (name: string) => (name ? "#folder=" + encodeURIComponent(name) : "#");

export function Home({ me, onMe, folder: wanted }: { me: Me; onMe: (me: Me) => void; folder: string }) {
  const { workspace, canAdd, manages, switcher, byline, boards, folders, loading, load, create, rename, dragBoard, dropTarget, boardMenu, folderMenu, dialogs, messages, setOpen: openDialog, setError } =
    useBoards({ onFolder: (from, to) => { if (from === null || from === wanted) location.hash = folderHref(to); } });
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>("");
  const [hasLocal, setHasLocal] = useState(() => readLocal().length > 0);
  const [theme, setTheme] = useTheme();
  const [editing, setEditing] = useState(""); // id of the board being renamed
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const online = useOnline();
  useEffect(() => { load(); if (online) sendDrafts(); }, [online, workspace]);

  const here = folders?.find((f) => f.key === wanted);
  const folder = !folders || here ? wanted : ""; // removed or renamed elsewhere: show the boards page
  const openFile = (file?: File) => {
    if (!file || !canAdd) return;
    if (!/\.(excalidraw|json)$/i.test(file.name)) return setError("Choose a file ending in .excalidraw");
    create(file.name.replace(/\.(excalidraw|json)$/i, ""), folder, file).catch((e) => setError(e.message));
  };

  const matches = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const searching = !!query.trim(); // searches every folder
  const shownFolders = (folders ?? []).filter((f) => (searching ? matches(f.name) : !folder));
  const showLocal = hasLocal && matches(LOCAL_NAME) && (searching || !folder);
  const shown = boards && sortBoards(boards.filter((b) => matches(b.name) && (searching || b.folder === folder || (!folder && b.pinned))));

  return (
    <div className={"wall" + (dropping ? " dropping" : "")}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => { e.preventDefault(); setDropping(false); openFile(e.dataTransfer.files[0]); }}>
      <header className="topbar">
        <img className="logo" src="/favicon.svg" alt="" />
        <h1>{switcher}</h1>
        {!!boards?.length && (
          <input type="search" placeholder="Search boards" aria-label="Search boards" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <Menu label="Menu" icon="bars">
          <p className="menu-who">{me.name}<span className="hint">{me.email}</span></p>
          <button onClick={() => setOpen("account")}><Icon name="cursor" />Your name and cursor</button>
          <button onClick={() => { location.hash = "trash"; }}><Icon name="trash" />Trash</button>
          {canAdd && <button onClick={() => fileInput.current!.click()}><Icon name="folder" />Open file</button>}
          <button onClick={() => setOpen("font")}><Icon name="text" />Font</button>
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}><Icon name={theme === "dark" ? "sun" : "moon"} />{theme === "dark" ? "Light mode" : "Dark mode"}</button>
          <button onClick={() => api("/api/logout", {}).then(() => location.reload(), (e) => setError(e.message))}><Icon name="signOut" />Sign out</button>
        </Menu>
        <input ref={fileInput} type="file" hidden accept=".excalidraw,.json,application/json" onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ""; }} />
      </header>

      <main>
        {!online && <p className="offline-note" role="status"><Icon name="offline" /><span>You're offline. You can keep drawing on boards you've seen on this device, and your changes are sent when you're back online. For something new, <a href="#local">draw in this browser</a>.</span></p>}
        {messages}

        {here && !searching && (
          <nav className="crumbs" aria-label="Folder">
            <a href="#" {...dropTarget("")}>Boards</a>
            <FolderIcon folder={here} />
            <h2>{here.name}</h2>
            {folderMenu(here)}
          </nav>
        )}
        {searching && !shown?.length && !shownFolders.length && !showLocal && <p className="hint">No boards or folders match “{query}”.</p>}

        {loading && <p className="sr-only" role="status">Loading boards…</p>}
        <ul className="sheets">
          {!searching && canAdd && (
            <li className="new">
              <button onClick={() => openDialog({ kind: "new", folder })}>
                <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 9c.6 10 .3 20-.2 30M9 24.4c10-.9 20-.8 30-.2" /></svg>
                New board
              </button>
              {!folder && <button className="new-folder" onClick={() => openDialog({ kind: "newFolder" })}><Icon name="addFolder" />New folder</button>}
            </li>
          )}
          {loading && <GhostSheets />}
          {shownFolders.map((item) => {
            const { key: f, name } = item;
            const inside = boards?.filter((b) => b.folder === f) ?? [];
            const count = inside.length ? countBoards(inside.length) + " inside" : "Empty folder";
            return (
              <li key={"folder:" + f} className="folder" {...dropTarget(f)}>
                <a href={folderHref(f)} draggable={false} aria-label={`Open folder ${name}, ${count}`} onClick={() => setQuery("")}>
                  <span className="peek">{sortBoards(inside).slice(0, 3).map((b) => <Fragment key={b.id}>{previewOf(b)}</Fragment>)}</span>
                  <span className="pocket"><b title={name}>{item.emoji && item.emoji + " "}{name}</b><small>{count}{!!item.private && ", only you"}</small></span>
                </a>
                {folderMenu(item)}
              </li>
            );
          })}
          {boards && !boards.length && !hasLocal && !folder && (
            <li className="empty">
              <Scribble />
              <p>{!workspace ? "Your boards will show up here. Share a board's link to draw with other people, or drop an .excalidraw file on this page to open it." : canAdd ? "Boards you make here are shared with everyone in this workspace. Invite people from the menu at the top." : "Nobody has added a board to this workspace yet."}</p>
            </li>
          )}
          {folder && !searching && boards && !shown?.length && (
            <li className="empty"><p>This folder is empty.{canAdd && " Drag boards onto it, or use “Move” in a board's menu."}</p></li>
          )}
          {showLocal && (
            <li>
              <a href="#local" aria-label={`Open ${LOCAL_NAME}`}><Preview load={async () => readLocal()} /></a>
              <div className="sheet-row">
                <span className="sheet-name"><span>{LOCAL_NAME}</span></span>
                <Menu label={`Actions for ${LOCAL_NAME}`} icon="dots">
                  <button onClick={() => localAsFile().then((f) => create(LOCAL_NAME, folder, f)).catch((e) => setError(e.message))}><Icon name="copy" />Copy to my boards</button>
                  <button className="danger" onClick={() => setOpen("removeLocal")}><Icon name="trash" />Remove</button>
                </Menu>
              </div>
              <p className="hint sheet-note"><span>Saved only in this browser</span></p>
            </li>
          )}
          {shown?.map((b) => (
            <li key={b.id} {...dragBoard(b)} draggable={manages(b) && editing !== b.id}>
              <a draggable={false} href={"#board=" + b.id} aria-label={`Open ${b.name}`}>{previewOf(b)}</a>
              <div className="sheet-row">
                <BoardName fixed={!manages(b)} name={b.name} editing={editing === b.id} onEdit={() => setEditing(b.id)} onDone={(name) => { setEditing(""); rename(b, name); }} />
                {boardMenu(b, () => setEditing(b.id))}
              </div>
              <p className="hint sheet-note"><span>{byline(b)}{byline(b) ? "edited" : "Edited"} {ago(b.updated)}{b.folder !== folder && `, in ${b.folder || "no folder"}`}</span><Badges board={b} /></p>
            </li>
          ))}
        </ul>
      </main>

      {dialogs}
      {open === "removeLocal" && (
        <Dialog title="Remove drawing" onClose={() => setOpen("")}>
          <p>This removes the drawing from this browser. Copies in your boards stay. You can't undo this.</p>
          <footer>
            <button onClick={() => setOpen("")}>Keep drawing</button>
            <button className="destructive" onClick={() => removeLocal().then(() => { setHasLocal(false); setOpen(""); }, (e) => setError(e.message))}>Remove drawing</button>
          </footer>
        </Dialog>
      )}
      {open === "font" && <FontDialog onClose={() => setOpen("")} />}
      {open === "account" && (
        <CursorDialog name={me.name} onClose={() => setOpen("")} onName={async (name) => {
          const saved: Me = await api("/api/me", { name }, "PATCH");
          if (!saved.name) throw new Error("Your name wasn't saved. Try again in a minute."); // older server, mid-update
          onMe(saved);
        }} />
      )}
    </div>
  );
}

// Click to rename. Enter or clicking away saves, Escape cancels.
function BoardName({ name, fixed, editing, onEdit, onDone }: { name: string; fixed: boolean; editing: boolean; onEdit: () => void; onDone: (name: string) => void }) {
  const refocus = useRef(false); // finished with the keyboard: keep focus here
  if (fixed) return <span className="sheet-name" title={name}><span>{name}</span></span>;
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
