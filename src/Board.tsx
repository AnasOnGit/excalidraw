import { useEffect, useRef, useState } from "react";
import { Excalidraw, reconcileElements, CaptureUpdateAction, loadFromBlob, useHandleLibrary } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api, takePendingFile } from "./api";

// boardId: signed-in user. shareToken: guest with a link, who may only view unless the link allows editing.
type Props = { boardId: string; username: string; shareToken?: undefined; view?: false } | { shareToken: string; username: string; view: boolean; boardId?: undefined };

// Shape library: saved to the signed-in user's account, or in the browser for guests
const accountLibrary = {
  load: () => api("/api/library"),
  save: ({ libraryItems }: { libraryItems: unknown }) => api("/api/library", { libraryItems }, "PUT"),
};
const guestLibrary = {
  load: async () => JSON.parse(localStorage.guestLibrary ?? "null"),
  save: async (data: unknown) => { localStorage.guestLibrary = JSON.stringify(data); },
};

export function Board({ boardId, username, shareToken, view = false }: Props) {
  const library = boardId ? accountLibrary : guestLibrary;
  const [xapi, setXapi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [info, setInfo] = useState<{ name: string; expires?: number } | null>(null);
  const [ended, setEnded] = useState("");
  const [sharing, setSharing] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const known = useRef(new Map<string, any>()); // element id -> last version the server has
  const uploaded = useRef(new Set<string>()); // image ids the server has (or is being sent)
  const requested = useRef(new Set<string>()); // image ids asked for recently

  useHandleLibrary({
    excalidrawAPI: view ? null : xapi,
    adapter: {
      load: library.load,
      save: (data) => library.save(data).catch((e: any) => {
        xapi?.setToast({ message: `Library not saved: ${e.message}` });
        throw e;
      }),
    },
  });
  useEffect(() => { if (!view) localStorage.lastBoard = boardId ? `board=${boardId}` : `share=${shareToken}`; }, []); // where library installs return to

  useEffect(() => {
    api(shareToken ? `/api/share/${shareToken}` : `/api/boards/${boardId}`).then(setInfo, (e) => setEnded(e.message));
  }, [boardId, shareToken]);

  const sync = () => {
    if (view || !xapi || ws.current?.readyState !== WebSocket.OPEN) return;
    const scene = xapi.getSceneElementsIncludingDeleted();
    const inScene = new Set(scene.map((e) => e.id));
    const changed: any[] = scene.filter((e) => known.current.get(e.id)?.version !== e.version);
    // Elements that vanished from the scene (e.g. a file was opened over it) are sent as deleted
    for (const [id, e] of known.current)
      if (!inScene.has(id) && !e.isDeleted)
        changed.push({ ...e, isDeleted: true, version: e.version + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: Date.now() });
    if (!changed.length) return;
    for (const e of changed) known.current.set(e.id, { ...e }); // copy: Excalidraw mutates elements in place
    ws.current.send(JSON.stringify({ type: "elements", elements: changed }));
  };

  // Upload images only we have, download ones we're missing. Failures are retried on a later change.
  const syncFiles = () => {
    if (!xapi) return;
    const have = xapi.getFiles();
    const base = shareToken ? `/api/share/${shareToken}/files/` : `/api/boards/${boardId}/files/`;
    for (const e of xapi.getSceneElements()) {
      if (e.type !== "image" || !e.fileId) continue;
      const id = e.fileId;
      const file = have[id];
      if (file) {
        if (view || uploaded.current.has(id)) continue;
        uploaded.current.add(id);
        api(base + id, { dataURL: file.dataURL }, "PUT").catch((x) => {
          xapi.setToast({ message: `Image not saved: ${x.message}` });
          setTimeout(() => uploaded.current.delete(id), 10_000);
        });
      } else if (!requested.current.has(id)) {
        requested.current.add(id);
        api(base + id).then(({ dataURL }) => {
          uploaded.current.add(id);
          xapi.addFiles([{ id, dataURL, mimeType: dataURL.slice(5, dataURL.indexOf(";")), created: Date.now() }]);
        }, () => setTimeout(() => requested.current.delete(id), 10_000)); // usually: still being uploaded
      }
    }
  };

  useEffect(() => {
    if (!xapi || !info) return;
    const collaborators = new Map<any, any>();
    let stopped = false;
    let first = true;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = (ws.current = new WebSocket(`${proto}://${location.host}/ws/${shareToken ? "share/" + shareToken : "board/" + boardId}`));
      sock.onopen = sync;
      sock.onclose = (e) => {
        if (e.code === 4001) setEnded("This link has expired.");
        else if (e.code === 4004) setEnded("This board was deleted.");
        else if (!stopped) setTimeout(connect, 2000);
      };
      sock.onmessage = async ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.type === "elements") {
          for (const e of msg.elements) known.current.set(e.id, { ...e });
          const elements = reconcileElements(xapi.getSceneElementsIncludingDeleted(), msg.elements, xapi.getAppState());
          xapi.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
          if (first) {
            first = false;
            xapi.scrollToContent(undefined, { fitToContent: true });
            const file = boardId && takePendingFile();
            if (file) await openFile(file);
          }
          sync(); // push back local edits that won the merge
          syncFiles();
        } else if (msg.type === "file") {
          requested.current.delete(msg.id);
          syncFiles();
        } else if (msg.type === "pointer") {
          collaborators.set(msg.id, { pointer: msg.pointer, button: msg.button, username: msg.username });
          xapi.updateScene({ collaborators: new Map(collaborators) });
        } else if (msg.type === "leave") {
          collaborators.delete(msg.id);
          xapi.updateScene({ collaborators: new Map(collaborators) });
        }
      };
    };
    connect();
    return () => { stopped = true; ws.current?.close(); };
  }, [xapi, info]);

  const openFile = async (file: Blob) => {
    if (!xapi) return;
    try {
      const scene = await loadFromBlob(file, null, null);
      xapi.addFiles(Object.values(scene.files ?? {}));
      xapi.updateScene({ elements: scene.elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      xapi.scrollToContent(undefined, { fitToContent: true });
    } catch {
      alert("That file couldn't be opened as an Excalidraw drawing.");
    }
  };

  if (ended) return <main className="page narrow"><h1>{ended}</h1>{boardId && <p><a href="#">Go to boards</a></p>}</main>;

  return (
    <div style={{ height: "100%", position: "relative" }}>
      {info?.expires && (
        <div className="banner">{view ? "View only" : `Editing as ${username}`} · {info.name} · link expires {new Date(info.expires).toLocaleString()}</div>
      )}
      <Excalidraw
        excalidrawAPI={setXapi}
        isCollaborating={!view}
        viewModeEnabled={view}
        name={info?.name}
        onChange={() => { sync(); syncFiles(); }}
        onPointerUpdate={({ pointer, button }) =>
          !view && ws.current?.readyState === WebSocket.OPEN &&
          ws.current.send(JSON.stringify({ type: "pointer", pointer, button, username }))}
        renderTopRightUI={() => !boardId ? null : (
          <div className="row">
            <a className="button" href="#">Boards</a>
            <button className="primary" onClick={() => setSharing(true)}>Share</button>
          </div>
        )}
      />
      {sharing && boardId && <ShareDialog boardId={boardId} onClose={() => setSharing(false)} />}
    </div>
  );
}

const DURATIONS = [["1 hour", 1], ["1 day", 24], ["7 days", 168], ["30 days", 720]] as const;

function ShareDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const [edit, setEdit] = useState(true);
  const [hours, setHours] = useState(24);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const editLink = `${location.origin}/#board=${boardId}`;
  const create = async () => {
    try {
      const { token } = await api(`/api/boards/${boardId}/share`, { hours, edit });
      setLink(`${location.origin}/#share=${token}`);
    } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog stack" role="dialog" aria-label="Share board" onClick={(e) => e.stopPropagation()}>
        <h2>Share</h2>
        <section className="stack">
          <strong>Link for anyone, no account needed</strong>
          <div className="row">
            <select value={edit ? "edit" : "view"} onChange={(e) => { setEdit(e.target.value === "edit"); setLink(""); }} aria-label="People with the link">
              <option value="edit">Can edit</option>
              <option value="view">Can view</option>
            </select>
            <select value={hours} onChange={(e) => { setHours(+e.target.value); setLink(""); }} aria-label="Link expires after">
              {DURATIONS.map(([label, h]) => <option key={h} value={h}>Expires in {label}</option>)}
            </select>
            <button className="primary" onClick={create}>Create link</button>
          </div>
          {link && <CopyField value={link} />}
          {error && <p className="error" role="alert">{error}</p>}
        </section>
        <section className="stack">
          <strong>Permanent edit link, for people with an account</strong>
          <CopyField value={editLink} />
        </section>
        <button onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="row">
      <input readOnly value={value} onFocus={(e) => e.target.select()} aria-label="Link" />
      <button onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}
