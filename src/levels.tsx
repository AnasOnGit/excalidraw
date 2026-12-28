import { useEffect, useRef, useState, type RefObject } from "react";
import { CaptureUpdateAction, exportToBlob, exportToSvg, getCommonBounds, loadFromBlob, newElementWith, reconcileElements, restoreElements, serializeAsJSON } from "@excalidraw/excalidraw";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useViewport } from "./Comments";
import { duplicated } from "./component";
import type { Seen } from "./cursor";
import { Icon } from "./Icon";
import { canHold, copyTree, fit, goIn, goOut, inOrder, insideOf, leftovers, levelOf, nameOf, pack, putIn, reach, unpack } from "./level";

// Drawings inside blocks. The editor only ever has one drawing, the one you are in; the rest wait here.
// Built on the engine's public API alone, so it can be updated without touching this.
type El = any;
type View = { x: number; y: number; zoom: number };
const NEVER = CaptureUpdateAction.NEVER;
const newer = (a: El, b?: El) => !b || a.version > b.version || (a.version === b.version && a.versionNonce < b.versionNonce); // the engine's own rule
const boundsOf = (elements: El[]) => (elements.length ? getCommonBounds(elements) : ([0, 0, 0, 0] as const));

export class Levels {
  api: ExcalidrawImperativeAPI | null = null;
  wrapper: HTMLElement | null = null;
  level = ""; // the drawing on screen
  rest = new Map<string, El>(); // elements of all the others
  pressed = false; // a mouse button or finger is down. The engine's own cursorButton stays down after a right click
  moved = () => {}; // called after going in or out
  private frame?: { scale: number; mx: number; my: number }; // how this drawing sat in its block when we came in: drawing here must not move or resize what is around it
  locked = localStorage.getItem("lockInside") === "1"; // stay in the block however far you zoom out or move
  private groups?: Map<string, El[]>;
  lock = (on: boolean) => { this.locked = on; localStorage.setItem("lockInside", on ? "1" : ""); this.moved(); };

  /** Every element of the board, each marked with the drawing it is in */
  all = (): El[] => [...this.rest.values(), ...(this.api?.getSceneElementsIncludingDeleted() ?? []).map((e) => putIn(e, this.level))];
  /** Takes a whole board and returns what belongs on screen */
  show = (elements: readonly El[]): El[] => {
    this.rest = new Map(elements.filter((e) => levelOf(e) !== this.level).map((e) => [e.id, e]));
    this.groups = undefined;
    return inOrder(elements.filter((e) => levelOf(e) === this.level));
  };
  /** Merges what someone else drew and returns what belongs on screen */
  merge = (local: El[], remote: El[]): El[] => {
    const rest = new Map(local.filter((e) => levelOf(e) !== this.level).map((e) => [e.id, e]));
    for (const e of remote) if (levelOf(e) !== this.level && newer(e, rest.get(e.id))) rest.set(e.id, e);
    const mine = reconcileElements(this.show(local) as any, remote.filter((e) => levelOf(e) === this.level) as any, this.api!.getAppState());
    this.rest = rest;
    this.groups = undefined;
    return mine as El[];
  };
  add = (elements: El[]) => { for (const e of elements) this.rest.set(e.id, e); this.groups = undefined; };
  /** What is drawn inside a block */
  contents = (block: El): El[] => {
    if (!this.groups) {
      this.groups = new Map();
      for (const e of this.rest.values()) if (!e.isDeleted) this.groups.set(levelOf(e), [...(this.groups.get(levelOf(e)) ?? []), e]);
      this.groups.forEach(inOrder);
    }
    const inside = insideOf(block);
    return (inside && this.groups.get(inside)) || [];
  };
  /** What is around the block we are in, as far as can be seen before leaving it */
  around = (): { block: El; elements: El[] } | undefined => {
    const block = this.level && !this.locked && this.owner(this.level);
    if (!block || block.isDeleted) return;
    this.contents(block); // groups them
    const s = this.api!.getAppState(), { full } = this.fit(block, []), w = 2 * full * s.width, h = 2 * full * s.height;
    return { block, elements: (this.groups!.get(levelOf(block)) ?? []).filter((e) => {
      const [l, t, r, b] = boundsOf([e]);
      return e.containerId !== block.id && r > block.x - w && l < block.x + block.width + w && b > block.y - h && t < block.y + block.height + h;
    }) };
  };
  /** Forget details whose block was deleted a while ago */
  tidy = () => this.add(leftovers(this.all()).filter((e) => this.rest.has(e.id)).map((e) => newElementWith(e, { isDeleted: true })));

