// Ноутбуки: ячейки Markdown и Python. Python исполняется в браузере (Pyodide, WebAssembly) — сервер не нагружается.
// Модуль qp ходит в API платформы с сессией пользователя: запуск схем, задачи, наборы данных (в pandas).
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { ArrowDown, ArrowUp, Loader2, NotebookPen, Play, PlayCircle, Plus, Save, Trash2, Type } from "lucide-react";
import { api } from "../api/client";
import { type Cell, type Notebook, useNotebooks } from "../api/lab";
import { ActionMenu, btn, Card, EmptyState, PageHeader, Skeleton, SkeletonRows, StatusPill } from "../ui";
import { fmtDateTime } from "../ui/platform";

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.2/full/";
// SRI: подмена pyodide.js на CDN не исполнится (хеш v0.27.2/full/pyodide.js).
const PYODIDE_SRI = "sha384-Dz8WbRJS+zEg3mTsQKFzS7uiJxTV6CVDI6lD5b49KMnhy6hlO1vl+ru6YCYNiaXz";

// Модуль qp внутри Pyodide. pyfetch идёт на тот же адрес, cookie сессии уходят автоматически.
const QP_MODULE = String.raw`
import json, asyncio, io, base64
from pyodide.http import pyfetch

async def _api(path, method="GET", body=None):
    kw = {"method": method, "headers": {"Content-Type": "application/json"}}
    if body is not None:
        kw["body"] = json.dumps(body)
    r = await pyfetch(path, **kw)
    if r.status >= 400:
        try:
            d = (await r.json()).get("detail", {})
        except Exception:
            d = {}
        raise RuntimeError(f"{r.status}: {d.get('message', d) if isinstance(d, dict) else d}")
    return None if r.status == 204 else await r.json()

async def backends():
    """Список платформ: id, название, тип, статус."""
    return [{k: b.get(k) for k in ("id", "name", "kind", "status", "max_qubits")} for b in await _api("/api/backends")]

async def submit(qasm, backend="qazsim", shots=1024):
    """Отправить OpenQASM 2/3 на платформу; вернуть id задачи (не ждать)."""
    ir = (await _api("/api/circuits/import", "POST", {"qasm": qasm}))["ir"]
    return (await _api("/api/jobs", "POST", {"ir": ir, "backend_id": backend, "shots": shots}))["id"]

async def job(job_id):
    return await _api(f"/api/jobs/{job_id}")

async def run(qasm, backend="qazsim", shots=1024, timeout=900):
    """Запустить схему и дождаться результата. Возвращает словарь counts."""
    jid = await submit(qasm, backend, shots)
    waited = 0.0
    while waited < timeout:
        j = await job(jid)
        if j["status"] == "COMPLETED":
            return (j.get("result") or {}).get("counts") or {}
        if j["status"] in ("FAILED", "TIMEOUT", "CANCELLED", "REJECTED"):
            raise RuntimeError(f"{j['status']}: {j.get('error_message')}")
        await asyncio.sleep(0.7)
        waited += 0.7
    raise TimeoutError(jid)

async def jobs(limit=50):
    return await _api(f"/api/jobs?limit={limit}")

def plot_counts(counts, title="Результат"):
    import matplotlib.pyplot as plt
    keys = sorted(counts)
    total = sum(counts.values()) or 1
    plt.figure(figsize=(6, 3))
    plt.bar(keys, [counts[k] / total for k in keys], color="#4d6652")
    plt.ylabel("вероятность"); plt.title(title); plt.xticks(rotation=45)
    plt.tight_layout()
`;

const CAPTURE = String.raw`
def _qp_figures():
    import sys
    if "matplotlib.pyplot" not in sys.modules:
        return []
    import matplotlib.pyplot as plt, io, base64
    out = []
    for n in plt.get_fignums():
        buf = io.BytesIO(); plt.figure(n).savefig(buf, format="png", dpi=110, bbox_inches="tight")
        out.append(base64.b64encode(buf.getvalue()).decode())
    plt.close("all")
    return out
`;

