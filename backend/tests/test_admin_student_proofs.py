"""Reviewing the proofs of enrolment in the panel: who may, what is shown, and that
every decision is recorded with the decision."""

import hashlib

import pytest
from fastapi import status
from sqlalchemy import func, select

from app.core.config import settings
from app.core.email.models import EmailOutbox
from app.domains.admin import student_proofs
from app.domains.admin.audit import AuditAction
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.students.models import (
    InstitutionNipc,
    ProofEventKind,
    ProofStatus,
    StudentProof,
    StudentProofEvent,
)
from app.domains.users.models import StudentVerificationStatus, User
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)

QUEUE_URL = "/api/admin/students/proofs"
INSTITUTIONS_URL = "/api/admin/students/institutions"
NIPC = "501413197"
PDF = b"%PDF-1.4 a proof"


@pytest.fixture
def proof_dir(monkeypatch, tmp_path):
    folder = tmp_path / "proofs"
    monkeypatch.setattr(settings, "STUDENT_PROOF_DIR", folder)
    return folder


def file_url(proof_id: int) -> str:
    return f"{QUEUE_URL}/{proof_id}/file"


def approve_url(proof_id: int) -> str:
    return f"{QUEUE_URL}/{proof_id}/approve"


def reject_url(proof_id: int) -> str:
    return f"{QUEUE_URL}/{proof_id}/reject"


def make_proof(
    db_session,
    proof_dir,
    *,
    email="ana@gmail.com",
    name="Ana Silva",
    kind="pdf",
    content=PDF,
    report=None,
    user=None,
) -> StudentProof:
    """A proof waiting for a person, with its file kept (made in the database)."""
    user = user or make_user(db_session, email, name=name)
    user.student_verification_status = StudentVerificationStatus.SUBMITTED
    proof_dir.mkdir(parents=True, exist_ok=True)
    stored = f"{user.id:032x}"
    (proof_dir / stored).write_bytes(content)
    proof = StudentProof(
        user_id=user.id,
        status=ProofStatus.SUBMITTED,
        file_kind=kind,
        file_hash=hashlib.sha256(content + email.encode()).hexdigest(),
        file_name=stored,
        report=report
        if report is not None
        else {
            "signed": True,
            "signature_intact": True,
            "qualified_seal": True,
            "signer_nipc": NIPC,
            "signer_organization": "Universidade do Algarve",
            "institution": "UALG",
            "institution_known": True,
            "new_nipc": False,
            "name_found": False,
            "school_year_current": True,
            "file_not_reused": True,
            "reasons": ["name_not_found"],
        },
    )
    db_session.add(proof)
    db_session.commit()
    return proof


def reviewer(auth_client, db_session, *departments, email="mesa@example.com"):
    staff = make_staff(
        db_session, email, *(departments or (Department.MESA,)), name="Mesa Maria"
    )
    login(auth_client, email)
    confirm_password(auth_client)
    return staff


def audit_entries(db_session, action: AuditAction) -> list[AdminAuditLog]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog).where(AdminAuditLog.action == action.value)
        )
    )


def fresh(db_session, model, key):
    db_session.expire_all()
    return db_session.get(model, key)


# --- who may --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "department",
    [Department.TESOUREIRO, Department.MESA, Department.PRESIDENTE, Department.TECH],
)
def test_the_reviewers_open_the_queue(auth_client, db_session, proof_dir, department):
    reviewer(auth_client, db_session, department)

    assert auth_client.get(QUEUE_URL).status_code == status.HTTP_200_OK
    assert auth_client.get(INSTITUTIONS_URL).status_code == status.HTTP_200_OK


