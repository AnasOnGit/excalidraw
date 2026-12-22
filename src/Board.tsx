import { useEffect, useRef, useState, type RefObject } from "react";
import { Excalidraw, reconcileElements, CaptureUpdateAction, loadFromBlob, useHandleLibrary } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api, takePendingFile } from "./api";
import { Comments } from "./Comments";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { EditorMenu, HomeLink, useLanguage } from "./editor";
import { usePresent } from "./Present";
import { useTheme } from "./theme";
import { dropImage, getImage, putImage } from "./local";

// boardId: signed-in user. shareToken: guest with a link, who may only view unless the link allows editing.
type SaveState = "saved" | "unsaved" | "saving" | "failed" | "offline";
const SAVE_LABEL: Record<SaveState, string> = { saved: "Saved", unsaved: "Save now", saving: "Saving", failed: "Not saved. Try again", offline: "Reconnecting" };

type Props = { boardId: string; username: string; shareToken?: undefined; view?: false } | { shareToken: string; username: string; view: boolean; boardId?: undefined };

// Shape library: saved to the signed-in user's account, or in the browser for guests
const accountLibrary = {
  load: () => api("/api/library"),
  save: ({ libraryItems }: { libraryItems: unknown }) => api("/api/library", { libraryItems }, "PUT"),
};
export const guestLibrary = {
  load: async () => JSON.parse(localStorage.guestLibrary ?? "null"),
  save: async (data: unknown) => { localStorage.guestLibrary = JSON.stringify(data); },
};

// Scrolling while the wheel button is held zooms around the pointer, as on excalidraw.com.
// Newer than the published editor (0.18.1), which ignores the wheel while panning; drop this once a release has it.
export function useWheelZoom(xapi: ExcalidrawImperativeAPI | null, wrapper: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = wrapper.current;
    if (!xapi || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.buttons & 4) || !(e.target instanceof HTMLCanvasElement)) return;
      e.preventDefault();
      e.stopPropagation();
      const s = xapi.getAppState();
      const zoom = s.zoom.value;
      const sign = Math.sign(e.deltaY), size = Math.abs(e.deltaY);
      // Same step as the editor's ctrl/cmd + wheel
      const next = Math.min(30, Math.max(0.1, zoom - (sign * Math.min(size, 10)) / 100 - Math.log10(Math.max(1, zoom)) * sign * Math.min(1, size / 20)));
      const x = e.clientX - s.offsetLeft, y = e.clientY - s.offsetTop;
      xapi.updateScene({
        appState: { zoom: { value: next as typeof zoom }, scrollX: s.scrollX + x / next - x / zoom, scrollY: s.scrollY + y / next - y / zoom },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    };
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => el.removeEventListener("wheel", onWheel, { capture: true });
  }, [xapi]);
}

