import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { type ApiError, api } from "../api/client";
import { LanguageSwitch, Logo } from "../App";
import type { Problem } from "../i18n/problems";
import { useProblemText } from "../i18n/useProblemText";
import labPhoto from "../assets/lab.webp";
import { HeroScene } from "./HeroScene";

export function LoginPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [error, setError] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const pt = useProblemText();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const json = mode === "login" ? { email, password } : { email, password, full_name: fullName };
      await api(`/api/auth/${mode}`, { method: "POST", json });
      await qc.invalidateQueries({ queryKey: ["me"] });
      navigate("/dashboard");
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-night p-12 text-shell-ink lg:flex lg:flex-col">
        <img src={labPhoto} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-40 grayscale" />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-night/80 via-night/70 to-night" />
        <div className="relative z-10 flex items-center gap-2.5 text-lg font-semibold">
          <Logo size={28} />
          QPlatform <span className="font-normal text-shell-muted">Quantum AI</span>
        </div>
        {/* схема «втекает» в Q-сферу: курсор идёт по гейтам, состояние считается настоящим симулятором */}
        <div className="relative -mr-12 mt-6 min-h-[420px] flex-1">
          <HeroScene />
        </div>
        <div className="relative z-10 mt-8 max-w-md">
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.01em]">{t("auth.heroTitle")}</h1>
          <p className="mt-4 text-shell-muted">{t("auth.subtitle")}</p>
          <ul className="mt-8 space-y-3 text-sm text-shell-ink">
            {(["feature1", "feature2", "feature3"] as const).map((k) => (
              <li key={k} className="flex gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                {t(`auth.${k}`)}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative z-10 mt-10 text-xs text-shell-muted">{t("auth.lab")}</p>
      </aside>
      <main className="flex items-center justify-center bg-panel p-6">
        <div className="w-full max-w-md space-y-6 p-2 sm:p-8">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold lg:hidden">
              <Logo />
              QPlatform
            </div>
            <div className="ml-auto">
              <LanguageSwitch />
            </div>
          </div>
          <div>
            <h2 className="text-xl font-semibold">{t(mode === "login" ? "auth.welcome" : "auth.createAccount")}</h2>
            <p className="mt-1 text-sm text-muted lg:hidden">{t("auth.subtitle")}</p>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-2 rounded-[var(--radius-control)] bg-sunken p-1 text-sm">
              {(["login", "register"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setMode(m)} className={`rounded-[var(--radius-control)] py-1.5 ${mode === m ? "bg-panel font-medium text-ink" : "text-muted hover:text-ink"}`}>
                  {t(`auth.${m}`)}
                </button>
              ))}
            </div>
            {mode === "register" && (
              <label className="block">
                <span className="field-label">{t("auth.fullName")}</span>
                <input className="input mt-1 h-10 w-full" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
              </label>
            )}
            <label className="block">
              <span className="field-label">{t("auth.email")}</span>
              <input className="input mt-1 h-10 w-full" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </label>
            <label className="block">
              <span className="field-label">{t("auth.password")}</span>
              <input
                className="input mt-1 h-10 w-full"
                type="password"
                required
                minLength={mode === "register" ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
              />
            </label>
            {error && <p className="rounded-[var(--radius-control)] bg-bad-soft p-2 text-sm text-bad">{pt(error)}</p>}
            <button className="btn-primary h-10 w-full justify-center" disabled={busy}>
              {t(mode === "login" ? "auth.submitLogin" : "auth.submitRegister")}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
