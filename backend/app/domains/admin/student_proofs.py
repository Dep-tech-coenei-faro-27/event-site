"""Reviewing the proofs of enrolment in the panel.

Everything that decides goes through ``app.domains.students.service``, the same code the
command line (``python -m app.domains.students.review``) uses: the panel adds who may
ask, the audit entry (in the same transaction as the decision) and the rules that only
make sense for a person at a screen (nobody decides their own proof, the password is
typed again to approve). The queue shows the name of the account, because the reviewer
has to compare it with the document, and nothing else personal.
"""

from fastapi import Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import (
    AuditAction,
    audited,
    record,
    record_sensitive_read,
)
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    InstitutionRead,
    StudentProofApproveRequest,
    StudentProofChecks,
    StudentProofDecision,
    StudentProofItem,
    StudentProofList,
    StudentProofRejectRequest,
)
from app.domains.admin.written_reason import written_note
from app.domains.students import service
from app.domains.students.institutions import (
    institution_by_key,
    institutions,
    match_institution,
)
from app.domains.students.models import ProofStatus, StudentProof
from app.domains.users.models import User

router = AdminRouter(
    prefix="/admin/students",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

MEDIA_TYPES = {"pdf": "application/pdf", "jpg": "image/jpeg", "png": "image/png"}
CHECK_FIELDS = tuple(StudentProofChecks.model_fields)


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def _limit(db: Session, staff: StaffSession) -> None:
    """One budget per account for the queue, the files and the decisions: a stolen
    session must not open every proof in a minute."""
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_student_proofs",
                settings.RATE_LIMIT_ADMIN_STUDENT_PROOFS_PER_MINUTE,
                60,
            ),
        ),
        str(staff.user.id),
    )


def _actor(staff: StaffSession) -> str:
    # ``decided_by`` of the proof and the actor of its events: a short label, no name.
    return f"user:{staff.user.id}"


def _item(proof: StudentProof, name: str, staff: StaffSession) -> StudentProofItem:
    report = dict(proof.report or {})
    suggested = match_institution(report.get("signer_organization") or "")
    return StudentProofItem(
        id=proof.id,
        submitted_at=proof.submitted_at,
        file_kind=proof.file_kind,
        name=name,
        signer_organization=report.get("signer_organization"),
        suggested_institution=suggested.key if suggested else None,
        new_nipc=bool(report.get("new_nipc")),
        checks=StudentProofChecks(**{key: report.get(key) for key in CHECK_FIELDS}),
        reasons=[str(code) for code in report.get("reasons", [])],
        file_available=proof.file_name is not None,
        own=proof.user_id == staff.user.id,
    )


def _waiting_proof(db: Session, proof_id: int, staff: StaffSession) -> StudentProof:
    """The proof, if it can still be opened or decided by this person."""
    proof = db.get(StudentProof, proof_id)
    if proof is None:
        raise _error(status.HTTP_404_NOT_FOUND, "not_found", "Pedido não encontrado.")
    # Nobody opens or decides what is theirs (it would be reviewing oneself).
    if proof.user_id == staff.user.id:
        raise _error(
            status.HTTP_403_FORBIDDEN,
            "own_proof",
            "Não podes rever o teu próprio comprovativo.",
        )
    if proof.status != ProofStatus.SUBMITTED:
        raise _error(
            status.HTTP_409_CONFLICT,
            "already_decided",
            "Este comprovativo já foi decidido.",
        )
    return proof


@router.get("/proofs", response_model=StudentProofList)
def list_proofs(
    staff: StaffSession = Depends(require(Permission.STUDENTS_REVIEW)),
    db: Session = Depends(get_db),
) -> StudentProofList:
    _limit(db, staff)
    proofs = service.waiting_proofs(db)
    names = {
        user_id: name
        for user_id, name in db.execute(
            select(User.id, User.name).where(
                User.id.in_({proof.user_id for proof in proofs})
            )
        )
    }
    return StudentProofList(
        items=[_item(proof, names.get(proof.user_id, ""), staff) for proof in proofs]
    )


@router.get("/institutions", response_model=list[InstitutionRead])
def list_institutions(
    staff: StaffSession = Depends(require(Permission.STUDENTS_REVIEW)),
) -> list[InstitutionRead]:
    """The institutions a new tax number can be given to (public data)."""
    return [InstitutionRead(key=item.key, name=item.name) for item in institutions()]


