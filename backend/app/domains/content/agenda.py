"""The programme of the event, kept from the panel. Every change writes its audit entry
in the same transaction; the caller commits.

An activity belongs to a day (a tab of the page) and has its times on the clock. Before
06:00 it is the night of that day, on the next date (the club of Friday starts at 00:00
of Saturday). Activities may overlap: some are alternatives to each other. The page
shows them by the time they start.

The entry of the log says the title and the time, never who speaks."""

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from fastapi import status
from sqlalchemy import ColumnElement
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.core.text import plain
from app.db.locks import lock_until_commit
from app.domains.admin.audit import AuditAction, AuditDetailError, check_detail, record
from app.domains.content import images
from app.domains.content.errors import ContentError
from app.domains.content.items import (
    change_image,
    clean_line,
    find,
    image_url,
    next_position,
    optional_line,
    rows_of,
    rows_with_images,
    save,
)
from app.domains.content.models import ContentItem
from app.domains.content.schemas import (
    DETAIL_MAX_LENGTH,
    KIND_MAX_LENGTH,
    TITLE_MAX_LENGTH,
    AgendaPublic,
    AgendaRead,
)
from app.domains.users.models import User

KIND = "agenda"
MAX_SESSIONS = 200
# The same days as the tabs of the page (``AGENDA_DAYS`` in the frontend).
DAY_DATES = {
    "quinta": date(2027, 4, 1),
    "sexta": date(2027, 4, 2),
    "sabado": date(2027, 4, 3),
    "domingo": date(2027, 4, 4),
}
NIGHT_ENDS = time(6, 0)
_CLOCK = re.compile(r"(?:[01]?\d|2[0-3]):[0-5]\d")
_KEY_MAX_LENGTH = 60


@dataclass(frozen=True)
class AgendaEntry:
    """An activity as sent by the panel, before checking."""

    day: str
    start: str
    end: str | None
    title: str
    kind: str
    category: str
    location: str | None = None
    speaker: str | None = None
    company: str | None = None
    announce: str | None = None
    icon: str | None = None
    paid: bool = False
    hidden: bool = False


def _refuse(code: str, message: str) -> ContentError:
    return ContentError(code, message, status.HTTP_422_UNPROCESSABLE_CONTENT)


def _clock(value: str) -> time:
    text = value.strip()
    if not _CLOCK.fullmatch(text):
        raise _refuse("agenda_time_invalid", "Escreve a hora como 14:30.")
    hour, minute = text.split(":")
    return time(int(hour), int(minute))


def _moments(day: str, start: time, end: time | None) -> tuple[datetime, ...]:
    """When it starts and, if known, when it ends."""
    begins = datetime.combine(DAY_DATES[day], start)
    if start < NIGHT_ENDS:
        begins += timedelta(days=1)
    if end is None:
        return (begins,)
    ends = datetime.combine(begins.date(), end)
    # Only what starts before midnight goes past it: after it, the night is already on
    # the next date and its end is later that morning.
    if end < start and start >= NIGHT_ENDS:
        ends += timedelta(days=1)
    return (begins, ends)


def entry_value(entry: AgendaEntry) -> dict:
    """What is kept of ``entry``, without its image, or the reason to refuse it."""
    start = _clock(entry.start)
    end = None if not (entry.end or "").strip() else _clock(entry.end)
    moments = _moments(entry.day, start, end)
    if moments[0].date() > DAY_DATES["domingo"]:
        raise _refuse(
            "agenda_day_invalid",
            "Antes das 06:00 conta como a noite do dia: para a noite de sábado "
            "escolhe sábado.",
        )
    if len(moments) == 2:
        begins, ends = moments
        if ends <= begins or (
            ends.date() != begins.date() and ends.time() > NIGHT_ENDS
        ):
            raise _refuse(
                "agenda_end_invalid",
                "O fim tem de ser depois do início; só uma noite passa da "
                "meia-noite, até às 06:00.",
            )

    def detail(value: str | None, code: str, name: str) -> str | None:
        return optional_line(
            value,
            max_length=DETAIL_MAX_LENGTH,
            code=code,
            message=f"{name} até {DETAIL_MAX_LENGTH} caracteres.",
        )

    speaker = detail(entry.speaker, "agenda_speaker_invalid", "O orador tem")
    company = detail(entry.company, "agenda_speaker_invalid", "A organização tem")
    announce = detail(entry.announce, "agenda_announce_invalid", "O texto tem")
    # Only the cards of talks and workshops say who speaks: the site gets no more
    # than it shows.
    if entry.category == "encontro":
        speaker = announce = None
    return {
        "day": entry.day,
        "start": f"{start:%H:%M}",
        "end": None if end is None else f"{end:%H:%M}",
        "title": clean_line(
            entry.title,
            max_length=TITLE_MAX_LENGTH,
            code="agenda_title_invalid",
            message=f"Escreve o título, até {TITLE_MAX_LENGTH} caracteres.",
        ),
        "kind": clean_line(
            entry.kind,
            max_length=KIND_MAX_LENGTH,
            code="agenda_kind_invalid",
            message=f"Escreve o tipo, até {KIND_MAX_LENGTH} caracteres.",
        ),
        "category": entry.category,
        "location": detail(entry.location, "agenda_location_invalid", "O local tem"),
        "speaker": speaker,
        # Of the speaker: nothing to say without one.
        "company": company if speaker else None,
        "announce": announce,
        # A moment has no speaker card, so no silhouette to choose.
        "icon": None
        if entry.category == "encontro" and entry.icon == "portrait"
        else entry.icon,
        "paid": entry.paid,
        "hidden": entry.hidden,
    }