@pytest.mark.parametrize(
    "department", [Department.COMERCIAL, Department.MARKETING, Department.LOGISTICA]
)
def test_the_other_departments_are_turned_away(
    auth_client, db_session, proof_dir, department
):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session, department)

    assert auth_client.get(QUEUE_URL).status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(INSTITUTIONS_URL).status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(file_url(proof.id)).status_code == status.HTTP_403_FORBIDDEN
    assert (
        auth_client.post(approve_url(proof.id), json={}).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        auth_client.post(
            reject_url(proof.id), json={"reason_code": "other"}
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED


def test_the_queue_needs_a_session(auth_client):
    assert auth_client.get(QUEUE_URL).status_code in (
        status.HTTP_401_UNAUTHORIZED,
        status.HTTP_403_FORBIDDEN,
    )


# --- the queue ------------------------------------------------------------------------


def test_the_queue_shows_the_name_and_the_checks_oldest_first(
    auth_client, db_session, proof_dir
):
    first = make_proof(db_session, proof_dir, email="a@gmail.com", name="Ana Silva")
    second = make_proof(db_session, proof_dir, email="b@gmail.com", name="Bruno Reis")
    reviewer(auth_client, db_session)

    body = auth_client.get(QUEUE_URL).json()

    assert [item["id"] for item in body["items"]] == [first.id, second.id]
    item = body["items"][0]
    assert item["name"] == "Ana Silva"
    assert item["file_kind"] == "pdf"
    assert item["file_available"] is True
    assert item["own"] is False
    assert item["suggested_institution"] == "UALG"
    assert item["signer_organization"] == "Universidade do Algarve"
    assert item["new_nipc"] is False
    assert item["checks"]["qualified_seal"] is True
    assert item["checks"]["name_found"] is False
    assert item["reasons"] == ["name_not_found"]


def test_the_queue_leaves_out_what_the_reviewer_does_not_need(
    auth_client, db_session, proof_dir
):
    proof = make_proof(db_session, proof_dir, email="ana@gmail.com")
    reviewer(auth_client, db_session)

    text = auth_client.get(QUEUE_URL).text

    assert "ana@gmail.com" not in text
    assert NIPC not in text
    assert proof.file_name not in text
    assert str(proof_dir) not in text
    assert proof.file_hash not in text


def test_decided_proofs_are_not_in_the_queue(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    proof.status = ProofStatus.REJECTED
    db_session.commit()
    reviewer(auth_client, db_session)

    assert auth_client.get(QUEUE_URL).json()["items"] == []


def test_the_own_proof_is_marked(auth_client, db_session, proof_dir):
    staff = make_staff(db_session, "mesa@example.com", Department.MESA)
    mine = make_proof(db_session, proof_dir, user=staff)
    login(auth_client, "mesa@example.com")

    item = auth_client.get(QUEUE_URL).json()["items"][0]

    assert item["id"] == mine.id
    assert item["own"] is True


def test_the_institutions_are_listed(auth_client, db_session, proof_dir):
    reviewer(auth_client, db_session)

    keys = {item["key"] for item in auth_client.get(INSTITUTIONS_URL).json()}

    assert "UALG" in keys


# --- the file -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "media_type"),
    [("pdf", "application/pdf"), ("jpg", "image/jpeg"), ("png", "image/png")],
)
def test_the_file_is_shown_with_safe_headers(
    auth_client, db_session, proof_dir, kind, media_type
):
    proof = make_proof(db_session, proof_dir, kind=kind, content=b"the bytes")
    reviewer(auth_client, db_session)

    response = auth_client.get(file_url(proof.id))

    assert response.status_code == status.HTTP_200_OK
    assert response.content == b"the bytes"
    assert response.headers["content-type"].startswith(media_type)
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["content-disposition"].startswith("inline;")
    assert proof.file_name not in response.headers["content-disposition"]


def test_opening_the_file_is_recorded_twice_over(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    staff = reviewer(auth_client, db_session)

    auth_client.get(file_url(proof.id))

    events = list(
        db_session.scalars(
            select(StudentProofEvent).where(
                StudentProofEvent.proof_id == proof.id,
                StudentProofEvent.kind == ProofEventKind.VIEWED,
            )
        )
    )
    assert [event.actor for event in events] == [f"user:{staff.id}"]
    (entry,) = audit_entries(db_session, AuditAction.SENSITIVE_READ)
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "student_proof"
    assert entry.target_id == str(proof.id)
    assert entry.detail == {"fields": ["student_proof_file"]}


def test_a_reviewer_cannot_open_their_own_file(auth_client, db_session, proof_dir):
    staff = make_staff(db_session, "mesa@example.com", Department.MESA)
    mine = make_proof(db_session, proof_dir, user=staff)
    login(auth_client, "mesa@example.com")

    response = auth_client.get(file_url(mine.id))

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_proof"
    assert audit_entries(db_session, AuditAction.SENSITIVE_READ) == []


def test_the_file_of_a_decided_proof_is_gone(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)
    auth_client.post(reject_url(proof.id), json={"reason_code": "unreadable"})

    response = auth_client.get(file_url(proof.id))

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "already_decided"


def test_a_missing_file_is_a_clear_404(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    (proof_dir / proof.file_name).unlink()
    reviewer(auth_client, db_session)

    response = auth_client.get(file_url(proof.id))

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "file_gone"
    assert audit_entries(db_session, AuditAction.SENSITIVE_READ) == []


def test_an_unknown_proof_is_a_404(auth_client, db_session, proof_dir):
    reviewer(auth_client, db_session)

    assert auth_client.get(file_url(9999)).status_code == status.HTTP_404_NOT_FOUND
    assert (
        auth_client.post(approve_url(9999), json={}).status_code
        == status.HTTP_404_NOT_FOUND
    )


# --- approving ------------------------------------------------------------------------


def test_approving_verifies_the_student_and_records_it(
    auth_client, db_session, proof_dir
):
    proof = make_proof(db_session, proof_dir)
    staff = reviewer(auth_client, db_session)

    response = auth_client.post(approve_url(proof.id), json={})

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["status"] == "verified"
    decided = fresh(db_session, StudentProof, proof.id)
    assert decided.status == ProofStatus.VERIFIED
    assert decided.decided_by == f"user:{staff.id}"
    assert decided.file_name is None
    assert not (proof_dir / f"{proof.user_id:032x}").exists()
    student = fresh(db_session, User, proof.user_id)
    assert student.student_verification_status is StudentVerificationStatus.VERIFIED
    (entry,) = audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE)
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "student_proof"
    assert entry.target_id == str(proof.id)
    assert entry.detail == {"institution": None}
    kinds = list(
        db_session.scalars(
            select(StudentProofEvent.kind).where(StudentProofEvent.proof_id == proof.id)
        )
    )
    assert ProofEventKind.APPROVED in kinds


def test_approving_needs_the_password_again(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)
    unconfirm(db_session)

    response = auth_client.post(approve_url(proof.id), json={})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED
    assert audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE) == []


def test_a_new_tax_number_needs_the_institution(auth_client, db_session, proof_dir):
    proof = make_proof(
        db_session,
        proof_dir,
        report={"signer_nipc": NIPC, "new_nipc": True, "reasons": ["new_nipc"]},
    )
    reviewer(auth_client, db_session)

    missing = auth_client.post(approve_url(proof.id), json={})
    unknown = auth_client.post(approve_url(proof.id), json={"institution": "NOPE"})

    assert missing.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert missing.json()["detail"]["code"] == "institution_required"
    assert unknown.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert unknown.json()["detail"]["code"] == "institution_unknown"
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED


def test_approving_a_new_tax_number_remembers_the_institution(
    auth_client, db_session, proof_dir
):
    proof = make_proof(
        db_session,
        proof_dir,
        report={"signer_nipc": NIPC, "new_nipc": True, "reasons": ["new_nipc"]},
    )
    reviewer(auth_client, db_session)

    response = auth_client.post(approve_url(proof.id), json={"institution": "UALG"})

    assert response.status_code == status.HTTP_200_OK
    known = fresh(db_session, InstitutionNipc, NIPC)
    assert known.institution == "UALG"
    (entry,) = audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE)
    assert entry.detail == {"institution": "UALG"}


def test_a_tax_number_of_another_institution_is_a_conflict(
    auth_client, db_session, proof_dir
):
    db_session.add(InstitutionNipc(nipc=NIPC, institution="ISCTE", registered_by="t"))
    proof = make_proof(
        db_session,
        proof_dir,
        report={"signer_nipc": NIPC, "new_nipc": True, "reasons": ["new_nipc"]},
    )
    reviewer(auth_client, db_session)

    response = auth_client.post(approve_url(proof.id), json={"institution": "UALG"})

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "nipc_conflict"
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED
    assert audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE) == []


