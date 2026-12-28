// pnpm run update-engine [version]: moves to another release of Excalidraw (the newest by default) and checks that the app still fits it.
// Everything of ours sits on top of the engine's public API, but for one patch, which is made again for the new release here. It exports the
// engine's CommandPalette, which releases so far leave out, and gives sticky notes room for their date (note-room.mjs).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { giveNotesRoom } from "./note-room.mjs";

const NAME = "@excalidraw/excalidraw";
const pnpm = (...args) => execFileSync("pnpm", args, { stdio: "inherit" });
const installed = () => JSON.parse(readFileSync(`node_modules/${NAME}/package.json`, "utf8")).version;
const before = installed();
const version = process.argv[2] ?? execFileSync("pnpm", ["view", NAME, "version"], { encoding: "utf8" }).trim();
if (version === before && !process.argv[2]) { console.log(`Already on the newest release, ${version}.`); process.exit(); }

try {
  if (existsSync(`patches/${NAME.replace("/", "__")}@${before}.patch`)) pnpm("patch-remove", `${NAME}@${before}`);
  pnpm("add", `${NAME}@${version}`);
  const types = "dist/types/excalidraw/index.d.ts";
  const dir = join(mkdtempSync(join(tmpdir(), "engine-")), "edit");
  pnpm("patch", `${NAME}@${version}`, "--edit-dir", dir);
  giveNotesRoom(join(dir, "dist"));
  if (!/\bCommandPalette\b/.test(readFileSync(join(dir, types), "utf8"))) {
    const prod = join(dir, "dist/prod/index.js");
    // Its name is shortened in the production build, so find it by what it does first: listen for its shortcut
    const short = readFileSync(prod, "utf8").match(/[,\s]([\w$]+)=Object\.assign\((?:(?!=Object\.assign\()[^]){0,400}?openDialog\?\.name==="commandPalette"/)?.[1];
    if (!short) throw new Error("The command palette wasn't found in this release. Export it by hand, or take it out of src/editor.tsx.");
    appendFileSync(prod, `\nexport{${short} as CommandPalette};\n`);
    appendFileSync(join(dir, "dist/dev/index.js"), "\nexport { CommandPalette };\n");
    appendFileSync(join(dir, types), `\nexport { CommandPalette } from "./components/CommandPalette/CommandPalette";\n`);
  }
  pnpm("patch-commit", dir);
  rmSync(dir, { recursive: true, force: true });
  pnpm("run", "check");
} catch (e) {
  console.error(`\n${e.message}\nExcalidraw ${version} doesn't fit yet. To go back to ${before}: git checkout package.json pnpm-lock.yaml pnpm-workspace.yaml patches && pnpm install`);
  process.exit(1);
}
console.log(`\nExcalidraw went from ${before} to ${version}, and types, tests and build pass. Now try it with "pnpm dev":
- zoom into a block with details, and out again
- right-click a block: the menu has icons and "Add details inside"
- press N and click: a sticky note, ready to type in, with its button in the toolbar. It grows with its text, and the date stays free
- make a component, duplicate it and change the main one: the copy follows
- cursors, in light and dark mode
- save a board and open it again
Those lean on names inside the engine that the checks can't see.`);
