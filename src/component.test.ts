import assert from "node:assert/strict";
import { test } from "node:test";
import { addTo, components, copyOf, duplicated, follow, linkOf, make, promote } from "./component.ts";
import { copyTree } from "./level.ts";

const el = (id: string, index: string, more = {}) => ({ id, index, type: "rectangle", x: 0, y: 0, width: 200, height: 100, strokeColor: "black", version: 1, groupIds: [] as string[], boundElements: [] as any[], ...more }) as any;
const measure = (t: any) => ({ text: t.text, width: t.text.length * 10, height: 20 });
const put = (all: any[], changed: any[]) => { const map = new Map(all.map((e) => [e.id, e])); for (const e of changed) map.set(e.id, e); return [...map.values()]; };
const settle = (all: any[]) => { const next = put(all, follow(all, measure)); assert.deepEqual(follow(next, measure), [], "following twice changes nothing"); return next; };
const edit = (all: any[], id: string, more: any) => settle(all.map((e) => (e.id === id ? { ...e, version: e.version + 1, ...more } : e)));
// A card with a label and a dot, and one copy 1000 to the right
const start = () => {
  const card = [el("box", "a1", { boundElements: [{ id: "label", type: "text" }] }), el("label", "a2", { type: "text", containerId: "box", text: "Hi", originalText: "Hi", x: 90, y: 40, width: 20, height: 20, textAlign: "center", verticalAlign: "middle", fontSize: 20 }), el("dot", "a3", { x: 10, y: 10, width: 10, height: 10 })];
  const main = make(card, card), copy = copyOf(main).map((e, i) => ({ ...e, x: e.x + 1000, index: "b" + (i + 1) }));
  const all = settle([...main, ...copy]);
  assert.ok(all.every((e, i) => e === [...main, ...copy][i]), "a new copy is up to date");
  return { all, box: copy[0].id, label: copy[1].id, dot: copy[2].id };
};
const get = (all: any[], id: string) => all.find((e) => e.id === id);
const copyParts = (all: any[]) => [...[...components(all).values()][0].copies.values()][0];

test("a copy follows its main component, wherever that is moved", () => {
  let { all, box, dot } = start();
  all = edit(all, "box", { strokeColor: "red", width: 300 });
  assert.deepEqual([get(all, box).strokeColor, get(all, box).width, get(all, box).x], ["red", 300, 1000]);
  all = edit(all, "dot", { x: 50 });
  assert.equal(get(all, dot).x, 1050);
  all = settle(all.map((e) => (linkOf(e)?.copy ? e : { ...e, x: e.x + 77, version: e.version + 1 })));
  assert.equal(get(all, box).x, 1000);
});
test("a copy keeps its own words until those change in the main one", () => {
  let { all, box, label } = start();
  all = edit(all, label, { text: "Longer", originalText: "Longer", x: 1070, width: 60 });
  all = edit(all, "label", { fontSize: 28, strokeColor: "blue" });
  const l = get(all, label);
  assert.deepEqual([l.originalText, l.fontSize, l.strokeColor, l.x + l.width / 2, l.containerId], ["Longer", 28, "blue", 1100, box]);
  all = edit(all, "label", { text: "New", originalText: "New" });
  assert.equal(get(all, label).originalText, "New");
});
test("pieces are added, restacked and removed, and come back by undo", () => {
  let { all, dot } = start();
  const main = components(all).values().next().value!.main;
  all = settle(put([...all, el("extra", "c1", { x: 30 })], addTo(main, [el("extra", "c1", { x: 30 })])));
  const extra = copyParts(all).find((e) => linkOf(e)!.part === "extra");
  assert.deepEqual([extra.x, extra.groupIds], [1030, get(all, dot).groupIds]);
  all = edit(all, "extra", { index: "a0" }); // to the back
  assert.deepEqual(copyParts(all).map((e) => linkOf(e)!.part), ["extra", "anchor", "label", "dot"]);
  all = edit(all, "extra", { isDeleted: true });
  assert.equal(copyParts(all).length, 3);
  all = edit(all, "extra", { isDeleted: false });
  assert.equal(copyParts(all).length, 4);
  assert.equal(get(all, extra.id).isDeleted, false);
});
test("a piece deleted from a copy stays away, also once the deletion is forgotten", () => {
  let { all, dot } = start();
  all = edit(all, dot, { isDeleted: true }).filter((e) => !e.isDeleted);
  all = edit(all, "dot", { strokeColor: "red" });
  assert.equal(copyParts(all).length, 2);
});
test("a label typed into the main component shows in single shapes too", () => {
  const main = make([el("box", "a1")], []), copy = copyOf(main).map((e) => ({ ...e, x: 500, index: "b1" }));
  const all = settle([{ ...main[0], boundElements: [{ id: "t", type: "text" }] }, ...copy, el("t", "a2", { type: "text", containerId: "box", text: "Hi", originalText: "Hi", x: 90, width: 20 })]);
  const [box, label] = copyParts(all);
  assert.deepEqual([label.originalText, label.x, label.containerId, box.boundElements[0].id], ["Hi", 590, box.id, label.id]);
});
test("duplicating gives a copy, a piece of it doesn't, cutting keeps the main one", () => {
  const main = make([el("a", "a1"), el("b", "a2")], []), clone = (list: any[]) => list.map((e) => ({ ...e, id: e.id + "2", groupIds: ["other"], customData: { ...e.customData } }));
  let fresh = clone(main);
  duplicated([...main, ...fresh], main, [], false);
  assert.ok(fresh.every((e) => linkOf(e)!.copy) && !main.some((e) => linkOf(e)!.copy));
  assert.deepEqual(follow([...main, ...fresh], measure), []);
  fresh = clone([main[1]]);
  duplicated([...main, ...fresh], main, [], false);
  assert.equal(linkOf(fresh[0]), undefined);
  fresh = clone([main[1]]); fresh[0].groupIds = main[1].groupIds; // within the group
  duplicated([...main, ...fresh], main, [], false);
  assert.deepEqual([linkOf(fresh[0])!.part, linkOf(fresh[0])!.copy], ["b2", undefined]);
  fresh = clone(main);
  const cut = main.map((e) => ({ ...e, isDeleted: true }));
  duplicated([...cut, ...fresh], cut, [], false);
  assert.ok(fresh.every((e) => !linkOf(e)!.copy));
  fresh = clone(main); // Alt and drag: the ones that stay in place are new
  duplicated([...main, ...fresh], main, [], true);
  assert.ok(fresh.every((e) => !linkOf(e)!.copy) && main.every((e) => linkOf(e)!.copy));
});
test("a copy can take over, and a file added twice has two components", () => {
  const { all } = start(), { id, copies } = [...components(all).values()][0], parts = [...copies.values()][0];
  assert.equal(components(promote(parts)).get(id)!.main.length, 3);
  const again = [...components(copyTree(all, "").elements).values()][0];
  assert.ok(again.id !== id && again.main.length === 3 && again.copies.size === 1);
  assert.equal([...components(copyTree(all, "", true).elements).keys()][0], id);
});