  // A copied block gets its own copy of its details. Cut and paste moves them.
  onDuplicate = (next: readonly El[], prev: readonly El[]) => {
    const old = new Set(prev.map((e) => e.id));
    const same = duplicated(next, prev, [...this.rest.values()], this.pressed);
    const taken = new Set([...this.rest.values(), ...prev].filter((e) => !e.isDeleted).map(insideOf));
    for (const e of next) {
      const inside = !old.has(e.id) && !same.has(e.id) && insideOf(e); // copies of a component share their details
      if (!inside) continue;
      if (taken.has(inside)) {
        const copy = copyTree(reach(this.all(), inside), inside);
        this.add(copy.elements);
        e.customData = { ...e.customData, inside: copy.level };
      }
      taken.add(insideOf(e));
    }
  };
  /** Files show what is inside blocks beside the board: put it back after one was opened */
  unpack = () => {
    const scene = this.api!.getSceneElementsIncludingDeleted() as El[];
    const old = scene.some((e) => e.customData?.contents); // files from before 23 December 2026 kept it within the block
    const file = unpack(scene);
    if (!file && !old) return;
    const copied = new Map<string, string>(); // copies of a component show the same drawing
    this.api!.updateScene({ captureUpdate: NEVER, elements: (file?.top ?? scene).map((e) => {
      const { contents, inside, ...rest } = e.customData ?? {};
      const found = Array.isArray(contents) ? (restoreElements(contents as any, null) as El[]) : inside && file ? reach(file.rest, inside) : [];
      if (!inside || !found.length) return file ? newElementWith(e, { customData: e.customData }, true) : e;
      if (!copied.has(inside)) {
        const copy = copyTree(found, inside, true);
        this.add(copy.elements);
        copied.set(inside, copy.level);
      }
      return newElementWith(e, { customData: { ...rest, inside: copied.get(inside) } });
    }) });
    if (file) this.api!.scrollToContent(undefined, { fitToContent: true });
  };
  /** Adds a file to the drawing on screen, with its middle at x, y */
  insert = async (file: Blob, x: number, y: number) => {
    const scene = await loadFromBlob(file, null, null), api = this.api!;
    const { elements } = copyTree(scene.elements.filter((e) => !e.isDeleted), ""); // new ids: the same file may be added twice
    const nested = unpack(elements), top = nested?.top ?? elements, [l, t, r, b] = boundsOf(top);
    this.add(nested?.rest ?? []);
    api.addFiles(Object.values(scene.files ?? {}));
    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...top.map((e) => ({ ...e, index: null, x: e.x + x - (l + r) / 2, y: e.y + y - (t + b) / 2 }))],
      appState: { selectedElementIds: Object.fromEntries(top.filter((e) => !e.containerId).map((e) => [e.id, true])), selectedGroupIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };
  /** One picture with everything in it */
  picture = async (name?: string) => {
    const { viewBackgroundColor, theme } = this.api!.getAppState();
    download(await exportToBlob({ elements: flat(this.all()) as any, files: this.api!.getFiles(), exportPadding: 40, mimeType: "image/png", getDimensions: (width: number, height: number) => { const scale = Math.min(2, 8000 / Math.max(width, height)); return { width: width * scale, height: height * scale, scale }; },
      appState: { exportBackground: true, viewBackgroundColor, exportWithDarkMode: theme === "dark" } }), `${name || this.api!.getName()}.png`);
  };
  save = (name?: string) => {
    download(new Blob([boardFile(this.all(), this.api!.getAppState(), this.api!.getFiles())], { type: "application/vnd.excalidraw+json" }), `${name || this.api!.getName()}.excalidraw`);
  };

