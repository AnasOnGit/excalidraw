import { useEffect, useRef, type ReactNode } from "react";

// Native modal: the browser handles focus, Escape and the backdrop
export function Dialog({ title, className, onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLInputElement>("form:not([data-later]) input")?.focus(); // otherwise the close button gets it
  }, []);
  return (
    <dialog ref={ref} className={className} dir="ltr" aria-label={title} onClose={onClose} onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={() => ref.current?.close()}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9" /></svg>
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
