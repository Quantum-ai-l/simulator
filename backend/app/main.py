import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .api import admin, agent, assistant, auth, backends, circuits, jobs
from .config import get_settings
from .services.jobs import Rejection, recover_inline_jobs

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("qiskit").setLevel(logging.WARNING)  # иначе INFO-лог на каждый проход транспайлера


@asynccontextmanager
async def lifespan(app: FastAPI):
    recover_inline_jobs()
    yield


app = FastAPI(title="QPlatform API", version="0.1.0", lifespan=lifespan)


@app.exception_handler(Rejection)
async def rejection_handler(request: Request, exc: Rejection):
    return JSONResponse(status_code=422, content={"detail": {**exc.as_dict(), "job_id": exc.job_id}})


@app.get("/api/health")
def health():
    s = get_settings()
    return {"status": "ok", "env": s.env, "queue_mode": s.queue_mode}


for r in (auth.router, circuits.router, jobs.router, backends.router, agent.router, admin.router, assistant.router):
    app.include_router(r)
