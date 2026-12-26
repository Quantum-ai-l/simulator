import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .api import admin, agent, assistant, auth, backends, circuits, extras, jobs, lab, spinq
from .config import check_production_settings, get_settings
from .middleware import guard
from .services.jobs import Rejection, recover_inline_jobs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("qiskit").setLevel(logging.WARNING)  # иначе INFO-лог на каждый проход транспайлера


@asynccontextmanager
async def lifespan(app: FastAPI):
    check_production_settings(get_settings())
    recover_inline_jobs()
    from .services.lab import start_scheduler

    start_scheduler()
    yield


_prod = get_settings().env == "prod"
# в prod карта API не публикуется
app = FastAPI(title="QPlatform API", version="0.1.0", lifespan=lifespan,
              docs_url=None if _prod else "/docs", redoc_url=None if _prod else "/redoc", openapi_url=None if _prod else "/openapi.json")
from fastapi.middleware.gzip import GZipMiddleware  # noqa: E402

app.add_middleware(GZipMiddleware, minimum_size=1024)  # JS 564 КБ → ~180 КБ по сети
app.middleware("http")(guard)  # заголовки безопасности, лимит тела, Origin, лимитер входа


@app.exception_handler(Rejection)
async def rejection_handler(request: Request, exc: Rejection):
    return JSONResponse(status_code=422, content={"detail": {**exc.as_dict(), "job_id": exc.job_id}})


@app.get("/api/health")
def health():
    s = get_settings()
    return {"status": "ok", "env": s.env, "queue_mode": s.queue_mode}


for r in (auth.router, circuits.router, jobs.router, backends.router, agent.router, spinq.router, admin.router, assistant.router, lab.router, extras.router):
    app.include_router(r)


# ---------- замеры скорости ----------
# Каждый ответ API несёт заголовок Server-Timing (виден во вкладке Network браузера),
# а медленные запросы (дольше 1 с) пишутся в лог — так видно, где платформа тормозит.
perf_log = logging.getLogger("qplatform.perf")


@app.middleware("http")
async def timing(request: Request, call_next):
    import time

    t0 = time.perf_counter()
    response = await call_next(request)
    ms = (time.perf_counter() - t0) * 1000
    if request.url.path.startswith("/api/"):
        response.headers["Server-Timing"] = f"app;dur={ms:.1f}"
        if ms > 1000:
            perf_log.warning("медленно: %s %s — %.0f мс", request.method, request.url.path, ms)
    return response


# ---------- собранный фронтенд ----------
def _mount_frontend() -> None:
    from pathlib import Path

    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    dist = Path(get_settings().frontend_dist)
    if not dist.is_absolute():
        dist = Path(__file__).resolve().parent.parent / dist
    index = dist / "index.html"
    if not index.is_file():
        return
    if (dist / "assets").is_dir():
        class HashedAssets(StaticFiles):
            # В имени файла есть хэш — браузер может держать его в кэше год.
            async def get_response(self, path, scope):
                resp = await super().get_response(path, scope)
                if resp.status_code == 200:
                    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                return resp

        app.mount("/assets", HashedAssets(directory=dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        # Неизвестный /api/... — честный 404, всё остальное — страницы React-приложения.
        if path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "Not Found"})
        f = (dist / path).resolve()
        if path and f.is_file() and dist.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


_mount_frontend()
