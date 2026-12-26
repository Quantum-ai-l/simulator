// Выпадающее меню действий (pull-down button в терминах Apple HIG): кнопка открывает список команд.
// Для выбора значения остаётся <select>; меню — для действий («Новая схема», «Экспорт в PNG»).
// Клавиатура как в меню ОС: стрелки, Home/End, Esc закрывает и возвращает фокус на кнопку.

import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean; // опасное действие: красный текст
  checked?: boolean; // задан — пункт-переключатель (язык, тема) с галочкой у выбранного
}

export interface MenuSection {
  title?: string;
  items: MenuItem[];
  empty?: string; // текст, если в разделе нет пунктов
}

export function Menu({
  label,
  sections,
  align = "start",
  children,
  className = "btn",
  onOpen,
}: {
  label: string; // подпись для экранного диктора, если в кнопке значок
  sections: MenuSection[];
  align?: "start" | "end";
  children?: ReactNode; // содержимое кнопки; по умолчанию — label и стрелка
  className?: string;
  onOpen?: () => void; // вызывается при открытии (например, отметить уведомления прочитанными)
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const items = () => Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? []);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === "Escape") close(true);
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Tab") close(false);
    else return;
    e.preventDefault();
  };

  return (
    <div ref={root} className="relative" onKeyDown={open ? onKey : undefined}>
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={children ? label : undefined}
        onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children ?? (
          <>
            {label}
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="opacity-60">
              <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </>
        )}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={`absolute top-full z-40 mt-1 max-h-[70vh] w-max min-w-56 max-w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-[var(--radius-control)] border border-line bg-panel py-1 shadow-[var(--shadow-pop)] ${align === "end" ? "right-0" : "left-0"}`}
        >
          {sections.map((s, i) => (
            <div key={i} role="group" aria-label={s.title} className={i > 0 ? "mt-1 border-t border-line pt-1" : undefined}>
              {s.title && <div className="px-3 pt-1.5 pb-1 text-xs font-medium text-muted">{s.title}</div>}
              {s.items.length === 0 && s.empty && <div className="px-3 py-1.5 text-sm text-muted">{s.empty}</div>}
              {s.items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  role={it.checked === undefined ? "menuitem" : "menuitemradio"}
                  aria-checked={it.checked}
                  disabled={it.disabled}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm whitespace-nowrap outline-none ${it.danger ? "text-bad" : "text-ink"} hover:bg-sunken focus:bg-sunken disabled:cursor-not-allowed disabled:opacity-45`}
                  onClick={() => {
                    close(true);
                    it.onSelect();
                  }}
                >
                  {it.checked !== undefined && (
                    <span className="w-3 text-accent-ink" aria-hidden>
                      {it.checked ? "✓" : ""}
                    </span>
                  )}
                  {it.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
