// Бронирование приборов SpinQ на занятия: сетка «прибор × час» на выбранный день и форма брони (для преподавателя).
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft, ChevronRight } from "lucide-react";
import { api, ApiError } from "../api/client";
import { useBackends, useMe } from "../api/hooks";
import { type Reservation, useActiveReservations, useReservations } from "../api/lab";
import { problemText } from "../i18n/problems";
import { btn, Card, EmptyState, PageHeader } from "../ui";

const H0 = 8, H1 = 21; // рабочие часы на сетке
const label = "mb-1 block text-xs font-medium text-muted";
const dayStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const pad = (n: number) => String(n).padStart(2, "0");
const hm = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function BookingPage() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data: backends } = useBackends();
  const [day, setDay] = useState(() => dayStart(new Date()));
  const end = useMemo(() => new Date(day.getTime() + 86_400_000), [day]);
  const { data: list } = useReservations(day, end);
  const devices = (backends ?? []).filter((b) => b.id.startsWith("spinq")).sort((a, b) => (a.id === "spinq" ? -1 : b.id === "spinq" ? 1 : a.id.localeCompare(b.id, undefined, { numeric: true })));
  const canBook = me && me.user.role !== "guest";
  const [f, setF] = useState({ backend_id: "spinq_1", start: "10:00", minutes: 80, title: "" });
  const [err, setErr] = useState<string | null>(null);

  const book = async () => {
    setErr(null);
    const [h, m] = f.start.split(":").map(Number);
    const s = new Date(day); s.setHours(h, m, 0, 0);
    try {
      await api("/api/reservations", { method: "POST", json: { backend_id: f.backend_id, title: f.title,
        starts_at: s.toISOString(), ends_at: new Date(s.getTime() + f.minutes * 60_000).toISOString() } });
      await qc.refetchQueries({ queryKey: ["reservations"], type: "active" }); // явный перезапрос: список дня сразу показывает новую бронь
    } catch (e) { setErr(problemText(t, i18n.language, e instanceof ApiError ? e : null) || String(e)); }
  };
  const remove = async (r: Reservation) => { await api(`/api/reservations/${r.id}`, { method: "DELETE" }); await qc.refetchQueries({ queryKey: ["reservations"], type: "active" }); };
  const left = (iso: string) => { const d = new Date(iso); return Math.max(0, Math.min(1, (d.getHours() + d.getMinutes() / 60 - H0) / (H1 - H0))) * 100; };
  const now = new Date();
  const nowPct = now >= day && now < end ? left(now.toISOString()) : null;
  const fmtDay = day.toLocaleDateString(i18n.language === "en" ? "en-GB" : i18n.language === "kk" ? "kk-KZ" : "ru-RU", { weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <PageHeader title={t("shell.nav.booking")} subtitle={t("booking.subtitle")} />
      <Card className="mb-6" title={<span className="flex items-center gap-2"><button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-sunken" aria-label={t("booking.prev")} onClick={() => setDay(new Date(day.getTime() - 86_400_000))}><ChevronLeft size={18} /></button><span className="min-w-52 text-center first-letter:uppercase">{fmtDay}</span><button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-sunken" aria-label={t("booking.next")} onClick={() => setDay(new Date(day.getTime() + 86_400_000))}><ChevronRight size={18} /></button></span>}
        action={<button type="button" className={btn.link} onClick={() => setDay(dayStart(new Date()))}>{t("booking.today")}</button>}>
        {!devices.length ? <EmptyState>{t("booking.noDevices")}</EmptyState> : (
          <div className="overflow-x-auto">
            <div className="min-w-[720px]">
              <div className="ml-36 flex text-xs text-muted" aria-hidden>
                {Array.from({ length: H1 - H0 }, (_, i) => <div key={i} className="flex-1 border-l border-line pl-1">{pad(H0 + i)}:00</div>)}
              </div>
              {devices.map((d) => {
                const rs = (list ?? []).filter((r) => r.backend_id === d.id || (r.backend_id === "spinq" && d.id !== "spinq"));
                return (
                  <div key={d.id} className="flex items-stretch border-t border-line">
                    <div className="w-36 shrink-0 py-2.5 pr-3 text-sm"><div className="font-medium text-ink">{d.id === "spinq" ? t("booking.pool") : d.display_name}</div><div className="font-mono text-xs text-muted">{d.id}</div></div>
                    <div className="relative min-h-12 flex-1" style={{ backgroundImage: "linear-gradient(90deg, var(--color-line) 1px, transparent 1px)", backgroundSize: `calc(100% / ${H1 - H0}) 100%` }}>
                      {nowPct !== null && <div className="absolute inset-y-0 w-0.5 bg-bad" style={{ left: `${nowPct}%` }} aria-hidden />}
                      {rs.map((r) => (
                        <div key={`${d.id}-${r.id}`} title={`${r.title}, ${r.owner}`}
                          className={`absolute inset-y-1.5 overflow-hidden rounded-[var(--radius-control)] px-2 py-1 text-xs leading-tight ${r.allowed ? "bg-accent text-on-accent" : "bg-warn-soft text-warn"} ${r.backend_id === "spinq" && d.id !== "spinq" ? "opacity-60" : ""}`}
                          style={{ left: `${left(r.starts_at)}%`, width: `${Math.max(1.5, left(r.ends_at) - left(r.starts_at))}%` }}>
                          <div className="truncate font-medium">{hm(r.starts_at)}–{hm(r.ends_at)} {r.title}</div>
                          <div className="truncate opacity-80">{r.owner}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <p className="mt-3 flex flex-wrap gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[var(--radius-control)] bg-accent" />{t("booking.legendMine")}</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[var(--radius-control)] bg-warn-soft ring-1 ring-warn/40" />{t("booking.legendOther")}</span>
        </p>
      </Card>
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        {canBook ? (
          <Card title={t("booking.new")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={label}>{t("booking.device")}</span>
                <select className="input w-full" value={f.backend_id} onChange={(e) => setF({ ...f, backend_id: e.target.value })}>{devices.map((d) => <option key={d.id} value={d.id}>{d.id === "spinq" ? t("booking.pool") : d.display_name}</option>)}</select></label>
              <label><span className={label}>{t("booking.start")}</span><input type="time" step={900} className="input w-full" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
              <label><span className={label}>{t("booking.duration")}</span>
                <select className="input w-full" value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })}>{[30, 45, 60, 80, 90, 120, 160, 240].map((m) => <option key={m} value={m}>{t("booking.minutes", { count: m })}</option>)}</select></label>
              <label className="sm:col-span-2"><span className={label}>{t("booking.title")}</span><input className="input w-full" placeholder={t("booking.titlePh")} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
            </div>
            {err && <p role="alert" className="mt-3 rounded-[var(--radius-control)] bg-bad-soft px-3 py-2 text-sm text-bad">{err}</p>}
            <button type="button" className={`${btn.primary} mt-4`} onClick={() => void book()}><CalendarClock size={16} aria-hidden />{t("booking.book")}</button>
          </Card>
        ) : <Card><p className="text-sm text-muted">{t("booking.guestHint")}</p></Card>}
        <Card title={t("booking.dayList")}>
          {!(list ?? []).length ? <p className="text-sm text-muted">{t("booking.free")}</p> : (
            <ul className="space-y-2 text-sm">
              {(list ?? []).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 border-b border-line pb-2 last:border-0">
                  <span><b className="tabular-nums">{hm(r.starts_at)}–{hm(r.ends_at)}</b>, <span className="font-mono text-xs">{r.backend_id}</span>, {r.title || "—"}<span className="block text-xs text-muted">{r.owner}</span></span>
                  {(r.mine || me?.user.role === "admin") && <button type="button" className="shrink-0 rounded-[var(--radius-control)] px-2 py-1 text-sm font-medium text-bad hover:bg-bad-soft" aria-label={t("booking.cancelNamed", { name: r.title || r.backend_id })} onClick={() => void remove(r)}>{t("booking.cancel")}</button>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">{t("booking.rules")}</p>
        </Card>
      </div>
    </>
  );
}

/** Плашка над страницей: сейчас идёт бронь пользователя. */
export function ReservationBanner() {
  const { t } = useTranslation();
  const { data } = useActiveReservations();
  if (!data?.length) return null;
  const r = data[0];
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-accent/30 bg-accent-soft px-4 py-2 text-sm text-accent-ink sm:px-6">
      <CalendarClock size={16} aria-hidden />
      {t("booking.banner", { title: r.title, device: r.backend_id === "spinq" ? t("booking.pool") : r.backend_id, until: hm(r.ends_at) })}
    </div>
  );
}
