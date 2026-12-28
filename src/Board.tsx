import { useEffect, useRef, useState, type RefObject, type ReactNode } from "react";
import { Excalidraw, CaptureUpdateAction, loadFromBlob, useDevice, useHandleLibrary } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api, openBoard, takePendingFile } from "./api";
import { Comments } from "./Comments";
import { Icon } from "./Icon";
import { Layers } from "./Layers";
import { CursorDialog, OtherCursors, idForHue, useHue, type Seen } from "./cursor";
import { FontDialog } from "./font";
import { useShapeMenu } from "./contextMenu";
import { Components } from "./components";
import { DropHint } from "./Drop";
import { Inside, useLevels } from "./levels";
import { Minimap } from "./Minimap";
import { NoteDates, Notes } from "./Notes";
import { boardPath, draftName, recall, remember } from "./offline";
import { EditorMenu, HomeLink, useLanguage } from "./editor";
import { usePresent } from "./Present";
import { toggleBoards } from "./Sidebar";
import { People } from "./People";
import { ShareDialog } from "./Share";
import { Loading } from "./loading";
import { useTheme } from "./theme";
import { dropImage, getImage, putImage } from "./local";

// boardId: signed-in user. shareToken: guest with a link, who may only view unless the link allows editing.
type SaveState = "saved" | "unsaved" | "saving" | "failed" | "offline";
const SAVE_LABEL: Record<SaveState, string> = { saved: "Saved", unsaved: "Save now", saving: "Saving", failed: "Not saved. Try again", offline: "Offline. Changes are kept in this browser and sent when you're back online" };

type Props = { onName: (name: string) => Promise<unknown> } & ({ boardId: string; username: string; shareToken?: undefined; view?: false } | { shareToken: string; username: string; view: boolean; boardId?: undefined });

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

// On phones Excalidraw leaves out its top right corner while a board is view only
function PhoneOnly({ children }: { children: ReactNode }) {
  return useDevice().editor.isMobile ? children : null;
}

