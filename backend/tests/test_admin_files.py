"""The public files sent from the panel: ``/api/admin/files`` (President and Tech) and
the address that serves them (``/api/files/<name>.pdf``, behind the site's nginx)."""

import hashlib
import importlib.util
import io
import re
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import status
from sqlalchemy import select

from app.core.config import settings
from app.domains.admin.files import RESERVED_FOLDERS
from app.domains.admin.models import AdminAuditLog, PublicFile
from app.domains.admin.permissions import PERMISSIONS, Department, Permission
from tests.admin_helpers import confirm_password, login, make_staff, unconfirm

URL = "/api/admin/files"
PDF = b"%PDF-1.7\n%brochura\n" + b"x" * 200 + b"\n%%EOF\n"
PDF2 = b"%PDF-1.4\n%nova versao\n" + b"y" * 300 + b"\n%%EOF\n"


def staff_in(client, db_session, department=Department.TECH):
    user = make_staff(db_session, "tech@example.com", department, name="Rita Tech")
    login(client, "tech@example.com")
    confirm_password(client)
    return user


def send(client, name="brochura", data=PDF, filename="Brochura final.pdf"):
    return client.post(
        URL,
        data={"name": name},
        files={"file": (filename, io.BytesIO(data), "application/pdf")},
    )


def replace(client, name="brochura", data=PDF2):
    return client.put(
        f"{URL}/{name}",
        files={"file": ("x.pdf", io.BytesIO(data), "application/pdf")},
    )


def edit(client, name="brochura", new_name=None, data=None):
    form = {} if new_name is None else {"new_name": new_name}
    files = (
        None
        if data is None
        else {"file": ("x.pdf", io.BytesIO(data), "application/pdf")}
    )
    return client.put(f"{URL}/{name}", data=form, files=files)


def entries(db_session, action=None):
    db_session.expire_all()
    query = select(AdminAuditLog).where(AdminAuditLog.action.like("files.%"))
    if action:
        query = select(AdminAuditLog).where(AdminAuditLog.action == action)
    return list(db_session.scalars(query.order_by(AdminAuditLog.id)))


def stored(db_session, name="brochura"):
    db_session.expire_all()
    return db_session.scalar(select(PublicFile).where(PublicFile.name == name))


# --- who may ---------------------------------------------------------------------


@pytest.mark.parametrize("department", list(Department))
def test_only_president_and_tech_may(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)
    allowed = Permission.CONTENT_FILES in PERMISSIONS[department]

    listed = auth_client.get(URL)
    sent = send(auth_client)

    assert (listed.status_code == status.HTTP_200_OK) == allowed
    assert (sent.status_code == status.HTTP_201_CREATED) == allowed
    if not allowed:
        assert listed.status_code == sent.status_code == status.HTTP_403_FORBIDDEN
        assert stored(db_session) is None
        assert entries(db_session) == []


def test_the_departments_that_may_are_exactly_president_and_tech():
    assert {d for d in Department if Permission.CONTENT_FILES in PERMISSIONS[d]} == {
        Department.PRESIDENTE,
        Department.TECH,
    }


def test_a_stranger_gets_nothing(auth_client):
    assert auth_client.get(URL).status_code in (401, 403)
    assert send(auth_client).status_code in (401, 403)


# --- sending ---------------------------------------------------------------------


def test_sending_a_pdf_keeps_it_under_the_name_given(auth_client, db_session):
    user = staff_in(auth_client, db_session)

    response = send(auth_client, name="brochura")

    assert response.status_code == status.HTTP_201_CREATED
    body = response.json()
    assert body["unchanged"] is False
    assert body["file"]["name"] == "brochura"
    assert body["file"]["url_path"] == "/brochura.pdf"
    assert body["file"]["size_bytes"] == len(PDF)
    assert body["file"]["by_name"] == "Rita Tech"
    row = stored(db_session)
    assert row.data == PDF
    assert row.sha256 == hashlib.sha256(PDF).hexdigest()
    assert row.uploaded_by_id == user.id


