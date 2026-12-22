import { GhostSheets } from "./loading";
import { useEffect, useState } from "react";
import { api } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { ago, countBoards, previewOf } from "./boards";
import { inWorkspace, useWorkspace, type Team } from "./workspaces";
import { dropImage, getImage } from "./local";

type Item = { id: string; name: string; folder: string; deleted: number; private: number; own: number };
const KEEP = 30; // days; the server deletes them after that (KEEP_TRASH in worker/index.ts)
const daysLeft = (t: number) => Math.max(0, Math.ceil(KEEP - (Date.now() - t) / 864e5));

// Unsent edits kept in this browser go with the board
function forget(id: string) {
  const kept = JSON.parse(localStorage["draft:" + id] ?? "[]");
  localStorage.removeItem("draft:" + id);
  for (const { fileId } of kept) if (fileId) getImage("draft:" + fileId).then((f) => f && dropImage("draft:" + fileId)).catch(() => {});
}

// Deleted boards: restore them, or delete them for good
export function Trash() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState<Item | null>(null); // just restored
  const [asking, setAsking] = useState<Item[] | null>(null); // boards about to be deleted for good
  const workspace = useWorkspace();
  const [team, setTeam] = useState<Team>();
  const mine = items?.filter((b) => b.own) ?? []; // may delete for good
  useEffect(() => { if (workspace) api("/api/workspaces").then((all: Team[]) => setTeam(all.find((t) => t.id === workspace)), () => {}); }, []);
  useEffect(() => { api(inWorkspace("/api/trash", workspace)).then(setItems, (e) => setError(e.message)); }, []);
  const gone = (ids: string[]) => setItems((all) => all!.filter((b) => !ids.includes(b.id)));
  const restore = (b: Item) => {
    setError("");
    api(`/api/trash/${b.id}`, {}).then(() => { gone([b.id]); setNote(b); }, (e) => setError(`“${b.name}” wasn't restored: ${e.message}`));
  };
  const one = asking?.length === 1 ? asking[0] : null;

  return (
    <div className="wall">
      <header className="topbar">
        <img className="logo" src="/favicon.svg" alt="" />
        <h1>Trash{team && ` in ${team.name}`}</h1>
        {mine.length > 0 && <button className="danger" onClick={() => setAsking(mine)}>Empty Trash</button>}
      </header>
      <main>
        <nav className="crumbs" aria-label="Back"><a href="#">Back to boards</a></nav>
        {error && <p className="error" role="alert">{error}</p>}
        {note && <p className="note" role="status"><span>Restored “{note.name}”{note.folder && ` to ${note.folder}`}</span><a href={"#board=" + note.id}>Open it</a></p>}
        {items && <p className="hint trash-hint">{items.length ? `Boards stay here for ${KEEP} days, then they're deleted for good. Their share links work again if you restore them.${mine.length < items.length ? " Only the person who made a board or a workspace owner can delete it sooner." : ""}` : `Trash is empty. Boards you delete stay here for ${KEEP} days.`}</p>}
        <ul className="sheets">
          {!items && !error && <GhostSheets />}
          {items?.map((b) => (
            <li key={b.id}>
              {previewOf(b)}
              <div className="sheet-row"><span className="sheet-name" title={b.name}><span>{b.name}</span></span></div>
              <p className="hint sheet-note"><span>Deleted {ago(b.deleted)}, {daysLeft(b.deleted) === 1 ? "1 day" : `${daysLeft(b.deleted)} days`} left</span></p>
              <div className="sheet-actions">
                <button disabled={team?.role === "viewer" && !b.private} onClick={() => restore(b)}><Icon name="reopen" />Restore</button>
                {!!b.own && <button className="icon danger" title="Delete for good" aria-label={`Delete ${b.name} for good`} onClick={() => setAsking([b])}><Icon name="trash" /></button>}
              </div>
            </li>
          ))}
        </ul>
      </main>
      {asking && (
        <Dialog title={one ? "Delete for good" : "Empty Trash"} onClose={() => setAsking(null)}>
          <p>{one ? `“${one.name}” and its images, comments and share links will be gone.` : `${countBoards(asking.length)} and their images, comments and share links will be gone.`} You can't undo this.</p>
          <footer>
            <button onClick={() => setAsking(null)}>Cancel</button>
            <button className="destructive" onClick={() => {
              const ids = asking.map((b) => b.id);
              setAsking(null);
              setError("");
              // One at a time, so boards that landed in Trash since this list loaded aren't deleted unseen
              Promise.all(ids.map((id) => api(`/api/trash/${id}`, undefined, "DELETE").catch((e) => { if (e.status !== 404) throw e; }).then(() => { forget(id); gone([id]); }))).catch((e) => setError(e.message));
            }}>{one ? "Delete for good" : `Delete ${countBoards(asking.length)}`}</button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}