def test_an_institution_that_is_not_needed_is_ignored(
    auth_client, db_session, proof_dir
):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    response = auth_client.post(approve_url(proof.id), json={"institution": "UALG"})

    assert response.status_code == status.HTTP_200_OK
    assert fresh(db_session, InstitutionNipc, NIPC) is None
    (entry,) = audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE)
    assert entry.detail == {"institution": None}


def test_a_file_that_verified_another_account_cannot_be_approved(
    auth_client, db_session, proof_dir
):
    proof = make_proof(db_session, proof_dir)
    other = make_proof(db_session, proof_dir, email="outra@gmail.com")
    other.status = ProofStatus.VERIFIED
    other.file_hash = proof.file_hash
    db_session.commit()
    reviewer(auth_client, db_session)

    response = auth_client.post(approve_url(proof.id), json={})

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "file_reused"
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED
    assert audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE) == []


def test_a_second_decision_is_a_conflict(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)
    auth_client.post(approve_url(proof.id), json={})

    again = auth_client.post(approve_url(proof.id), json={})
    reject = auth_client.post(reject_url(proof.id), json={"reason_code": "other"})

    assert again.status_code == status.HTTP_409_CONFLICT
    assert reject.status_code == status.HTTP_409_CONFLICT
    assert len(audit_entries(db_session, AuditAction.STUDENT_PROOF_APPROVE)) == 1
    assert audit_entries(db_session, AuditAction.STUDENT_PROOF_REJECT) == []


