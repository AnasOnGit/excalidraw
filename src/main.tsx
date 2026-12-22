import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Board } from "./Board";
import { Home, Scribble } from "./Home";
import { LocalBoard } from "./LocalBoard";
import { Workspace } from "./Sidebar";
import { Trash } from "./Trash";
import { Loading } from "./loading";
import { api, type Me } from "./api";
import { setWorkspace, type Team } from "./workspaces";
import { sendDrafts, startOffline } from "./offline";
import "./cursor";
import "./font";
import "./app.css";

const route = (): Record<string, string> => {
  const params = new URLSearchParams(location.hash.slice(1));
  // Coming back from Excalidraw's public library site: reopen the last board, which then installs the library
  if (params.has("addLibrary") && !params.has("board") && !params.has("share") && !params.has("local") && localStorage.lastBoard) {
    const [key, value] = localStorage.lastBoard.split("=");
    params.set(key, value);
    history.replaceState({}, "", "#" + params);
  }
  return Object.fromEntries(params);
};

function App() {
  const [hash, setHash] = useState(route);
  const [me, setAccount] = useState<Me | null | undefined>(undefined);
  // While a new version rolls out, an older server can answer without a name
  const setMe = (m: Me) => setAccount({ ...m, name: m.name || m.email.split("@")[0] });
  useEffect(() => {
    const on = () => {
      dispatchEvent(new Event("leaving")); // an open board sends its last edits while its drawing still exists
      setHash(route());
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    sendDrafts();
    addEventListener("online", sendDrafts);
    return () => removeEventListener("online", sendDrafts);
  }, []);
  useEffect(() => { api("/api/me").then(setMe).catch(() => setAccount(null)); }, []);

  if (me === undefined) return <Loading />;
  const rename = async (name: string) => setMe(await api("/api/me", { name }, "PATCH"));
  if (hash.share) return <Shared key={hash.share} token={hash.share} accountName={me?.name} onRename={me ? rename : undefined} />;
  if (hash.join) return <Join token={hash.join} me={me} onMe={setMe} />;
  // New visitors start drawing right away; signing in is one click from there
  if (hash.local !== undefined || (!me && !hash.board && hash.login === undefined)) return me ? <Workspace><LocalBoard signedIn /></Workspace> : <LocalBoard signedIn={false} />;
  if (!me) return <Auth onDone={setMe} />;
  if (hash.board) return <Workspace current={hash.board}><Board key={hash.board} boardId={hash.board} username={me.name} onName={rename} /></Workspace>;
  if (hash.trash !== undefined) return <Trash />;
  return <Home me={me} onMe={setMe} folder={hash.folder ?? ""} />;
}

// Someone opening a share link. If it allows editing, they only need to give a name.
function Shared({ token, accountName, onRename }: { token: string; accountName?: string; onRename?: (name: string) => Promise<void> }) {
  const [share, setShare] = useState<{ name: string; edit: number } | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(accountName ?? "");
  useEffect(() => { api(`/api/share/${token}`).then(setShare, (e) => setError(e.message)); }, []);

  if (error) return <Welcome><h1>{error}</h1><p className="hint">Ask the person who sent it for a new link.</p></Welcome>;
  if (!share) return <Loading text="Opening board…" />;
  if (!share.edit || name) return <Board shareToken={token} view={!share.edit} username={name}
    onName={async (n) => { if (onRename) await onRename(n); else localStorage.guestName = n; setName(n); }} />;
  return (
    <Welcome>
      <h1>Join “{share.name}”</h1>
      <form onSubmit={(e) => {
        e.preventDefault();
        const n = String(new FormData(e.currentTarget).get("name")).trim();
        if (n) setName(localStorage.guestName = n);
      }}>
        <label>Your name<input name="name" required maxLength={40} autoFocus autoComplete="nickname" defaultValue={localStorage.guestName} /></label>
        <button className="primary">Join board</button>
      </form>
      <p className="hint">Others on the board will see this name. You don't need an account.</p>
    </Welcome>
  );
}

// Someone opening an invitation to a workspace
function Join({ token, me, onMe }: { token: string; me: Me | null; onMe: (me: Me) => void }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { api(`/api/invites/${token}`).then(setTeam, (e) => setError(e.message)); }, []);
  if (!team) return error ? <Welcome><h1>{error}</h1><p className="hint">Ask the person who sent it for a new one.</p></Welcome> : <Loading />;
  if (!me) return <Auth onDone={onMe} joining={team.name} />;
  return (
    <Welcome>
      <h1>Join “{team.name}”</h1>
      <p className="hint">{team.role === "viewer" ? "You'll see the workspace's boards, but you can't change them." : "You'll be able to draw on the workspace's boards and organize them."}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" onClick={() => api(`/api/invites/${token}`, {}).then(() => { setWorkspace(team.id); location.hash = ""; }, (e) => setError(e.message))}>Join workspace</button>
      <p className="hint">You're signed in as {me.email}.</p>
    </Welcome>
  );
}

function Welcome({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
  return (
    <main className="welcome">
      <section className="panel">
        <div className="brand"><img src="/favicon.svg" alt="" />Excalidraw</div>
        <div className="panel-body">{children}</div>
        <footer>{foot}</footer>
      </section>
      <aside><Scribble /></aside>
    </main>
  );
}

function Auth({ onDone, joining }: { onDone: (me: Me) => void; joining?: string }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const signup = mode === "signup";
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try { onDone(await api(`/api/${mode}`, Object.fromEntries(new FormData(e.currentTarget)))); }
    catch (x: any) { setError(x.message); setBusy(false); }
  };
  return (
    <Welcome foot={<>Just want to sketch? <a href="#local">Draw without an account</a></>}>
      <div className="intro">
        <h1>{joining ? `${signup ? "Create an account" : "Sign in"} to join “${joining}”` : signup ? "Create your account" : "Sign in to your boards"}</h1>
        <p className="hint">
          {signup ? "Already have an account? " : "New here? "}
          <button className="link" onClick={() => { setMode(signup ? "login" : "signup"); setError(""); }}>{signup ? "Sign in" : "Create an account"}</button>
        </p>
      </div>
      <form onSubmit={submit}>
        {signup && <label>Your name<input name="name" required maxLength={40} autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <div className="field">
          <label htmlFor="password">Password</label>
          <div className="password">
            <input id="password" name="password" type={shown ? "text" : "password"} required minLength={8}
              autoComplete={signup ? "new-password" : "current-password"} aria-describedby={signup ? "password-hint" : undefined} />
            <button type="button" className="link" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button>
          </div>
          {signup && <small className="hint" id="password-hint">At least 8 characters</small>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{signup ? "Create account" : "Sign in"}</button>
      </form>
    </Welcome>
  );
}

startOffline();
createRoot(document.getElementById("root")!).render(<App />);