  private via = new Map<string, string>(); // the block we went in by: copies of a component show the same drawing
  owner = (level: string) => { const all = this.all().filter((e) => insideOf(e) === level), live = all.filter((e) => !e.isDeleted); return live.find((e) => e.id === this.via.get(level)) ?? live[0] ?? all[0]; };
  /** The way from the board to where we are */
  path = (level = this.level): { level: string; block: El; name: string }[] => {
    const steps: { level: string; block: El; name: string }[] = [], all = this.all();
    for (let at = level; at && !steps.some((s) => s.level === at);) {
      const block = this.owner(at);
      if (!block) break;
      steps.unshift({ level: at, block, name: nameOf(block, all) });
      at = levelOf(block);
    }
    return steps;
  };
  has = (level: string) => { const path = this.path(level); return !!path.length && !levelOf(path[0].block) && !path.some((s) => s.block.isDeleted); };
  view = (): View => { const s = this.api!.getAppState(), zoom = s.zoom.value; return { x: s.width / 2 / zoom - s.scrollX, y: s.height / 2 / zoom - s.scrollY, zoom }; };
  fit = (block: El, contents: El[]) => fit(block, boundsOf(contents), this.api!.getAppState());

  go = (level: string, to?: View, following = false) => {
    const api = this.api!, s = api.getAppState();
    this.fade();
    const all = this.all();
    this.level = level;
    const elements = this.show(all), block = level && this.owner(level);
    if (block) {
      const { scale, mx, my } = this.fit(block, elements.filter((e) => !e.isDeleted));
      this.frame = { scale, mx, my };
    }
    if (!to) {
      const [l, t, r, b] = boundsOf(elements.filter((e) => !e.isDeleted));
      to = { x: (l + r) / 2, y: (t + b) / 2, zoom: Math.min(1, s.width / (r - l + 200), s.height / (b - t + 200)) };
    }
    const zoom = Math.min(30, Math.max(0.1, to.zoom));
    api.updateScene({
      elements, captureUpdate: NEVER,
      appState: { zoom: { value: zoom as any }, scrollX: s.width / 2 / zoom - to.x, scrollY: s.height / 2 / zoom - to.y, selectedElementIds: {}, selectedGroupIds: {}, editingGroupId: null, selectedLinearElement: null, contextMenu: null, userToFollow: following ? s.userToFollow : null },
    });
    api.history.clear(); // undo works within a drawing: its steps would be applied to the wrong one
    this.focus();
    this.moved();
  };
  /** So shortcuts keep working after a click on one of our buttons */
  focus = () => this.wrapper?.querySelector<HTMLElement>(".excalidraw")?.focus({ preventScroll: true });
  private resumed = false; // before that there is no view worth keeping
  /** Back to where this tab was on this board before a refresh. False: it wasn't here yet. */
  resume = (key: string) => {
    this.resumed = true;
    try {
      const { level, ...view } = JSON.parse(sessionStorage["view:" + key]);
      if (level && !this.has(level)) return false; // its block is gone
      this.go(level, view);
      return true;
    } catch { return false; }
  };
  keepView = (key: string) => {
    if (this.resumed) try { sessionStorage["view:" + key] = JSON.stringify({ level: this.level, ...this.view() }); } catch { /* storage full or blocked */ }
  };
  enter = (block: El, from?: View) => {
    const contents = this.contents(block), f = this.fit(block, contents);
    this.via.set(insideOf(block)!, block.id);
    this.go(insideOf(block)!, goIn(f, from ?? { x: f.cx, y: f.cy, zoom: 1 / f.full }));
  };
  /** Shows what someone else has on screen, all of it whatever the shape of their window */
  follow = ({ level, x, y, w, h }: Seen) => {
    if (level !== this.level && level && !this.has(level)) return;
    const s = this.api!.getAppState(), zoom = Math.min(30, Math.max(0.1, Math.min(s.width / w, s.height / h)));
    if (level !== this.level) return this.go(level, { x, y, zoom }, true);
    this.api!.updateScene({ appState: { zoom: { value: zoom as any }, scrollX: s.width / 2 / zoom - x, scrollY: s.height / 2 / zoom - y }, captureUpdate: NEVER });
  };
  /** Where the block we are in lies around its drawing, how much of the screen the two take at 100%, and their edges */
  within = (block: El) => {
    const drawn = this.api!.getSceneElements() as El[], now = this.fit(block, drawn), f = { ...now, ...this.frame };
    const w = f.w / f.scale / 2, h = f.h / f.scale / 2, [l, t, r, b] = drawn.length ? boundsOf(drawn) : [f.mx, f.my, f.mx, f.my];
    return { f, fills: now.full / now.scale, box: [Math.min(l, f.mx - w), Math.min(t, f.my - h), Math.max(r, f.mx + w), Math.max(b, f.my + h)] };
  };
  /** Back to the drawing around this one, at the same spot when zooming, else with its block in the middle */
  leave = (from?: View) => {
    const block = this.owner(this.level);
    if (!block || block.isDeleted) return this.go("");
    const { f } = this.within(block);
    this.go(levelOf(block), from ? goOut(f, from) : { x: f.cx, y: f.cy, zoom: Math.min(1, 0.5 / f.full) });
  };
  /** Along the path at the top, to one of the drawings around this one */
  leaveTo = (level: string) => {
    const child = this.path().find((s) => levelOf(s.block) === level)?.block;
    if (!child || child.isDeleted) return this.go(level);
    const f = this.fit(child, []);
    this.go(level, { x: f.cx, y: f.cy, zoom: Math.min(1, 0.5 / f.full) });
  };
  /** The one block that is selected, if it can hold a drawing */
  selected = (): El | undefined => {
    const { selectedElementIds: ids } = this.api!.getAppState();
    const picked = this.api!.getSceneElements().filter((e: El) => ids[e.id] && !(e.containerId && ids[e.containerId]));
    return picked.length === 1 && canHold(picked[0]) ? picked[0] : undefined;
  };
  /** Go inside a block, which gets an empty drawing if it has none */
  open = (block: El) => {
    if (!insideOf(block)) {
      const elements = this.api!.getSceneElementsIncludingDeleted().map((e) => (e.id === block.id ? (block = newElementWith(e as El, { customData: { ...e.customData, inside: crypto.randomUUID() } })) : e));
      this.api!.updateScene({ elements, captureUpdate: NEVER });
    }
    this.enter(block);
  };

