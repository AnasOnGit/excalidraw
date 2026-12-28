// A block can hold a drawing of its own. All drawings of a board live in one flat list, as the server stores and syncs it:
//   customData.inside on a block:   the id of the drawing it holds
//   customData.level on an element: the id of the drawing it belongs to (none: the board itself)
// The engine keeps customData as it is and never looks at it, so none of this depends on its version.
type El = any;
export const levelOf = (e: El): string => e.customData?.level ?? "";
export const insideOf = (e: El): string | undefined => e.customData?.inside;
export const canHold = (e: El) => /^(rectangle|ellipse|diamond|image)$/.test(e.type);
export const putIn = (e: El, level: string): El => {
  if (levelOf(e) === level) return e;
  const { level: _, ...rest } = e.customData ?? {};
  return { ...e, customData: level ? { ...rest, level } : rest };
};

// Back to front. The engine renumbers (and so changes) elements it gets in another order.
export const inOrder = (elements: El[]): El[] => elements.sort((a, b) => (!a.index || !b.index ? +!a.index - +!b.index : a.index < b.index ? -1 : a.index > b.index ? 1 : a.id < b.id ? -1 : 1));

// Everything that can be reached by going into blocks, starting with the drawing `from`
export function reach(all: Iterable<El>, from = ""): El[] {
  const byLevel = new Map<string, El[]>();
  for (const e of all) if (!e.isDeleted) byLevel.set(levelOf(e), [...(byLevel.get(levelOf(e)) ?? []), e]);
  const levels = new Set([from]); // grows while we walk it
  const found: El[] = [];
  for (const level of levels) for (const e of inOrder(byLevel.get(level) ?? [])) {
    found.push(e);
    const inside = insideOf(e);
    if (inside) levels.add(inside);
  }
  return found;
}

// The same drawing under new ids, so a copied block doesn't share its details with the original
// `same`: put back where it came from, so what is a component, or a copy of one, stays that. Otherwise components in it are new ones too.
export function copyTree(elements: El[], from: string, same = false): { level: string; elements: El[] } {
  const ids = new Map([from, ...elements.flatMap((e) => [e.id, insideOf(e), ...(e.groupIds ?? [])])].filter(Boolean).map((id) => [id, crypto.randomUUID() as string]));
  // Bindings, labels and frames point to each other by id. An id is always a whole string.
  const copy = JSON.parse(JSON.stringify(elements), (key, value) => (typeof value === "string" && key !== "text" && key !== "originalText" && ids.get(value)) || value);
  const links = elements.map((e) => e.customData?.component), renamed = new Map<string, string>();
  const rename = (id: string) => renamed.get(id) ?? (renamed.set(id, crypto.randomUUID()), renamed.get(id)!);
  const mains = new Set(links.filter((l) => l && !l.copy).map((l) => l.id));
  links.forEach((l, i) => { if (l) copy[i].customData.component = same ? l : { ...l, ...(mains.has(l.id) && { id: rename(l.id) }), ...(l.copy && { copy: rename(l.copy) }) }; });
  return { level: ids.get(from) ?? from, elements: copy };
}

/** What a block or other element is called in the app: its text, else what it is */
export const nameOf = (e: El, all: El[]): string => {
  const label = e.type === "text" ? e : all.find((t) => t.type === "text" && t.containerId === e.id && !t.isDeleted);
  return (e.name || label?.originalText || label?.text || "").replace(/\s+/g, " ").trim() || (/frame/.test(e.type) ? "Frame" : KINDS[e.type]) || "Shape";
};
const KINDS: Record<string, string> = { rectangle: "Rectangle", ellipse: "Ellipse", diamond: "Diamond", image: "Image", arrow: "Arrow", line: "Line", freedraw: "Drawing", text: "Text", embeddable: "Web page", iframe: "Web page" };

// For files and pictures: the whole board as one drawing that any Excalidraw can show. What is inside a block stands below it in a
// frame, with a dashed arrow to it. customData.holds on the frame says which drawing it is, so opening the file here puts it back.
type Bounds = readonly [number, number, number, number];
const GAP = 160, PAD = 40;
export function pack(all: El[], boundsOf: (elements: El[]) => Bounds): El[] {
  const plain = (e: El) => ({ ...e, index: null }); // numbered again, in the order of this list
  const top = reach(all).filter((e) => !levelOf(e));
  const out = top.map(plain), done = new Set([""]);
  let [left, , , bottom] = top.length ? boundsOf(top) : [0, 0, 0, 0];
  for (let row = out.filter(insideOf); row.length;) {
    const next: El[] = [];
    let x = left, low = bottom, count = 0;
    for (const block of row) {
      const level = insideOf(block)!;
      const contents = done.has(level) ? [] : reach(all, level).filter((e) => levelOf(e) === level);
      done.add(level);
      if (!contents.length) continue;
      const [l, t, r, b] = boundsOf(contents), width = r - l + 2 * PAD, height = b - t + 2 * PAD;
      const middle = block.x + block.width / 2, y = bottom + GAP;
      x = Math.max(x, middle - width / 2);
      const frame = { id: crypto.randomUUID(), type: "frame", x, y, width, height, name: `Inside: ${nameOf(block, all)}`, customData: { holds: level, from: [l - PAD, t - PAD] } };
      const moved = contents.map((e) => ({ ...plain(e), x: e.x - l + PAD + x, y: e.y - t + PAD + y, ...(!e.frameId && !/frame/.test(e.type) && { frameId: frame.id }) }));
      // The arrow leaves from below, or from the side when something else is there, and arrives beside the frame's name
      const under = block.y + block.height, right = block.x + block.width, turn = y - 40 - 20 * (count++ % 5), end = x + width - PAD / 2;
      const blocked = out.some((e) => e.type !== "frame" && !e.customData?.leadsTo && e.containerId !== block.id && e.y >= under && e.x < right && e.x + e.width > block.x);
      const way = blocked ? [[right, under - block.height / 2], [right + PAD / 2, under - block.height / 2], [right + PAD / 2, turn]] : [[middle, under], [middle, turn]];
      const points = [...way, [end, turn], [end, y]].map(([px, py]) => [px - way[0][0], py - way[0][1]]), size = (axis: number) => Math.max(...points.map((p) => p[axis])) - Math.min(...points.map((p) => p[axis]));
      out.push(...moved, frame, { id: crypto.randomUUID(), type: "arrow", x: way[0][0], y: way[0][1], width: size(0), height: size(1), points, strokeColor: "#868e96", strokeStyle: "dashed", strokeWidth: 1, roughness: 0, endArrowhead: "arrow", customData: { leadsTo: level } });
      next.push(...moved.filter(insideOf));
      x += width + PAD;
      low = Math.max(low, y + height);
    }
    bottom = low;
    row = next;
  }
  return out;
}

