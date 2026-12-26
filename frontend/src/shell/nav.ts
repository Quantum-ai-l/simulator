// Структура бокового меню: группы, пункты, иконки. Используется сайдбаром и командной палитрой.
import {
  CalendarClock, GraduationCap, LayoutDashboard, Library, ListChecks, NotebookPen, Server, ShieldCheck, UserRound, Workflow, BookOpen,
  type LucideIcon,
} from "lucide-react";

/** Адрес внешней платформы с курсами. Пока пусто — пункт меню показан с пометкой «скоро». */
export const COURSES_URL = "";

/** external — ссылка на другой сайт, открывается в новой вкладке. */
export type Item = { to: string; key: string; icon: LucideIcon; soon?: boolean; external?: boolean; adminOnly?: boolean; match?: string[] };
/** bottom — группа прижата к низу меню и отделена линией; без заголовка, если titled === false. */
export type Group = { key: string; items: Item[]; adminOnly?: boolean; titled?: boolean; bottom?: boolean };

export const NAV: Group[] = [
  { key: "home", titled: false, items: [{ to: "/dashboard", key: "dashboard", icon: LayoutDashboard }] },
  { key: "work", items: [
    { to: "/composer", key: "composer", icon: Workflow },
    { to: "/notebooks", key: "notebooks", icon: NotebookPen },
    { to: "/jobs", key: "jobs", icon: ListChecks },
  ] },
  { key: "devices", items: [
    { to: "/platforms", key: "platforms", icon: Server },
    { to: "/booking", key: "booking", icon: CalendarClock },
  ] },
  { key: "learn", items: [
    { to: COURSES_URL, key: "courses", icon: GraduationCap, external: true, soon: !COURSES_URL },
    { to: "/guides", key: "guides", icon: BookOpen },
    { to: "/toolbox", key: "toolbox", icon: Library },
  ] },
  { key: "account", titled: false, bottom: true, items: [
    { to: "/account", key: "account", icon: UserRound },
    { to: "/admin", key: "admin", icon: ShieldCheck, adminOnly: true },
  ] },
];
