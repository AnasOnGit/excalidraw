import { useEffect, useState } from "react";
import { CaptureUpdateAction, getCommonBounds, restoreElements } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useViewport } from "./Comments";
import { addTo, components, copyOf, follow, linkOf, make, promote, refused, unlink, type Component, type Measure } from "./component";
import { Icon, type IconName } from "./Icon";
import { copyTree, inOrder, insideOf, levelOf, nameOf, putIn, reach } from "./level";
import { Contents, type Levels } from "./levels";
import { Menu } from "./Menu";

type El = any;
const { IMMEDIATELY, NEVER } = CaptureUpdateAction;
const plural = (n: number) => (n === 1 ? "1 copy" : `${n || "no"} copies`);

export const measure: Measure = (text, container) => {
  const list = restoreElements([...(container ? [container] : []), text], null, { refreshDimensions: true, repairBindings: true });
  return (list.find((e) => e.id === text.id) as El) ?? text;
};

/** Puts changed and new elements where they belong: on screen, or in the drawings inside blocks */
function apply(levels: Levels, changed: El[], captureUpdate: typeof IMMEDIATELY | typeof NEVER, select?: El[]) {
  const scene = new Map((levels.api!.getSceneElementsIncludingDeleted() as readonly El[]).map((e) => [e.id, e])), away: El[] = [];
  let here = false;
  for (const e of changed) if (scene.has(e.id) || levelOf(e) === levels.level) { scene.set(e.id, e); here = true; } else away.push(e);
  if (away.length) levels.add(away);
  const group = select && select.length > 1 && select[0].groupIds.find((g: string) => select.every((e) => e.groupIds.includes(g)));
  if (here || select) levels.api!.updateScene({ elements: inOrder([...scene.values()]), captureUpdate,
    ...(select && { appState: { selectedElementIds: Object.fromEntries(select.filter((e) => !e.containerId).map((e) => [e.id, true as const])), selectedGroupIds: group ? { [group]: true } : {}, editingGroupId: null } }) });
}

const picked = (levels: Levels): El[] => {
  const ids = levels.api!.getAppState().selectedElementIds;
  return levels.api!.getSceneElements().filter((e: El) => ids[e.id] || ids[e.containerId]);
};
const setOf = (c: Component | undefined, e: El) => (linkOf(e)?.copy ? c?.copies.get(linkOf(e)!.copy!) : c?.main) ?? [];

/** What can be done with the selection. Used by the right-click menu, the command palette and the icon at the selection. */
export function componentActions(levels: Levels) {
  const elements = picked(levels), linked = elements.filter(linkOf), others = elements.filter((e) => !linkOf(e));
  const sets = new Set(linked.map((e) => linkOf(e)!.id + "/" + (linkOf(e)!.copy ?? "")));
  const all = levels.all(), c = linked.length ? components(all).get(linkOf(linked[0])!.id) : undefined, parts = linked.length ? setOf(c, linked[0]) : [];
  const actions: { name: string; icon: IconName; label: string; perform: () => void }[] = [];
  const say = (message: string) => levels.api!.setToast({ message, closable: true, duration: 6000 });
  if (!linked.length && others.length) actions.push({ name: "makeComponent", icon: "component", label: "Make component", perform: () => {
    const why = refused(others);
    if (why) return say(why);
    const made = make(others, levels.api!.getSceneElements() as El[]);
    apply(levels, made, IMMEDIATELY, made);
    say("Component made. Its copies will follow it.");
  } });
  if (sets.size !== 1 || !c) return { actions, component: undefined };
  const main = !linkOf(linked[0])!.copy;
  if (main && others.length && !refused(others)) actions.push({ name: "addToComponent", icon: "plus", label: "Add to component", perform: () => { const changed = addTo(parts, others); apply(levels, changed, IMMEDIATELY, [...new Map([...parts, ...changed].map((e) => [e.id, e])).values()]); } });
  if (!main && c.main.length) actions.push({ name: "goToMain", icon: "component", label: "Go to main component", perform: () => show(levels, c.main) });
  if (!main && !c.main.length) actions.push({ name: "makeMain", icon: "component", label: "Make this the main component", perform: () => apply(levels, promote(parts), IMMEDIATELY) });
  if (!others.length) actions.push({ name: "unlinkComponent", icon: "close", label: main ? "Stop being a component" : "Unlink from component", perform: () => {
    // From here on its details inside are its own too
    const own = unlink(parts.map((e) => putIn(e, levels.level))).map((e) => {
      const inside = insideOf(e);
      if (!inside || !all.some((o) => o.id !== e.id && !o.isDeleted && insideOf(o) === inside)) return e;
      const copy = copyTree(reach(all, inside), inside);
      levels.add(copy.elements);
      return { ...e, customData: { ...e.customData, inside: copy.level } };
    });
    apply(levels, own, IMMEDIATELY);
  } });
  return { actions, component: { parts, main, copies: c.copies.size, id: c.id } };
}

