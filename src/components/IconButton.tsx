import type { ButtonHTMLAttributes, ReactNode } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  shortcut?: string[];
  tipSide?: "below" | "above";
  children: ReactNode;
};

/** Square icon button. The label is both its accessible name and its tooltip. */
export function IconButton({ label, shortcut, tipSide = "below", children, className = "", ...rest }: Props) {
  return (
    <button type="button" aria-label={label} className={`icon-btn ${className}`} {...rest}>
      {children}
      <span className={`tip tip-${tipSide}`} aria-hidden="true">
        {label}
        {shortcut && <Kbd keys={shortcut} />}
      </span>
    </button>
  );
}

export function Kbd({ keys }: { keys: string[] }) {
  return (
    <span className="kbd-group">
      {keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  );
}
