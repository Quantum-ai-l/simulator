from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user
from ..errors import http_error
from ..errors import Problem
from ..ir import IRError, ir_to_qasm3, ir_to_qiskit, parse_ir
from ..ir.importer import qasm_to_ir
from ..models import Circuit, Role, User
from ..quantum import NON_GATES
from ..schemas import CircuitIn, CircuitOut, CircuitSummary, QasmImportIn

router = APIRouter(prefix="/api/circuits", tags=["circuits"])


def _checked(ir_data: dict):
    try:
        ir = parse_ir(ir_data)
        ir.check_composer_limits()
        qc = ir_to_qiskit(ir, bind=False)
    except IRError as exc:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "IR_INVALID", f"Ошибка в схеме: {exc}", detail=str(exc)) from exc
    depth = qc.depth(filter_function=lambda i: i.operation.name not in NON_GATES)
    return ir, depth


def _own(db: Session, user: User, circuit_id: int) -> Circuit:
    c = db.get(Circuit, circuit_id)
    if c is None or (c.owner_id != user.id and user.role != Role.admin):
        raise http_error(status.HTTP_404_NOT_FOUND, "CIRCUIT_NOT_FOUND", "Схема не найдена")
    return c


def _out(c: Circuit) -> CircuitOut:
    return CircuitOut(id=c.id, name=c.name, n_qubits=c.n_qubits, depth=c.depth, version=c.version,
                      updated_at=c.updated_at, ir=c.ir_json)


@router.get("", response_model=list[CircuitSummary])
def list_circuits(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return db.scalars(select(Circuit).where(Circuit.owner_id == user.id).order_by(Circuit.updated_at.desc())).all()


@router.post("", response_model=CircuitOut, status_code=201)
def create_circuit(body: CircuitIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role == Role.guest:
        raise http_error(status.HTTP_403_FORBIDDEN, "GUEST_NO_SAVE", "Гостевой доступ — без сохранения схем")
    ir, depth = _checked(body.ir)
    c = Circuit(owner_id=user.id, name=body.name, ir_json=ir.model_dump(mode="json"), n_qubits=ir.n_qubits, depth=depth)
    db.add(c)
    db.commit()
    return _out(c)


@router.get("/{circuit_id}", response_model=CircuitOut)
def get_circuit(circuit_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _out(_own(db, user, circuit_id))


@router.put("/{circuit_id}", response_model=CircuitOut)
def update_circuit(circuit_id: int, body: CircuitIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = _own(db, user, circuit_id)
    ir, depth = _checked(body.ir)
    c.name, c.ir_json, c.n_qubits, c.depth = body.name, ir.model_dump(mode="json"), ir.n_qubits, depth
    c.version += 1
    db.commit()
    return _out(c)


@router.delete("/{circuit_id}", status_code=204)
def delete_circuit(circuit_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_own(db, user, circuit_id))
    db.commit()


@router.post("/import")
def import_qasm(body: QasmImportIn, user: User = Depends(current_user)):
    """OpenQASM 2/3 → IR с автоматической раскладкой по колонкам."""
    try:
        ir = qasm_to_ir(body.qasm)
    except Problem as exc:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, exc.code, exc.message, **exc.params) from exc
    return {"ir": ir.model_dump(mode="json")}


@router.post("/qasm3")
def export_qasm3(body: dict, user: User = Depends(current_user)):
    """Серверная генерация OpenQASM 3 — сверка с тем, что генерирует фронтенд."""
    try:
        return {"qasm": ir_to_qasm3(parse_ir(body.get("ir")))}
    except IRError as exc:
        raise http_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "IR_INVALID", f"Ошибка в схеме: {exc}", detail=str(exc)) from exc
