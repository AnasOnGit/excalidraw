import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import { Dialog } from "./Dialog";
import { Icon, type IconName } from "./Icon";

const DAY = 86_400_000;
const DURATIONS = [["1 hour", 1], ["1 day", 24], ["7 days", 168], ["30 days", 720]] as const;
type Link = { token: string; expires: number; edit: number };
const when = (t: number) => new Date(t).toLocaleString([], {
  day: "numeric", month: "short", hour: "numeric", minute: "2-digit", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
});
// What <input type="datetime-local"> reads and writes: local time without a zone
const toField = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

// Create links, see the active ones, change when they end, cancel them. Only people who manage the board see existing links;
// anyone else sees the ones they just made.
export function ShareDialog({ boardId, name, owner, members, onClose }: { boardId: string; name: string; owner: boolean; members?: string; // who can open it without a share link, when that isn't everyone with an account
  onClose: () => void }) {
  const [edit, setEdit] = useState(true);
  const [hours, setHours] = useState(24);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Link[]>([]);
  const [copied, setCopied] = useState(""); // the address copied last
  const [changing, setChanging] = useState(""); // token of the link whose end is being changed
  const path = `/api/boards/${boardId}/shares`;
  const boardUrl = `${location.origin}/#board=${boardId}`;
  const shareUrl = (token: string) => `${location.origin}/#share=${token}`;
  useEffect(() => { if (owner) api(path).then(setLinks, (e) => setError(e.message)); }, []);

  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => setCopied(url));
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try { await job(); setError(""); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const create = () => run(async () => {
    const { token, expires } = await api(`/api/boards/${boardId}/share`, { hours, edit });
    setLinks((all) => [{ token, expires, edit: +edit }, ...all]);
    await copy(shareUrl(token)).catch(() => {}); // not allowed here: the link's own copy button still is
  });
  const cancel = (l: Link) => {
    if (!confirm("Cancel this link? Anyone using it is disconnected right away.")) return;
    run(async () => { await api(`${path}/${l.token}`, undefined, "DELETE"); setLinks((all) => all.filter((x) => x !== l)); });
  };
  const change = (l: Link, value: string) => run(async () => {
    const { expires } = await api(`${path}/${l.token}`, { expires: new Date(value).getTime() }, "PATCH");
    setLinks((all) => all.map((x) => (x.token === l.token ? { ...x, expires } : x)));
    setChanging("");
  });
  const copyButton = (url: string, what: string) => (
    <button className="icon" title={copied === url ? "Copied" : "Copy link"} aria-label={copied === url ? `Copied ${what}` : `Copy ${what}`}
      onClick={() => copy(url).catch(() => prompt("Copy this link", url))}><Icon name={copied === url ? "check" : "copy"} /></button>
  );

  return (
    <Dialog title={`Share “${name}”`} onClose={onClose}>
      <section className="share-new">
        <p className="hint">People open the link and enter a name. They don't need an account.</p>
        <div className="row">
          <fieldset className="segments">
            <legend className="sr-only">People with the link</legend>
            <label><input type="radio" name="edit" checked={edit} onChange={() => setEdit(true)} /><Icon name="edit" />Can edit</label>
            <label><input type="radio" name="edit" checked={!edit} onChange={() => setEdit(false)} /><Icon name="eye" />Can view</label>
          </fieldset>
          <select value={hours} onChange={(e) => setHours(+e.target.value)} aria-label="Link ends after">
            {DURATIONS.map(([label, h]) => <option key={h} value={h}>For {label}</option>)}
          </select>
        </div>
        <button className="primary" disabled={busy} onClick={create}>Create and copy link</button>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      <section>
        <h3>Links to this board</h3>
        <ul className="links">
          {links.map((l) => (
            <li key={l.token}>
              <LinkInfo icon={l.edit ? "edit" : "eye"} title={l.edit ? "Can edit" : "Can view"}>Ends {when(l.expires)}</LinkInfo>
              {copyButton(shareUrl(l.token), "link")}
              {owner && <>
                <button className="icon" title="Change when it ends" aria-label="Change when it ends" aria-expanded={changing === l.token}
                  onClick={() => setChanging(changing === l.token ? "" : l.token)}><Icon name="clock" /></button>
                <button className="icon remove" title="Cancel link" aria-label="Cancel link" disabled={busy} onClick={() => cancel(l)}><Icon name="trash" /></button>
              </>}
              {changing === l.token && (
                <form onSubmit={(e) => { e.preventDefault(); change(l, String(new FormData(e.currentTarget).get("ends"))); }}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setChanging(""); } }}>
                  <label>Ends<input name="ends" type="datetime-local" required autoFocus defaultValue={toField(l.expires)} min={toField(Date.now() + 60_000)} max={toField(Date.now() + 365 * DAY)} /></label>
                  <button className="primary" disabled={busy}>Save</button>
                </form>
              )}
            </li>
          ))}
          <li>
            {members ? <LinkInfo icon="people" title={members}>Need no share link</LinkInfo> : <LinkInfo icon="people" title="People with an account">Can edit, never ends</LinkInfo>}
            {copyButton(boardUrl, members ? "link for members" : "link for people with an account")}
          </li>
        </ul>
        <p className="sr-only" role="status">{copied && "Link copied"}</p>
      </section>
    </Dialog>
  );
}

const LinkInfo = ({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) => (
  <><Icon name={icon} /><p>{title}<span className="hint">{children}</span></p></>
);