def test_the_name_on_the_site_is_the_one_typed_not_the_name_of_the_file(
    auth_client, db_session
):
    staff_in(auth_client, db_session)

    send(auth_client, name="guia-parceiros", filename="Relatório (1).pdf")

    assert stored(db_session, "guia-parceiros") is not None
    assert auth_client.get("/api/files/guia-parceiros.pdf").content == PDF


def test_the_log_has_the_name_and_the_size_and_never_the_content(
    auth_client, db_session
):
    staff_in(auth_client, db_session)

    send(auth_client)

    (entry,) = entries(db_session)
    assert entry.action == "files.upload"
    assert entry.target_type == "public_file"
    assert entry.target_id == "brochura"
    assert entry.detail == {"name": "brochura", "size_bytes": len(PDF)}


@pytest.mark.parametrize(
    "name",
    [
        "",
        "Brochura",
        "bro chura",
        "brochura.pdf",
        "-brochura",
        "brochura-",
        "a/b/c",
        "/a",
        "a/",
        "a//b",
        "a/-b",
        "..",
        "../x",
        "a/..",
        "x" * 30 + "/" + "y" * 40,
        "brochura\n",
        "é",
        "x" * 61,
    ],
)
def test_a_name_that_cannot_be_an_address_is_refused(auth_client, db_session, name):
    staff_in(auth_client, db_session)

    response = send(auth_client, name=name)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert db_session.scalar(select(PublicFile.id)) is None
    assert entries(db_session) == []


@pytest.mark.parametrize("name", ["a", "brochura", "guia-2027", "9", "a-b-c"])
def test_the_names_that_are_fine(auth_client, db_session, name):
    staff_in(auth_client, db_session)

    assert send(auth_client, name=name).status_code == status.HTTP_201_CREATED


