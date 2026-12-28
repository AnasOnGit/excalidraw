import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";
import { getCommonBounds, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { componentActions } from "./components";
import { PATHS } from "./Icon";
import { insideOf } from "./level";
import type { Levels } from "./levels";

// The editor's right-click menu has no icons. Each item carries its action's name, so a stylesheet can add them.
const FRAME = "M6 3v14M14 3v14M3 6h14M3 14h14", T = "M5 6V4.5h10V6M10 4.5v11M8 15.5h4", LOCK = "M5.5 9h9a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", BRUSH = "M4 4h10v4H4zM14 6h2.5v4.5H10V13M8.75 13h2.5v4h-2.5z", LINK = PATHS.link;
const ICONS: Record<string, string> = {
  cut: "M6 12a2.25 2.25 0 1 0 0 4.5A2.25 2.25 0 0 0 6 12zM14 12a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5zM7.25 12.5L14 3.5M12.75 12.5L6 3.5",
  copy: PATHS.copy,
  paste: "M7.5 4.5H6A1.5 1.5 0 0 0 4.5 6v9.5A1.5 1.5 0 0 0 6 17h8a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 14 4.5h-1.5M7.5 3h5v3h-5z",
  selectAllElementsInFrame: FRAME + "M8.5 10l1.25 1.25L12 9",
  removeAllElementsFromFrame: FRAME + "M8.5 8.5l3 3M11.5 8.5l-3 3",
  wrapSelectionInFrame: FRAME,
  cropEditor: "M6 2.5V14h11.5M2.5 6H14v11.5",
  copyAsPng: "M4.5 4h11A1.5 1.5 0 0 1 17 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5v-9A1.5 1.5 0 0 1 4.5 4zM3.5 14.5l4-4 3 3 2-2 4 3.5M12.5 7.5h.01",
  copyAsSvg: "M7 6l-4 4 4 4M13 6l4 4-4 4M11.25 4.5l-2.5 11",
  copyText: T,
  copyStyles: BRUSH,
  pasteStyles: BRUSH,
  group: "M3.5 3.5h13v13h-13zM6 6h5v5H6zM9 11v3h5V9h-3",
  ungroup: "M3.5 3.5H10V10H3.5zM12.5 10h4v6.5H10v-4",
  autoResize: "M6 7l-3 3 3 3M14 7l3 3-3 3M3 10h14",
  bindText: "M3.5 4h13v12h-13zM7.5 8V7h5v1M10 7v6",
  unbindText: "M3.5 4h13v12h-13zM8 8l4 4M12 8l-4 4",
  wrapTextInContainer: "M3.5 4h13v12h-13zM7.5 8V7h5v1M10 7v6",
  addToLibrary: "M10 5.5C8.5 4.25 6 4 3 4v11c3 0 5.500.25 7 1.500M10 5.5C11.500 4.250 14 4 17 4v5M10 5.5v11M15 12v5M12.500 14.500h5",
  sendBackward: "M10 4v12M5.5 11.500L10 16l4.500-4.500",
  bringForward: "M10 16V4M5.500 8.500L10 4l4.500 4.500",
  sendToBack: "M10 3.500v10M6 9.500l4 4 4-4M4 16.500h12",
  bringToFront: "M10 16.500v-10M6 10.500l4-4 4 4M4 3.500h12",
  flipHorizontal: "M10 3v14M7.500 5.500v9H2.500zM12.500 5.500v9h5z",
  flipVertical: "M3 10h14M5.500 7.500h9V2.500zM5.500 12.500h9v5z",
  toggleLinearEditor: "M5.250 14.750l9.500-9.500M4 14h2.500v2.500H4zM13.500 3.500H16V6h-2.500z",
  hyperlink: LINK,
  copyElementLink: LINK,
  duplicateSelection: PATHS.copy,
  detailsInside: PATHS.inside,
  makeComponent: PATHS.component,
  addToComponent: PATHS.component,
  goToMain: PATHS.component,
  makeMain: PATHS.component,
  unlinkComponent: PATHS.componentCopy,
  toggleElementLock: LOCK + "M7 9V6.500a3 3 0 0 1 6 0V9",
  unlockAllElements: LOCK + "M7 9V6.500a3 3 0 0 1 5.800-1",
  deleteSelectedElements: PATHS.trash,
  selectAll: "M3.500 6V3.500H6M9 3.500h2M14 3.500h2.500V6M16.500 9v2M16.500 14v2.500H14M11 16.500H9M6 16.500H3.500V14M3.500 11V9M7 7h6v6H7z",
  gridMode: "M3.500 3.500h13v13h-13zM8 3.500v13M12 3.500v13M3.500 8h13M3.500 12h13",
  objectsSnapMode: "M4.500 3.500h3.500V10a2 2 0 0 0 4 0V3.500h3.500V10a5.500 5.500 0 0 1-11 0zM4.500 7H8M12 7h3.500",
  zenMode: "M4 8h10v4a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM14 9h1a2 2 0 0 1 0 4h-1M7 3v2M11 3v2",
  viewMode: PATHS.eye,
  stats: "M4 16.500v-6M8 16.500v-12M12 16.500v-8M16 16.500v-4",
};
document.head.appendChild(document.createElement("style")).textContent = Object.entries(ICONS).map(([name, d]) =>
  `.context-menu [data-testid="${name}"]{--icon:url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="#000" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`)}")}`).join("\n");

