import { useEffect, useState } from "react";
import { CommandPalette, MainMenu, languages, useI18n } from "@excalidraw/excalidraw";

// The editor's language, remembered in this browser. The rest of the app is in English.
export function useLanguage() {
  const [lang, setLang] = useState(() => { try { return localStorage.lang || "en"; } catch { return "en"; } });
  // The editor sets these on the whole page and leaves them behind, which would flip the boards page for Arabic or Hebrew
  useEffect(() => () => { document.documentElement.dir = "ltr"; document.documentElement.lang = "en"; }, []);
  const keep = (code: string) => {
    setLang(code);
    try { localStorage.lang = code; } catch { /* storage full or blocked: lasts until reload */ }
  };
  return [lang, keep] as const;
}

// The editor's default menu plus the command palette and language picker, neither of which it shows by itself
export function EditorMenu({ lang, onLang }: { lang: string; onLang: (code: string) => void }) {
  const { t } = useI18n();
  const Item = MainMenu.DefaultItems;
  return (
    <>
      <MainMenu>
        <Item.LoadScene />
        <Item.SaveToActiveFile />
        <Item.Export />
        <Item.SaveAsImage />
        <Item.CommandPalette />
        <Item.SearchMenu />
        <Item.Help />
        <Item.ClearCanvas />
        <MainMenu.Separator />
        <MainMenu.Group title="Excalidraw links"><Item.Socials /></MainMenu.Group>
        <MainMenu.Separator />
        <Item.ToggleTheme />
        <MainMenu.ItemCustom>
          <select className="dropdown-select language" aria-label={t("buttons.selectLanguage")} value={lang} onChange={(e) => onLang(e.target.value)}>
            {languages.filter((l) => !l.code.startsWith("__")).map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </MainMenu.ItemCustom>
        <Item.ChangeCanvasBackground />
      </MainMenu>
      <CommandPalette />
    </>
  );
}