function show(levels: Levels, parts: El[]) {
  const [l, t, r, b] = getCommonBounds(parts), level = levelOf(parts[0]);
  if (level !== levels.level) levels.go(level, { x: (l + r) / 2, y: (t + b) / 2, zoom: 1 });
  else levels.api!.scrollToContent(parts, { animate: true });
  apply(levels, [], NEVER, parts);
}

/** In the middle of the screen, or beside the main one */
function insert(levels: Levels, main: El[], beside = false) {
  const { x, y } = levels.view(), [l, t, r, b] = getCommonBounds(main), dx = beside ? r - l + 40 : x - (l + r) / 2, dy = beside ? 0 : y - (t + b) / 2;
  const copy = copyOf(main).map((e) => putIn({ ...e, x: e.x + dx, y: e.y + dy }, levels.level));
  apply(levels, copy, IMMEDIATELY, copy);
  levels.focus();
}

/** Keeps copies up to date, and marks a selected one with an icon that opens its menu */
export function Components({ levels, xapi }: { levels: Levels; xapi: ExcalidrawImperativeAPI }) {
  const view = useViewport(xapi);
  const [, redraw] = useState("");
  useEffect(() => {
    let last = "";
    const read = () => {
      const s = xapi.getAppState();
      if (!levels.pressed && !s.editingTextElement && !s.newElement && !s.multiElement && !s.croppingElementId) { // once a change is finished
        const all = levels.all(), now = all.length + "/" + all.reduce((n, e) => n + e.version, 0);
        if (now !== last) {
          last = now;
          const changed = follow(all, measure);
          if (changed.length) apply(levels, changed, NEVER); // not a step of its own: undoing the change brings the copies along
        }
      }
      redraw([Object.keys(s.selectedElementIds).join(), levels.pressed, !!s.editingTextElement, last].join("/"));
    };
    read();
    const up = () => setTimeout(read), stop = xapi.onChange(read); // letting go is not always a change
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, up, true);
    return () => { stop(); for (const type of ["pointerup", "pointercancel"]) removeEventListener(type, up, true); };
  }, [xapi]);

  const s = xapi.getAppState();
  if (!Object.keys(s.selectedElementIds).length || levels.pressed || s.editingTextElement) return null;
  const { actions, component } = componentActions(levels);
  if (!component) return null;
  const [l, t, , b] = getCommonBounds(component.parts), y = (t + view.y) * view.zoom;
  if ((b + view.y) * view.zoom < 72) return null;
  // Beside the icon for details inside, when that is at the same corner
  const beside = component.parts.some((e) => insideOf(e) && Math.abs(e.x - l) * view.zoom < 32 && Math.abs(e.y - t) * view.zoom < 32 && levels.contents(e).length);
  const what = component.main ? `Main component, ${plural(component.copies)}` : "Component copy";
  return (
    <div className="component-tag" dir="ltr" style={{ left: (l + view.x) * view.zoom + (beside ? 32 : 0), top: Math.max(72, y - 38) }}>
      <Menu label={what} trigger={<Icon name={component.main ? "component" : "componentCopy"} />}>
        <p className="hint">{what}</p>
        {component.main && <button onClick={() => insert(levels, component.parts, true)}><Icon name="plus" />Add copy</button>}
        {actions.map((a) => <button key={a.name} onClick={() => { a.perform(); levels.focus(); }}><Icon name={a.icon} />{a.label}</button>)}
      </Menu>
    </div>
  );
}

/** In the Layers panel: every component of the board, to add copies of */
export function ComponentList({ levels, all, canEdit }: { levels: Levels; all: El[]; canEdit: boolean }) {
  const list = [...components(all).values()].filter((c) => c.main.length), { theme } = levels.api!.getAppState();
  if (!list.length) return null;
  return (
    <section className="component-list" aria-label="Components">
      <h3>Components</h3>
      <ul>
        {list.map(({ id, main, copies }) => {
          const [l, t, r, b] = getCommonBounds(main), text = main.find((e) => e.type === "text"), name = text ? nameOf(text, all) : main.length === 1 ? nameOf(main[0], all) : "Component";
          return (
            <li key={id}>
              <button className="pick" title={`Go to the main one: ${name}`} onClick={() => show(levels, main)}>
                <span className="thumb"><Contents key={main.map((e) => e.id + e.version).join() + theme} elements={main} files={levels.api!.getFiles()} dark={theme === "dark"} scale={Math.min(44 / (r - l || 1), 32 / (b - t || 1), 1)} /></span>
                <span>{name}<small>{plural(copies.size)}</small></span>
              </button>
              {canEdit && <button className="add" title="Add a copy" aria-label={`Add a copy of ${name}`} onClick={() => insert(levels, main)}><Icon name="plus" /></button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