  /** After zooming in (1), out (-1) or moving (0) by hand: go into the block that fills the screen, or out of the one that no longer does */
  check = (zoomed: number) => {
    const s: any = this.api!.getAppState(), v = this.view();
    if (s.newElement || s.multiElement || s.editingTextElement || s.selectionElement || s.resizingElement || s.selectedElementsAreBeingDragged || s.croppingElementId) return;
    if (s.userToFollow) return; // they decide where we are
    if (this.level && this.locked) return;
    const around = this.level && this.owner(this.level);
    if (around && zoomed <= 0) {
      const { fills, box: [l, t, r, b] } = this.within(around), w = s.width / v.zoom / 2, h = s.height / v.zoom / 2;
      const gone = v.x + w < l || v.x - w > r || v.y + h < t || v.y - h > b; // off the screen
      if (gone || (zoomed && (v.zoom * fills < 0.5 || v.zoom <= 0.1))) return this.leave(v);
    }
    if (zoomed < 0) return;
    for (const block of [...(this.api!.getSceneElements() as El[])].reverse()) {
      const contents = canHold(block) ? this.contents(block) : [];
      if (!contents.length) continue;
      const f = this.fit(block, contents), size = v.zoom * f.full;
      const slack = 0.25 / v.zoom; // the middle of the screen may be just beside a flat block
      if ((size >= 0.9 || (v.zoom >= 29.9 && size > 0.3)) && Math.abs(v.x - f.cx) < f.w / 2 + slack * s.width && Math.abs(v.y - f.cy) < f.h / 2 + slack * s.height) return this.enter(block, v);
    }
  };

