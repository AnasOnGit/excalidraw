import assert from "node:assert/strict";
import { test } from "node:test";
import { DATE, draggedTo, enlarged, MIN, PAD, reattached } from "./note.ts";

const note = (more = {}) => ({ x: 0, y: 0, width: 250, height: 250, angle: 0, ...more });
const label = (height: number, more = {}) => ({ text: "Hi", originalText: "Hi", width: 40, height, textAlign: "center", verticalAlign: "middle", ...more });
const measure = () => ({ text: "Hi", width: 40, height: 35 });

test("a note keeps room for its text and the date", () => {
  assert.equal(enlarged(note(), label(35), note(), measure), undefined);
  const [box, text] = enlarged(note({ height: 45 }), label(35), note(), measure)!;
  assert.deepEqual(box, { x: 0, y: 0, width: 250, height: 35 + 2 * PAD + DATE });
  assert.deepEqual([text.x, text.y], [105, PAD]);
  assert.equal(enlarged({ ...note(), ...box }, label(35), note(), measure), undefined, "then it is large enough");
});

test("the corner that stays in place while resizing still does", () => {
  const [small] = enlarged(note({ x: 230, y: 240, width: 20, height: 10 }), undefined, note(), measure)!; // by its top left corner
  assert.deepEqual(small, { x: 250 - MIN, y: 250 - MIN, width: MIN, height: MIN });
  const quarter = Math.PI / 2, [turned] = enlarged(note({ x: 120, y: 120, height: 10, angle: quarter }), undefined, note({ angle: quarter }), measure)!; // its top is on the right, at 250
  assert.deepEqual([turned.x, turned.y, turned.height].map(Math.round), [88, 88, MIN]);
});

test("a note dragged too narrow isn't left as tall as its broken up words", () => {
  const thin = note({ width: 20, height: 255 }), letters = label(245), from = [250, 250];
  assert.equal(enlarged(thin, letters, note(), measure, draggedTo(note(), from, [20, 30], 6))![0].height, 35 + 2 * PAD + DATE);
  assert.equal(enlarged(thin, letters, note(), measure, draggedTo(note(), from, [20, 200], 6))![0].height, 200);
  assert.equal(enlarged(thin, letters, note(), measure, draggedTo(note(), [250, 100], [20, 30], 6))![0].height, 250, "by its side");
});

test("arrows keep pointing at the edge of a note that was made larger", () => {
  const small = { ...note({ width: 25, height: 75 }), id: "n" }, larger = note({ width: 75, height: 75 });
  const to = { x: 100, y: 37.5, angle: 0, points: [[0, 0], [-65, 0]], startBinding: null, endBinding: { elementId: "n" } };
  assert.deepEqual(reattached(to, small, larger), { x: 100, y: 37.5, points: [[0, 0], [-15, 0]], width: 15, height: 0 });
  const from = { x: 35, y: 37.5, angle: 0, points: [[0, 0], [65, 0]], startBinding: { elementId: "n" }, endBinding: null };
  assert.deepEqual(reattached(from, small, larger), { x: 85, y: 37.5, points: [[0, 0], [15, 0]], width: 15, height: 0 });
});

test("a label with too little room at the sides is wrapped again, once", () => {
  const wrapped = () => ({ text: "a\nb", width: 210, height: 70 }), [box, text] = enlarged(note(), label(35, { width: 240, text: "a b" }), note(), wrapped)!;
  assert.deepEqual([box.height, text.text, text.x], [250, "a\nb", 20]);
  assert.equal(enlarged(note(), label(70, { width: 240, text: "a\nb" }), note(), () => ({ text: "a\nb", width: 240, height: 70 })), undefined, "nothing left to wrap");
});