export function Board({ boardId, username, onName, shareToken, view: viewLink = false }: Props) {
  const library = boardId ? accountLibrary : guestLibrary;
  const [xapi, setXapi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [info, setInfo] = useState<{ name: string; expires?: number; owner?: boolean; edit?: boolean | number; locked?: number; own?: boolean; workspace?: string; workspaceName?: string; private?: boolean } | null>(null);
  const canEdit = !viewLink && !!(info?.edit ?? true); // may draw and comment
  const view = !canEdit || !!info?.locked;
  const [theme, setTheme] = useTheme();
  const [lang, setLang] = useLanguage();
  const [newExpiry, setNewExpiry] = useState(0); // the owner changed when this link ends
  const [ended, setEnded] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [ready, setReady] = useState(false); // the drawing is on screen
  const [layersOpen, setLayersOpen] = useState(false);
  const [commentsRevision, setCommentsRevision] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("offline");
  const syncTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointerMsg = useRef<{ pointer?: object; button?: string }>({});
  const wrapper = useRef<HTMLDivElement>(null);
  const hue = useHue();
  const [styling, setStyling] = useState<"" | "cursor" | "font">("");
  const ws = useRef<WebSocket | null>(null);
  const known = useRef(new Map<string, any>()); // element id -> last version the server has
  const uploaded = useRef(new Set<string>()); // image ids the server has (or is being sent)
  // Edits the server hasn't stored yet, kept in this browser too: closing the tab offline or a server restart can't lose them.
  // They are merged by element version when the board is next opened, so an old copy never undoes newer work.
  const draftKey = draftName(boardId, shareToken);
  const opened = useRef(false); // the drawing has been shown, so reconnecting keeps the view where it is
  const live = useRef(false); // others are on the board
  const [others, setOthers] = useState(false); // the same, for display
  const lastSave = useRef(0); // when we last asked the server to save
  const draft = useRef<Map<string, { at: number; e: any }>>(null);
  if (!draft.current) {
    let saved: any[] = [];
    try { saved = JSON.parse(localStorage[draftKey] ?? "[]"); } catch { /* unreadable: start clean */ }
    draft.current = new Map(view ? [] : saved.map((e) => [e.id, { at: 0, e }]));
  }
  const writeDraft = () => { // false: storage is full or blocked
    try {
      if (draft.current!.size) localStorage[draftKey] = JSON.stringify([...draft.current!.values()].map((d) => d.e));
      else localStorage.removeItem(draftKey);
      return true;
    } catch { return false; }
  };
  const held = useRef(new Set<string>()); // image ids stored in this browser until they are sent
  const uploading = useRef(new Set<string>()); // image ids not on the server yet, including failed uploads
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

  useEffect(() => { // tells sendDrafts() that this board is open and sends its own edits
    let release = () => {};
    navigator.locks?.request(draftKey, { mode: "shared" }, () => new Promise<void>((r) => { release = r; }));
    return () => release();
  }, []);

  useWheelZoom(xapi, wrapper);
  const levels = useLevels(xapi, wrapper, boardId ?? shareToken!);
  useShapeMenu(xapi, wrapper, levels, !view);
  const [present, presentation] = usePresent(xapi);

  const infoUrl = boardPath(boardId ?? shareToken!);
  useEffect(() => {
    api(infoUrl).then((i) => (i.expires < Date.now() ? setEnded("This link has expired.") : setInfo(i)), (e) => setEnded(e.message));
  }, [boardId, shareToken]);

  // Edits always go to this browser first. They are sent as they happen while others are on the board; alone, only when
  // forced: on Save, on leaving and on reconnecting. Returns whether anything was sent.
  const sync = (force = false) => {
    if (view || !xapi || !wrapper.current) return false; // once the board has ended the editor is gone, and its empty scene would read as "all deleted"
    const scene = levels.all();
    const inScene = new Set(scene.map((e) => e.id));
    const changed: any[] = scene.filter((e) => known.current.get(e.id)?.version !== e.version);
    // Elements that vanished from the scene (e.g. a file was opened over it) are sent as deleted
    for (const [id, e] of known.current)
      if (!inScene.has(id) && !e.isDeleted)
        changed.push({ ...e, isDeleted: true, version: e.version + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: Date.now() });
    if (!changed.length) return false;
    const edited = changed.filter((e) => draft.current!.get(e.id)?.e.version !== e.version);
    for (const e of edited) draft.current!.set(e.id, { at: Date.now(), e: { ...e } });
    const kept = !edited.length || writeDraft();
    if (ws.current?.readyState !== WebSocket.OPEN) {
      if (!kept) xapi.setToast({ message: "This browser's storage is full, so your latest changes are only on this page. Save to a file or reconnect before closing it.", duration: 10_000 });
      return false;
    }
    setSaveState("unsaved");
    if (!live.current && !force && kept) return false;
    for (const e of changed) known.current.set(e.id, { ...e }); // copy: Excalidraw mutates elements in place
    ws.current.send(JSON.stringify({ type: "elements", elements: changed }));
    return true;
  };

  // Dragging fires a change per mouse movement; sending ten a second looks the same and costs far fewer requests
  const queueSync = () => {
    syncTimer.current ??= setTimeout(() => { syncTimer.current = undefined; sync(); syncFiles(); }, live.current ? 100 : 500);
  };
  // Leaving, or the tab going to the background: send and save what is still waiting. Only warn when the server can't have it.
  const flush = () => {
    clearTimeout(syncTimer.current);
    syncTimer.current = undefined;
    if (sync(true)) save();
    else syncFiles(true);
  };
  const atRisk = () => {
    flush();
    const connected = ws.current?.readyState === WebSocket.OPEN && navigator.onLine;
    return !view && !ended && (uploading.current.size > 0 || (draft.current!.size > 0 && (!connected || saveState === "failed")));
  };
  const leaving = useRef({ flush, atRisk });
  leaving.current = { flush, atRisk };
  useEffect(() => {
    const onHide = () => leaving.current.flush();
    const onUnload = (e: BeforeUnloadEvent) => { if (leaving.current.atRisk()) e.preventDefault(); };
    addEventListener("beforeunload", onUnload);
    addEventListener("pagehide", onHide);
    const onSwitch = () => { if (document.visibilityState === "hidden") onHide(); };
    document.addEventListener("visibilitychange", onSwitch);
    addEventListener("leaving", onHide); // from main.tsx, before the page changes
    return () => {
      removeEventListener("beforeunload", onUnload);
      removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onSwitch);
      removeEventListener("leaving", onHide);
    };
  }, []);
  const me = useRef({ username, hue });
  me.current = { username, hue };
  // Left out while following someone: two people following each other would keep moving one another
  // So someone who follows a person who follows a third stays put
  const seen = (): Seen | undefined => {
    const s = xapi!.getAppState(), { x, y, zoom } = levels.view();
    return s.userToFollow ? undefined : { x, y, w: s.width / zoom, h: s.height / zoom, level: levels.level };
  };
  // Tells the others we are here, where our cursor is and what we look at
  const sendPointer = (msg: { pointer?: object; button?: string } = {}) => {
    Object.assign(pointerMsg.current, msg);
    if (view || !live.current) return; // nobody to show it to
    pointerTimer.current ??= setTimeout(() => {
      pointerTimer.current = undefined;
      if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ type: "pointer", ...pointerMsg.current, ...me.current, view: seen() }));
    }, 50);
  };
  useEffect(() => sendPointer(), [username, hue]); // others see the new look right away
  const save = () => {
    if (view || ws.current?.readyState !== WebSocket.OPEN) return false;
    sync(true);
    syncFiles(true);
    lastSave.current = Date.now();
    setSaveState("saving");
    ws.current.send(JSON.stringify({ type: "save" }));
    return true;
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // Before the open board is duplicated, shared or deleted from the sidebar. Offline there is nothing to wait for.
  const whenSaved = useRef<() => void>(undefined);
  useEffect(() => {
    if (!boardId) return;
    const mine = () => new Promise<void>((done) => {
      whenSaved.current = done;
      if (!saveRef.current()) return done();
      setTimeout(done, 5000);
    });
    openBoard.save = mine;
    return () => { if (openBoard.save === mine) openBoard.save = async () => {}; };
  }, []);
  // With others here the server saves every 30 seconds. If we haven't heard so by now, ask, which also reveals a restarted room.
  useEffect(() => {
    if (saveState !== "unsaved" || !others) return;
    const t = setTimeout(() => saveRef.current(), 40_000);
    return () => clearTimeout(t);
  }, [saveState, others]);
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
  const syncFiles = (force = false) => {
    if (!xapi) return;
    const send = ws.current?.readyState === WebSocket.OPEN && (live.current || force); // like the edits, else kept here
    const have = xapi.getFiles();
    const base = infoUrl + "/files/";
    // The server deletes images some time after they leave the drawing, so one that comes back by undo is sent again
    const elements = levels.all().filter((e) => !e.isDeleted);
    const used = new Set<string>(elements.map((e) => e.fileId));
    for (const ids of [uploaded.current, uploading.current]) for (const id of ids) if (!used.has(id)) ids.delete(id);
    for (const e of elements) {
      if (e.type !== "image" || !e.fileId) continue;
      const id = e.fileId;
      const file = have[id];
      if (file) {
        if (view || uploaded.current.has(id)) continue;
        if (!send && held.current.has(id)) continue;
        held.current.add(id);
        const kept = putImage("draft:" + id, file).catch(() => {}); // until the server has it
        if (!send) continue;
        uploaded.current.add(id);
        uploading.current.add(id);
        api(base + encodeURIComponent(id), { dataURL: file.dataURL }, "PUT").then(() => { uploading.current.delete(id); remember(base + encodeURIComponent(id), { dataURL: file.dataURL }); return kept.then(() => dropImage("draft:" + id)).catch(() => {}); }, (x) => {
          xapi.setToast({ message: `Image not saved: ${x.message}` });
          setTimeout(() => uploaded.current.delete(id), 10_000);
        });
      } else if (!requested.current.has(id)) {
        requested.current.add(id);
        (view ? Promise.resolve(undefined) : getImage("draft:" + id).catch(() => undefined)).then(async (kept) => {
          if (kept) { // never reached the server: show it, then upload it
            xapi.addFiles([kept]);
            return syncFiles(true);
          }
          const { dataURL } = await api(base + encodeURIComponent(id));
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
    let shown = false; // the copy kept in this browser is on screen
    const openView = () => { if (!levels.resume(boardId ?? shareToken!)) xapi.scrollToContent(undefined, { fitToContent: true }); };
    const showKept = async () => {
      shown = true;
      const kept: any[] | undefined = await recall(infoUrl + "/scene");
      if (!first || stopped) return; // connected after all
      const merged = new Map((kept ?? []).map((e) => [e.id, e]));
      for (const e of merged.values()) known.current.set(e.id, { ...e });
      if (!view) for (const [id, { e }] of draft.current!) if (!(merged.get(id)?.version > e.version)) merged.set(id, e);
      if (!kept && !merged.size) xapi.setToast({ message: "This board hasn't been opened on this device before, so what's on it will show once you're online.", duration: 10_000 });
      xapi.updateScene({ elements: levels.show([...merged.values()]), captureUpdate: CaptureUpdateAction.NEVER });
      openView();
      setReady(true);
      syncFiles();
    };
    const keepScene = () => remember(infoUrl + "/scene", levels.all().filter((e) => !e.isDeleted));
    // Offline or server restarting: keep trying. Told no (link cancelled, signed out...): stop and say so.
    const retry = () => {
      if (stopped) return;
      api(infoUrl).then((i) => { if (stopped) return; if (i.edit === info.edit && i.locked === info.locked) connect(); else setInfo(i); }, (e) => {
        if (stopped) return;
        if (e.status >= 400 && e.status < 500) setEnded(e.message);
        else setTimeout(retry, 2000);
      });
    };
    const nobody = () => { collaborators.clear(); xapi.updateScene({ collaborators: new Map() }); };
    const connect = () => {
      nobody(); // whoever is here says so once we are in
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const sock = (ws.current = new WebSocket(`${proto}://${location.host}/ws/${shareToken ? "share/" + shareToken : "board/" + boardId}`));
      let boot = "";
      let recovering = false;
      sock.onclose = (e) => {
        setSaveState("offline");
        live.current = false;
        setOthers(false);
        if (!stopped) nobody();
        if (first && !shown && !stopped && e.code < 4000) showKept();
        if (e.code >= 4000) setEnded(e.reason);
        else if (!stopped) setTimeout(retry, 2000);
      };
      sock.onmessage = async ({ data }) => {
        if (stopped) return; // the drawing is gone from this page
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
          const newest = new Map<string, any>(levels.all().map((e) => [e.id, e]));
          // On reconnecting, only what left the scene (a file was opened over it) is missing here: without it the server's copy would bring it back
          if (msg.full) for (const [id, { e }] of draft.current!) if (first ? !(newest.get(id)?.version >= e.version) : !newest.has(id)) newest.set(id, e);
          const local = [...newest.values()];
          // Someone who can only look sees exactly what the server has, not edits that are still waiting in this browser
          const elements = view && msg.full ? levels.show(msg.elements) : levels.merge(local, msg.elements);
          xapi.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
          if (first) {
            first = false;
            if (!shown && !opened.current) openView();
            opened.current = true;
            setReady(true);
            if (!view) levels.tidy();
            const file = boardId && takePendingFile();
            if (file) await openFile(file);
          }
          const sent = sync(msg.full); // push back local edits that won the merge
          syncFiles(msg.full);
          if (msg.full) keepScene();
          if (msg.full && (sent || recovering)) { recovering = false; saveRef.current(); }
        } else if (msg.type === "people") {
          live.current = msg.n > 1;
          setOthers(live.current);
          if (live.current) { sync(); syncFiles(); sendPointer(); }
        } else if (msg.type === "saved") {
          if (msg.boot === boot) {
            // Edits from the last few seconds may have been sent after this save, so they stay until the next one
            const waiting = draft.current!.size;
            const sentAll = [...draft.current!].map(([id, d]) => {
              const sent = known.current.get(id)?.version >= d.e.version;
              if (sent && (d.at <= lastSave.current || d.at < Date.now() - 5000)) draft.current!.delete(id);
              return sent;
            }).every(Boolean);
            setSaveState(sentAll ? "saved" : "unsaved");
            whenSaved.current?.();
            if (draft.current!.size < waiting) dispatchEvent(new CustomEvent("boardsaved", { detail: boardId }));
            writeDraft();
            keepScene();
          }
          else if (!view) { // the room restarted and may have lost unsaved edits
            recovering = true;
            sock.send('{"type":"scene"}');
          }
        } else if (msg.type === "savefailed") {
          setSaveState("failed");
        } else if (msg.type === "comments") {
          setCommentsRevision((n) => n + 1);
        } else if (msg.type === "expires") {
          setNewExpiry(msg.expires);
        } else if (msg.type === "access") { // locked, unlocked, moved or a new role: ask what we may do now, then reconnect
          sync();
          api(infoUrl).then((i) => { if (!stopped) setInfo(i); dispatchEvent(new Event("boardaccess"));
            if ((i.locked || !i.edit) && draft.current?.size) xapi.setToast({ message: "This board is view only now. Your unsaved changes are kept in this browser and come back when you can draw here again.", closable: true, duration: 10000 }); }, (e) => !stopped && e.status && setEnded(e.message)); // offline: the closed connection retries
        } else if (msg.type === "ended") {
          sync(); // keep the last edits in this browser while the drawing still exists
          setEnded(msg.reason);
        } else if (msg.type === "file") {
          requested.current.delete(msg.id);
          syncFiles();
        } else if (msg.type === "pointer") {
          collaborators.set(msg.id, { view: msg.view ?? collaborators.get(msg.id)?.view, pointer: msg.pointer && { ...msg.pointer, renderCursor: false, ...((msg.pointer?.level ?? "") !== levels.level && { tool: "pointer" }) }, button: msg.button, username: msg.username, hue: msg.hue ?? 210, id: idForHue(msg.id, msg.hue) }); // drawn by OtherCursors
          xapi.updateScene({ collaborators: new Map(collaborators) });
          if (msg.view && xapi.getAppState().userToFollow?.socketId === msg.id) levels.follow(msg.view);
        } else if (msg.type === "leave") {
          collaborators.delete(msg.id);
          xapi.updateScene({ collaborators: new Map(collaborators) });
        }
      };
    };
    connect();
    const stopWatching = [
      xapi.onScrollChange(() => sendPointer()),
      xapi.onUserFollow(({ userToFollow, action }) => { const at = collaborators.get(userToFollow.socketId)?.view; if (action === "FOLLOW" && at) levels.follow(at); }),
    ];
    return () => {
      stopped = true;
      stopWatching.forEach((f) => f());
      clearTimeout(syncTimer.current); // the editor is being torn down, so its scene must not be synced any more
      clearTimeout(pointerTimer.current);
      syncTimer.current = pointerTimer.current = undefined; // or nothing would be sent after reconnecting
      ws.current?.close();
    };
  }, [xapi, info]);

  const openFile = async (file: Blob) => {
    if (!xapi) return;
    try {
      const scene = await loadFromBlob(file, null, null);
      xapi.addFiles(Object.values(scene.files ?? {}));
      xapi.updateScene({ elements: scene.elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      levels.unpack();
      xapi.scrollToContent(undefined, { fitToContent: true });
    } catch {
      alert("That file couldn't be opened as an Excalidraw drawing.");
    }
  };

  if (ended) return <main className="welcome"><section><h1>{ended}</h1>{boardId ? <a className="button" href={/Trash/.test(ended) ? "#trash" : "#"}>{/Trash/.test(ended) ? "Open Trash" : "Go to your boards"}</a> : <p className="hint">Ask the person who sent it for a new link.</p>}</section></main>;

  const bar = (
    <div className="board-bar">
      {xapi && <People xapi={xapi} me={view ? undefined : { name: username, hue }} />}
      {!view && <button className={"save " + saveState} onClick={save} disabled={saveState !== "unsaved" && saveState !== "failed"}
        title={SAVE_LABEL[saveState] + (saveState === "offline" ? "" : others ? ". Saves by itself every 30 seconds and when you leave." : ". Changes are kept in this browser until you save or leave.")} aria-live="polite"><Icon name={saveState} /><span className="sr-only">{SAVE_LABEL[saveState]}</span></button>}
      {info?.locked ? <button title={info.own ? "Locked, so nobody can draw here. Click to unlock." : "Locked, so nobody can draw here"} aria-label={info.own ? "Unlock board" : "Board is locked"} disabled={!info.own}
        onClick={() => api(infoUrl, { locked: false }, "PATCH").catch((e) => xapi?.setToast({ message: e.message }))}><Icon name="lock" /></button>
        : boardId && !canEdit && <button disabled title="You can only view this board" aria-label="You can only view this board"><Icon name="eye" /></button>}
      <button title="Layers" aria-label="Layers" aria-expanded={layersOpen} onClick={() => { setLayersOpen(!layersOpen); setCommentsOpen(false); }}><Icon name="layers" /></button>
      <button title="Comments" aria-label="Comments" aria-expanded={commentsOpen} onClick={() => { setCommentsOpen(!commentsOpen); setLayersOpen(false); }}><Icon name="comment" /></button>
      {boardId && canEdit && <button className="primary" title="Share" aria-label="Share" onClick={() => { save(); setSharing(true); }}><Icon name="share" /></button>}
    </div>
  );

  return (
    <div ref={wrapper} className="editor">
      {info?.expires && (
        <div className="banner" dir="ltr">{view ? "View only" : `Editing as ${username}`} on “{info.name}”, link expires {new Date(newExpiry || info.expires).toLocaleString()}</div>
      )}
      <Excalidraw
        excalidrawAPI={setXapi}
        autoFocus
        theme={theme}
        langCode={lang}
        UIOptions={{ canvasActions: { toggleTheme: true, export: false, saveToActiveFile: false } }}
        isCollaborating={!view}
        viewModeEnabled={view}
        name={info?.name}
        onDuplicate={levels.onDuplicate}
        onChange={(_, appState) => { setTheme(appState.theme); queueSync(); }}
        onPointerUpdate={({ pointer, button }) => { if (!view) sendPointer({ pointer: { ...pointer, level: levels.level }, button }); }}
        renderTopRightUI={() => bar}
      >
        <EditorMenu levels={view ? undefined : levels} lang={lang} onLang={setLang} onPresent={present} onSave={() => levels.save(info?.name)} onPicture={() => levels.picture(info?.name)} onBoards={boardId ? toggleBoards : undefined} onCursor={() => setStyling("cursor")} onFont={() => setStyling("font")} />
        {xapi && <Minimap xapi={xapi} />}
        {view && <PhoneOnly>{bar}</PhoneOnly>}
      </Excalidraw>
      {!ready && <Loading text={info?.name ? `Opening “${info.name}”…` : "Opening board…"} />}
      {!boardId && <HomeLink href="#" label="Home" />}
      {presentation}
      {styling === "font" && <FontDialog onClose={() => setStyling("")} />}
      {styling === "cursor" && <CursorDialog name={username} onName={username ? onName : undefined} onClose={() => setStyling("")} />}
      {xapi && <OtherCursors xapi={xapi} level={levels.level} />}
      {xapi && <DropHint xapi={xapi} levels={levels} view={view} />}
      {xapi && <Inside levels={levels} xapi={xapi} name={info?.name ?? "Board"} />}
      {xapi && ready && !view && <Components levels={levels} xapi={xapi} />}
      {xapi && <NoteDates xapi={xapi} />}
      {xapi && !view && <Notes xapi={xapi} />}
      {xapi && layersOpen && <Layers levels={levels} xapi={xapi} view={view} name={info?.name ?? "Board"} onClose={() => setLayersOpen(false)} />}
      {xapi && <Comments xapi={xapi} levels={levels} url={infoUrl + "/comments"} revision={commentsRevision} username={username} canComment={canEdit} panel={commentsOpen} onPanel={setCommentsOpen} />}
      {sharing && boardId && <ShareDialog boardId={boardId} name={info?.name ?? "board"} owner={!!info?.owner} members={info?.workspace ? (info.private ? "Only you" : `Members of ${info.workspaceName}`) : undefined} onClose={() => setSharing(false)} />}
    </div>
  );
}