  /** What was on screen fades away over the next drawing */
  private fade = () => {
    const canvas = this.wrapper?.querySelector<HTMLCanvasElement>("canvas.static");
    if (!canvas || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ghost = document.createElement("div");
    ghost.className = "levels ghost";
    const copy = canvas.cloneNode() as HTMLCanvasElement;
    copy.getContext("2d")!.drawImage(canvas, 0, 0);
    copy.style.filter = getComputedStyle(canvas).filter; // the engine's dark mode
    ghost.appendChild(copy);
    for (const n of this.wrapper!.querySelector(".levels:not(.ghost)")?.childNodes ?? []) ghost.appendChild(n.cloneNode(true));
    this.wrapper!.appendChild(ghost);
    ghost.inert = true;
    setTimeout(() => ghost.remove(), 250);
  };
}

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
const flat = (all: El[]) => restoreElements(pack(all, boundsOf as any) as any, null);

export const boardFile = (all: El[], appState: any, files: BinaryFiles) => {
  const file = JSON.parse(serializeAsJSON(flat(all), appState, {}, "local"));
  const used = new Set(reach(all).map((e) => e.fileId));
  return JSON.stringify({ ...file, files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))) }, null, 2);
};

export function useLevels(xapi: ExcalidrawImperativeAPI | null, wrapper: RefObject<HTMLDivElement | null>, key: string) {
  const [levels] = useState(() => new Levels());
  const [, redraw] = useState(0);
  levels.api = xapi;
  levels.moved = () => redraw((n) => n + 1);
  useEffect(() => {
    const el = (levels.wrapper = wrapper.current);
    if (!xapi || !el) return;
    // Only zooming by hand goes in or out, not the editor moving to a search result. A pinch counts once the fingers are
    // off: the engine measures it from where it started, which is another drawing by then.
    let wheeled = 0, panned = false, byHand = 0, pinching = false, last = xapi.getAppState().zoom.value, direction = 0;
    const fingers = new Set<number>();
    const settle = () => { if (direction && !pinching && fingers.size < 2 && Date.now() - byHand < 400) { const d = direction; direction = 0; levels.check(d); last = xapi.getAppState().zoom.value; } };
    const move = () => { levels.check(0); last = xapi.getAppState().zoom.value; };
    // The engine stops the browser from zooming the page only over its canvas. Elsewhere that would push the toolbars off the screen, so zoom the drawing.
    const zoom = (e: WheelEvent) => {
      const at = e.target as HTMLElement;
      if (!(e.ctrlKey || e.metaKey) || at instanceof HTMLCanvasElement) return;
      e.preventDefault();
      e.stopPropagation();
      if (el.contains(at) && !at.closest("dialog, .Modal")) el.querySelector("canvas.interactive")?.dispatchEvent(new WheelEvent("wheel", e));
    };
    addEventListener("wheel", zoom, { capture: true, passive: false });
    const hand = (e: Event) => { if (e.type === "wheel") wheeled = Date.now(); if (!(e instanceof KeyboardEvent) || /^[-+=_]$/.test(e.key)) byHand = Date.now(); };
    const down = (e: PointerEvent) => { levels.pressed = true; panned = false; if (e.pointerType === "touch") fingers.add(e.pointerId); };
    const up = (e: PointerEvent) => { levels.pressed = false; if (panned) setTimeout(move); panned = false; const two = fingers.size > 1; fingers.delete(e.pointerId); if (two) { byHand = Date.now(); setTimeout(settle); } };
    const pinch = (e: Event) => { pinching = e.type !== "gestureend"; if (!pinching) { byHand = Date.now(); setTimeout(settle); } }; // Safari
    const on: [string, any][] = [["wheel", hand], ["click", hand], ["keydown", hand], ["pointerdown", down], ["pointerup", up], ["pointercancel", up], ["gesturestart", pinch], ["gestureend", pinch]];
    for (const [type, fn] of on) addEventListener(type, fn, { capture: true, passive: true });
    const stop = [
      xapi.onScrollChange((_x, _y, { value }) => {
        if (value === last) { // moved, by wheel or by dragging: not by the editor itself
          if (levels.pressed) panned = true;
          else if (Date.now() - wheeled < 400) queueMicrotask(move);
          return;
        }
        direction = value - last;
        last = value;
        queueMicrotask(settle);
      }),
      xapi.onChange(() => levels.unpack()),
    ];
    return () => { removeEventListener("wheel", zoom, { capture: true }); stop.forEach((f) => f()); for (const [type, fn] of on) removeEventListener(type, fn, { capture: true }); };
  }, [xapi]);
  useEffect(() => {
    if (!xapi) return;
    const keep = () => levels.keepView(key);
    addEventListener("pagehide", keep);
    return () => { removeEventListener("pagehide", keep); keep(); };
  }, [xapi]);
  return levels;
}

