// Тема интерфейса: светлая, тёмная или как в системе. Выбор хранится в браузере
// и ставится атрибутом data-theme на <html> (правила — в index.css).

import { useState } from "react";

export type ThemeMode = "light" | "system" | "dark";
const KEY = "qp.theme";

function read(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark") return v;
  } catch {
    /* хранилище недоступно — как в системе */
  }
  return "system";
}

function apply(mode: ThemeMode) {
  const root = document.documentElement;
  if (mode === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", mode);
}

apply(read());

export function useTheme(): [ThemeMode, (m: ThemeMode) => void] {
  const [mode, setMode] = useState<ThemeMode>(read);
  const set = (m: ThemeMode) => {
    setMode(m);
    apply(m);
    try {
      if (m === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, m);
    } catch {
      /* не запомним — не страшно */
    }
  };
  return [mode, set];
}
