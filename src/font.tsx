import "@fontsource-variable/inter";
import "@fontsource-variable/geist";
import "@fontsource-variable/figtree";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/outfit";
import { useState } from "react";
import { Dialog } from "./Dialog";

// The font of the site, and of the editor's menus if wanted. Text in drawings has its own, picked per text in the editor.
// A browser only downloads the ones it shows. "" is the handwriting in app.css.
const FONTS: [family: string, name: string, about: string][] = [
  ["", "Hand-drawn", "Matches the drawings"],
  ["Inter Variable", "Inter", "Clean and neutral"],
  ["Geist Variable", "Geist", "Crisp and technical"],
  ["Figtree Variable", "Figtree", "Friendly and simple"],
  ["Plus Jakarta Sans Variable", "Plus Jakarta Sans", "Wide and polished"],
  ["Outfit Variable", "Outfit", "Round and geometric"],
];
const stack = (family: string) => (family ? `"${family}", system-ui, sans-serif` : '"Board Hand", Assistant, system-ui, sans-serif');

let current = "";
function apply(family: string) {
  current = family;
  const root = document.documentElement;
  root.toggleAttribute("data-plain-font", !!family);
  if (family) root.style.setProperty("--font", stack(family)); else root.style.removeProperty("--font");
}
const inEditor = (on: boolean) => document.documentElement.toggleAttribute("data-editor-font", on);
try { inEditor(localStorage.editorFont === "1"); if (FONTS.some(([f]) => f === localStorage.font)) apply(localStorage.font); } catch { /* storage blocked */ }

export function FontDialog({ onClose }: { onClose: () => void }) {
  const [font, setFont] = useState(current); // applies right away
  return (
    <Dialog title="Font" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onClose(); }}>
        <p className="hint">For your boards and the other pages, in this browser. The editor uses Excalidraw's font unless you choose otherwise below.</p>
        <fieldset className="fonts">
          <legend className="sr-only">Font</legend>
          {FONTS.map(([family, name, about]) => (
            <label key={name} style={{ fontFamily: stack(family) }}>
              <input type="radio" name="font" checked={family === font} onChange={() => { apply(family); setFont(family); try { localStorage.font = family; } catch { /* lasts until reload */ } }} />
              <b aria-hidden="true">Aa</b><span>{name}</span><small>{about}</small>
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input type="checkbox" defaultChecked={document.documentElement.hasAttribute("data-editor-font")} onChange={(e) => { inEditor(e.target.checked); try { localStorage.editorFont = e.target.checked ? "1" : ""; } catch { /* lasts until reload */ } }} />
          Use this font in the editor's menus too
        </label>
        <footer><button className="primary">Done</button></footer>
      </form>
    </Dialog>
  );
}
