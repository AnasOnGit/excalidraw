import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu } from "./Menu";

// A workspace is a set of boards and folders its members share. "" stands for the person's own boards.
export type Role = "owner" | "editor" | "viewer";
export type Team = { id: string; name: string; role: Role };
type Member = { id: string; name: string; email: string | null; role: Role; you: number };
type Invite = { token: string; role: Role; expires: number };

const ROLES: Record<Role, [string, string]> = { owner: ["Owner", "Manages everything"], editor: ["Editor", "Draws and organizes"], viewer: ["Viewer", "Can only look"] };
const subscribe = (fn: () => void) => { addEventListener("workspace", fn); return () => removeEventListener("workspace", fn); };
export const useWorkspace = () => useSyncExternalStore(subscribe, () => localStorage.workspace ?? "") as string;
export const setWorkspace = (id: string) => { localStorage.workspace = id; dispatchEvent(new Event("workspace")); };
export const inWorkspace = (path: string, id: string) => (id ? `${path}?workspace=${id}` : path);

type MenuProps = { teams: Team[]; personal: string; workspace: string; onSwitch: () => void; onOpen: (dialog: "newTeam" | "team" | "renameTeam" | "deleteTeam") => void };
export function WorkspaceMenu({ teams, personal, workspace, onSwitch, onOpen }: MenuProps) {
  const team = teams.find((t) => t.id === workspace);
  const name = team?.name ?? (workspace ? "Workspace" : personal);
  const owner = !workspace || team?.role === "owner";
  return (
    <Menu label={`Workspace: ${name}. Switch or manage`} trigger={<><span>{name}</span><Icon name="expand" /></>}>
      {[{ id: "", name: personal }, ...teams].map((t) => (
        <button key={t.id} aria-pressed={t.id === workspace} onClick={() => { if (t.id !== workspace) { setWorkspace(t.id); onSwitch(); } }}>
          <Icon name={t.id === workspace ? "check" : t.id ? "people" : "person"} /><span className="cut">{t.name}</span>
        </button>
      ))}
      <hr />
      {owner && <button onClick={() => onOpen("renameTeam")}><Icon name="edit" /><span className="cut">Rename “{name}”</span></button>}
      {team && <button onClick={() => onOpen("team")}><Icon name="people" />{owner ? "Invite and manage members" : "Members"}</button>}
      {team && owner && <button className="danger" onClick={() => onOpen("deleteTeam")}><Icon name="trash" /><span className="cut">Delete “{name}”</span></button>}
      <hr />
      <button onClick={() => onOpen("newTeam")}><Icon name="plus" />New workspace</button>
    </Menu>
  );
}

export function DeleteWorkspace({ team, onDone, onClose }: { team: Team; onDone: () => void; onClose: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={`Delete “${team.name}”?`} onClose={onClose}>
      <p>Everyone in it loses the workspace. No boards are deleted: each one goes back to the personal workspace of the person who made it. You can't undo this.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        <button onClick={onClose}>Keep workspace</button>
        <button className="destructive" disabled={busy} onClick={() => { setBusy(true); api(`/api/workspaces/${team.id}`, undefined, "DELETE").then(() => { setWorkspace(""); onDone(); }, (e) => { setError(e.message); setBusy(false); }); }}>Delete workspace</button>
      </footer>
    </Dialog>
  );
}

