import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ComponentList } from "./components";
import { Icon, type IconName } from "./Icon";
import { inOrder, insideOf, levelOf, nameOf } from "./level";
import type { Levels } from "./levels";

type El = any;
type Tree = { all: El[]; levels: Map<string, El[]>; frames: Map<string, El[]> };
const ICONS: Record<string, IconName> = { rectangle: "rectangle", ellipse: "ellipse", diamond: "diamond", arrow: "arrow", line: "line", text: "text", image: "image", frame: "frame", magicframe: "frame", freedraw: "edit", embeddable: "link", iframe: "link" };
const MOST = 200; // rows per drawing, so a big sketch doesn't fill the page

/** Everything on the board, front to back, with what is inside each block under it */
export function Layers({ levels, xapi, name, view = false, onClose }: { levels: Levels; xapi: ExcalidrawImperativeAPI; name: string; view?: boolean; onClose: () => void }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = xapi.onChange(() => { timer ??= setTimeout(() => { timer = undefined; redraw((n) => n + 1); }, 150); }); // not for every step of a drag
    return () => { stop(); clearTimeout(timer); };
  }, [xapi]);
  const [toggled, setToggled] = useState<Record<string, boolean>>({}); // opened or closed by hand
  const all = levels.all().filter((e) => !e.isDeleted);
  const ids = new Set(all.map((e) => e.id));
  const tree: Tree = { all, levels: new Map(), frames: new Map() };
  for (const e of all) {
    if (e.type === "text" && ids.has(e.containerId)) continue; // it is its block's name
    const [map, key] = e.frameId && ids.has(e.frameId) ? [tree.frames, e.frameId] : [tree.levels, levelOf(e)];
    map.set(key, [...(map.get(key) ?? []), e]);
  }
  for (const map of [tree.levels, tree.frames]) for (const list of map.values()) inOrder(list).reverse();
  const here = new Set(levels.path().map((s) => s.block.id)); // the blocks we are in
  const selected = xapi.getAppState().selectedElementIds;

  const show = (e: El) => {
    if (levelOf(e) !== levels.level) levels.go(levelOf(e), { x: e.x + e.width / 2, y: e.y + e.height / 2, zoom: 1 });
    else xapi.scrollToContent(e, { animate: true });
    xapi.updateScene({ appState: { selectedElementIds: { [e.id]: true }, selectedGroupIds: {} } });
  };
  const rows = (list: El[], above: string[]) => (
    <ul>
      {list.slice(0, MOST).map((e) => {
        const inside = insideOf(e), within = (inside && !above.includes(inside) && tree.levels.get(inside)) || [], framed = tree.frames.get(e.id) ?? [], under = [...within, ...framed];
        const open = toggled[e.id] ?? (here.has(e.id) || framed.length > 0), title = nameOf(e, all);
        return (
          <li key={e.id}>
            <div className={"layer" + (here.has(e.id) ? " here" : "")}>
              {under.length > 0 ? <button className="icon fold" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} what's inside ${title}`} onClick={() => setToggled({ ...toggled, [e.id]: !open })}><Icon name="expand" /></button> : <span className="fold" />}
              <button className="pick" aria-current={!!selected[e.id] && levelOf(e) === levels.level || undefined} title={title} onClick={() => show(e)}><Icon name={ICONS[e.type] ?? "rectangle"} /><span>{title}</span></button>
              {within.length > 0 && <button className="count" title={`Go inside: ${within.length} ${within.length === 1 ? "item" : "items"}`} aria-label={`Go inside ${title}, ${within.length} ${within.length === 1 ? "item" : "items"}`} onClick={() => levels.go(inside!)}><Icon name="inside" />{within.length}</button>}
            </div>
            {open && under.length > 0 && rows(under, inside ? [...above, inside] : above)}
          </li>
        );
      })}
      {list.length > MOST && <li className="hint">and {list.length - MOST} more</li>}
    </ul>
  );

  const top = tree.levels.get("") ?? [];
  const body = useRef<HTMLDivElement>(null);
  const current = Object.keys(selected).join(); // bring what was picked on the board into view
  useEffect(() => { body.current?.querySelector(".pick[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [current]);
  return (
    <div className="comments" dir="ltr">
      <aside className="panel-list layers" aria-label="Layers">
        <header>
          <h2>Layers</h2>
          <button className="icon" title="Close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div ref={body} className="tree">
          <ComponentList levels={levels} all={all} canEdit={!view} />
          <button className={"root" + (levels.level ? "" : " here")} onClick={() => levels.level ? levels.leaveTo("") : xapi.scrollToContent(undefined, { fitToContent: true, animate: true })}><Icon name="layers" /><span>{name}</span></button>
          {top.length ? rows(top, [""]) : <p className="hint">Nothing drawn yet.</p>}
        </div>
      </aside>
    </div>
  );
}
