import { useEffect, useState } from "react";
import { api } from "./api";
import { Dialog } from "./Dialog";
import { Preview, countBoards, type BoardItem } from "./Home";
import { Icon } from "./Icon";

// Shift+B opens the drawer, unless that would be typing a capital B
export function useBoardsDrawer(enabled: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyB" || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as Element).closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open], .excalidraw .Modal")) return;
      e.preventDefault(); // or the B lands in the search box
      setOpen(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [enabled]);
  return [open, setOpen] as const;
}

// Look through your boards and folders without leaving the drawing. Boards open in a new tab.
export function BoardsDrawer({ current, onClose }: { current?: string; onClose: () => void }) {
  const [data, setData] = useState<{ boards: BoardItem[]; folders: string[] } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    Promise.all([api("/api/boards"), api("/api/folders")]).then(([boards, folders]) => setData({ boards, folders: folders.sort((a: string, b: string) => a.localeCompare(b)) }), (e) => setError(e.message));
  }, []);
  const q = query.trim().toLowerCase();
  const found = data?.boards.filter((b) => `${b.name}\n${b.folder}`.toLowerCase().includes(q)) ?? [];
  const list = (boards: BoardItem[]) => (
    <ul className="thumbs">
      {boards.map((b) => {
        const card = <><Preview load={() => api(`/api/boards/${b.id}/scene`)} /><b title={b.name}>{b.name}</b></>;
        return (
          <li key={b.id}>
            {b.id === current ? <div aria-current="page">{card}<small className="hint">You're here</small></div>
              : <a href={"#board=" + b.id} target="_blank" rel="noopener" title="Open in a new tab">{card}{q && b.folder && <small className="hint">in {b.folder}</small>}</a>}
          </li>
        );
      })}
    </ul>
  );
  const loose = found.filter((b) => !b.folder);
  return (
    <Dialog title="Your boards" className="drawer" onClose={onClose}>
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <input type="search" placeholder="Search boards and folders" aria-label="Search boards and folders" value={query} onChange={(e) => setQuery(e.target.value)} />
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {data && (q ? (found.length ? list(found) : <p className="hint">No boards or folders match “{query}”.</p>) : (
        <>
          {data.folders.map((f) => {
            const inside = data.boards.filter((b) => b.folder === f);
            return (
              <details key={f} open={inside.some((b) => b.id === current)}>
                <summary><Icon name="folder" /><b title={f}>{f}</b><small className="hint">{countBoards(inside.length)}</small></summary>
                {inside.length ? list(inside) : <p className="hint">This folder is empty.</p>}
              </details>
            );
          })}
          {loose.length > 0 && list(loose)}
          {!data.boards.length && <p className="hint">You have no boards yet. Create one from the boards page.</p>}
        </>
      ))}
    </Dialog>
  );
}
