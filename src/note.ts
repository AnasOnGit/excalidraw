// How small a sticky note can get, as in the engine's own notes. The engine makes room for the text (scripts/note-room.mjs), but would still let a note get too narrow.
import type { Measure } from "./component.ts";
type El = any;
type Box = { x: number; y: number; width: number; height: number; angle: number };

export const MIN = 75;
export const PAD = 16, DATE = 20; // around the text, and below it for the date. The same as in scripts/note-room.mjs

const turned = (x: number, y: number, angle: number) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
/** A point of the box, from -1, -1 (top left) to 1, 1 */
const point = (b: Box, sx: number, sy: number) => { const [x, y] = turned((sx * b.width) / 2, (sy * b.height) / 2, b.angle); return [b.x + b.width / 2 + x, b.y + b.height / 2 + y]; };
const FIXED = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]];

/** The height a note is dragged to: `from` is where on the board its edge was taken, `to` where the pointer is now */
export function draggedTo(before: Box, from: number[], to: number[], edge: number) {
  const [x, y] = point(before, 0, 0), start = turned(from[0] - x, from[1] - y, -before.angle)[1], end = turned(to[0] - x, to[1] - y, -before.angle)[1];
  return Math.abs(start) < before.height / 2 - edge ? before.height : Math.max(0, before.height + Math.sign(start) * (end - start)); // by its left or right side
}

/** The note and its label once it is large enough, or nothing when it already is. `before` is the note before it was resized: the corner that stayed in place then still does. `wanted` is the height it was dragged to. */
export function enlarged(note: El, label: El | undefined, before: Box, measure: Measure, wanted = note.height): Partial<El>[] | undefined {
  const width = Math.max(note.width, MIN);
  const wide = label && label.width > width - 2 * PAD + 1; // from when notes had less room at the sides
  const text = label && (width > note.width || wide ? { ...label, ...measure({ ...label, text: label.originalText ?? label.text }, { ...note, width }) } : label);
  // Too narrow, the engine breaks words into letters and makes the note as tall as that
  const stretched = width > note.width && label && note.height < label.height + 2 * PAD + DATE + 0.01;
  const height = Math.max(stretched ? Math.min(note.height, wanted) : note.height, MIN, text ? text.height + 2 * PAD + DATE : 0);
  if (width - note.width < 0.01 && height - note.height < 0.01 && text?.text === label?.text) return;
  const moved = ([sx, sy]: number[]) => { const [a, b] = point(before, sx, sy), [c, d] = point(note, sx, sy); return Math.hypot(a - c, b - d); };
  const [sx, sy] = FIXED.reduce((best, at) => (moved(at) < moved(best) - 0.01 ? at : best));
  const [px, py] = point(note, sx, sy), [dx, dy] = turned((sx * width) / 2, (sy * height) / 2, note.angle);
  const x = px - dx - width / 2, y = py - dy - height / 2;
  if (!text) return [{ x, y, width, height }];
  const at = (align: string, room: number, size: number) => PAD + (room - 2 * PAD - size) * ({ center: 0.5, middle: 0.5, right: 1, bottom: 1 }[align] ?? 0);
  return [{ x, y, width, height }, { text: text.text, width: text.width, height: text.height, x: x + at(label.textAlign, width, text.width), y: y + at(label.verticalAlign, height - DATE, text.height) }];
}

/** An arrow at the note, with its end as far from the edge as it was before the note was made larger. Elbow arrows are the engine's to route. */
export function reattached(arrow: El, note: El, larger: Box): Partial<El> | undefined {
  if (arrow.elbowed || arrow.angle || arrow.points?.length < 2) return;
  const points = arrow.points.map((p: number[]) => [arrow.x + p[0], arrow.y + p[1]]), [x, y] = point(note, 0, 0), [cx, cy] = point(larger, 0, 0);
  const out = (d: number, half: number, now: number) => (Math.abs(d) > half ? d + Math.sign(d) * (now - half) : (d * now) / half);
  for (const [binding, i] of [[arrow.startBinding, 0], [arrow.endBinding, points.length - 1]] as const) {
    if (binding?.elementId !== note.id) continue;
    const [dx, dy] = turned(points[i][0] - x, points[i][1] - y, -note.angle);
    const [ax, ay] = turned(out(dx, note.width / 2, larger.width / 2), out(dy, note.height / 2, larger.height / 2), note.angle);
    points[i] = [cx + ax, cy + ay];
  }
  const [[sx, sy]] = points, size = (k: number) => Math.max(...points.map((p: number[]) => p[k])) - Math.min(...points.map((p: number[]) => p[k]));
  return { x: sx, y: sy, points: points.map((p: number[]) => [p[0] - sx, p[1] - sy]), width: size(0), height: size(1) };
}