export function WorkspaceDialog({ team, onChange, onClose }: { team: Team; onChange: () => void; onClose: () => void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [role, setRole] = useState<Role>("editor");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const path = `/api/workspaces/${team.id}`, owner = team.role === "owner";
  const load = async () => {
    setMembers(await api(path + "/members"));
    if (owner) setInvites(await api(path + "/invites"));
  };
  useEffect(() => { load().catch((e) => setError(e.message)); }, []);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try { await job(); setError(""); } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const urlOf = (token: string) => `${location.origin}/#join=${token}`;
  const copy = (token: string) => navigator.clipboard.writeText(urlOf(token)).then(() => setCopied(token));
  const invite = () => run(async () => {
    const made: Invite = await api(path + "/invites", { role });
    setInvites((all) => [made, ...all]);
    await copy(made.token).catch(() => {}); // not allowed here: the link's own copy button still is
  });
  const change = (m: Member, to: Role) => {
    if (m.you && !confirm("Stop being an owner? Only another owner can make you one again.")) return;
    run(async () => { await api(`${path}/members/${m.id}`, { role: to }, "PATCH"); if (m.you) { onChange(); onClose(); } else await load(); });
  };
  const leave = (m: Member) => {
    if (!confirm(m.you ? `Leave “${team.name}”? Your private boards move to your personal workspace. The boards you shared stay here.` : `Remove ${m.name}? They lose access right away. Boards they shared stay here.`)) return;
    run(async () => {
      await api(`${path}/members/${m.id}`, undefined, "DELETE");
      if (!m.you) return load();
      setWorkspace("");
      onClose();
    });
  };
  const me = members.find((m) => m.you), onlyOwner = owner && members.filter((m) => m.role === "owner").length === 1;

  return (
    <Dialog title={team.name} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {owner && (
        <section className="invite">
          <h3>Invite people</h3>
          <p className="hint">Anyone with the link can join after signing in. It works for 7 days.</p>
          <fieldset className="segments">
              <legend className="sr-only">People who join are</legend>
              {(["editor", "viewer"] as const).map((r) => <label key={r}><input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} /><Icon name={r === "editor" ? "edit" : "eye"} />{ROLES[r][0]}</label>)}
            </fieldset>
            <button className="primary" disabled={busy} onClick={invite}>Create and copy link</button>
          <ul className="links">
            {invites.map((i) => (
              <li key={i.token}>
                <Icon name={i.role === "editor" ? "edit" : "eye"} />
                <p>{ROLES[i.role][0]} invitation<span className="hint">Ends {new Date(i.expires).toLocaleDateString([], { day: "numeric", month: "short" })}</span></p>
                <button className="icon" title={copied === i.token ? "Copied" : "Copy link"} aria-label={copied === i.token ? "Copied invitation" : "Copy invitation"} onClick={() => copy(i.token).catch(() => prompt("Copy this link", urlOf(i.token)))}><Icon name={copied === i.token ? "check" : "copy"} /></button>
                <button className="icon remove" title="Cancel invitation" aria-label="Cancel invitation" disabled={busy} onClick={() => run(async () => { await api(`${path}/invites/${i.token}`, undefined, "DELETE"); setInvites((all) => all.filter((x) => x !== i)); })}><Icon name="trash" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>Members</h3>
        <ul className="links members">
          {members.map((m) => (
            <li key={m.id}>
              <span className="avatar" aria-hidden="true">{[...m.name][0]?.toUpperCase()}</span>
              <p>{m.name}{!!m.you && " (you)"}<span className="hint">{m.email ?? ROLES[m.role][1]}</span></p>
              {owner && !(m.you && onlyOwner)
                ? <select aria-label={`Role of ${m.name}`} title={ROLES[m.role][1]} value={m.role} disabled={busy} onChange={(e) => change(m, e.target.value as Role)}>{Object.entries(ROLES).map(([r, [label]]) => <option key={r} value={r}>{label}</option>)}</select>
                : <span className="hint">{ROLES[m.role][0]}</span>}
              {owner && !m.you && <button className="icon remove" title={`Remove ${m.name}`} aria-label={`Remove ${m.name}`} disabled={busy} onClick={() => leave(m)}><Icon name="close" /></button>}
            </li>
          ))}
        </ul>
        <p className="sr-only" role="status">{copied && "Link copied"}</p>
      </section>
      {me && !onlyOwner && <footer><button disabled={busy} onClick={() => leave(me)}>Leave workspace</button></footer>}
    </Dialog>
  );
}
