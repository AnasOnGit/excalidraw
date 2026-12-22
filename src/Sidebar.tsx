import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu } from "./Menu";
import { GhostSheets } from "./loading";
import { Badges, FolderIcon, Preview, ago, previewOf, sortBoards, useBoards, type BoardItem, type Sort } from "./boards";
import { setWorkspace } from "./workspaces";
import { api as call } from "./api";
import { HomeLink } from "./editor";
import { readLocal } from "./local";
import { sendDrafts } from "./offline";

const WIDE = matchMedia("(min-width: 1200px)"); // room for the sidebar beside the drawing; otherwise it opens over it
const onWide = (fn: () => void) => { WIDE.addEventListener("change", fn); return () => WIDE.removeEventListener("change", fn); };
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const SORTS: [Sort, string][] = [["updated", "Last edited"], ["name", "Name"], ["created", "Newest"]];
const store = (key: string, value: string) => { try { localStorage[key] = value; } catch { /* storage full or blocked: lasts until reload */ } };

// Shift+B, and the item in the editor's menu
export const toggleBoards = () => dispatchEvent(new Event("boards"));

// The editor with your boards beside it. The sidebar stays as it is while you go from board to board.
export function Workspace({ current, children }: { current?: string; children: ReactNode }) {
  const wide = useSyncExternalStore(onWide, () => WIDE.matches);
  const [docked, setDocked] = useState(() => localStorage.sidebar !== "closed");
  const [drawer, setDrawer] = useState(false);
  const [searching, setSearching] = useState(false);
  const open = wide ? docked : drawer;
  const toggle = () => {
    if (!wide) return setDrawer(!drawer);
    store("sidebar", docked ? "closed" : "open");
    setDocked(!docked);
  };
  const latest = useRef(toggle);
  latest.current = toggle;
  const api = useBoards({ current, onFolder: (from, to) => setFolder((f) => (from === null || f === from ? to : f)) });
  const [folder, setFolder] = useState("");

  // Lists are fetched when first needed, again after going to another board (the last one was just saved), and on coming back to the tab
  const needed = open || searching;
  useEffect(() => {
    if (!needed) return;
    const t = setTimeout(api.load, api.boards ? 1500 : 0);
    const onBack = () => { if (document.visibilityState === "visible") api.load(); };
    document.addEventListener("visibilitychange", onBack);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", onBack); };
  }, [needed, current, api.workspace]);
  // A board that was just left may not have heard that its last edits were saved: check, and send them if not
  useEffect(() => { const t = setTimeout(sendDrafts, 3000); return () => clearTimeout(t); }, [current]);
  // Show the folder the open board is in
  const placed = useRef<string>(undefined), looked = useRef<string>(undefined);
  useEffect(() => {
    const board = api.boards?.find((b) => b.id === current);
    if (!api.boards || !current || placed.current === current) return;
    placed.current = current;
    if (board) return setFolder(board.folder);
    placed.current = undefined;
    if (looked.current === current) return;
    looked.current = current;
    // Not in this list: opened by its address, so go to its workspace. New boards get here before the list has them.
    call(`/api/boards/${current}`).then((i) => { if (i.workspace !== api.workspace && (i.workspace || i.own)) setWorkspace(i.workspace); }, () => {});
  }, [api.boards, current]);
  useEffect(() => { setDrawer(false); setSearching(false); }, [current]);

  const reload = useRef(api.load);
  reload.current = () => (api.boards ? api.load() : Promise.resolve()); // only if the lists were opened
  useEffect(() => {
    const onToggle = () => latest.current();
    const onSaved = (e: Event) => api.change((e as CustomEvent).detail, { updated: Date.now() });
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]:not(.drawer), .excalidraw .Modal")) return;
      const search = e.code === "KeyP" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey;
      const boards = e.code === "KeyB" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
        && !(e.target as Element).closest?.("input, textarea, select, [contenteditable]"); // there it types a capital B
      if (!search && !boards) return;
      e.preventDefault();
      e.stopPropagation(); // the editor answers Cmd+P with a hint
      search ? setSearching(true) : latest.current();
    };
    addEventListener("boards", onToggle);
    addEventListener("boardsaved", onSaved);
    const onAccess = () => reload.current();
    addEventListener("boardaccess", onAccess);
    addEventListener("keydown", onKey, true);
    return () => { removeEventListener("boards", onToggle); removeEventListener("boardsaved", onSaved); removeEventListener("boardaccess", onAccess); removeEventListener("keydown", onKey, true); };
  }, []);

  const panel = <Panel api={api} current={current} folder={folder} onFolder={setFolder} onSearch={() => setSearching(true)} />;
  return (
    <div className={"workspace" + (wide && docked ? " docked" : "")}>
      {wide && docked && <aside className="sidebar" dir="ltr" aria-label="Your boards" onKeyDown={(e) => e.stopPropagation()}>{panel}</aside>}
      <div className="work">
        {children}
        <div className="corner" dir="ltr">
          <HomeLink href="#" label="Your boards page" />
          <button className="toggle" aria-expanded={open} title={(open ? "Hide" : "Show") + " your boards (Shift+B)"} aria-label="Your boards" onClick={toggle}><Icon name="sidebar" /></button>
        </div>
      </div>
      {!wide && drawer && <Dialog title="Your boards" className="drawer" onClose={() => setDrawer(false)}><div className="sidebar">{panel}</div></Dialog>}
      {searching && <QuickSearch boards={api.boards} current={current} onClose={() => setSearching(false)} />}
      {api.dialogs}
    </div>
  );
}

