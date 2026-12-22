// Drawn like the editor's own icons: 20px grid, 1.25 stroke, round ends. "share" and "trash" are Excalidraw's.
const BUBBLE = "M3.5 16.5V5.5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-8z";
const CLOUD = "M5.75 15.5a3.5 3.5 0 0 1-.35-6.98 4.75 4.75 0 0 1 9.2-.77 3.9 3.9 0 0 1-.35 7.75z";
const CIRCLE = "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14z";
const FOLDER = "M3 5.5A1.5 1.5 0 0 1 4.5 4H8l2 2h5.5A1.5 1.5 0 0 1 17 7.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z";
const PATHS = {
  comment: BUBBLE,
  addComment: BUBBLE + "M10 6v5M7.5 8.5h5",
  share: "M5 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM15 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM15 17.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM7.25 8.917l5.5-2.834M7.25 11.083l5.5 2.834",
  saved: CLOUD + "M7.75 11.25l1.75 1.75 3-3.25",
  unsaved: "M5 3.5h7.5l4 4V15a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 15V5A1.5 1.5 0 0 1 5 3.5zM7 3.5V7h5V3.5M6.5 16.5v-5h7v5",
  saving: CLOUD + "M10 13V9.25M8.25 11 10 9.25 11.75 11",
  failed: CIRCLE + "M10 6.5v4M10 13.25v.01",
  offline: CLOUD + "M3 3l14 14",
  close: "M15 5 5 15M5 5l10 10",
  resolve: CIRCLE + "M7 10.25l2 2 4-4.25",
  reopen: "M4 4.5V8h3.5M4.3 8a6.5 6.5 0 1 1-.6 3.5",
  trash: "M3.333 5.833h13.334M8.333 9.167v5M11.667 9.167v5M4.167 5.833l.833 10c0 .92.746 1.667 1.667 1.667h6.666c.92 0 1.667-.746 1.667-1.667l.833-10M7.5 5.833v-2.5c0-.46.373-.833.833-.833h3.334c.46 0 .833.373.833.833v2.5",
  copy: "M8.5 7h6A1.5 1.5 0 0 1 16 8.5v6a1.5 1.5 0 0 1-1.5 1.5h-6A1.5 1.5 0 0 1 7 14.5v-6A1.5 1.5 0 0 1 8.5 7zM13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7",
  check: "M4.5 10.5l3.5 3.5 7.5-8",
  edit: "M4 16l.75-3.5L13 4.25a1.77 1.77 0 0 1 2.5 2.5L7.5 15.25zM11.5 5.75l2.5 2.5",
  eye: "M2.5 10S5 5 10 5s7.5 5 7.5 5-2.5 5-7.5 5-7.5-5-7.5-5zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  clock: CIRCLE + "M10 6v4l2.5 1.5",
  people: "M8 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2.5 16.5a5.5 5.5 0 0 1 11 0M13 3.9a3 3 0 0 1 0 5.2M15 12a5.5 5.5 0 0 1 2.5 4.5",
  person: "M10 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4.5 16.5a5.5 5.5 0 0 1 11 0",
  sun: "M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM10 2.5V4M10 16v1.5M2.5 10H4M16 10h1.5M4.7 4.7l1.05 1.05M14.25 14.25l1.05 1.05M4.7 15.3l1.05-1.05M14.25 5.75l1.05-1.05",
  moon: "M16.5 11.75A7 7 0 1 1 8.25 3.5a5.5 5.5 0 0 0 8.25 8.25z",
  signOut: "M8 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h3M8 10h8.5M13.5 7l3 3-3 3",
  folder: FOLDER,
  addFolder: FOLDER + "M10 8.5v5M7.5 11h5",
  send: "M10 16V4M5 9l5-5 5 5",
};
export type IconName = keyof typeof PATHS;
export const Icon = ({ name }: { name: IconName }) => (
  <svg className="glyph" viewBox="0 0 20 20" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
