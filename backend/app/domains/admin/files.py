"""Public files (the brochure, the partners guide...) sent from the panel.

President and Tech send a PDF and say the name it has on the site: ``brochura`` is
served at ``/brochura.pdf``. The name may carry one folder (``documentos/guia`` is
served at ``/documentos/guia.pdf``); a folder exists while it has files, and the
folders the site already uses for something else (``RESERVED_FOLDERS``) cannot be
taken. The bytes are kept in the database (``PublicFile``) and the site's nginx asks
the backend for them. The brochure and the partners guide are rows like any other (a
migration imports them), so they are edited and deleted the same way.

Everything that writes asks for the password again, has a limit per minute and goes
in the log in the same transaction (the name and the size, never the content). Only
PDFs for now: the content must start with ``%PDF-``, not just carry the extension.
"""

import hashlib
import re
from datetime import UTC, datetime

from fastapi import Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited, record
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.models import PublicFile
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    PublicFileDeleted,
    PublicFileList,
    PublicFileRead,
    PublicFileSaved,
)
from app.domains.users.models import User

router = AdminRouter(
    prefix="/admin/files",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# Lowercase letters, numbers and hyphens, not starting or ending with a hyphen: the
# name is the address (``/<name>.pdf``) and the nginx rule accepts the same shape.
SEGMENT = r"[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?"
# The whole name: the file, with at most one folder in front (``documentos/guia``). It
# is also the target of the log entry, which holds 64 characters, so the whole name
# (folder, slash and file) is at most that long.
NAME = re.compile(rf"^(?:(?P<folder>{SEGMENT})/)?(?P<base>{SEGMENT})$")
NAME_MAX_LENGTH = 64

# First parts of an address that the site already uses: its pages (the routes of the
# frontend), the API, the media and the built-in assets. A folder with one of these
# names would hide it or be hidden by it, so it cannot be created. A test compares this
# list with the routes of the frontend, the nginx and the folders built into the site.
RESERVED_FOLDERS = (
    "acessibilidade",
    "admin",
    "agenda",
    "api",
    "assets",
    "bilhetes",
    "call-for-papers",
    "conta",
    "equipa",
    "informacao-ajuda",
    "media",
    "parcerias",
    "perfil",
    "privacidade",
    "sobre",
    "termos",
)

PDF_START = b"%PDF-"
READ_CHUNK_BYTES = 64 * 1024


def http_error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def split_name(name: str) -> tuple[str | None, str]:
    """``a/b`` -> (``a``, ``b``); ``b`` -> (None, ``b``)."""
    found = NAME.fullmatch(name)
    if found is None:
        raise ValueError(name)
    return found["folder"], found["base"]


def check_name(name: str) -> str:
    found = NAME.fullmatch(name)
    if found is None or len(name) > NAME_MAX_LENGTH:
        raise http_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "invalid_name",
            "O nome só pode ter letras minúsculas, números e hífenes, e no máximo "
            f"uma pasta; com a pasta, até {NAME_MAX_LENGTH} caracteres.",
        )
    if found["folder"] in RESERVED_FOLDERS:
        raise http_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "reserved_folder",
            "Essa pasta já é usada pelo site. Escolhe outro nome para a pasta.",
        )
    return name


def read_pdf(upload: UploadFile) -> bytes:
    """The whole file, refused as soon as it is too big, empty or not a PDF."""
    limit = settings.PUBLIC_FILE_MAX_BYTES
    chunks: list[bytes] = []
    total = 0
    while chunk := upload.file.read(READ_CHUNK_BYTES):
        total += len(chunk)
        if total > limit:
            raise http_error(
                status.HTTP_413_CONTENT_TOO_LARGE,
                "file_too_large",
                f"O ficheiro passa o máximo de {limit // (1024 * 1024)} MB.",
            )
        chunks.append(chunk)
    data = b"".join(chunks)
    if not data:
        raise http_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "empty_file",
            "O ficheiro está vazio.",
        )
    if not data.startswith(PDF_START):
        raise http_error(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "not_a_pdf",
            "Só se aceitam ficheiros PDF.",
        )
    return data


def to_read(row: PublicFile, by_name: str | None) -> PublicFileRead:
    folder, _base = split_name(row.name)
    return PublicFileRead(
        name=row.name,
        folder=folder,
        url_path=f"/{row.name}.pdf",
        size_bytes=row.size_bytes,
        created_at=row.created_at,
        updated_at=row.updated_at,
        by_name=by_name,
    )


def _limit(db: Session, staff: StaffSession) -> None:
    enforce_rate_limit(
        db,
        (RateLimit("admin_files", settings.RATE_LIMIT_ADMIN_FILES_PER_MINUTE, 60),),
        str(staff.user.id),
    )


@router.get("", response_model=PublicFileList)
def list_files(
    staff: StaffSession = Depends(require(Permission.CONTENT_FILES)),
    db: Session = Depends(get_db),
) -> PublicFileList:
    """Every public file. The root first, then the folders in order."""
    _limit(db, staff)
    rows = db.execute(
        select(PublicFile, User.name)
        .outerjoin(User, User.id == PublicFile.uploaded_by_id)
        .order_by(PublicFile.name)
    ).all()
    items = [to_read(row, by_name) for row, by_name in rows]
    items.sort(key=lambda item: (item.folder is not None, item.folder or "", item.name))
    return PublicFileList(
        items=items,
        max_bytes=settings.PUBLIC_FILE_MAX_BYTES,
        reserved_folders=list(RESERVED_FOLDERS),
    )


