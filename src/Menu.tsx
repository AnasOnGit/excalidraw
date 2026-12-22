import { useId, type ReactNode } from "react";
import { Icon } from "./Icon";

// Native popover: the browser closes it on Escape or a click elsewhere and returns focus to the button
export function Menu({ label, icon, children }: { label: string; icon: "dots" | "bars" | "sort" | "plus"; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <button className="menu-button" popoverTarget={id} aria-label={label} title={icon === "sort" || icon === "plus" ? label : undefined}>
        {icon === "sort" || icon === "plus" ? <Icon name={icon} /> : <svg viewBox="0 0 20 20" aria-hidden="true"><path d={icon === "dots" ? "M4 10h.01M10 10h.01M16 10h.01" : "M3 5.5h14M3 10h14M3 14.5h14"} strokeWidth={icon === "dots" ? 3 : 2} /></svg>}
      </button>
      <div id={id} popover="auto" className="menu" aria-label={label}
        onClick={(e) => { if ((e.target as Element).closest("button, a")) e.currentTarget.hidePopover(); }}
        onBeforeToggle={(e) => {
          if (e.newState !== "open") return;
          const menu = e.currentTarget, at = menu.previousElementSibling!.getBoundingClientRect();
          const up = innerHeight - at.bottom < 290 && at.top > 290; // no room below
          menu.style.top = (up ? at.top - 4 : at.bottom + 4) + scrollY + "px";
          menu.style.right = document.documentElement.clientWidth - at.right + "px";
          menu.style.translate = up ? "0 -100%" : "";
        }}>
        {children}
      </div>
    </>
  );
}