/** Undoes pack(): the board's own drawing, and what goes back into its blocks. Nothing to undo: undefined. */
export function unpack(scene: El[]): { top: El[]; rest: El[] } | undefined {
  const frames = scene.filter((e) => e.customData?.holds && !e.isDeleted);
  if (!frames.length) return;
  const held = new Map(frames.map((f) => [f.customData.holds, f])), byId = new Map(frames.map((f) => [f.id, f]));
  // Drawn into the frame elsewhere, or marked when the file was made
  const homeOf = (e: El) => byId.get(e.frameId)?.customData.holds ?? (held.has(levelOf(e)) ? levelOf(e) : "");
  const all = scene.filter((e) => !byId.has(e.id) && !held.has(e.customData?.leadsTo)).map((e) => {
    const level = homeOf(e), frame = held.get(level);
    if (!frame) return putIn(e, "");
    const [x, y] = frame.customData.from ?? [0, 0];
    return { ...putIn(e, level), x: e.x - frame.x + x, y: e.y - frame.y + y, frameId: e.frameId === frame.id ? null : e.frameId };
  });
  const found = new Set(reach(all).map(levelOf));
  // A frame whose block is gone stays on the board as an ordinary one
  const loose = (level: string) => !!level && !found.has(level);
  const own = (e: El) => { const { holds: _, from: __, leadsTo: ___, level: ____, ...rest } = e.customData ?? {}; return { ...e, customData: rest }; };
  const top = scene.filter((e) => (byId.has(e.id) ? loose(e.customData.holds) : !homeOf(e) ? !found.has(e.customData?.leadsTo) : loose(homeOf(e)))).map(own);
  return { top, rest: all.filter((e) => levelOf(e) && found.has(levelOf(e))) };
}

// Details of blocks deleted over a day ago. Until then the deletion may still be undone.
export function leftovers(all: El[], now = Date.now()): El[] {
  const kept = new Set(reach(all).map((e) => e.id));
  const gone = new Map(all.filter((e) => insideOf(e) && e.isDeleted).map((e) => [insideOf(e), e.updated]));
  return all.filter((e) => levelOf(e) && !e.isDeleted && !kept.has(e.id) && Math.max(e.updated ?? 0, gone.get(levelOf(e)) ?? 0) < now - 86_400_000);
}

// How the drawing inside a block is placed in it. A point q inside is shown at c + (q - m) * scale.
export type Screen = { width: number; height: number };
export function fit(block: El, [l, t, r, b]: readonly number[], screen: Screen) {
  const part = (block.type === "diamond" ? 0.5 : block.type === "ellipse" ? Math.SQRT1_2 : 1) * 0.96; // the largest box within the shape
  const side = Math.min(block.width, block.height) * Math.SQRT1_2;
  const w = (block.angle ? side : block.width) * part, h = (block.angle ? side : block.height) * part;
  const full = Math.max(w / screen.width, h / screen.height) || 1e-6; // 1 / the zoom at which it fills the screen
  // Small drawings aren't blown up: they are at 100% when the block fills the screen
  const scale = Math.min(w / Math.max(r - l, 1), h / Math.max(b - t, 1), full);
  return { w, h, full, scale, cx: block.x + block.width / 2, cy: block.y + block.height / 2, mx: (l + r) / 2, my: (t + b) / 2 };
}
type View = { x: number; y: number; zoom: number }; // the point in the middle of the screen
export const goIn = (f: ReturnType<typeof fit>, v: View): View => ({ x: f.mx + (v.x - f.cx) / f.scale, y: f.my + (v.y - f.cy) / f.scale, zoom: v.zoom * f.scale });
export const goOut = (f: ReturnType<typeof fit>, v: View): View => ({ x: f.cx + (v.x - f.mx) * f.scale, y: f.cy + (v.y - f.my) * f.scale, zoom: v.zoom / f.scale });
