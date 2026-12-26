// Интерфейс на казахском, русском и английском с первого релиза (ТЗ §8.4).
// Все строки — в этих файлах, хардкод строк в компонентах запрещён.

import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import ru from "./ru.json";

export const LANGUAGES = [
  { code: "kk", label: "Қаз" },
  { code: "ru", label: "Рус" },
  { code: "en", label: "Eng" },
] as const;

const KEY = "qplatform.lang";

function initialLanguage(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && LANGUAGES.some((l) => l.code === saved)) return saved;
  } catch {
    /* хранилище недоступно */
  }
  return "ru";
}

// Русский (язык по умолчанию и запасной) — в основном чанке, казахский и английский грузятся по требованию:
// так при первом открытии не скачиваются переводы, которые не нужны.
const LOADERS: Record<string, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import("./en.json"),
  kk: () => import("./kk.json"),
};
const changeLanguage = i18n.changeLanguage.bind(i18n);
i18n.changeLanguage = (async (lng?: string, callback?: Parameters<typeof changeLanguage>[1]) => {
  if (lng && LOADERS[lng] && !i18n.hasResourceBundle(lng, "translation")) {
    const mod = await LOADERS[lng]();
    i18n.addResourceBundle(lng, "translation", mod.default);
  }
  return changeLanguage(lng, callback);
}) as typeof i18n.changeLanguage;

void i18n.use(initReactI18next).init({
  resources: { ru: { translation: ru } },
  lng: "ru",
  fallbackLng: "ru",
  interpolation: { escapeValue: false },
});

i18n.on("languageChanged", (lng) => {
  document.documentElement.lang = lng;
  try {
    localStorage.setItem(KEY, lng);
  } catch {
    /* не критично */
  }
});

if (initialLanguage() !== "ru") void i18n.changeLanguage(initialLanguage());

export default i18n;
