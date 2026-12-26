// Короткий обучающий тур для новичка: 5 шагов по дашборду при первом входе.
// Подсветка — «прорезь» в затемнении вокруг элемента с data-tour="…"; если элемента нет на экране
// (например, меню скрыто на телефоне), карточка шага показывается по центру.
// Тур не запускается в автотестах (navigator.webdriver) и после «Готово»/«Пропустить» (флаг в localStorage).
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { create } from "zustand";

const DONE_KEY = "qp.tour.done";
const STEPS = ["new", "platforms", "nav", "search", "help"] as const;

export const useTour = create<{ step: number | null; start: () => void; stop: () => void; go: (n: number) => void }>((set) => ({
  step: null,
  start: () => set({ step: 0 }),
  stop: () => {
    try { localStorage.setItem(DONE_KEY, "1"); } catch { /* приватный режим */ }
    set({ step: null });
  },
  go: (step) => set({ step }),
}));

type Rect = { top: number; left: number; width: number; height: number };

export function Tour() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { step, start, stop, go } = useTour();
  const [rect, setRect] = useState<Rect | null>(null);

  // Первый вход на дашборд — запускаем тур (не в автотестах и не повторно).
  useEffect(() => {
    if (pathname !== "/dashboard" || navigator.webdriver) return;
    let done = false;
    try { done = localStorage.getItem(DONE_KEY) === "1"; } catch { done = true; }
    if (!done) { const id = window.setTimeout(start, 600); return () => window.clearTimeout(id); }
  }, [pathname, start]);

  const measure = useCallback(() => {
    if (step === null) return;
    const el = document.querySelector<HTMLElement>(`[data-tour="${STEPS[step]}"]`);
    const r = el?.getBoundingClientRect();
    if (!el || !r || r.width === 0) { setRect(null); return; }
    el.scrollIntoView({ block: "nearest" });
    const pad = 6;
    setRect({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
  }, [step]);

  useLayoutEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => { window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
  }, [measure]);

  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stop();
      else if (e.key === "ArrowRight") step < STEPS.length - 1 ? go(step + 1) : stop();
      else if (e.key === "ArrowLeft" && step > 0) go(step - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, go, stop]);

  if (step === null || pathname !== "/dashboard") return null;
  const last = step === STEPS.length - 1;
  const key = STEPS[step];
  // карточка под подсвеченным элементом, а если снизу мало места — над ним; по горизонтали — в пределах экрана
  const W = 320;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const card = rect
    ? {
        left: Math.min(Math.max(12, rect.left), vw - W - 12),
        top: rect.top + rect.height + 12 + 190 < vh ? rect.top + rect.height + 12 : Math.max(12, rect.top - 12 - 190),
      }
    : { left: (vw - W) / 2, top: vh / 3 };

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text">
      {rect ? (
        <div className="pointer-events-none absolute rounded-[var(--radius-card)] ring-2 ring-accent transition-all duration-200"
          style={{ ...rect, boxShadow: "0 0 0 9999px rgb(15 14 46 / 0.55)" }} />
      ) : (
        <div className="absolute inset-0 bg-[rgb(15_14_46/0.55)]" />
      )}
      <div className="absolute rounded-[var(--radius-card)] border border-line bg-panel p-5 shadow-[var(--shadow-pop)]" style={{ ...card, width: W }}>
        <p className="mb-1 text-xs font-semibold text-accent-ink">{t("tour.step", { n: step + 1, total: STEPS.length })}</p>
        <h2 id="tour-title" className="text-base font-semibold text-ink">{t(`tour.${key}.title`)}</h2>
        <p id="tour-text" className="mt-1.5 text-sm leading-relaxed text-muted">{t(`tour.${key}.text`)}</p>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" onClick={stop} className="text-sm text-muted hover:text-ink">{t("tour.skip")}</button>
          <span className="ml-auto flex gap-2">
            {step > 0 && <button type="button" className="btn" onClick={() => go(step - 1)}>{t("tour.back")}</button>}
            <button type="button" className="btn-primary" autoFocus onClick={() => (last ? stop() : go(step + 1))}>{last ? t("tour.done") : t("tour.next")}</button>
          </span>
        </div>
      </div>
    </div>
  );
}