function Panel({ api, current, folder, onFolder, onSearch }: { api: ReturnType<typeof useBoards>; current?: string; folder: string; onFolder: (name: string) => void; onSearch: () => void }) {
  const [sort, setSort] = useState<Sort>(() => SORTS.find(([s]) => s === localStorage.sort)?.[0] ?? "updated");
  const { boards, folders } = api;
  const here = folders?.find((f) => f.key === folder);
  const all = sortBoards(boards ?? [], sort);
  const pinned = here ? [] : all.filter((b) => b.pinned);
  const listed = all.filter((b) => (here ? b.folder === here.key : !b.folder && !b.pinned));
  const row = (b: BoardItem) => (
    <li key={b.id} {...api.dragBoard(b)}>
      <a href={"#board=" + b.id} draggable={false} aria-current={b.id === current ? "page" : undefined}>
        {previewOf(b)}
        <span className="row-text"><b title={b.name}>{b.name}</b><small><span className="cut">{api.byline(b)}{ago(b.updated)}</span><Badges board={b} /></small></span>
      </a>
      {api.boardMenu(b)}
    </li>
  );
  return (
    <>
      <div className="side-home"><a href="#" title="Boards page" aria-label="Boards page"><img src="/favicon.svg" alt="" /></a>{api.switcher}</div>
      <button className="quick" onClick={onSearch}><Icon name="search" />Quick search<kbd>{MOD}P</kbd></button>
      <header>
        {here && <button className="menu-button" title="All boards" aria-label="Back to all boards" onClick={() => onFolder("")} {...api.dropTarget("")}><Icon name="back" /></button>}
        {here && <FolderIcon folder={here} />}
        <h2 title={here?.name}>{here?.name ?? "All boards"}</h2>
        <Menu label={`Sort, now by ${SORTS.find(([s]) => s === sort)![1].toLowerCase()}`} icon="sort">
          {SORTS.map(([s, label]) => <button key={s} aria-pressed={s === sort} onClick={() => { setSort(s); store("sort", s); }}><Icon name={s === sort ? "check" : "blank"} />{label}</button>)}
        </Menu>
        {api.canAdd && <Menu label="New board or folder" icon="plus">
          <button onClick={() => api.setOpen({ kind: "new", folder: here?.key ?? "" })}><Icon name="addFile" />New board</button>
          <button onClick={() => api.setOpen({ kind: "newFolder" })}><Icon name="addFolder" />New folder</button>
        </Menu>}
      </header>
      {api.messages}
      <div className="side-list">
        {pinned.length > 0 && <><h3>Pinned</h3><ul>{pinned.map(row)}</ul></>}
        {!here && !!folders?.length && (
          <>
            <h3>Folders</h3>
            <ul>
              {folders.map((f) => (
                <li key={f.key} {...api.dropTarget(f.key)}>
                  <button onClick={() => onFolder(f.key)}><FolderIcon folder={f} /><b title={f.name}>{f.name}</b><small>{!!f.private && "Only you "}{boards?.filter((b) => b.folder === f.key).length || ""}<span className="sr-only"> boards</span></small></button>
                  {api.folderMenu(f)}
                </li>
              ))}
            </ul>
          </>
        )}
        {!here && listed.length > 0 && (pinned.length > 0 || !!folders?.length) && <h3>Boards</h3>}
        <ul>
          {api.loading && <GhostSheets />}
          {listed.map(row)}
          {!here && readLocal().length > 0 && (
            <li><a href="#local" aria-current={current ? undefined : "page"}><Preview load={async () => readLocal()} /><span className="row-text"><b>My drawing</b><small>Only in this browser</small></span></a></li>
          )}
        </ul>
        {here && boards && !listed.length && <p className="hint">This folder is empty.{api.canAdd && " Drag boards here, or use Move in a board's menu."}</p>}
        {!here && boards && !boards.length && <p className="hint">{api.canAdd ? "No boards yet. Create one with the + button." : "Nobody has added a board to this workspace yet."}</p>}
      </div>
      <a className="side-trash" href="#trash"><Icon name="trash" />Trash</a>
    </>
  );
}

