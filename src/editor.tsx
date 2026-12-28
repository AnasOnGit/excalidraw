import { useEffect, useState } from "react";
import { CommandPalette, MainMenu, languages, useI18n } from "@excalidraw/excalidraw";
import { componentActions } from "./components";
import { Icon } from "./Icon";
import type { Levels } from "./levels";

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

const PRESENT_ICON = <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 3.5h15M4 3.5v9h12v-9M10 12.5V15m-3 2.5 3-2.5 3 2.5" /></svg>;

// The editor's default menu plus the command palette and language picker, neither of which it shows by itself
export function EditorMenu({ levels, lang, onLang, onPresent, onSave, onPicture, onBoards, onCursor, onFont }: { levels?: Levels; onFont: () => void; onSave: () => void; onPicture: () => void; lang: string; onLang: (code: string) => void; onPresent: () => void; onBoards?: () => void; onCursor?: () => void }) {
  const { t } = useI18n();
  const Item = MainMenu.DefaultItems;
  return (
    <>
      <MainMenu>
        {onBoards && <><MainMenu.Item icon={<Icon name="boards" />} onSelect={onBoards} shortcut="Shift+B">Your boards</MainMenu.Item><MainMenu.Separator /></>}
        <Item.LoadScene />
        <MainMenu.Item icon={<Icon name="unsaved" />} onSelect={onSave}>{t("exportDialog.disk_button")}</MainMenu.Item>
        <Item.SaveAsImage />
        <MainMenu.Item icon={<Icon name="layers" />} onSelect={onPicture}>Image with all details</MainMenu.Item>
        <MainMenu.Item icon={PRESENT_ICON} onSelect={onPresent}>Present</MainMenu.Item>
        <Item.CommandPalette />
        <Item.SearchMenu />
        <Item.Help />
        <Item.ClearCanvas />
        <MainMenu.Separator />
        <MainMenu.Group title="Excalidraw links"><Item.Socials /></MainMenu.Group>
        <MainMenu.Separator />
        {onCursor && <MainMenu.Item icon={<Icon name="cursor" />} onSelect={onCursor}>Your cursor</MainMenu.Item>}
        <MainMenu.Item icon={<Icon name="text" />} onSelect={onFont}>Font</MainMenu.Item>
        <Item.ToggleTheme />
        <MainMenu.ItemCustom>
          <select className="dropdown-select language" aria-label={t("buttons.selectLanguage")} value={lang} onChange={(e) => onLang(e.target.value)}>
            {languages.filter((l) => !l.code.startsWith("__")).map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </MainMenu.ItemCustom>
        <Item.ChangeCanvasBackground />
      </MainMenu>
      <CommandPalette customCommandPaletteItems={[{ label: "Present", category: "App", icon: PRESENT_ICON, keywords: ["slides", "presentation", "frames"], perform: onPresent },
        ...(levels ? [{ label: "Add details inside", category: "Elements", icon: <Icon name="inside" />, keywords: ["open", "nested", "zoom", "block"], perform: () => { const block = levels.selected(); if (block) levels.open(block); else levels.api!.setToast({ message: "Select one shape or image first." }); } },
        { label: "Make component", category: "Elements", icon: <Icon name="component" />, keywords: ["reuse", "reusable", "symbol", "copy"], perform: () => { const make = componentActions(levels).actions.find((a) => a.name === "makeComponent"); if (make) make.perform(); else levels.api!.setToast({ message: "Select what should become a component first." }); } }] : []),
        ...(onBoards ? [{ label: "Your boards", category: "App", icon: <Icon name="boards" />, shortcut: "Shift+B", keywords: ["folders", "open", "switch"], perform: onBoards }] : [])]} />
    </>
  );
}

// The logo beside the menu button, as on excalidraw.com
export const HomeLink = ({ href, label }: { href: string; label: string }) => (
  <a className="home-link" href={href} title={label} aria-label={label}><img src="/favicon.svg" alt="" /></a>
);
