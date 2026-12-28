import { useEffect, useRef, useState } from "react";
import { Excalidraw, CaptureUpdateAction, useHandleLibrary } from "@excalidraw/excalidraw";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { guestLibrary, useWheelZoom } from "./Board";
import { CursorDialog } from "./cursor";
import { FontDialog } from "./font";
import { useShapeMenu } from "./contextMenu";
import { EditorMenu, HomeLink, useLanguage } from "./editor";
import { Icon } from "./Icon";
import { Layers } from "./Layers";
import { Components } from "./components";
import { DropHint } from "./Drop";
import { Inside, useLevels } from "./levels";
import { Minimap } from "./Minimap";
import { NoteDates, Notes } from "./Notes";
import { reach } from "./level";
import { usePresent } from "./Present";
import { toggleBoards } from "./Sidebar";
import { useTheme } from "./theme";
import { LOCAL, localImages, putImage, readLocal, tidyLocal } from "./local";

type Scene = { elements: readonly any[]; appState: AppState; files: BinaryFiles };
const VIEW_KEYS = /^(scrollX|scrollY|zoom|viewBackgroundColor|gridModeEnabled|currentItem.*)$/;

const load = async () => {
  const elements = reach(readLocal()); // nothing to undo yet, so details of deleted blocks can go
  const files = await localImages(elements).catch(() => []);
  tidyLocal(elements).catch(() => {});
  return { elements, appState: JSON.parse(localStorage.localView ?? "{}"), files: Object.fromEntries(files.map((f) => [f.id, f])) };
};

// Drawing without an account: nothing is sent to the server
export function LocalBoard({ signedIn }: { signedIn: boolean }) {
  const [xapi, setXapi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [theme, setTheme] = useTheme();
  const [lang, setLang] = useLanguage();
  const [failed, setFailed] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const latest = useRef<Scene | null>(null); // changes not written yet
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stored = useRef(new Set<string>()); // image ids already in this browser
  useWheelZoom(xapi, wrapper);
  const levels = useLevels(xapi, wrapper, "local");
  useEffect(() => { // the first change is the drawing being loaded
    if (!xapi) return;
    const stop = xapi.onChange(() => { stop(); queueMicrotask(() => levels.resume("local")); });
    return stop;
  }, [xapi]);
  useShapeMenu(xapi, wrapper, levels, true);
  const [present, presentation] = usePresent(xapi);
  const [layersOpen, setLayersOpen] = useState(false);
  const [styling, setStyling] = useState<"" | "cursor" | "font">("");
  useHandleLibrary({ excalidrawAPI: xapi, adapter: guestLibrary });

  const write = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!latest.current) return;
    const { elements, appState, files } = latest.current;
    const inside = levels.level;
    latest.current = null;
    const live = elements.filter((e) => !e.isDeleted);
    // Another tab may tidy up an image deleted here, so one that comes back by undo is stored again
    const used = new Set(live.map((e) => e.fileId));
    for (const id of stored.current) if (!used.has(id)) stored.current.delete(id);
    for (const { fileId: id } of live) {
      if (!id || !files[id] || stored.current.has(id)) continue;
      stored.current.add(id);
      putImage("local:" + id, files[id]).catch(() => { stored.current.delete(id); setFailed(true); });
    }
    try {
      localStorage[LOCAL] = JSON.stringify(live);
      if (!inside) localStorage.localView = JSON.stringify(Object.fromEntries(Object.entries(appState).filter(([k]) => VIEW_KEYS.test(k))));
      setFailed(false);
    } catch { setFailed(true); } // storage full or blocked
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { // the editor's own file would leave out what is inside blocks
      if (e.key.toLowerCase() !== "s" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      levels.save();
    };
    addEventListener("keydown", onKey, { capture: true });
    localStorage.lastBoard = "local="; // where library installs return to
    const onHide = () => { if (document.visibilityState === "hidden") write(); };
    addEventListener("pagehide", write);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      removeEventListener("keydown", onKey, { capture: true });
      removeEventListener("pagehide", write);
      document.removeEventListener("visibilitychange", onHide);
      write();
    };
  }, []);

  // The same drawing open in another tab: follow its changes, so the two don't overwrite each other
  useEffect(() => {
    if (!xapi) return;
    const onStorage = async (e: StorageEvent) => {
      if (e.key !== LOCAL) return;
      const elements = readLocal();
      latest.current = null;
      xapi.updateScene({ elements: levels.show(elements), captureUpdate: CaptureUpdateAction.NEVER });
      for (const wait of [0, 1000]) { // a new image can land just after the drawing
        await new Promise((r) => setTimeout(r, wait));
        const have = xapi.getFiles();
        const missing = (await localImages(elements)).filter((f) => !have[f.id]);
        if (missing.length) xapi.addFiles(missing);
      }
    };
    addEventListener("storage", onStorage);
    return () => removeEventListener("storage", onStorage);
  }, [xapi]);

  return (
    <div ref={wrapper} className="editor">
      <div className={"banner" + (failed ? " error" : "")} role="status" dir="ltr">
        {failed ? "Not saved: this browser's storage is full or blocked. Save to a file from the menu." : "Saved in this browser only"}
      </div>
      <Excalidraw
        excalidrawAPI={setXapi}
        autoFocus
        theme={theme}
        langCode={lang}
        UIOptions={{ canvasActions: { toggleTheme: true, export: false, saveToActiveFile: false } }}
        initialData={() => load().then((data) => ({ ...data, elements: levels.show(data.elements) }))}
        onDuplicate={levels.onDuplicate}
        onChange={(_, appState, files) => {
          setTheme(appState.theme);
          latest.current = { elements: levels.all(), appState, files };
          timer.current ??= setTimeout(write, 300);
        }}
        renderTopRightUI={() => <div className="board-bar"><button title="Layers" aria-label="Layers" aria-expanded={layersOpen} onClick={() => setLayersOpen(!layersOpen)}><Icon name="layers" /></button>{!signedIn && <a className="button" href="#login">Sign in to share</a>}</div>}
      >
        <EditorMenu levels={levels} lang={lang} onLang={setLang} onPresent={present} onSave={() => levels.save()} onPicture={() => levels.picture("drawing")} onBoards={signedIn ? toggleBoards : undefined} onCursor={() => setStyling("cursor")} onFont={() => setStyling("font")} />
        {xapi && <Minimap xapi={xapi} />}
      </Excalidraw>
      {!signedIn && <HomeLink href="#login" label="Sign in to your boards" />}
      {xapi && <DropHint xapi={xapi} levels={levels} view={false} />}
      {xapi && <Inside levels={levels} xapi={xapi} name="My drawing" />}
      {xapi && <Components levels={levels} xapi={xapi} />}
      {xapi && <NoteDates xapi={xapi} />}
      {xapi && <Notes xapi={xapi} />}
      {xapi && layersOpen && <Layers levels={levels} xapi={xapi} name="My drawing" onClose={() => setLayersOpen(false)} />}
      {presentation}
      {styling === "font" && <FontDialog onClose={() => setStyling("")} />}
      {styling === "cursor" && <CursorDialog onClose={() => setStyling("")} />}
    </div>
  );
}