// Type part of a name, pick with the arrow keys, open with Enter
function QuickSearch({ boards, current, onClose }: { boards: BoardItem[] | null; current?: string; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const q = query.trim().toLowerCase();
  const found = [...(boards ?? [])].sort((a, b) => b.updated - a.updated).filter((b) => (q ? `${b.name}\n${b.folder}`.toLowerCase().includes(q) : b.id !== current)).slice(0, 50);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const go = (b: BoardItem | undefined, newTab: boolean) => {
    if (!b) return;
    if (newTab) open("#board=" + b.id, "_blank", "noopener"); else location.hash = "board=" + b.id;
    onClose();
  };
  return (
    <Dialog title="Quick search" className="palette" onClose={onClose}>
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <input type="text" role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={found[at] && `${id}-${at}`} aria-label="Find a board or folder" placeholder="Find a board or folder" autoComplete="off" spellCheck={false}
          value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (step && found.length) { e.preventDefault(); setAt((at + step + found.length) % found.length); }
            if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); go(found[at], e.metaKey || e.ctrlKey); }
          }} />
      </form>
      {!q && found.length > 0 && <h3>Recently edited</h3>}
      <ul id={id} ref={list} role="listbox" aria-label="Boards" className="results">
        {found.map((b, i) => (
          <li key={b.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={(e) => go(b, e.metaKey || e.ctrlKey)}>
            {previewOf(b)}
            <span className="row-text"><b>{b.name}</b><small>{b.folder && `${b.folder.trim()}, `}{ago(b.updated)}</small></span>
            <Badges board={b} />
          </li>
        ))}
      </ul>
      {boards && !found.length && <p className="hint">{q ? `No boards match “${query}”.` : "You have no other boards yet."}</p>}
      <p className="hint keys"><kbd>↑</kbd><kbd>↓</kbd> to pick <kbd>Enter</kbd> to open <kbd>{MOD}Enter</kbd> for a new tab</p>
    </Dialog>
  );
}
