// Reusable components. One set of elements is the main one, the others are copies that follow it. Like drawings inside blocks,
// all of it is in customData.component on the elements themselves, so it syncs, saves and undoes with them:
//   id: the component, part: which piece of it this element is, copy: the copy it belongs to (none: the main one)
//   seen: what the main piece looked like when the copy last followed it. Only what changed since is taken over, so a copy
//         keeps its own text or colour until that same thing changes in the main one.
//   without: pieces deleted from this copy
// Everything here follows from the elements alone and gives the same result everywhere, so two people's browsers agree.
import { copyTree, inOrder, insideOf } from "./level.ts";
type El = any;
type Link = { id: string; part: string; copy?: string; seen?: Record<string, string>; without?: string[] };
export type Measure = (text: El, container?: El) => { text: string; width: number; height: number };

const ANCHOR = "anchor"; // the piece the others are placed from
export const linkOf = (e: El): Link | undefined => e.customData?.component;
const keyOf = (l: Link) => l.id + "/" + (l.copy ?? "");
export const relinked = (e: El, component?: Link): El => {
  const { component: _, ...rest } = e.customData ?? {};
  return { ...e, customData: component ? { ...rest, component } : rest };
};
const bump = (e: El): El => ({ ...e, version: (e.version ?? 0) + 1, versionNonce: (Math.random() * 2 ** 31) | 0, updated: Date.now() });
const units = (parts: El[]) => parts.filter((e) => !e.containerId); // a label belongs to its shape
/** The innermost group all of these are in */
const groupOf = (parts: El[]): string | undefined => (units(parts).length > 1 ? parts[0].groupIds?.find((g: string) => parts.every((e) => e.groupIds?.includes(g))) : undefined);

export type Component = { id: string; main: El[]; copies: Map<string, El[]> };
export function components(all: El[]): Map<string, Component> {
  const found = new Map<string, Component>(), taken = new Set<string>();
  // Should a piece be there twice, everyone picks the same one
  for (const e of all.filter((e) => !e.isDeleted && linkOf(e)).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const l = linkOf(e)!, piece = keyOf(l) + "/" + l.part;
    if (taken.has(piece)) continue;
    taken.add(piece);
    if (!found.has(l.id)) found.set(l.id, { id: l.id, main: [], copies: new Map() });
    const c = found.get(l.id)!;
    if (!l.copy) c.main.push(e);
    else c.copies.set(l.copy, [...(c.copies.get(l.copy) ?? []), e]);
  }
  for (const c of found.values()) { inOrder(c.main); c.copies.forEach(inOrder); }
  return found;
}

// Not compared as they are: they differ between copies, or are compared as part of something below
const SKIP = new Set(["id", "x", "y", "width", "height", "angle", "points", "pressures", "scale", "crop", "text", "originalText", "version", "versionNonce", "updated", "seed", "index", "isDeleted", "groupIds", "frameId", "boundElements", "containerId", "startBinding", "endBinding", "customData", "locked", "lastCommittedPoint"]);
const SHAPE = ["angle", "points", "pressures", "scale", "crop"];
const round = (n: number) => Math.round(n * 10) / 10 + 0;
const hash = (value: unknown) => {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(value)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return (h >>> 0).toString(36);
};
// Text is placed by the side it is aligned to, so other words in a copy stay centred
const align = (e: El) => (e.type !== "text" ? [0, 0] : [{ center: 0.5, right: 1 }[e.textAlign as string] ?? 0, { middle: 0.5, bottom: 1 }[e.verticalAlign as string] ?? 0]);
const spot = (e: El) => [e.x + e.width * align(e)[0], e.y + e.height * align(e)[1]];

