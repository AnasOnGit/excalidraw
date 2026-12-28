// Sticky notes (rectangles with customData.created, see src/Notes.tsx) keep more room around their text than other shapes, and a line
// free below it for the date. The engine decides that in four small functions, for typing, resizing and wrapping alike, so they learn it here.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PAD = 16, DATE = 20; // the same as in src/note.ts
const id = "[\\w$]+", own = "(?<![\\w$.])";
const isNote = (e) => `if(${e}?.customData?.created)return`;

export function giveNotesRoom(dist) {
  for (const build of ["dev", "prod"]) {
    const dir = join(dist, build), dev = build === "dev";
    const chunk = readdirSync(dir).filter((f) => /^chunk-.*\.js$/.test(f)).map((f) => join(dir, f)).find((f) => /\) ?\/ ?Math\.sqrt\(2\) ?\* ?2\)/.test(readFileSync(f, "utf8")));
    if (!chunk) throw new Error(`The engine's text sizes weren't found (${build}).`);
    let code = readFileSync(chunk, "utf8"), index = readFileSync(join(dir, "index.js"), "utf8");
    const change = (text, pattern, count, to) => {
      const found = [...text.matchAll(new RegExp(pattern, "g"))].length;
      if (found !== count) throw new Error(`The engine changed how it places text in shapes (${build}, ${found} instead of ${count}: ${pattern}). Adjust scripts/note-room.mjs, or drop it once the engine has sticky notes itself.`);
      return text.replace(new RegExp(pattern, "g"), to);
    };
    const size = dev ? "computeContainerDimensionForBoundText" : code.match(new RegExp(`${own}(${id})=\\((${id}),(${id})\\)=>\\{\\2=Math\\.ceil\\(\\2\\);`))?.[1];
    if (!size) throw new Error(`The engine's text sizes weren't found (${build}).`);
    const name = size.replaceAll("$", "\\$");

    // Where the text starts, and how wide and tall it can be
    code = change(code, dev ? "(var getContainerCoords = \\((container)\\) => \\{)" : `(${own}${id}=(${id})=>\\{)(?=let (${id})=(${id}),${id}=\\4;return \\2\\.type==="ellipse")`, 1, (_, start, e) => `${start}${isNote(e)}{x:${e}.x+${PAD},y:${e}.y+${PAD}};`);
    code = change(code, dev ? "(var getBoundTextMaxWidth = \\((container), boundTextElement\\) => \\{)" : `(${own}${id}=\\((${id}),(${id})\\)=>\\{)(?=let\\{width:${id}\\}=\\2;if\\(${id}\\(\\2\\)\\)\\{let ${id}=\\(\\3\\?\\.fontSize)`, 1, (_, start, e) => `${start}${isNote(e)} ${e}.width-${2 * PAD};`);
    code = change(code, dev ? "(var getBoundTextMaxHeight = \\((container), boundTextElement\\) => \\{)" : `(${own}${id}=\\((${id}),${id}\\)=>\\{)(?=let\\{height:${id}\\}=\\2;return ${id}\\(\\2\\)\\?${id}-${id}\\*8\\*2<=0)`, 1, (_, start, e) => `${start}${isNote(e)} ${e}.height-${2 * PAD + DATE};`);
    // How large the shape has to be for its text. That is told only the type of the shape, so its callers pass the shape as well.
    code = change(code, `${own}(${name} ?= ?)\\((${id}), ?(${id})\\) ?=> ?\\{`, 1, (_, start, length, type) => `${start}(${length},${type},note,across)=>{${isNote("note")} Math.ceil(${length})+(across?${2 * PAD}:${2 * PAD + DATE});`);
    const calls = (callee) => `${own}${callee.replaceAll("$", "\\$")}\\(\\s*([^()]+?),\\s*(${id})\\.type\\s*\\)`;
    const pass = (callee) => (_, length, e) => `${callee}(${length},${e}.type,${e}${/\.width$/.test(length) ? ",1" : ""})`;
    code = change(code, calls(size), 3, pass(size));
    const out = dev ? size : code.match(new RegExp(`${own}${name} as (${id})`))?.[1], here = dev ? size : index.match(new RegExp(`${own}${out?.replaceAll("$", "\\$")} as (${id})`))?.[1];
    if (!here) throw new Error(`The engine's editor doesn't use its text sizes as before (${build}).`);
    index = change(index, calls(here), 2, pass(here));
    writeFileSync(chunk, code);
    writeFileSync(join(dir, "index.js"), index);
  }
}