def test_somebody_else_deciding_first_is_a_conflict(
    auth_client, db_session, proof_dir, monkeypatch
):
    """The other reviewer gets in between the check and the decision."""
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    def lost(*args, **kwargs):
        raise student_proofs.service.ProofAlreadyDecidedError

    monkeypatch.setattr(student_proofs.service, "approve_proof", lost)
    monkeypatch.setattr(student_proofs.service, "reject_proof", lost)

    approve = auth_client.post(approve_url(proof.id), json={})
    body = {"reason_code": "other", "note": "Documento cortado"}
    reject = auth_client.post(reject_url(proof.id), json=body)

    assert approve.status_code == reject.status_code == status.HTTP_409_CONFLICT


def test_a_reviewer_cannot_approve_their_own_proof(auth_client, db_session, proof_dir):
    staff = make_staff(db_session, "mesa@example.com", Department.TECH)
    mine = make_proof(db_session, proof_dir, user=staff)
    login(auth_client, "mesa@example.com")
    confirm_password(auth_client)

    approve = auth_client.post(approve_url(mine.id), json={})
    reject = auth_client.post(reject_url(mine.id), json={"reason_code": "other"})

    assert approve.status_code == reject.status_code == status.HTTP_403_FORBIDDEN
    assert approve.json()["detail"]["code"] == "own_proof"
    assert fresh(db_session, StudentProof, mine.id).status == ProofStatus.SUBMITTED


def test_nothing_is_decided_if_the_entry_cannot_be_written(
    auth_client, db_session, proof_dir, monkeypatch
):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    def broken(*args, **kwargs):
        raise RuntimeError("the log is down")

    monkeypatch.setattr(student_proofs, "record", broken)

    response = auth_client.post(approve_url(proof.id), json={})

    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    db_session.rollback()
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED
    student = fresh(db_session, User, proof.user_id)
    assert student.student_verification_status is StudentVerificationStatus.SUBMITTED
    assert (proof_dir / f"{proof.user_id:032x}").exists()