const STARTER: Omit<Cell, "id">[] = [
  { type: "markdown", source: "# Мой ноутбук\nPython работает прямо в браузере. Модуль `qp` запускает схемы на платформе." },
  { type: "code", source: "import qp\nbell = '''OPENQASM 2.0;\ninclude \"qelib1.inc\";\nqreg q[2]; creg c[2];\nh q[0]; cx q[0],q[1];\nmeasure q -> c;'''\ncounts = await qp.run(bell, backend=\"qazsim\", shots=1000)\nprint(counts)\nqp.plot_counts(counts, \"Состояние Белла\")" },
];

const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- Pyodide (один экземпляр на вкладку) ----------
type Py = { runPythonAsync: (c: string) => Promise<unknown>; loadPackagesFromImports: (c: string) => Promise<void>; setStdout: (o: { batched: (s: string) => void }) => void; setStderr: (o: { batched: (s: string) => void }) => void; FS: { writeFile: (p: string, d: string) => void }; globals: { get: (n: string) => { toJs: () => unknown; destroy?: () => void } } };
let pyPromise: Promise<Py> | null = null;
function loadPy(): Promise<Py> {
  pyPromise ??= new Promise<Py>((resolve, reject) => {
    const boot = async () => {
      const w = window as unknown as { loadPyodide: (o: { indexURL: string }) => Promise<Py> };
      const py = await w.loadPyodide({ indexURL: PYODIDE });
      py.FS.writeFile("/home/pyodide/qp.py", QP_MODULE);
      await py.runPythonAsync(CAPTURE);
      resolve(py);
    };
    if ((window as unknown as { loadPyodide?: unknown }).loadPyodide) { void boot().catch(reject); return; }
    const s = document.createElement("script");
    s.src = `${PYODIDE}pyodide.js`;
    s.integrity = PYODIDE_SRI;
    s.crossOrigin = "anonymous";
    s.onload = () => void boot().catch(reject);
    s.onerror = () => { pyPromise = null; reject(new Error("Pyodide")); };
    document.head.appendChild(s);
  });
  return pyPromise;
}