function look(e: El, anchor: El, partOf: Map<string, string>): Record<string, string> {
  const [x, y] = spot(e), [ax, ay] = spot(anchor), own = e.type === "text" && (e.containerId || e.autoResize !== false); // takes the size of its words
  const part = (id?: string) => (id && partOf.get(id)) || 0;
  const values: Record<string, unknown> = {
    at: [round(x - ax), round(y - ay)],
    size: [!own && round(e.width), !own && round(e.height), Math.round((e.angle ?? 0) * 1000), e.points?.map((p: number[]) => p.map(round)), e.scale, e.crop],
    links: [part(e.containerId), part(e.frameId), part(e.startBinding?.elementId), part(e.endBinding?.elementId), (e.boundElements ?? []).map((b: El) => part(b.id)).filter(Boolean).sort()],
    ...(e.type === "text" && { text: e.originalText ?? e.text }), ...(insideOf(e) && { inside: insideOf(e) }),
  };
  for (const k in e) if (!SKIP.has(k) && e[k] != null) values["=" + k] = e[k];
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, hash(v)]));
}
const partsOf = (elements: El[]) => new Map<string, string>(elements.map((e) => [e.id, linkOf(e)!.part]));
const anchorOf = (main: El[], has: (part: string) => boolean) => main.find((e) => linkOf(e)!.part === ANCHOR && has(ANCHOR)) ?? main.find((e) => has(linkOf(e)!.part));

/** Brings every copy up to date with its main component. Returns the elements that changed, new ones included. */
export function follow(all: El[], measure: Measure): El[] {
  const changed = new Map<string, El>(), byId = new Map(all.map((e) => [e.id, e])), taken = new Set(all.map((e) => e.index));
  // A label typed into a main component is part of it
  const added = new Map<string, El>();
  const mains = new Map(all.filter((e) => !e.isDeleted && linkOf(e) && !linkOf(e)!.copy).map((e) => [e.id, linkOf(e)!]));
  if (mains.size) for (const e of all) if (e.type === "text" && !e.isDeleted && !linkOf(e) && mains.has(e.containerId)) added.set(e.id, bump(relinked(e, { id: mains.get(e.containerId)!.id, part: e.id })));
  if (added.size) { all = all.map((e) => added.get(e.id) ?? e); added.forEach((e) => changed.set(e.id, e)); }

  const deleted = new Set(all.filter((e) => e.isDeleted && linkOf(e)?.copy).map((e) => keyOf(linkOf(e)!) + "/" + linkOf(e)!.part));
  const labelled = new Set(all.filter((e) => e.type === "text" && !e.isDeleted && e.containerId).map((e) => e.containerId));
  for (const { id, main, copies } of components(all).values()) if (main.length) for (const [copy, parts] of copies) {
    const mine = new Map(parts.map((e) => [linkOf(e)!.part, e])), names = partsOf(main);
    const from = anchorOf(main, (p) => mine.has(p));
    if (!from) continue;
    const to = spot(mine.get(linkOf(from)!.part)!), first = parts[0];
    const without = new Set(linkOf(first)!.without);
    for (const p of names.values()) if (!mine.has(p) && deleted.has(id + "/" + copy + "/" + p)) without.add(p);
    const missing = main.filter((e) => !mine.has(linkOf(e)!.part) && !without.has(linkOf(e)!.part));
    const idOf = new Map([...names.values()].filter((p) => mine.has(p) || !without.has(p)).map((p) => [p, mine.get(p)?.id ?? `${copy}.${p}`])); // the same id in every browser
    const own = new Set(parts.map((e) => e.id));

    // A single shape becomes a group once a second one joins it
    const alone = units(parts).length === 1 && units(missing).length > 0, group = groupOf(parts);
    const groupIds = alone ? [copy, ...(first.groupIds ?? [])] : group ? first.groupIds.slice(first.groupIds.indexOf(group)) : units(parts).length === 1 ? (first.groupIds ?? []) : [];

    const now = new Map<string, El>();
    for (const m of main) {
      const part = linkOf(m)!.part, had = mine.get(part);
      if (!had && without.has(part)) continue;
      const container = m.containerId && now.get(names.get(m.containerId)!);
      if (!had && m.containerId && (!container || labelled.has(container.id))) continue; // this copy has a label of its own there
      const { level } = first.customData, { created } = m.customData;
      const c = had ?? { ...m, id: idOf.get(part), version: byId.get(idOf.get(part)!)?.version ?? 0, groupIds, frameId: first.frameId ?? null, boundElements: [], containerId: null, locked: false, customData: { ...(level && { level }), ...(created && { created }) },
        ...("startBinding" in m && { startBinding: null, endBinding: null }), index: null };
      const seen = (had && linkOf(had)!.seen) || {}, next = look(m, from, names);
      const news = new Set([...Object.keys(seen), ...Object.keys(next)].filter((k) => seen[k] !== next[k]));
      const mainBox = m.containerId && main.find((e) => e.id === m.containerId), refit = container && changed.has(container.id);
      if (!news.size && !refit && (!had || (!alone && without.size === (linkOf(had)!.without?.length ?? 0)))) { now.set(part, c); continue; }

      const e = { ...c, customData: { ...c.customData, component: { id, part, copy, seen: next, ...(without.size && { without: [...without].sort() }) } } };
      if (alone) e.groupIds = groupIds;
      for (const k of news) if (k[0] === "=") { if (m[k.slice(1)] === undefined) delete e[k.slice(1)]; else e[k.slice(1)] = m[k.slice(1)]; }
      const text = e.type === "text";
      if (news.has("size")) { for (const k of SHAPE) if (k in m) e[k] = m[k]; if (!text || (!m.containerId && m.autoResize === false)) Object.assign(e, { width: m.width, height: m.height }); }
      if (news.has("text")) Object.assign(e, { text: m.text, originalText: m.originalText });
      if (news.has("inside")) { e.customData.inside = insideOf(m); if (!insideOf(m)) delete e.customData.inside; } // one drawing, shown in all of them
      if (news.has("links")) {
        const there = (at?: string | null) => (at && names.has(at) ? idOf.get(names.get(at)!) : undefined);
        const bind = (theirs: El, ours: El) => (there(theirs?.elementId) ? { ...theirs, elementId: there(theirs.elementId) } : own.has(ours?.elementId) ? null : ours ?? null);
        e.containerId = there(m.containerId) ?? (own.has(e.containerId) ? null : e.containerId);
        e.frameId = there(m.frameId) ?? (own.has(e.frameId) ? null : e.frameId);
        if ("startBinding" in m) Object.assign(e, { startBinding: bind(m.startBinding, e.startBinding), endBinding: bind(m.endBinding, e.endBinding) });
        e.boundElements = [...(e.boundElements ?? []).filter((b: El) => !own.has(b.id)), ...(m.boundElements ?? []).filter((b: El) => there(b.id)).map((b: El) => ({ ...b, id: there(b.id) }))];
      }
      if (text && (refit || ["text", "size", "=fontSize", "=fontFamily", "=lineHeight", "=autoResize"].some((k) => news.has(k)))) {
        const same = e.originalText === m.originalText && e.fontSize === m.fontSize && e.fontFamily === m.fontFamily && (!container || container.width === mainBox.width);
        const { text, width, height } = same ? m : measure({ ...e, text: e.originalText ?? e.text }, container || undefined);
        Object.assign(e, { text, width, height });
      }
      const [x, y] = news.has("at") ? spot(m).map((v, i) => v - spot(from)[i] + to[i]) : spot(c), [fx, fy] = align(e);
      Object.assign(e, { x: x - e.width * fx, y: y - e.height * fy });
      now.set(part, bump(e));
      changed.set(e.id, now.get(part)!);
    }
    // Gone from the main one. Not linked any more, so that it can come back by undo.
    for (const [part, e] of mine) if (!now.has(part)) changed.set(e.id, bump({ ...relinked(e), isDeleted: true }));

    // Stacked like the main one, in the places the copy already has among everything else
    const stack = [...now.values()];
    let last = stack.find((e) => e.index)?.index;
    if (!last || !stack.every((e) => e.index || !mine.has(linkOf(e)!.part))) continue;
    const places = stack.map((e) => {
      if (e.index) return (last = e.index);
      do last += "V"; while (taken.has(last)); // a valid place right after `last`
      taken.add(last);
      return last;
    }).sort((a, b) => (a < b ? -1 : 1));
    stack.forEach((e, i) => { if (e.index !== places[i]) changed.set(e.id, { ...(changed.get(e.id) ?? bump(e)), index: places[i] }); });
  }
  return [...changed.values()];
}

