import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { ACCENTS, FONTS, setTheme, useTheme } from "../theme";

export default function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const t = useTheme();
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="theme-menu" ref={ref}>
      <button type="button" className="icon-circle" aria-expanded={open} aria-label="Appearance" title="Appearance" onClick={() => setOpen(!open)}>
        <Icon name="palette" />
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Appearance">
          <div className="pop-label">Theme</div>
          <div className="seg">
            {(["dark", "light"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={t.mode === m} onClick={() => setTheme({ mode: m })}>
                {m === "dark" ? "Dark" : "Light"}
              </button>
            ))}
          </div>
          <div className="pop-label">Accent</div>
          <div className="accents">
            {ACCENTS.map((a) => (
              <button key={a.id} type="button" className="accent-btn" aria-pressed={t.accent === a.id} aria-label={a.label} title={a.label} style={{ background: a.dot }} onClick={() => setTheme({ accent: a.id })} />
            ))}
          </div>
          <div className="pop-label">Font</div>
          <div className="fonts">
            {FONTS.map((f) => (
              <button key={f.id} type="button" className="font-btn" aria-pressed={t.font === f.id} style={{ fontFamily: f.family }} onClick={() => setTheme({ font: f.id })}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