@router.get("/proofs/{proof_id}/file")
def open_proof_file(
    proof_id: int,
    staff: StaffSession = Depends(require(Permission.STUDENTS_REVIEW)),
    db: Session = Depends(get_db),
) -> Response:
    """The file, to be shown in the browser. Each opening is recorded (and confirmed
    before answering): the file is the one place where a student's data is read."""
    _limit(db, staff)
    proof = _waiting_proof(db, proof_id, staff)
    if proof.file_name is None:
        raise _error(
            status.HTTP_404_NOT_FOUND, "file_gone", "O ficheiro já não existe."
        )
    try:
        data = service.proof_path(proof.file_name).read_bytes()
    except OSError:
        raise _error(
            status.HTTP_404_NOT_FOUND, "file_gone", "O ficheiro já não existe."
        ) from None
    kind = proof.file_kind
    service.record_view(db, proof, _actor(staff))
    record_sensitive_read(
        db,
        actor=staff.user,
        target_type="student_proof",
        target_id=proof_id,
        fields=["student_proof_file"],
    )
    return Response(
        content=data,
        media_type=MEDIA_TYPES[kind],
        headers={
            "Content-Disposition": f'inline; filename="comprovativo.{kind}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _decision(proof: StudentProof) -> StudentProofDecision:
    return StudentProofDecision(
        id=proof.id, status=str(proof.status), decided_at=proof.decided_at
    )


@router.post(
    "/proofs/{proof_id}/approve",
    response_model=StudentProofDecision,
    openapi_extra=audited(AuditAction.STUDENT_PROOF_APPROVE),
)
def approve_proof(
    proof_id: int,
    payload: StudentProofApproveRequest,
    staff: StaffSession = Depends(require(Permission.STUDENTS_REVIEW)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> StudentProofDecision:
    _limit(db, staff)
    proof = _waiting_proof(db, proof_id, staff)
    institution = None
    if (proof.report or {}).get("new_nipc"):
        # A tax number that is new: the person says which institution it belongs to,
        # and it is remembered for the next proofs signed with it.
        if payload.institution is None:
            raise _error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "institution_required",
                "Indica a instituição a que pertence este NIPC.",
            )
        if institution_by_key(payload.institution) is None:
            raise _error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "institution_unknown",
                "Instituição desconhecida.",
            )
        institution = payload.institution

    def write_entry(session: Session) -> None:
        record(
            session,
            AuditAction.STUDENT_PROOF_APPROVE,
            actor=staff.user,
            target_type="student_proof",
            target_id=proof_id,
            detail={"institution": institution},
        )

    try:
        decided = service.approve_proof(
            db, proof_id, _actor(staff), institution=institution, audit=write_entry
        )
    except service.ProofAlreadyDecidedError:
        raise _error(
            status.HTTP_409_CONFLICT,
            "already_decided",
            "Este comprovativo já foi decidido.",
        ) from None
    except service.FileAlreadyUsedError:
        raise _error(
            status.HTTP_409_CONFLICT,
            "file_reused",
            "O mesmo ficheiro já verificou outra conta.",
        ) from None
    except service.NipcConflictError:
        raise _error(
            status.HTTP_409_CONFLICT,
            "nipc_conflict",
            "Este NIPC já pertence a outra instituição.",
        ) from None
    return _decision(decided)


@router.post(
    "/proofs/{proof_id}/reject",
    response_model=StudentProofDecision,
    openapi_extra=audited(AuditAction.STUDENT_PROOF_REJECT),
)
def reject_proof(
    proof_id: int,
    payload: StudentProofRejectRequest,
    staff: StaffSession = Depends(require(Permission.STUDENTS_REVIEW)),
    db: Session = Depends(get_db),
) -> StudentProofDecision:
    """Turning a proof down asks for no password again (it gives nobody anything) and
    sends nothing to the person: the reason stays in the audit log."""
    _limit(db, staff)
    _waiting_proof(db, proof_id, staff)
    note = written_note(payload.reason_code, payload.note)

    def write_entry(session: Session) -> None:
        record(
            session,
            AuditAction.STUDENT_PROOF_REJECT,
            actor=staff.user,
            target_type="student_proof",
            target_id=proof_id,
            detail={"reason_code": payload.reason_code, **note},
        )

    try:
        decided = service.reject_proof(db, proof_id, _actor(staff), audit=write_entry)
    except service.ProofAlreadyDecidedError:
        raise _error(
            status.HTTP_409_CONFLICT,
            "already_decided",
            "Este comprovativo já foi decidido.",
        ) from None
    return _decision(decided)
