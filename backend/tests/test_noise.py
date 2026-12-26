import pytest

from app.backends.noise import PRESETS, normalize

from .conftest import bell_ir, wait_job


def test_preset_expands_to_numbers():
    assert normalize({"preset": "nisq"}) == {"preset": "nisq", **PRESETS["nisq"]}
    assert normalize({"preset": "custom", "p1": 0, "p2": 0, "readout": 0}) is None
    assert normalize(None) is None


@pytest.mark.parametrize("backend", ["qazsim_gemini", "spinq_1"])
def test_noise_rejected_on_device_platforms(member, backend):
    r = member.post("/api/jobs", json={"ir": bell_ir(), "backend_id": backend, "options": {"noise": {"preset": "nisq"}}})
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "NOISE_UNSUPPORTED"


def test_noise_probability_bounds(member):
    r = member.post("/api/jobs", json={"ir": bell_ir(), "options": {"noise": {"p2": 0.9}}})
    assert r.status_code == 422


def _odd_share(client, options):
    r = client.post("/api/jobs", json={"ir": bell_ir(), "backend_id": "qazsim", "shots": 2000, "options": options})
    assert r.status_code in (200, 201, 202), r.text
    job = wait_job(client, r.json()["id"])
    assert job["status"] == "COMPLETED", job
    counts = job["result"]["counts"]
    return sum(v for k, v in counts.items() if k[-2:] in ("01", "10")), job


def test_qazsim_noise_gives_odd_parity(member):
    odd, job = _odd_share(member, {"noise": {"preset": "custom", "p2": 0.2}})
    assert odd > 0
    assert job["result"]["meta"]["noise"]["p2"] == 0.2
    odd0, _ = _odd_share(member, {})
    assert odd0 == 0