def test_only_a_real_pdf_is_accepted_even_with_a_pdf_name(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = send(auth_client, data=b"<html>not a pdf</html>", filename="a.pdf")

    assert response.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    assert response.json()["detail"]["code"] == "not_a_pdf"
    assert stored(db_session) is None
    assert entries(db_session) == []


def test_an_empty_file_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = send(auth_client, data=b"")

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "empty_file"


def test_a_file_over_the_limit_is_refused(auth_client, db_session, monkeypatch):
    staff_in(auth_client, db_session)
    monkeypatch.setattr(settings, "PUBLIC_FILE_MAX_BYTES", 1000)

    response = send(auth_client, data=PDF + b"z" * 1000)

    assert response.status_code == status.HTTP_413_CONTENT_TOO_LARGE
    assert response.json()["detail"]["code"] == "file_too_large"
    assert stored(db_session) is None
    assert entries(db_session) == []


def test_a_file_exactly_at_the_limit_is_accepted(auth_client, db_session, monkeypatch):
    staff_in(auth_client, db_session)
    monkeypatch.setattr(settings, "PUBLIC_FILE_MAX_BYTES", len(PDF))

    assert send(auth_client).status_code == status.HTTP_201_CREATED


def test_sending_a_name_that_exists_does_not_overwrite_it(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = send(auth_client, data=PDF2)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "name_taken"
    assert stored(db_session).data == PDF
    assert len(entries(db_session)) == 1


def test_it_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    unconfirm(db_session)

    response = send(auth_client)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert stored(db_session) is None


def test_there_is_a_limit_per_minute(auth_client, db_session, monkeypatch):
    staff_in(auth_client, db_session)
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_FILES_PER_MINUTE", 2)

    codes = [send(auth_client, name=f"f{n}").status_code for n in range(3)]

    assert codes == [201, 201, 429]


def test_the_request_size_limit_lets_a_big_pdf_through_only_on_this_route(
    auth_client, db_session, monkeypatch
):
    staff_in(auth_client, db_session)
    big = PDF + b"q" * (2 * 1024 * 1024)  # over the 1 MB of any other route

    assert send(auth_client, data=big).status_code == status.HTTP_201_CREATED
    other = auth_client.post(
        "/api/admin/reauth",
        content=b"x" * (2 * 1024 * 1024),
        headers={"Content-Type": "application/json"},
    )
    assert other.status_code == status.HTTP_413_CONTENT_TOO_LARGE


# --- replacing -------------------------------------------------------------------


def test_replacing_keeps_the_address_and_changes_the_content(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = replace(auth_client)

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["unchanged"] is False
    assert response.json()["file"]["url_path"] == "/brochura.pdf"
    assert stored(db_session).data == PDF2
    assert auth_client.get("/api/files/brochura.pdf").content == PDF2
    entry = entries(db_session, "files.replace")[0]
    assert entry.detail == {
        "name": "brochura",
        "size_bytes": len(PDF2),
        "previous_size_bytes": len(PDF),
    }


def test_sending_the_same_bytes_again_does_nothing_and_leaves_no_entry(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = replace(auth_client, data=PDF)

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["unchanged"] is True
    assert entries(db_session, "files.replace") == []


def test_replacing_something_that_does_not_exist_is_404(auth_client, db_session):
    staff_in(auth_client, db_session)

    for name in ("nada", "Brochura", "a..b"):
        assert replace(auth_client, name).status_code in (404, 422)
    assert replace(auth_client, "nada").json()["detail"]["code"] == "not_found"


def test_replacing_checks_the_content_too(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = replace(auth_client, data=b"MZ not a pdf")

    assert response.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    assert stored(db_session).data == PDF


def test_replacing_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)
    unconfirm(db_session)

    response = replace(auth_client)

    assert response.json()["detail"]["code"] == "reauth_required"
    assert stored(db_session).data == PDF


# --- renaming --------------------------------------------------------------------


def test_renaming_moves_the_address_and_keeps_the_content(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name="brochura-2027")

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["unchanged"] is False
    assert response.json()["file"]["name"] == "brochura-2027"
    assert response.json()["file"]["url_path"] == "/brochura-2027.pdf"
    assert stored(db_session) is None
    assert stored(db_session, "brochura-2027").data == PDF
    assert auth_client.get("/api/files/brochura-2027.pdf").content == PDF
    assert auth_client.get("/api/files/brochura.pdf").status_code == 404
    assert entries(db_session, "files.replace") == []
    entry = entries(db_session, "files.rename")[0]
    assert entry.target_id == "brochura-2027"
    assert entry.detail == {"name": "brochura-2027", "previous_name": "brochura"}


def test_renaming_and_replacing_in_one_step_records_both(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name="guia", data=PDF2)

    assert response.status_code == status.HTTP_200_OK
    assert stored(db_session) is None
    assert stored(db_session, "guia").data == PDF2
    assert [e.action for e in entries(db_session)][1:] == [
        "files.rename",
        "files.replace",
    ]
    assert entries(db_session, "files.replace")[0].detail["name"] == "guia"


def test_the_same_name_and_no_file_does_nothing_and_leaves_no_entry(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name="brochura")

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["unchanged"] is True
    assert len(entries(db_session)) == 1


def test_renaming_to_a_name_in_use_is_409_and_changes_nothing(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)
    send(auth_client, name="parceiros", data=PDF2)

    response = edit(auth_client, new_name="parceiros", data=PDF2 + b"z")

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "name_taken"
    assert stored(db_session).data == PDF
    assert stored(db_session, "parceiros").data == PDF2
    assert len(entries(db_session)) == 2


@pytest.mark.parametrize("new_name", ["Brochura", "a b", "-x", "x-", "ação"])
def test_renaming_checks_the_new_name(auth_client, db_session, new_name):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name=new_name)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "invalid_name"
    assert stored(db_session).data == PDF


def test_an_empty_new_name_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name="")

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stored(db_session).data == PDF


def test_a_bad_file_stops_the_rename_too(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client, new_name="novo", data=b"MZ not a pdf")

    assert response.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    assert stored(db_session).data == PDF
    assert stored(db_session, "novo") is None


def test_changing_nothing_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = edit(auth_client)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "nothing_to_change"


def test_renaming_something_that_does_not_exist_is_404(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = edit(auth_client, "nada", new_name="novo")

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "not_found"


def test_renaming_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)
    unconfirm(db_session)

    response = edit(auth_client, new_name="novo")

    assert response.json()["detail"]["code"] == "reauth_required"
    assert stored(db_session).data == PDF


# --- deleting --------------------------------------------------------------------


def test_deleting_takes_it_away_and_the_address_stops_answering(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = auth_client.delete(f"{URL}/brochura")

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"name": "brochura"}
    assert stored(db_session) is None
    assert auth_client.get("/api/files/brochura.pdf").status_code == 404
    entry = entries(db_session, "files.delete")[0]
    assert entry.detail == {"name": "brochura", "size_bytes": len(PDF)}


def test_deleting_something_that_is_not_there_is_404_without_an_entry(
    auth_client, db_session
):
    staff_in(auth_client, db_session)

    response = auth_client.delete(f"{URL}/nada")

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert entries(db_session) == []


def test_deleting_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)
    unconfirm(db_session)

    response = auth_client.delete(f"{URL}/brochura")

    assert response.json()["detail"]["code"] == "reauth_required"
    assert stored(db_session) is not None


# --- listing ---------------------------------------------------------------------


def test_the_list_has_what_was_sent_by_name_and_never_the_bytes(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client, name="parceiros")
    send(auth_client, name="brochura")

    response = auth_client.get(URL)

    body = response.json()
    assert [item["name"] for item in body["items"]] == ["brochura", "parceiros"]
    assert body["max_bytes"] == settings.PUBLIC_FILE_MAX_BYTES
    assert "data" not in body["items"][0]
    assert b"%PDF" not in response.content


def test_the_list_says_nothing_when_the_account_that_sent_it_is_gone(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client)
    row = stored(db_session)
    row.uploaded_by_id = None
    db_session.commit()

    assert auth_client.get(URL).json()["items"][0]["by_name"] is None


# --- the public address -----------------------------------------------------------


def test_the_public_address_serves_the_pdf_to_anyone(auth_client, client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = client.get("/api/files/brochura.pdf")

    assert response.status_code == status.HTTP_200_OK
    assert response.content == PDF
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-cache"
    assert response.headers["etag"] == f'"{hashlib.sha256(PDF).hexdigest()}"'
    assert response.headers["content-disposition"] == 'inline; filename="brochura.pdf"'


def test_a_browser_that_has_it_gets_a_304_without_the_bytes(
    auth_client, client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client)
    etag = client.get("/api/files/brochura.pdf").headers["etag"]

    for header in (etag, f"W/{etag}", f'"outro", {etag}', "*"):
        response = client.get(
            "/api/files/brochura.pdf", headers={"If-None-Match": header}
        )
        assert response.status_code == status.HTTP_304_NOT_MODIFIED, header
        assert response.content == b""

    stale = client.get("/api/files/brochura.pdf", headers={"If-None-Match": '"antigo"'})
    assert stale.status_code == status.HTTP_200_OK


def test_a_replaced_file_has_a_new_etag(auth_client, client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)
    before = client.get("/api/files/brochura.pdf").headers["etag"]

    replace(auth_client)

    after = client.get("/api/files/brochura.pdf")
    assert after.headers["etag"] != before
    assert after.content == PDF2


def test_head_answers_the_size_without_the_body(auth_client, client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client)

    response = client.head("/api/files/brochura.pdf")

    assert response.status_code == status.HTTP_200_OK
    assert response.headers["content-length"] == str(len(PDF))
    assert response.content == b""


@pytest.mark.parametrize(
    "path",
    [
        "nada.pdf",
        "Brochura.pdf",
        "brochura",
        "brochura.PDF",
        "brochura.pdf.txt",
        "..%2Fx.pdf",
        "-x.pdf",
        "a_b.pdf",
    ],
)
def test_what_is_not_there_or_not_an_address_is_404(auth_client, path):
    response = auth_client.get(f"/api/files/{path}")

    assert response.status_code == status.HTTP_404_NOT_FOUND


def test_a_bad_name_says_why(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = send(auth_client, name="Bro chura")

    assert response.json()["detail"]["code"] == "invalid_name"


# --- folders -----------------------------------------------------------------------


def test_a_file_can_go_in_a_folder_and_is_served_there(auth_client, client, db_session):
    staff_in(auth_client, db_session)

    response = send(auth_client, name="documentos/guia")

    assert response.status_code == status.HTTP_201_CREATED
    file = response.json()["file"]
    assert file["name"] == "documentos/guia"
    assert file["folder"] == "documentos"
    assert file["url_path"] == "/documentos/guia.pdf"
    served = client.get("/api/files/documentos/guia.pdf")
    assert served.status_code == status.HTTP_200_OK
    assert served.content == PDF
    assert served.headers["content-disposition"] == 'inline; filename="guia.pdf"'
    assert client.get("/api/files/guia.pdf").status_code == status.HTTP_404_NOT_FOUND
    assert (
        client.get("/api/files/outra/guia.pdf").status_code == status.HTTP_404_NOT_FOUND
    )


def test_the_same_file_name_can_be_in_two_folders_but_not_twice_in_one(
    auth_client, db_session
):
    staff_in(auth_client, db_session)

    assert send(auth_client, name="a/guia").status_code == status.HTTP_201_CREATED
    assert send(auth_client, name="b/guia").status_code == status.HTTP_201_CREATED
    assert send(auth_client, name="guia").status_code == status.HTTP_201_CREATED
    again = send(auth_client, name="a/guia")

    assert again.status_code == status.HTTP_409_CONFLICT
    assert again.json()["detail"]["code"] == "name_taken"


@pytest.mark.parametrize("folder", RESERVED_FOLDERS)
def test_a_folder_name_the_site_already_uses_is_refused(
    auth_client, db_session, folder
):
    staff_in(auth_client, db_session)

    response = send(auth_client, name=f"{folder}/guia")

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "reserved_folder"
    assert db_session.scalar(select(PublicFile.id)) is None


def test_a_file_with_the_name_of_a_page_is_still_fine_at_the_root(
    auth_client, db_session
):
    """Only the folder is reserved: ``/agenda.pdf`` is not the page ``/agenda``."""
    staff_in(auth_client, db_session)

    assert send(auth_client, name="agenda").status_code == status.HTTP_201_CREATED


def test_moving_a_file_to_a_reserved_folder_is_refused_and_changes_nothing(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client, name="guia")

    response = edit(auth_client, name="guia", new_name="agenda/guia")

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "reserved_folder"
    assert stored(db_session, "guia") is not None


def test_a_file_moves_between_folders_by_renaming(auth_client, client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client, name="guia")

    moved = edit(auth_client, name="guia", new_name="documentos/guia")

    assert moved.status_code == status.HTTP_200_OK
    assert moved.json()["file"]["url_path"] == "/documentos/guia.pdf"
    assert stored(db_session, "guia") is None
    assert client.get("/api/files/guia.pdf").status_code == status.HTTP_404_NOT_FOUND
    assert client.get("/api/files/documentos/guia.pdf").content == PDF
    entry = entries(db_session, "files.rename")[-1]
    assert entry.detail == {"name": "documentos/guia", "previous_name": "guia"}
    assert entry.target_id == "documentos/guia"

    again = edit(auth_client, name="documentos/guia", data=PDF2)
    assert again.status_code == status.HTTP_200_OK
    assert client.get("/api/files/documentos/guia.pdf").content == PDF2


def test_a_file_in_a_folder_can_be_deleted(auth_client, client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client, name="documentos/guia")

    response = auth_client.delete(f"{URL}/documentos/guia")

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"name": "documentos/guia"}
    assert (
        client.get("/api/files/documentos/guia.pdf").status_code
        == status.HTTP_404_NOT_FOUND
    )
    assert entries(db_session, "files.delete")[-1].detail["name"] == "documentos/guia"


@pytest.mark.parametrize("folder", RESERVED_FOLDERS)
def test_the_public_address_never_answers_in_a_reserved_folder(
    client, db_session, folder
):
    """Even if a row got there some other way (an old import, the database by hand)."""
    db_session.add(
        PublicFile(
            name=f"{folder}/guia", size_bytes=len(PDF), sha256="0" * 64, data=PDF
        )
    )
    db_session.commit()

    assert (
        client.get(f"/api/files/{folder}/guia.pdf").status_code
        == status.HTTP_404_NOT_FOUND
    )


def test_the_list_groups_by_folder_with_the_root_first(auth_client, db_session):
    staff_in(auth_client, db_session)
    send(auth_client, name="zeta/b")
    send(auth_client, name="alfa/c")
    send(auth_client, name="alfa/a")
    send(auth_client, name="solto")

    names = [item["name"] for item in auth_client.get(URL).json()["items"]]

    assert names == ["solto", "alfa/a", "alfa/c", "zeta/b"]


def test_the_list_says_which_folders_are_taken(auth_client, db_session):
    staff_in(auth_client, db_session)

    assert auth_client.get(URL).json()["reserved_folders"] == list(RESERVED_FOLDERS)


# --- the files that used to come with the site ---------------------------------------

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "d6a1e4f9c837_import_site_pdfs.py"
)


def run_import(db_session) -> None:
    """Run the upgrade of the migration that imports the two PDFs."""
    spec = importlib.util.spec_from_file_location("import_site_pdfs", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with Operations.context(MigrationContext.configure(db_session.connection())):
        module.upgrade()
    db_session.commit()


def test_the_migration_imports_the_brochure_and_the_partners_guide(
    auth_client, db_session
):
    staff_in(auth_client, db_session)

    run_import(db_session)

    items = {item["name"]: item for item in auth_client.get(URL).json()["items"]}
    assert list(items) == ["brochura", "parceiros"]
    assert items["brochura"]["url_path"] == "/brochura.pdf"
    assert items["brochura"]["by_name"] is None
    for name, item in items.items():
        data = db_session.scalar(select(PublicFile.data).where(PublicFile.name == name))
        assert data.startswith(b"%PDF-")
        assert item["size_bytes"] == len(data)
        assert (
            db_session.scalar(select(PublicFile.sha256).where(PublicFile.name == name))
            == hashlib.sha256(data).hexdigest()
        )


def test_the_migration_does_not_touch_a_file_that_was_sent_before(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    send(auth_client, name="brochura")

    run_import(db_session)
    run_import(db_session)

    rows = db_session.scalars(select(PublicFile).order_by(PublicFile.name)).all()
    assert [row.name for row in rows] == ["brochura", "parceiros"]
    assert rows[0].size_bytes == len(PDF)


def test_the_imported_files_are_edited_and_deleted_like_the_others(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    run_import(db_session)

    assert replace(auth_client, "brochura").status_code == status.HTTP_200_OK
    assert (
        edit(auth_client, "parceiros", new_name="documentos/parceiros").status_code
        == status.HTTP_200_OK
    )
    assert auth_client.delete(f"{URL}/brochura").status_code == status.HTTP_200_OK
    names = [item["name"] for item in auth_client.get(URL).json()["items"]]
    assert names == ["documentos/parceiros"]


# --- the lists that must follow the rest of the site ---------------------------------

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
needs_frontend = pytest.mark.skipif(
    not FRONTEND.is_dir(),
    reason="the frontend folder is not here (backend-only checkout)",
)


@needs_frontend
def test_every_first_part_of_an_address_the_site_uses_is_a_reserved_folder():
    """A page, the API, the media or the built-in folders must never be hidden by a
    folder sent from the panel (and the other way round)."""
    used: set[str] = set()
    app = (FRONTEND / "src" / "App.tsx").read_text(encoding="utf-8")
    used |= {
        m for m in re.findall(r'path="/([a-z0-9-]+)', app)
    }  # /agenda, /conta/perfil, /admin/* ...
    nginx = (FRONTEND / "nginx.conf.template").read_text(encoding="utf-8")
    used |= set(re.findall(r"location (?:\^~|=) /([a-z0-9-]+)(?:/|\s)", nginx))
    used |= {path.name for path in (FRONTEND / "public").iterdir() if path.is_dir()}

    assert used, "found no routes: the check itself is broken"
    assert used <= set(RESERVED_FOLDERS), sorted(used - set(RESERVED_FOLDERS))