// The editor treats the inside of an unfilled shape as empty canvas, so right-clicking there offered no Lock, Copy or Delete.
// Selecting the shape first gives it its own menu.
export function useShapeMenu(xapi: ExcalidrawImperativeAPI | null, wrapper: RefObject<HTMLDivElement | null>, levels: Levels, canEdit: boolean) {
  useEffect(() => {
    const el = wrapper.current;
    if (!xapi || !el) return;
    const onMenu = (e: MouseEvent) => {
      const state = xapi.getAppState();
      if (!(e.target instanceof HTMLCanvasElement) || state.viewModeEnabled) return;
      const { x, y } = viewportCoordsToSceneCoords(e, state);
      const elements = xapi.getSceneElements();
      const under = elements.map((s) => ({ s, box: getCommonBounds([s]) })).filter(({ box: [l, t, r, b] }) => x >= l && x <= r && y >= t && y <= b);
      if (under.some(({ s }) => state.selectedElementIds[s.id])) return;
      const size = ([l, t, r, b]: readonly number[]) => (r - l) * (b - t);
      const shape = under.filter(({ s }) => !/frame|line|arrow|freedraw/.test(s.type)).sort((a, b) => size(a.box) - size(b.box))[0]?.s;
      if (!shape || !/^(rectangle|ellipse|diamond)$/.test(shape.type) || shape.backgroundColor !== "transparent") return; // the editor finds these itself
      const group = shape.groupIds.at(-1);
      const ids = group ? elements.filter((s) => s.groupIds.includes(group)).map((s) => s.id) : [shape.id];
      flushSync(() => xapi.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true as const])), selectedGroupIds: group ? { [group]: true } : {} } }));
    };
    // The editor has no way to add to this menu, so our items are put in once it is there. Should an update rename the menu,
    // the button on a selected block and the command palette still do the same.
    const onOpened = (e: MouseEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      requestAnimationFrame(() => setTimeout(() => {
        const menu = el.querySelector(".context-menu"), block = levels.selected();
        if (!menu || menu.querySelector("[data-ours]")) return;
        const items = canEdit ? componentActions(levels).actions : [];
        if (block && (canEdit || levels.contents(block).length)) items.unshift({ name: "detailsInside", label: insideOf(block) && levels.contents(block).length ? "Open details inside" : "Add details inside", perform: () => levels.open(block) });
        if (!items.length) return;
        const line = document.createElement("hr");
        line.className = "context-menu-item-separator";
        line.dataset.ours = "";
        menu.insertBefore(line, menu.firstChild);
        for (const { name, label: text, perform } of items) {
          const item = document.createElement("li"), button = document.createElement("button"), label = document.createElement("div");
          item.dataset.testid = name;
          button.type = "button";
          button.className = "context-menu-item";
          label.className = "context-menu-item__label";
          label.textContent = text;
          button.appendChild(label);
          item.appendChild(button);
          item.onclick = () => { perform(); xapi.updateScene({ appState: { contextMenu: null } }); levels.focus(); };
          menu.insertBefore(item, line);
        }
      }));
    };
    el.addEventListener("contextmenu", onMenu, { capture: true });
    el.addEventListener("contextmenu", onOpened);
    return () => { el.removeEventListener("contextmenu", onMenu, { capture: true }); el.removeEventListener("contextmenu", onOpened); };
  }, [xapi, canEdit]);
}
