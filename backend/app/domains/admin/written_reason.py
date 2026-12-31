"""The reason written by hand that goes with «Outro motivo»."""

import json

from fastapi import HTTPException, status

from app.domains.admin.audit import AuditDetailError, check_detail

# As the audit log stores it, where a letter outside ASCII takes several characters.
# 200 accented letters fit; a long run of emoji would not, and the entry would fail.
MAX_STORED_CHARS = 1500


def written_note(reason: str, note: str | None) -> dict[str, str]:
    """What the written reason adds to the audit detail: ``{"note": text}`` or ``{}``.

    With ``other`` the text is required, and only ``other`` takes it. It stays in the
    audit log, which is never deleted, so it cannot hold an email, a phone or a tax
    number. Names are not detected: the screen asks not to write them.
    """
    # One line with single spaces: a number broken in two cannot slip past the check.
    note = " ".join((note or "").split())
    if reason != "other":
        if note:
            raise _error("note_unexpected", "Só «Outro motivo» leva texto.")
        return {}
    if not note:
        raise _error("note_required", "Escreve o motivo.")
    if len(json.dumps(note)) > MAX_STORED_CHARS:
        raise _error("note_too_long", "O motivo é demasiado longo.")
    try:
        return check_detail({"note": note})
    except AuditDetailError:
        raise _error(
            "note_invalid",
            "O motivo não pode ter dados pessoais (emails, telemóveis ou NIF).",
        ) from None


def _error(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": code, "message": message},
    )