/** Why these can't become a component, if so */
export const refused = (picked: El[]) => (picked.some((e) => /frame/.test(e.type)) ? "Frames can't be part of a component." : picked.some(linkOf) ? "Part of this is already in a component. Unlink it first." : "");

export function make(picked: El[], scene: El[]): El[] {
  const area = (e: El) => e.width * e.height, anchor = units(picked).sort((a, b) => area(b) - area(a))[0], id = crypto.randomUUID();
  const shared = groupOf(picked), whole = shared && scene.filter((e) => !e.isDeleted && e.groupIds?.includes(shared)).length === picked.length;
  const grouped = units(picked).length > 1 && !whole ? regroup(picked, crypto.randomUUID(), shared) : picked;
  return grouped.map((e) => bump(relinked(e, { id, part: e.id === anchor.id ? ANCHOR : e.id })));
}
const regroup = (elements: El[], group: string, before?: string) => elements.map((e) => { const g = e.groupIds ?? [], at = before ? g.indexOf(before) : g.length; return { ...e, groupIds: [...g.slice(0, at), group, ...g.slice(at)] }; });

export function addTo(main: El[], others: El[]): El[] {
  const id = linkOf(main[0])!.id, group = groupOf(main), outer = main[0].groupIds ?? [];
  const joined = [...(group ? outer.slice(outer.indexOf(group)) : [crypto.randomUUID(), ...(units(main).length === 1 ? outer : [])])];
  return [...(group ? [] : main.map((e) => bump({ ...e, groupIds: units(main).length === 1 ? joined : [...(e.groupIds ?? []), joined[0]] }))),
    ...others.map((e) => bump({ ...relinked(e, { id, part: e.id }), groupIds: [...(e.groupIds ?? []).filter((g: string) => !joined.includes(g)), ...joined] }))];
}