def _starts(value: dict) -> datetime:
    return _moments(value["day"], time.fromisoformat(value["start"]), None)[0]


def _read(
    db: Session, version: InstrumentedAttribute, *where: ColumnElement[bool]
) -> list[tuple[ContentItem, dict, str | None]]:
    """``(row, value, image address)`` as ``version`` has them, by the time they start
    and, at the same time, in the order they were added."""
    found = [
        (row, getattr(row, version.key), None if sha is None else image_url(sha))
        for row, sha in rows_with_images(db, KIND, version, *where)
    ]
    return sorted(found, key=lambda f: (_starts(f[1]), f[0].position, f[0].id))


def _shown(value: dict) -> dict:
    """The fields that go out as they are kept."""
    fields = ("day", "title", "kind", "category", "location", "speaker", "company")
    shown = {name: value[name] for name in (*fields, "announce", "paid")}
    # Not in a row added while the migration that brought it was being deployed.
    return {**shown, "icon": value.get("icon")}


def _as_read(row: ContentItem, value: dict, url: str | None) -> AgendaRead:
    return AgendaRead(
        **_shown(value),
        id=row.id,
        start=value["start"],
        end=value["end"],
        hidden=value["hidden"],
        image_url=url,
        updated_at=row.updated_at,
    )


def list_agenda(db: Session) -> list[AgendaRead]:
    """What the panel shows."""
    return [_as_read(*found) for found in _read(db, ContentItem.draft)]


def live_agenda(db: Session) -> list[AgendaPublic]:
    """What the site shows: not the hidden ones, with whole dates."""
    sessions = []
    for row, value, url in _read(db, ContentItem.live):
        if value["hidden"]:
            continue
        end = None if value["end"] is None else time.fromisoformat(value["end"])
        moments = _moments(value["day"], time.fromisoformat(value["start"]), end)
        times = [f"{moment:%Y-%m-%dT%H:%M}" for moment in moments]
        shown = _shown(value)
        # The card says it only while there is nobody to name.
        if shown["speaker"]:
            shown["announce"] = None
        sessions.append(
            AgendaPublic(
                **shown,
                id=row.key,
                start=times[0],
                end=times[1] if end is not None else None,
                image_url=url,
            )
        )
    return sessions


def _not_found() -> ContentError:
    return ContentError(
        "agenda_session_not_found",
        "Essa atividade não está na agenda.",
        status.HTTP_404_NOT_FOUND,
    )


def read_one(db: Session, session_id: int) -> AgendaRead:
    found = _read(db, ContentItem.draft, ContentItem.id == session_id)
    if not found:
        raise _not_found()
    return _as_read(*found[0])


def _new_key(rows: list[ContentItem], value: dict) -> str:
    """The address of the card (``#sex-1000-palestra``), never changed afterwards."""
    words = re.findall(r"[a-z0-9]+", plain(value["title"]))
    base = "-".join([value["day"][:3], value["start"].replace(":", ""), *words])
    base = base[:_KEY_MAX_LENGTH].rstrip("-")
    taken = {row.key for row in rows}
    key, number = base, 2
    while key in taken:
        key, number = f"{base}-{number}", number + 1
    return key


def _logged(value: dict) -> dict:
    """The day, the time and, unless it looks like personal data (which the log
    refuses), the title."""
    detail = {"day": value["day"], "start": value["start"]}
    try:
        return check_detail({**detail, "title": value["title"]})
    except AuditDetailError:
        return detail


def add_session(
    db: Session, *, actor: User, entry: AgendaEntry, image: images.WebP | None
) -> ContentItem:
    value = entry_value(entry)
    lock_until_commit(db, "content")
    rows = rows_of(db, KIND)
    if len(rows) >= MAX_SESSIONS:
        raise ContentError(
            "agenda_full", "A agenda está cheia.", status.HTTP_409_CONFLICT
        )
    value["image"] = None if image is None else images.store(db, image, actor.id)
    row = ContentItem(
        kind=KIND, key=_new_key(rows, value), position=next_position(rows)
    )
    save(row, value, actor)
    db.add(row)
    db.flush()
    record(
        db,
        AuditAction.CONTENT_AGENDA_ADD,
        actor=actor,
        target_type="agenda",
        target_id=row.id,
        detail=_logged(value),
    )
    return row


def update_session(
    db: Session,
    *,
    actor: User,
    session_id: int,
    entry: AgendaEntry,
    image: images.WebP | None,
    remove_image: bool,
) -> ContentItem:
    """The activity as the panel has it now; the image only changes if a new one is
    sent or it is taken away. Nothing different changes nothing and leaves no entry."""
    new = entry_value(entry)
    lock_until_commit(db, "content")
    row = find(rows_of(db, KIND), session_id, _not_found)
    value = dict(row.draft)
    changed = [name for name, sent in new.items() if value.get(name) != sent]
    value.update(new)
    if change_image(db, value, image, remove=remove_image, actor_id=actor.id):
        changed.append("image")
    if not changed:
        return row
    save(row, value, actor)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_AGENDA_UPDATE,
        actor=actor,
        target_type="agenda",
        target_id=session_id,
        detail={**_logged(value), "changed": changed},
    )
    return row


def remove_session(db: Session, *, actor: User, session_id: int) -> None:
    lock_until_commit(db, "content")
    row = find(rows_of(db, KIND), session_id, _not_found)
    value = row.draft
    db.delete(row)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_AGENDA_REMOVE,
        actor=actor,
        target_type="agenda",
        target_id=session_id,
        detail=_logged(value),
    )
