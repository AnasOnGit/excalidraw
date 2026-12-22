import assert from "node:assert/strict";
import { test } from "node:test";
import { copyTree, fit, goIn, goOut, inOrder, insideOf, leftovers, levelOf, pack, putIn, reach, unpack } from "./level.ts";

const el = (id: string, level = "", inside = "", more = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 200, height: 100, version: 1, updated: 1, customData: { ...(level && { level }), ...(inside && { inside }) }, ...more });
const board = [el("a", "", "A"), el("b"), el("a1", "A", "B"), el("a2", "A", "", { containerId: "a1", text: "a1" }), el("b1", "B"), el("lost", "X"), el("gone", "", "X", { isDeleted: true, updated: 1000 })];
const ids = (list: any[]) => list.map((e) => e.id).sort().join();

test("reach walks into blocks and survives a block inside itself", () => {
  assert.equal(ids(reach(board)), "a,a1,a2,b,b1");
  assert.equal(ids(reach(board, "A")), "a1,a2,b1");
  assert.equal(ids(reach([el("a", "", "A"), el("x", "A", "A")])), "a,x");
});
test("a copy shares no ids and keeps its links", () => {
  const { level, elements } = copyTree(reach(board, "A"), "A");
  const [a1, a2, b1] = elements;
  assert.ok(![a1, a2, b1].some((e) => board.some((o) => o.id === e.id)));
  assert.deepEqual([levelOf(a1), levelOf(a2), levelOf(b1), a2.containerId, a2.text], [level, level, insideOf(a1), a1.id, "a1"]);
});
const bounds = (list: any[]) => [Math.min(...list.map((e) => e.x)), Math.min(...list.map((e) => e.y)), Math.max(...list.map((e) => e.x + e.width)), Math.max(...list.map((e) => e.y + e.height))] as const;
test("a file shows every drawing, and opening it puts them back", () => {
  const file = pack(board, bounds), frames = file.filter((e) => e.type === "frame");
  assert.equal(ids(file.filter((e) => !e.customData.holds && !e.customData.leadsTo)), "a,a1,a2,b,b1");
  assert.equal(frames.length, 2);
  assert.ok(100 < frames[0].y && frames[0].y + frames[0].height < frames[1].y); // below the board, deeper ones below those
  // Elsewhere, someone moves the first frame and draws in it
  for (const e of file) if (e === frames[0] || e.frameId === frames[0].id) e.x += 1000;
  file.push(el("new", "", "", { x: frames[0].x + 40, y: frames[0].y + 40, frameId: frames[0].id }));
  const { top, rest } = unpack(file)!;
  assert.equal(ids(top), "a,b");
  assert.deepEqual(rest.map((e) => [e.id, levelOf(e), e.x, e.y, e.frameId ?? null]), [["a1", "A", 0, 0, null], ["a2", "A", 0, 0, null], ["b1", "B", 0, 0, null], ["new", "A", 0, 0, null]]);
});
test("a frame whose block was deleted elsewhere stays visible", () => {
  const { top, rest } = unpack(pack(board, bounds).filter((e) => e.id !== "a"))!;
  assert.equal(rest.length, 0);
  assert.equal(top.filter((e) => e.type === "frame").length, 2);
  assert.ok(["a1", "b1", "b"].every((id) => top.some((e) => e.id === id)));
  assert.equal(unpack(top), undefined);
});
test("details of a deleted block go after a day", () => {
  assert.equal(ids(leftovers(board, 1000 + 86_400_000)), "");
  assert.equal(ids(leftovers(board, 1001 + 86_400_000)), "lost");
});
test("elements go back to front", () => {
  assert.equal(inOrder([el("c"), el("b", "", "", { index: "a2" }), el("d", "", "", { index: "a10" }), el("a", "", "", { index: "a2" })]).map((e) => e.id).join(), "d,a,b,c");
});
test("putIn sets and clears the drawing", () => {
  assert.equal(levelOf(putIn(board[1], "A")), "A");
  assert.deepEqual(putIn(board[2], "").customData, { inside: "B" });
});
test("going in and out ends in the same place", () => {
  const f = fit(board[0], [500, 300, 3500, 900], { width: 1400, height: 800 });
  const start = { x: 120, y: 40, zoom: 7 }, back = goOut(f, goIn(f, start));
  for (const k of ["x", "y", "zoom"] as const) assert.ok(Math.abs(back[k] - start[k]) < 1e-9);
  assert.equal(goIn(fit(board[0], [0, 0, 50, 50], { width: 1400, height: 800 }), { x: 0, y: 0, zoom: 1400 / 192 }).zoom, 1); // a small one opens at 100%
});