/** A copy of its own, for elsewhere on the board */
export function copyOf(main: El[]): El[] {
  const names = partsOf(main), anchor = anchorOf(main, () => true), group = groupOf(main), copy = crypto.randomUUID();
  const inner = (b: El) => (b && names.has(b.elementId) ? b : null);
  return copyTree(main.map((e) => ({ ...e, frameId: names.has(e.frameId) ? e.frameId : null, groupIds: group ? e.groupIds.slice(0, e.groupIds.indexOf(group) + 1) : [], boundElements: (e.boundElements ?? []).filter((b: El) => names.has(b.id)),
    ...("startBinding" in e && { startBinding: inner(e.startBinding), endBinding: inner(e.endBinding) }) })), "").elements.map((e, i) => ({
    ...e, index: null, version: 1, locked: false, customData: { ...(insideOf(main[i]) && { inside: insideOf(main[i]) }), ...(main[i].customData.created && { created: Date.now() }), component: { ...linkOf(main[i]), copy, seen: look(main[i], anchor, names) } },
  }));
}

/** After duplicating or pasting: a whole component gives a copy, a piece of one an ordinary element, or another piece when it stays in
    the group of the main one. After cutting it is simply the same one. Returns the ids of elements that show the same details inside. */
export function duplicated(next: readonly El[], prev: readonly El[], rest: El[], dragging: boolean): Set<string> {
  const old = new Set(prev.map((e) => e.id)), same = new Set<string>();
  const by = (list: El[]) => { const map = new Map<string, El[]>(); for (const e of list) if (!e.isDeleted && linkOf(e)) map.set(keyOf(linkOf(e)!), [...(map.get(keyOf(linkOf(e)!)) ?? []), e]); return map; };
  const fresh = by(next.filter((e) => !old.has(e.id)));
  if (!fresh.size) return same;
  const live = by([...rest, ...prev]);
  for (const [key, list] of fresh) {
    const source = live.get(key), pasted = new Set(list.map((e) => linkOf(e)!.part));
    if (!source) { for (const e of list) same.add(e.id); continue; }
    const main = !linkOf(source[0])!.copy;
    if (source.every((e) => pasted.has(linkOf(e)!.part))) {
      const copy = crypto.randomUUID(), names = partsOf(source), anchor = anchorOf(source, () => true);
      const seen = new Map(source.map((e) => [linkOf(e)!.part, main ? look(e, anchor, names) : linkOf(e)!.seen]));
      // Dragging with Alt leaves the new elements in place and moves the old ones: what stays in place stays the main one
      for (const e of dragging && main ? source : list) e.customData = { ...e.customData, component: { ...linkOf(e), copy, seen: seen.get(linkOf(e)!.part) } };
      for (const e of list) same.add(e.id);
    } else {
      const group = main && groupOf(source);
      for (const e of list) e.customData = relinked(e, group && e.groupIds?.includes(group) ? { id: linkOf(e)!.id, part: e.id } : undefined).customData;
    }
  }
  return same;
}

/** Makes a copy whose main component is gone the main one */
export const promote = (parts: El[]) => parts.map((e) => bump(relinked(e, { id: linkOf(e)!.id, part: linkOf(e)!.part })));
export const unlink = (parts: El[]) => parts.map((e) => bump(relinked(e)));