export function NotebooksPage() {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data, isLoading } = useNotebooks();
  const create = async () => {
    const n = await api<Notebook>("/api/notebooks", { method: "POST", json: { name: t("nb.untitled"), cells: STARTER.map((c) => ({ ...c, id: uid() })) } });
    qc.invalidateQueries({ queryKey: ["notebooks"] });
    nav(`/notebooks/${n.id}`);
  };
  return (
    <>
      <PageHeader title={t("shell.nav.notebooks")} subtitle={t("nb.subtitle")} actions={<button type="button" className={btn.primary} onClick={() => void create()}><Plus size={16} aria-hidden />{t("nb.new")}</button>} />
      <Card padded={false}>
        {isLoading ? <div className="p-5"><SkeletonRows /></div> : !data?.length ? <EmptyState icon={<NotebookPen size={28} />}>{t("nb.empty")}</EmptyState> : (
          <ul>
            {data.map((n) => (
              <li key={n.id} className="flex items-center justify-between gap-3 border-b border-line px-5 py-3 last:border-0 hover:bg-bg">
                <Link to={`/notebooks/${n.id}`} className="font-medium text-accent-ink hover:underline">{n.name}</Link>
                <span className="text-sm text-muted">{t("nb.cellsN", { count: n.n_cells })}, {fmtDateTime(n.updated_at, i18n.language)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-4 text-xs text-muted">{t("nb.note")}</p>
    </>
  );
}

type Out = { text: string; images: string[]; error?: boolean };

export function NotebookPage() {
  const { t } = useTranslation();
  const id = Number(useParams().id);
  const nav = useNavigate();
  const qc = useQueryClient();
  const [nb, setNb] = useState<Notebook | null>(null);
  const [dirty, setDirty] = useState(false);
  const [outs, setOuts] = useState<Record<string, Out>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [py, setPy] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [editing, setEditing] = useState<string | null>(null);
  const nbRef = useRef(nb);
  nbRef.current = nb;

  useEffect(() => { api<Notebook>(`/api/notebooks/${id}`).then((n) => { setNb(n); setOuts(Object.fromEntries(n.cells.filter((c) => c.output).map((c) => [c.id, { text: c.output!, images: [] }]))); }).catch(() => nav("/notebooks")); }, [id, nav]);

  const save = useCallback(async () => {
    const cur = nbRef.current;
    if (!cur) return;
    await api(`/api/notebooks/${id}`, { method: "PUT", json: { name: cur.name, cells: cur.cells.map((c) => ({ ...c, output: outs[c.id]?.text ?? "" })) } });
    setDirty(false);
    qc.invalidateQueries({ queryKey: ["notebooks"] });
  }, [id, outs, qc]);
  useEffect(() => { if (!dirty) return; const h = setTimeout(() => void save(), 2500); return () => clearTimeout(h); }, [dirty, nb, save]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); void save(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [save]);

  const update = (cells: Cell[]) => { setNb((n) => (n ? { ...n, cells } : n)); setDirty(true); };
  const ensurePy = async () => {
    if (py !== "ready") setPy("loading");
    try { const p = await loadPy(); setPy("ready"); return p; } catch { setPy("error"); return null; }
  };
  const runCell = async (c: Cell) => {
    if (c.type !== "code") { setEditing(null); return; }
    const p = await ensurePy();
    if (!p) return;
    setRunning(c.id);
    let text = "";
    p.setStdout({ batched: (s) => { text += s + "\n"; } });
    p.setStderr({ batched: (s) => { text += s + "\n"; } });
    try {
      // qp импортирует matplotlib лениво — подскажем загрузчику пакетов
      const hints = c.source.includes("plot_counts") ? "\nimport matplotlib" : "";
      await p.loadPackagesFromImports(c.source + hints);
      const r = await p.runPythonAsync(c.source);
      if (r !== undefined && r !== null) text += String(r) + "\n";
      const figs = (await p.runPythonAsync("_qp_figures()")) as { toJs: () => string[]; destroy?: () => void };
      const images = figs.toJs(); figs.destroy?.();
      setOuts((o) => ({ ...o, [c.id]: { text: text.trimEnd(), images } }));
    } catch (e) {
      const msg = String((e as Error).message ?? e).split("\n").filter((l) => !l.includes("/lib/python") && !l.startsWith("  File \"/")).join("\n");
      setOuts((o) => ({ ...o, [c.id]: { text: (text + msg).trimEnd(), images: [], error: true } }));
    } finally { setRunning(null); setDirty(true); }
  };
  const runAll = async () => { for (const c of nbRef.current?.cells ?? []) if (c.type === "code") await runCell(c); };

  if (!nb) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-48 w-full" /></div>;
  const at = (i: number, c: Partial<Cell>) => update(nb.cells.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const insert = (i: number, type: Cell["type"]) => { const c = { id: uid(), type, source: "" }; update([...nb.cells.slice(0, i), c, ...nb.cells.slice(i)]); setEditing(c.id); };
  const move = (i: number, d: number) => { const a = [...nb.cells]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); update(a); };

  return (
    <>
      <PageHeader crumbs={[{ label: t("shell.nav.notebooks"), to: "/notebooks" }, { label: nb.name }]}
        title={<input aria-label={t("nb.name")} className="w-full max-w-xl rounded-[var(--radius-control)] bg-transparent px-1 -mx-1 hover:bg-sunken focus:bg-sunken focus:outline-none" value={nb.name} onChange={(e) => { setNb({ ...nb, name: e.target.value }); setDirty(true); }} />}
        subtitle={<span className="flex items-center gap-2">{py === "loading" ? <><Loader2 size={14} className="animate-spin" aria-hidden />{t("nb.loadingPy")}</> : py === "ready" ? <StatusPill tone="ok">Python 3, Pyodide</StatusPill> : py === "error" ? <StatusPill tone="bad">{t("nb.pyError")}</StatusPill> : t("nb.pyIdle")}{dirty ? <span className="text-xs">{t("nb.unsaved")}</span> : <span className="text-xs">{t("nb.saved")}</span>}</span>}
        actions={<>
          <button type="button" className={btn.secondary} onClick={() => void save()}><Save size={16} aria-hidden />{t("nb.save")}</button>
          <ActionMenu label={t("ui.more")} sections={[{ items: [{ label: t("ui.delete"), danger: true, onSelect: async () => { await api(`/api/notebooks/${id}`, { method: "DELETE" }); qc.invalidateQueries({ queryKey: ["notebooks"] }); nav("/notebooks"); } }] }]} />
          <button type="button" className={btn.primary} disabled={!!running} onClick={() => void runAll()}><PlayCircle size={16} aria-hidden />{t("nb.runAll")}</button>
        </>} />
      <div className="mx-auto max-w-4xl space-y-3">
        {nb.cells.map((c, i) => {
          const o = outs[c.id];
          const isEdit = c.type === "code" || editing === c.id;
          return (
            <div key={c.id} className="group rounded-[var(--radius-card)] border border-line bg-panel focus-within:border-accent">
              <div className="flex items-center gap-1 border-b border-line px-2 py-1 text-xs text-muted">
                <span className="w-14 font-mono">{c.type === "code" ? `[${running === c.id ? "*" : o ? i + 1 : " "}]` : "md"}</span>
                {c.type === "code" && <button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-sunken hover:text-accent-ink" aria-label={t("nb.run")} onClick={() => void runCell(c)} disabled={!!running}>{running === c.id ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}</button>}
                <span className="flex-1" />
                <button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-sunken" aria-label={t("nb.up")} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></button>
                <button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-sunken" aria-label={t("nb.down")} disabled={i === nb.cells.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></button>
                <button type="button" className="rounded-[var(--radius-control)] p-1 hover:bg-bad-soft hover:text-bad" aria-label={t("nb.deleteCell")} onClick={() => update(nb.cells.filter((x) => x.id !== c.id))}><Trash2 size={14} /></button>
              </div>
              {isEdit ? (
                <textarea aria-label={c.type === "code" ? t("nb.code") : t("nb.markdown")} spellCheck={false} value={c.source} rows={Math.max(2, c.source.split("\n").length)}
                  autoFocus={editing === c.id} onBlur={() => c.type === "markdown" && setEditing(null)}
                  onChange={(e) => at(i, { source: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); void runCell(c); }
                    if (e.key === "Tab") { e.preventDefault(); const el = e.currentTarget; const s = el.selectionStart; at(i, { source: c.source.slice(0, s) + "    " + c.source.slice(el.selectionEnd) }); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 4; }); }
                  }}
                  className="block w-full resize-none bg-transparent px-4 py-3 font-mono text-[13px] leading-relaxed text-ink focus:outline-none" />
              ) : (
                <div role="button" tabIndex={0} onDoubleClick={() => setEditing(c.id)} onKeyDown={(e) => e.key === "Enter" && setEditing(c.id)} aria-label={t("nb.editMd")}
                  className="guide px-5 py-3 text-sm" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(c.source || `*${t("nb.emptyMd")}*`, { async: false }) as string) }} />
              )}
              {c.type === "code" && o && (
                <div className={`border-t border-line px-4 py-3 ${o.error ? "bg-bad-soft" : "bg-bg"}`} aria-live="polite">
                  {o.text && <pre className={`max-h-80 overflow-auto whitespace-pre-wrap font-mono text-xs ${o.error ? "text-bad" : "text-ink"}`}>{o.text}</pre>}
                  {o.images.map((src, k) => <img key={k} src={`data:image/png;base64,${src}`} alt={t("nb.figure", { n: k + 1 })} className="mt-2 max-w-full rounded-[var(--radius-control)] bg-white" />)}
                </div>
              )}
            </div>
          );
        })}
        <div className="flex justify-center gap-2 pt-2">
          <button type="button" className={btn.secondary} onClick={() => insert(nb.cells.length, "code")}><Plus size={15} aria-hidden />{t("nb.addCode")}</button>
          <button type="button" className={btn.secondary} onClick={() => insert(nb.cells.length, "markdown")}><Type size={15} aria-hidden />{t("nb.addMd")}</button>
        </div>
        <p className="text-center text-xs text-muted">{t("nb.keys")}</p>
      </div>
    </>
  );
}
