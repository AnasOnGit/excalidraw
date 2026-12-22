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
export function copyTree(elements: El[], from: string): { level: string; elements: El[] } {
  const ids = new Map([from, ...elements.flatMap((e) => [e.id, insideOf(e)])].filter(Boolean).map((id) => [id, crypto.randomUUID() as string]));
  // Bindings, labels and frames point to each other by id. An id is always a whole string.
  const copy = JSON.parse(JSON.stringify(elements), (key, value) => (typeof value === "string" && key !== "text" && key !== "originalText" && ids.get(value)) || value);
  return { level: ids.get(from)!, elements: copy };
}

// For files: each block carries what is inside it. Other Excalidraws show just the outer drawing and keep the rest.
export const pack = (all: El[]): El[] => all.filter((e) => !e.isDeleted && !levelOf(e)).map((e) => {
  const contents = insideOf(e) ? reach(all, insideOf(e)) : [];
  return contents.length ? { ...e, customData: { ...e.customData, contents } } : e;
});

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