export function Board({ boardId, username, shareToken, view = false }: Props) {
  const library = boardId ? accountLibrary : guestLibrary;
  const [xapi, setXapi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [info, setInfo] = useState<{ name: string; expires?: number; owner?: boolean } | null>(null);
  const [theme, setTheme] = useTheme();
  const [lang, setLang] = useLanguage();
  const [ended, setEnded] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsRevision, setCommentsRevision] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("offline");
  const syncTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointerMsg = useRef<object>({});
  const wrapper = useRef<HTMLDivElement>(null);
  const ws = useRef<WebSocket | null>(null);
  const known = useRef(new Map<string, any>()); // element id -> last version the server has
  const uploaded = useRef(new Set<string>()); // image ids the server has (or is being sent)
  // Edits the server hasn't stored yet, kept in this browser too: closing the tab offline or a server restart can't lose them.
  // They are merged by element version when the board is next opened, so an old copy never undoes newer work.
  const draftKey = `draft:${boardId ?? shareToken}`;
  const draft = useRef<Map<string, { at: number; e: any }>>(null);
  if (!draft.current) {
    let saved: any[] = [];
    try { saved = JSON.parse(localStorage[draftKey] ?? "[]"); } catch { /* unreadable: start clean */ }
    draft.current = new Map(view ? [] : saved.map((e) => [e.id, { at: 0, e }]));
  }
  const writeDraft = () => {
    try {
      if (draft.current!.size) localStorage[draftKey] = JSON.stringify([...draft.current!.values()].map((d) => d.e));
      else localStorage.removeItem(draftKey);
    } catch { /* storage full: the server still gets the edits */ }
  };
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

  useWheelZoom(xapi, wrapper);
  const [present, presentation] = usePresent(xapi);

  const infoUrl = shareToken ? `/api/share/${shareToken}` : `/api/boards/${boardId}`;
  useEffect(() => {
    api(infoUrl).then(setInfo, (e) => setEnded(e.message));
  }, [boardId, shareToken]);

  const sync = () => {
    if (view || !xapi) return;
    const scene = xapi.getSceneElementsIncludingDeleted();
    const inScene = new Set(scene.map((e) => e.id));
    const changed: any[] = scene.filter((e) => known.current.get(e.id)?.version !== e.version);
    // Elements that vanished from the scene (e.g. a file was opened over it) are sent as deleted
    for (const [id, e] of known.current)
      if (!inScene.has(id) && !e.isDeleted)
        changed.push({ ...e, isDeleted: true, version: e.version + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: Date.now() });
    if (!changed.length) return;
    for (const e of changed) draft.current!.set(e.id, { at: Date.now(), e: { ...e } });
    writeDraft();
    if (ws.current?.readyState !== WebSocket.OPEN) return;
    for (const e of changed) known.current.set(e.id, { ...e }); // copy: Excalidraw mutates elements in place
    ws.current.send(JSON.stringify({ type: "elements", elements: changed }));
    setSaveState("unsaved");
  };

  // Dragging fires a change per mouse movement; sending ten a second looks the same and costs far fewer requests
  const queueSync = () => {
    syncTimer.current ??= setTimeout(() => { syncTimer.current = undefined; sync(); syncFiles(); }, 100);
  };
  const sendPointer = (msg: object) => {
    pointerMsg.current = { type: "pointer", username, ...msg };
    pointerTimer.current ??= setTimeout(() => {
      pointerTimer.current = undefined;
      if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(pointerMsg.current));
    }, 50);
  };
  const save = () => {
    if (view || ws.current?.readyState !== WebSocket.OPEN) return;
    sync();
    setSaveState("saving");
    ws.current.send(JSON.stringify({ type: "save" }));
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // The server saves every 30 seconds. If we haven't heard so by now, ask, which also reveals a restarted room.
  useEffect(() => {
    if (saveState !== "unsaved") return;
    const t = setTimeout(() => saveRef.current(), 40_000);
    return () => clearTimeout(t);
  }, [saveState]);
  useEffect(() => {
    if (view) return;
    // Ctrl/Cmd+S saves the board; saving to a file stays in the menu
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "s" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      saveRef.current();
    };
    addEventListener("keydown", onKey, { capture: true });
    return () => removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // Upload images only we have, download ones we're missing. Failures are retried on a later change.
  const syncFiles = () => {
    if (!xapi) return;
    const have = xapi.getFiles();
    const base = shareToken ? `/api/share/${shareToken}/files/` : `/api/boards/${boardId}/files/`;
    // The server deletes images some time after they leave the drawing, so one that comes back by undo is sent again
    const used = new Set<string>(xapi.getSceneElements().map((e: any) => e.fileId));
    for (const id of uploaded.current) if (!used.has(id)) uploaded.current.delete(id);
    for (const e of xapi.getSceneElements()) {
      if (e.type !== "image" || !e.fileId) continue;
      const id = e.fileId;
      const file = have[id];
      if (file) {
        if (view || uploaded.current.has(id)) continue;
        uploaded.current.add(id);
        const kept = putImage("draft:" + id, file).catch(() => {}); // until the server has it
        api(base + id, { dataURL: file.dataURL }, "PUT").then(() => kept.then(() => dropImage("draft:" + id)).catch(() => {}), (x) => {
          xapi.setToast({ message: `Image not saved: ${x.message}` });
          setTimeout(() => uploaded.current.delete(id), 10_000);
        });
      } else if (!requested.current.has(id)) {
        requested.current.add(id);
        (view ? Promise.resolve(undefined) : getImage("draft:" + id).catch(() => undefined)).then(async (kept) => {
          if (kept) { // never reached the server: show it, then upload it
            xapi.addFiles([kept]);
            return syncFiles();
          }
          const { dataURL } = await api(base + id);
          uploaded.current.add(id);
          xapi.addFiles([{ id, dataURL, mimeType: dataURL.slice(5, dataURL.indexOf(";")), created: Date.now() }]);
        }).catch(() => setTimeout(() => requested.current.delete(id), 10_000)); // usually: still being uploaded
      }
    }
  };

  useEffect(() => {
    if (!xapi || !info) return;
    const collaborators = new Map<any, any>();
    let stopped = false;
    let first = true;
    // Offline or server restarting: keep trying. Told no (link cancelled, signed out...): stop and say so.
    const retry = () => {
      if (stopped) return;
      api(infoUrl).then(() => !stopped && connect(), (e) => {
        if (stopped) return;
        if (e.status >= 400 && e.status < 500) setEnded(e.message);
        else setTimeout(retry, 2000);
      });
    };
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = (ws.current = new WebSocket(`${proto}://${location.host}/ws/${shareToken ? "share/" + shareToken : "board/" + boardId}`));
      let boot = "";
      let recovering = false;
      sock.onclose = (e) => {
        setSaveState("offline");
        if (e.code >= 4000) setEnded(e.reason);
        else if (!stopped) setTimeout(retry, 2000);
      };
      sock.onmessage = async ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.type === "elements") {
          // The whole scene: forget what we thought the server had, so anything it lost is sent again by sync() below
          if (msg.full) { known.current.clear(); boot = msg.boot; setCommentsRevision((n) => n + 1); }
          setSaveState(msg.full && msg.saved ? "saved" : "unsaved");
          for (const e of msg.elements) known.current.set(e.id, { ...e });
          if (msg.full && msg.saved) { // drop local copies the server has already stored
            for (const [id, d] of draft.current!) if (known.current.get(id)?.version >= d.e.version) draft.current!.delete(id);
            writeDraft();
          }
          const scene = xapi.getSceneElementsIncludingDeleted();
          const drawn = new Set(scene.map((e) => e.id));
          const local = first ? [...scene, ...[...draft.current!.values()].map((d) => d.e).filter((e) => !drawn.has(e.id))] : scene;
          const elements = reconcileElements(local as any, msg.elements, xapi.getAppState());
          xapi.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
          if (first) {
            first = false;
            xapi.scrollToContent(undefined, { fitToContent: true });
            const file = boardId && takePendingFile();
            if (file) await openFile(file);
          }
          sync(); // push back local edits that won the merge
          syncFiles();
          if (msg.full && recovering) { recovering = false; saveRef.current(); }
        } else if (msg.type === "saved") {
          if (msg.boot === boot) {
            setSaveState("saved");
            // Edits from the last few seconds may have been sent after this save, so they stay until the next one
            for (const [id, d] of draft.current!) if (d.at < Date.now() - 5000) draft.current!.delete(id);
            writeDraft();
          }
          else if (!view) { // the room restarted and may have lost unsaved edits
            recovering = true;
            sock.send('{"type":"scene"}');
          }
        } else if (msg.type === "savefailed") {
          setSaveState("failed");
        } else if (msg.type === "comments") {
          setCommentsRevision((n) => n + 1);
        } else if (msg.type === "ended") {
          setEnded(msg.reason);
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
    return () => {
      stopped = true;
      clearTimeout(syncTimer.current); // the editor is being torn down, so its scene must not be synced any more
      clearTimeout(pointerTimer.current);
      ws.current?.close();
    };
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

  if (ended) return <main className="welcome"><section><h1>{ended}</h1>{boardId ? <a className="button" href="#">Go to your boards</a> : <p className="hint">Ask the person who sent it for a new link.</p>}</section></main>;

  return (
    <div ref={wrapper} className="editor">
      {info?.expires && (
        <div className="banner" dir="ltr">{view ? "View only" : `Editing as ${username}`} on “{info.name}”, link expires {new Date(info.expires).toLocaleString()}</div>
      )}
      <Excalidraw
        excalidrawAPI={setXapi}
        autoFocus
        theme={theme}
        langCode={lang}
        UIOptions={{ canvasActions: { toggleTheme: true } }}
        isCollaborating={!view}
        viewModeEnabled={view}
        name={info?.name}
        onChange={(_, appState) => { setTheme(appState.theme); queueSync(); }}
        onPointerUpdate={({ pointer, button }) => { if (!view) sendPointer({ pointer, button }); }}
        renderTopRightUI={() => (
          <div className="board-bar">
            {!view && <button className={"save " + saveState} onClick={save} disabled={saveState !== "unsaved" && saveState !== "failed"}
              title={`${SAVE_LABEL[saveState]}. Saves by itself every 30 seconds and when you leave.`} aria-live="polite"><Icon name={saveState} /><span className="sr-only">{SAVE_LABEL[saveState]}</span></button>}
            <button title="Comments" aria-label="Comments" aria-expanded={commentsOpen} onClick={() => setCommentsOpen(!commentsOpen)}><Icon name="comment" /></button>
            {boardId && <button className="primary share" title="Share" aria-label="Share" onClick={() => setSharing(true)}><Icon name="share" /><span>Share</span></button>}
          </div>
        )}
      >
        <EditorMenu lang={lang} onLang={setLang} onPresent={present} />
      </Excalidraw>
      <HomeLink href="#" label="Home" />
      {presentation}
      {xapi && <Comments xapi={xapi} url={infoUrl + "/comments"} revision={commentsRevision} username={username} canComment={!view} panel={commentsOpen} onPanel={setCommentsOpen} />}
      {sharing && boardId && <ShareDialog boardId={boardId} owner={!!info?.owner} onClose={() => setSharing(false)} />}
    </div>
  );
}

const DURATIONS = [["1 hour", 1], ["1 day", 24], ["7 days", 168], ["30 days", 720]] as const;

function ShareDialog({ boardId, owner, onClose }: { boardId: string; owner: boolean; onClose: () => void }) {
  const [edit, setEdit] = useState(true);
  const [hours, setHours] = useState(24);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [links, setLinks] = useState<{ token: string; expires: number; edit: number }[]>([]);
  const loadLinks = () => { if (owner) api(`/api/boards/${boardId}/shares`).then(setLinks, (e) => setError(e.message)); };
  useEffect(loadLinks, []);
  const shareUrl = (token: string) => `${location.origin}/#share=${token}`;
  const cancel = async (token: string) => {
    if (!confirm("Cancel this link? Anyone using it is disconnected right away.")) return;
    try {
      await api(`/api/boards/${boardId}/shares/${token}`, undefined, "DELETE");
      if (link === shareUrl(token)) setLink("");
      loadLinks();
    } catch (e: any) { setError(e.message); }
  };
  const editLink = `${location.origin}/#board=${boardId}`;
  const create = async () => {
    try {
      const { token } = await api(`/api/boards/${boardId}/share`, { hours, edit });
      setLink(shareUrl(token));
      setError("");
      loadLinks();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Dialog title="Share board" onClose={onClose}>
      <section>
        <h3>Anyone with the link</h3>
        <p className="hint">They only need to enter a name, not sign in.</p>
        <div className="row">
          <select value={edit ? "edit" : "view"} onChange={(e) => { setEdit(e.target.value === "edit"); setLink(""); }} aria-label="People with the link">
            <option value="edit">Can edit</option>
            <option value="view">Can view</option>
          </select>
          <select value={hours} onChange={(e) => { setHours(+e.target.value); setLink(""); }} aria-label="Link expires after">
            {DURATIONS.map(([label, h]) => <option key={h} value={h}>For {label}</option>)}
          </select>
          <button className="primary" onClick={create}>Create link</button>
        </div>
        {link && <CopyField value={link} />}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      {links.length > 0 && (
        <section>
          <h3>Active links</h3>
          <ul className="links">
            {links.map((l) => (
              <li key={l.token}>
                <span>{l.edit ? "Can edit" : "Can view"} <span className="hint">until {new Date(l.expires).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span></span>
                <CopyButton value={shareUrl(l.token)} />
                <button className="link danger" onClick={() => cancel(l.token)}>Cancel link</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>People with an account</h3>
        <p className="hint">This link lets them edit and never expires.</p>
        <CopyField value={editLink} />
      </section>
    </Dialog>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return <button onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>;
}

function CopyField({ value }: { value: string }) {
  return (
    <div className="row">
      <input readOnly value={value} onFocus={(e) => e.target.select()} aria-label="Link" />
      <CopyButton key={value} value={value} />
    </div>
  );
}