@router.post(
    "",
    response_model=PublicFileSaved,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.FILE_UPLOAD),
)
def upload_file(
    name: str = Form(...),
    file: UploadFile = File(...),
    staff: StaffSession = Depends(require(Permission.CONTENT_FILES)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PublicFileSaved:
    """Send a new PDF under a name. A name already in use is ``409``: changing it is its
    own action (``PUT``), so nobody overwrites the brochure by typing it again."""
    _limit(db, staff)
    check_name(name)
    data = read_pdf(file)
    if _exists(db, name):
        raise _taken()
    row = PublicFile(
        name=name,
        size_bytes=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        data=data,
        uploaded_by_id=staff.user.id,
    )
    db.add(row)
    record(
        db,
        AuditAction.FILE_UPLOAD,
        actor=staff.user,
        target_type="public_file",
        target_id=name,
        detail={"name": name, "size_bytes": len(data)},
    )
    try:
        db.commit()
    except IntegrityError:  # two people sent the same name at once
        db.rollback()
        raise _taken() from None
    db.refresh(row)
    return PublicFileSaved(file=to_read(row, staff.user.name), unchanged=False)


@router.put(
    "/{name:path}",
    response_model=PublicFileSaved,
    openapi_extra=audited(AuditAction.FILE_REPLACE),
)
def edit_file(
    name: str,
    new_name: str | None = Form(None),
    file: UploadFile | None = File(None),
    staff: StaffSession = Depends(require(Permission.CONTENT_FILES)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PublicFileSaved:
    """Change a file: its content (a new PDF where the old one was), its name (the
    address changes with it) or both, in one step. Nothing to change (the same bytes
    and the same name) does nothing and leaves no entry. The old address stops
    answering."""
    _limit(db, staff)
    if new_name is None and file is None:
        raise http_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "nothing_to_change",
            "Escolhe um ficheiro novo ou muda o nome.",
        )
    if new_name is not None:
        check_name(new_name)
    data = read_pdf(file) if file is not None else None
    row = _locked(db, name)
    renaming = new_name is not None and new_name != row.name
    digest = hashlib.sha256(data).hexdigest() if data is not None else row.sha256
    if not renaming and digest == row.sha256:
        return PublicFileSaved(file=to_read(row, _by_name(db, row)), unchanged=True)
    if renaming and _exists(db, new_name):
        raise _taken()
    if renaming:
        previous_name = row.name
        row.name = new_name
        row.updated_at = datetime.now(UTC)
        record(
            db,
            AuditAction.FILE_RENAME,
            actor=staff.user,
            target_type="public_file",
            target_id=new_name,
            detail={"name": new_name, "previous_name": previous_name},
        )
    if data is not None and digest != row.sha256:
        previous_size = row.size_bytes
        row.data = data
        row.size_bytes = len(data)
        row.sha256 = digest
        row.uploaded_by_id = staff.user.id
        row.updated_at = datetime.now(UTC)
        record(
            db,
            AuditAction.FILE_REPLACE,
            actor=staff.user,
            target_type="public_file",
            target_id=row.name,
            detail={
                "name": row.name,
                "size_bytes": len(data),
                "previous_size_bytes": previous_size,
            },
        )
    try:
        db.commit()
    except IntegrityError:  # someone took that name in the meantime
        db.rollback()
        raise _taken() from None
    db.refresh(row)
    return PublicFileSaved(file=to_read(row, _by_name(db, row)), unchanged=False)


@router.delete(
    "/{name:path}",
    response_model=PublicFileDeleted,
    openapi_extra=audited(AuditAction.FILE_DELETE),
)
def delete_file(
    name: str,
    staff: StaffSession = Depends(require(Permission.CONTENT_FILES)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PublicFileDeleted:
    """Take the file away. If the site has one built in with that name, it is served
    again; otherwise the address answers 404."""
    _limit(db, staff)
    row = _locked(db, name)
    size = row.size_bytes
    db.delete(row)
    record(
        db,
        AuditAction.FILE_DELETE,
        actor=staff.user,
        target_type="public_file",
        target_id=name,
        detail={"name": name, "size_bytes": size},
    )
    db.commit()
    return PublicFileDeleted(name=name)


def _locked(db: Session, name: str) -> PublicFile:
    row = None
    if NAME.fullmatch(name) and len(name) <= NAME_MAX_LENGTH:
        row = db.scalar(
            select(PublicFile).where(PublicFile.name == name).with_for_update()
        )
    if row is None:
        raise http_error(
            status.HTTP_404_NOT_FOUND, "not_found", "Esse ficheiro não existe."
        )
    return row


def _by_name(db: Session, row: PublicFile) -> str | None:
    if row.uploaded_by_id is None:
        return None
    return db.scalar(select(User.name).where(User.id == row.uploaded_by_id))


def _exists(db: Session, name: str) -> bool:
    return db.scalar(select(PublicFile.id).where(PublicFile.name == name)) is not None


def _taken() -> HTTPException:
    return http_error(
        status.HTTP_409_CONFLICT,
        "name_taken",
        "Já existe um ficheiro com esse nome. "
        "Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.",
    )
