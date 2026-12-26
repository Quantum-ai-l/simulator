// Лента «Что нового» на дашборде.
// TODO: API новостей нет — список ведётся здесь вручную; позже перенести в админку или CMS сайта лаборатории.
type NewsTag = "ANNOUNCEMENT" | "MAINTENANCE";
export interface NewsItem {
  date: string; // ISO
  tag: NewsTag;
  title: { ru: string; en: string; kk: string };
  link: string;
}

export const NEWS: NewsItem[] = [
  {
    date: "2026-12-04",
    tag: "ANNOUNCEMENT",
    title: {
      ru: "Подключены ЯМР-приборы SpinQ Gemini: задачу берёт первый свободный прибор",
      en: "SpinQ Gemini NMR devices connected: a job goes to the first free device",
      kk: "SpinQ Gemini ЯМР құрылғылары қосылды: тапсырманы бірінші бос құрылғы алады",
    },
    link: "/guides/spinq",
  },
  {
    date: "2026-12-04",
    tag: "MAINTENANCE",
    title: {
      ru: "Обновление сервера: вход на прибор по своему логину SpinQ, отмена задач",
      en: "Server update: device sign-in with your SpinQ login, job cancellation",
      kk: "Сервер жаңартылды: SpinQ логинімен кіру, тапсырманы тоқтату",
    },
    link: "/account?tab=keys",
  },
  {
    date: "2026-12-04",
    tag: "ANNOUNCEMENT",
    title: {
      ru: "Новые симуляторы QazSim и эмулятор Gemini Mini Pro с шумом прибора",
      en: "New QazSim simulators and a Gemini Mini Pro emulator with device noise",
      kk: "Жаңа QazSim симуляторлары және құрылғы шуы бар Gemini Mini Pro эмуляторы",
    },
    link: "/platforms/qazsim_gemini",
  },
];