# --- rejecting ------------------------------------------------------------------------


def test_rejecting_keeps_the_reason_in_the_log_and_sends_nothing(
    auth_client, db_session, proof_dir
):
    proof = make_proof(db_session, proof_dir)
    staff = reviewer(auth_client, db_session)
    unconfirm(db_session)  # turning a proof down does not ask for the password again
    emails_before = db_session.scalar(select(func.count()).select_from(EmailOutbox))

    response = auth_client.post(
        reject_url(proof.id), json={"reason_code": "name_differs"}
    )

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["status"] == "rejected"
    decided = fresh(db_session, StudentProof, proof.id)
    assert decided.status == ProofStatus.REJECTED
    assert decided.decided_by == f"user:{staff.id}"
    assert not (proof_dir / f"{proof.user_id:032x}").exists()
    student = fresh(db_session, User, proof.user_id)
    assert student.student_verification_status is StudentVerificationStatus.REJECTED
    (entry,) = audit_entries(db_session, AuditAction.STUDENT_PROOF_REJECT)
    assert entry.actor_user_id == staff.id
    assert entry.detail == {"reason_code": "name_differs"}
    assert (
        db_session.scalar(select(func.count()).select_from(EmailOutbox))
        == emails_before
    )


@pytest.mark.parametrize("body", [{}, {"reason_code": "because"}, {"reason_code": ""}])
def test_the_reason_must_be_one_of_the_list(auth_client, db_session, proof_dir, body):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    response = auth_client.post(reject_url(proof.id), json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED


def test_a_free_text_field_is_not_accepted(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    response = auth_client.post(
        reject_url(proof.id), json={"reason_code": "other", "message": "Ana Silva"}
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_the_log_holds_no_personal_data(auth_client, db_session, proof_dir):
    first = make_proof(db_session, proof_dir, email="a@gmail.com", name="Ana Silva")
    second = make_proof(db_session, proof_dir, email="b@gmail.com", name="Bruno Reis")
    reviewer(auth_client, db_session)

    auth_client.get(file_url(first.id))
    auth_client.post(approve_url(first.id), json={})
    auth_client.post(
        reject_url(second.id),
        json={"reason_code": "other", "note": "Documento cortado"},
    )

    db_session.expire_all()
    text = " ".join(
        str(entry.detail) + str(entry.target_id) + entry.actor_label
        for entry in db_session.scalars(select(AdminAuditLog))
    )
    for private in ("Ana", "Silva", "Bruno", "Reis", "gmail", NIPC):
        assert private not in text


# --- limits ---------------------------------------------------------------------------


def test_the_queue_is_limited_per_account(auth_client, db_session, proof_dir):
    reviewer(auth_client, db_session)
    limit = settings.RATE_LIMIT_ADMIN_STUDENT_PROOFS_PER_MINUTE

    codes = [auth_client.get(QUEUE_URL).status_code for _ in range(limit + 1)]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS


def test_writes_need_the_admin_headers(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)
    auth_client.headers.pop("X-Admin-Request")

    response = auth_client.post(reject_url(proof.id), json={"reason_code": "other"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED


def test_other_needs_the_reason_written(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)

    response = auth_client.post(reject_url(proof.id), json={"reason_code": "other"})

    assert response.json()["detail"]["code"] == "note_required"
    assert fresh(db_session, StudentProof, proof.id).status == ProofStatus.SUBMITTED
    assert audit_entries(db_session, AuditAction.STUDENT_PROOF_REJECT) == []


def test_the_written_reason_goes_to_the_log(auth_client, db_session, proof_dir):
    proof = make_proof(db_session, proof_dir)
    reviewer(auth_client, db_session)
    body = {"reason_code": "other", "note": "Documento cortado"}

    assert auth_client.post(reject_url(proof.id), json=body).status_code == 200

    (entry,) = audit_entries(db_session, AuditAction.STUDENT_PROOF_REJECT)
    assert entry.detail == {"reason_code": "other", "note": "Documento cortado"}
