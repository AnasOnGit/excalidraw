import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Board } from "./Board";
import { api, setPendingFile } from "./api";
import "./app.css";

const route = (): Record<string, string> => {
  const params = new URLSearchParams(location.hash.slice(1));
  // Coming back from Excalidraw's public library site: reopen the last board, which then installs the library
  if (params.has("addLibrary") && !params.has("board") && !params.has("share") && localStorage.lastBoard) {
    const [key, value] = localStorage.lastBoard.split("=");
    params.set(key, value);
    history.replaceState({}, "", "#" + params);
  }
  return Object.fromEntries(params);
};

function App() {
  const [hash, setHash] = useState(route);
  const [me, setMe] = useState<{ email: string } | null | undefined>(undefined);
  useEffect(() => {
    const on = () => setHash(route());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => { api("/api/me").then(setMe, () => setMe(null)); }, []);

  if (me === undefined) return null;
  if (hash.share) return <Shared key={hash.share} token={hash.share} accountName={me?.email.split("@")[0]} />;
  if (!me) return <Auth onDone={setMe} />;
  if (hash.board) return <Board key={hash.board} boardId={hash.board} username={me.email.split("@")[0]} />;
  return <Boards email={me.email} onLogout={() => location.reload()} />;
}

// Someone opening a share link. If it allows editing, they only need to give a name.
function Shared({ token, accountName }: { token: string; accountName?: string }) {
  const [share, setShare] = useState<{ name: string; edit: number } | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(accountName ?? "");
  useEffect(() => { api(`/api/share/${token}`).then(setShare, (e) => setError(e.message)); }, []);

  if (error) return <main className="page narrow"><h1>{error}</h1></main>;
  if (!share) return null;
  if (!share.edit || name) return <Board shareToken={token} view={!share.edit} username={name} />;
  return (
    <main className="page narrow">
      <h1>Join “{share.name}”</h1>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        const n = String(new FormData(e.currentTarget).get("name")).trim();
        if (n) setName(localStorage.guestName = n);
      }}>
        <label>Your name<input name="name" required maxLength={40} autoFocus autoComplete="nickname" defaultValue={localStorage.guestName} /></label>
        <button className="primary">Join</button>
      </form>
      <p className="muted">Others on the board will see this name. No account needed.</p>
    </main>
  );
}

function Auth({ onDone }: { onDone: (me: { email: string }) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try { onDone(await api(`/api/${mode}`, { email: f.get("email"), password: f.get("password") })); }
    catch (x: any) { setError(x.message); }
  };
  return (
    <main className="page narrow">
      <h1>{mode === "login" ? "Sign in" : "Create account"}</h1>
      <form onSubmit={submit} className="stack">
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={8}
          autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">{mode === "login" ? "Sign in" : "Sign up"}</button>
      </form>
      <p>
        {mode === "login" ? "No account? " : "Have an account? "}
        <button className="link" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
          {mode === "login" ? "Sign up" : "Sign in"}
        </button>
      </p>
    </main>
  );
}

function Boards({ email, onLogout }: { email: string; onLogout: () => void }) {
  const [boards, setBoards] = useState<{ id: string; name: string; created: number }[]>([]);
  const [error, setError] = useState("");
  const load = () => api("/api/boards").then(setBoards, (e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const create = async (name: string, file?: File) => {
    try {
      const b = await api("/api/boards", { name });
      setPendingFile(file ?? null);
      location.hash = "board=" + b.id;
    } catch (e: any) { setError(e.message); }
  };
  const remove = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"? This can't be undone.`)) return;
    await api(`/api/boards/${id}`, undefined, "DELETE").catch((e) => setError(e.message));
    load();
  };

  return (
    <main className="page">
      <header className="row">
        <h1>Boards</h1>
        <span className="muted">{email}</span>
        <button onClick={() => api("/api/logout", {}).then(onLogout)}>Sign out</button>
      </header>
      <div className="row">
        <button className="primary" onClick={() => create(prompt("Board name", "Untitled") ?? "Untitled")}>New board</button>
        <label className="button">
          Open .excalidraw file
          <input type="file" accept=".excalidraw,.json,application/json" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) create(f.name.replace(/\.(excalidraw|json)$/i, ""), f); }} />
        </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="boards">
        {boards.map((b) => (
          <li key={b.id}>
            <a href={"#board=" + b.id}>{b.name}</a>
            <span className="muted">{new Date(b.created).toLocaleDateString()}</span>
            <button className="link danger" onClick={() => remove(b.id, b.name)}>Delete</button>
          </li>
        ))}
        {!boards.length && <li className="muted">No boards yet.</li>}
      </ul>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