const roundOf = (e: El) => (e.type === "rectangle" && e.roundness ? Math.min(32, Math.min(e.width, e.height) / 4) : 0); // the corners the engine draws

type Mark = { id: string; size: string; count: number; selected: boolean };

/** Over the drawing: what is inside each block as you come closer, a button to open it, and the way back */
export function Inside({ levels, xapi, view, name }: { levels: Levels; xapi: ExcalidrawImperativeAPI; view: boolean; name: string }) {
  const screen = useViewport(xapi);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [look, setLook] = useState({ theme: "", background: "", files: 0, around: "" });
  useEffect(() => {
    const read = () => {
      const s = xapi.getAppState(), picked = view ? undefined : levels.selected();
      const next = (xapi.getSceneElements() as El[]).filter(canHold).map((e) => ({ id: e.id, size: [e.x, e.y, e.width, e.height, e.angle].join(), count: levels.contents(e).reduce((n, c) => n + c.version, 0), selected: e === picked })).filter((m) => m.count || m.selected);
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      const now = { theme: s.theme, background: s.viewBackgroundColor, files: Object.keys(xapi.getFiles()).length, around: levels.around()?.elements.map((e) => e.id + e.version).join() ?? "" };
      setLook((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now));
    };
    read();
    return xapi.onChange(read);
  }, [xapi, view, levels.level, levels.locked]);

  const at = (x: number, y: number) => ({ left: (x + screen.x) * screen.zoom, top: (y + screen.y) * screen.zoom });
  const byId = new Map((xapi.getSceneElements() as El[]).map((e) => [e.id, e]));
  const path = levels.level ? levels.path() : [];
  const around = look.around ? levels.around() : undefined;
  let nearby = null;
  const { f, fills, box: [l, t, r, b] } = around ? levels.within(around.block) : { f: null, fills: 1, box: [0, 0, 0, 0] };
  // Only shown when looking for it: on the way out, or with the middle of the screen beside the block
  const x = screen.width / 2 / screen.zoom - screen.x, y = screen.height / 2 / screen.zoom - screen.y;
  const beside = Math.max(l - x, x - r, t - y, y - b) * screen.zoom / screen.width;
  const shown = Math.min(1, Math.max((0.72 - screen.zoom * fills) / 0.12, (beside - 0.05) / 0.1));
  if (f && around?.elements.length && screen.width && shown > 0) {
    const scale = screen.zoom / f.scale, [l, t] = boundsOf(around.elements);
    const place = (x: number, y: number) => at(f.mx + (x - f.cx) / f.scale, f.my + (y - f.cy) / f.scale);
    const hole = place(f.cx - f.w / 2, f.cy - f.h / 2), w = f.w * scale, h = f.h * scale, c = roundOf(around.block) * scale;
    nearby = (
      <div className="around" style={{ opacity: shown / 2, clipPath: `path(evenodd, "M0 0H${screen.width}V${screen.height}H0ZM${hole.left + c} ${hole.top}h${w - 2 * c}a${c} ${c} 0 0 1 ${c} ${c}v${h - 2 * c}a${c} ${c} 0 0 1 ${-c} ${c}h${2 * c - w}a${c} ${c} 0 0 1 ${-c} ${-c}v${2 * c - h}a${c} ${c} 0 0 1 ${c} ${-c}Z")` }}>
        <div style={{ position: "absolute", ...place(l, t) }}><Contents key={levels.level + look.around + look.theme + look.files} elements={around.elements} files={xapi.getFiles()} dark={look.theme === "dark"} scale={scale} /></div>
      </div>
    );
  }
  return (
    <>
      <div className="levels" dir="ltr">
        {nearby}
        {marks.map((m) => {
          const block = byId.get(m.id);
          if (!block || !screen.width) return null;
          const contents = levels.contents(block), f = levels.fit(block, contents);
          const size = f.full * screen.zoom; // 1 when it fills the screen
          const { left, top } = at(f.cx - f.w / 2, f.cy - f.h / 2), width = f.w * screen.zoom, height = f.h * screen.zoom;
          if (left > screen.width || top > screen.height || left + width < 0 || top + height < 0) return null;
          const corner = at(block.x + block.width, block.y + block.height);
          // Coming closer: first the block fades, then what is inside appears, while everything around it fades too. Going in at 0.9 then changes nothing on screen
          const ramp = (from: number, to: number) => Math.min(1, Math.max(0, (size - from) / (to - from)));
          const off = Math.max(Math.abs(left + width / 2 - screen.width / 2) - width / 2, Math.abs(top + height / 2 - screen.height / 2) - height / 2) / screen.width; // how far the middle of the screen is beside it
          const veil = m.count ? ramp(0.55, 0.88) * Math.min(1, Math.max(0, 1 - off / 0.25)) : 0;
          const paper = { background: look.background, filter: look.theme === "dark" ? "invert(93%) hue-rotate(180deg)" : undefined };
          return (
            <div key={m.id}>
              {m.count > 0 && size > 0.15 && <i className="veil" style={{ ...paper, opacity: veil }} />}
              {m.count > 0 && size > 0.15 && (
                <div className="inside" style={{ left, top, width, height, zIndex: veil ? 1 : undefined }}>
                  <i style={{ ...paper, opacity: ramp(0.35, 0.65), borderRadius: roundOf(block) * screen.zoom }} />
                  <div style={{ opacity: ramp(0.45, 0.85) }}><Contents key={m.count + look.theme + look.files} elements={contents} files={xapi.getFiles()} dark={look.theme === "dark"} scale={f.scale * screen.zoom} /></div>
                </div>
              )}
              {size < 0.6 && block.width * screen.zoom > 48 && (
                <button className="open-inside" style={{ left: corner.left - 14, top: corner.top - 14 }} title={m.count ? "Open the details inside, or zoom in" : "Add details inside"} aria-label={m.count ? "Open the details inside this block" : "Add details inside this block"}
                  onClick={() => levels.open(block)}><Icon name={m.count ? "inside" : "addInside"} /></button>
              )}
            </div>
          );
        })}
      </div>
      {path.length > 0 && (
        <nav className="level-path" aria-label="Where you are" dir="ltr">
          <button className="icon" title="Back out, or zoom out" aria-label="Back out" onClick={() => levels.leave()}><Icon name="back" /></button>
          <ol>
            <li><button onClick={() => levels.leaveTo("")}>{name}</button></li>
            {path.map((s, i) => <li key={s.level}>{i < path.length - 1 ? <button onClick={() => levels.leaveTo(s.level)}>{s.name}</button> : <span aria-current="location">{s.name}</span>}</li>)}
          </ol>
          <button className="icon" aria-pressed={levels.locked} title={levels.locked ? "Zoom stays in this block. Click to unlock" : "Lock zoom to this block"} aria-label="Lock zoom to this block" onClick={() => levels.lock(!levels.locked)}><Icon name={levels.locked ? "lock" : "unlock"} /></button>
        </nav>
      )}
    </>
  );
}

// The drawing in a block, as a picture. Redone (by its key) when it changes.
export function Contents({ elements, files, dark, scale }: { elements: El[]; files: BinaryFiles; dark: boolean; scale: number }) {
  const [src, setSrc] = useState("");
  const box = useRef(boundsOf(elements)).current;
  useEffect(() => {
    let gone = false;
    exportToSvg({ elements, files, exportPadding: 0, appState: { exportBackground: false, exportWithDarkMode: dark, frameRendering: { enabled: true, clip: true, outline: true, name: false } } }).then((svg: SVGSVGElement) => {
      if (!gone) setSrc("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML));
    }, () => {});
    return () => { gone = true; };
  }, []);
  return src ? <img src={src} alt="" style={{ width: (box[2] - box[0]) * scale, height: (box[3] - box[1]) * scale }} /> : null;
}
