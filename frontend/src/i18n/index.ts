// Интерфейс на казахском, русском и английском с первого релиза (ТЗ §8.4).
// Все строки — в этих файлах, хардкод строк в компонентах запрещён.

import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import kk from "./kk.json";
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

void i18n.use(initReactI18next).init({
  resources: { ru: { translation: ru }, en: { translation: en }, kk: { translation: kk } },
  lng: initialLanguage(),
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

export default i18n;
