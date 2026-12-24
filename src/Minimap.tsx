import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CaptureUpdateAction, Footer, getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Icon } from "./Icon";

const PAD = 8, SMALLEST = 6; // the part on screen never gets too small to see or grab
const between = (low: number, n: number, high: number) => Math.max(low, Math.min(n, high));

/** A button beside undo and redo that shows the whole drawing in small. Goes inside <Excalidraw>, which leaves its footer out on phones. */
export function Minimap({ xapi }: { xapi: ExcalidrawImperativeAPI }) {
  const [open, setOpen] = useState(localStorage.minimap === "1");
  return (
    <Footer>
      <div className="minimap">
        <button aria-pressed={open} title="Minimap" aria-label="Minimap" onClick={() => { localStorage.minimap = open ? "" : "1"; setOpen(!open); }}><Icon name="map" /></button>
        {open && <Overview xapi={xapi} />}
      </div>
    </Footer>
  );
}

function Overview({ xapi }: { xapi: ExcalidrawImperativeAPI }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const at = useRef({ scale: 1, x: 0, y: 0 }); // from the drawing to the map
  const kept = useRef({ version: "", bounds: [0, 0, 0, 0] as readonly number[], key: "", picture: document.createElement("canvas") }); // the shapes, redrawn only when they or their place change
  const drag = useRef<{ x: number; y: number } | null>(null); // where in the part on screen it is held

  const draw = () => {
    const canvas = ref.current, s = xapi.getAppState();
    if (!canvas?.clientWidth || !s.width) return; // hidden in zen mode
    const { clientWidth: w, clientHeight: h } = canvas, dpr = Math.min(2, devicePixelRatio), style = getComputedStyle(canvas), k = kept.current;
    const all = xapi.getSceneElements(), version = all.length + "," + all.reduce((n, e) => n + e.version + e.versionNonce / 2 ** 31, 0);
    if (version !== k.version) { k.version = version; k.bounds = getCommonBounds(all); }
    const left = -s.scrollX, top = -s.scrollY, width = s.width / s.zoom.value, height = s.height / s.zoom.value;
    if (!drag.current) { // fits the drawing and the screen, but not while dragging: it would shift under the pointer
      const [l, t, r, b] = all.length ? k.bounds : [left, top, left, top];
      const x1 = Math.min(l, left), y1 = Math.min(t, top), x2 = Math.max(r, left + width), y2 = Math.max(b, top + height);
      const scale = Math.min((w - 2 * PAD) / (x2 - x1), (h - 2 * PAD) / (y2 - y1));
      at.current = { scale, x: w / 2 - ((x1 + x2) / 2) * scale, y: h / 2 - ((y1 + y2) / 2) * scale };
    }
    const { scale, x, y } = at.current;
    const key = [version, scale, x, y, w, h, dpr, style.color].join();
    if (key !== k.key) { k.key = key; shapes(k.picture, all, dpr, style.color); }
    const c = clear(canvas, w, h, dpr);
    c.drawImage(k.picture, 0, 0, w, h);
    const vw = Math.max(SMALLEST, width * scale), vh = Math.max(SMALLEST, height * scale);
    c.fillStyle = style.getPropertyValue("--color-primary");
    c.globalAlpha = Math.max(vw / w, vh / h) < 0.1 ? 0.9 : 0.35;
    c.beginPath();
    c.roundRect(x + (left + width / 2) * scale - vw / 2, y + (top + height / 2) * scale - vh / 2, vw, vh, 2);
    c.fill();
  };
  const clear = (canvas: HTMLCanvasElement, w: number, h: number, dpr: number) => {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const c = canvas.getContext("2d")!;
    c.scale(dpr, dpr);
    return c;
  };
  const shapes = (picture: HTMLCanvasElement, all: ReturnType<typeof xapi.getSceneElements>, dpr: number, color: string) => {
    const { scale, x, y } = at.current, c = clear(picture, ref.current!.clientWidth, ref.current!.clientHeight, dpr);
    c.fillStyle = c.strokeStyle = color;
    for (const e of all) {
      if (e.type === "text" && e.containerId) continue; // a label is covered by its block
      const ew = Math.max(1.5, Math.abs(e.width * scale)), eh = Math.max(1.5, Math.abs(e.height * scale));
      c.save();
      if ("points" in e) {
        // Turned around the middle of its points, which start at its x and y
        const xs = e.points.map((p) => p[0]), ys = e.points.map((p) => p[1]), low = (n: number[]) => n.reduce((a, b) => Math.min(a, b), Infinity);
        const mx = low(xs) + e.width / 2, my = low(ys) + e.height / 2, step = Math.max(1, Math.floor(e.points.length / 24));
        c.translate(x + (e.x + mx) * scale, y + (e.y + my) * scale);
        c.rotate(e.angle);
        c.beginPath();
        e.points.forEach((p, i) => { if (i % step === 0 || i === e.points.length - 1) c.lineTo((p[0] - mx) * scale, (p[1] - my) * scale); });
        c.stroke();
      } else {
        c.translate(x + (e.x + e.width / 2) * scale, y + (e.y + e.height / 2) * scale);
        c.rotate(e.angle);
        if (/frame/.test(e.type)) c.strokeRect(-ew / 2, -eh / 2, ew, eh);
        else c.fillRect(-ew / 2, -eh / 2, ew, eh);
      }
      c.restore();
    }
  };

  useEffect(() => {
    let frame = 0;
    const soon = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); };
    soon();
    const stop = xapi.onChange(soon); // also after moving, zooming, resizing and changing the theme
    return () => { stop(); cancelAnimationFrame(frame); };
  }, [xapi]);

  const point = (e: PointerEvent) => {
    const box = ref.current!.getBoundingClientRect(), { scale, x, y } = at.current;
    return { x: (between(0, e.clientX - box.left, box.width) - x) / scale, y: (between(0, e.clientY - box.top, box.height) - y) / scale };
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const p = point(e);
    xapi.updateScene({ appState: { scrollX: drag.current.x - p.x, scrollY: drag.current.y - p.y, userToFollow: null }, captureUpdate: CaptureUpdateAction.NEVER });
  };
  const down = (e: PointerEvent) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e), s = xapi.getAppState(), width = s.width / s.zoom.value, height = s.height / s.zoom.value, x = p.x + s.scrollX, y = p.y + s.scrollY;
    const held = x >= 0 && y >= 0 && x <= width && y <= height;
    drag.current = held ? { x, y } : { x: width / 2, y: height / 2 }; // elsewhere: that spot comes to the middle
    move(e);
  };
  const drop = () => { drag.current = null; draw(); };
  return <canvas ref={ref} role="img" aria-label="Minimap: the whole drawing and the part on screen" onPointerDown={down} onPointerMove={move} onLostPointerCapture={drop} />;
}
