import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type MenuItem = {
  label: string;
  icon: ReactNode;
  run: () => void;
  disabled?: boolean;
  separatorBefore?: boolean;
  /** One choice of several (radio) or a setting on or off (check): shown with its state. */
  kind?: "radio" | "check";
  checked?: boolean;
};

const ROLE = { radio: "menuitemradio", check: "menuitemcheckbox" } as const;

type Props = {
  label: string;
  /** What the button shows: an icon, and text on wide screens. */
  button: ReactNode;
  items: MenuItem[];
  className?: string;
};

/**
 * A button that opens a list of actions. Arrow keys move through it, Enter runs one,
 * Escape or a click outside closes it, and focus goes back to the button.
 */
export function Menu({ label, button, items, className }: Props) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const entries = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)") ?? [])];
  const close = (focusButton = true) => {
    setOpen(false);
    if (focusButton) btn.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    entries()[0]?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <div className={`menu ${className ?? ""}`}>
      <button
        ref={btn}
        type="button"
        className="btn btn-quiet menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {button}
      </button>
      {open && (
        <div
          ref={list}
          id={id}
          className="menu-list"
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            const all = entries();
            const at = all.indexOf(document.activeElement as HTMLButtonElement);
            const go = (i: number) => all[(i + all.length) % all.length]?.focus();
            if (e.key === "ArrowDown") go(at + 1);
            else if (e.key === "ArrowUp") go(at - 1);
            else if (e.key === "Home") go(0);
            else if (e.key === "End") go(all.length - 1);
            else if (e.key === "Escape") close();
            else if (e.key === "Tab") close(false);
            else return;
            if (e.key !== "Tab") {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
        >
          {items.map((it) => (
            <div key={it.label} role="none" className="menu-row" data-sep={!!it.separatorBefore}>
              <button
                type="button"
                role={it.kind ? ROLE[it.kind] : "menuitem"}
                aria-checked={it.kind ? !!it.checked : undefined}
                className="menu-item"
                disabled={it.disabled}
                tabIndex={-1}
                onClick={() => {
                  close();
                  it.run();
                }}
              >
                {it.icon}
                {it.label}
                {it.kind && <span className="menu-check" data-kind={it.kind} aria-hidden="true" />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
