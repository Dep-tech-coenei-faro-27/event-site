"""The admin panel's frontend keeps its own copy of the permission and department
lists (``frontend/src/admin/permissions.ts`` and ``departments.ts``). It only uses
them to decide what to show, but a list that drifts away would hide a screen or show
a button that always fails. These tests compare the copies with the enums."""

import re
from pathlib import Path

import pytest

from app.domains.admin.notifications import LINE_NAMES
from app.domains.admin.permissions import (
    EDITABLE,
    FIXED,
    FULL_ACCESS,
    Department,
    Permission,
)

ADMIN_SRC = Path(__file__).resolve().parents[2] / "frontend" / "src" / "admin"

pytestmark = pytest.mark.skipif(
    not ADMIN_SRC.is_dir(),
    reason="the frontend folder is not here (backend-only checkout)",
)


def _list(file: str, name: str) -> list[str]:
    source = (ADMIN_SRC / file).read_text(encoding="utf-8")
    match = re.search(rf"export const {name} = \[(.*?)\] as const;", source, re.DOTALL)
    assert match, f"{file} must declare `export const {name} = [...] as const;`"
    return re.findall(r"'([^']+)'", match.group(1))


def test_permissions_in_the_frontend_are_the_backend_permissions():
    in_frontend = _list("permissions.ts", "PERMISSIONS")
    assert len(in_frontend) == len(set(in_frontend)), "duplicate permission"
    assert set(in_frontend) == {permission.value for permission in Permission}


def test_departments_in_the_frontend_are_the_backend_departments():
    in_frontend = _list("departments.ts", "DEPARTMENTS")
    assert len(in_frontend) == len(set(in_frontend)), "duplicate department"
    assert set(in_frontend) == {department.value for department in Department}


def test_every_department_has_a_label_in_the_frontend():
    source = (ADMIN_SRC / "departments.ts").read_text(encoding="utf-8")
    block = re.search(r"DEPARTMENT_LABELS[^=]*= \{(.*?)\};", source, re.DOTALL)
    assert block
    labelled = set(re.findall(r"^\s*(\w+):", block.group(1), re.MULTILINE))
    assert labelled == {department.value for department in Department}


def test_full_access_departments_in_the_frontend_are_the_backend_ones():
    """The screen warns before giving a department that sees everything and can give
    or take access; the warning must cover exactly the departments the server does."""
    source = (ADMIN_SRC / "departments.ts").read_text(encoding="utf-8")
    match = re.search(r"FULL_ACCESS_DEPARTMENTS[^=]*= \[(.*?)\];", source, re.DOTALL)
    assert match, "departments.ts must declare FULL_ACCESS_DEPARTMENTS"
    in_frontend = set(re.findall(r"'([^']+)'", match.group(1)))
    assert in_frontend == {department.value for department in FULL_ACCESS}


def test_the_permission_screen_has_the_lines_of_the_backend():
    """Same lines, same number of boxes and the same ones locked: a line the screen
    does not have could never be changed, and one more box would always fail."""
    source = (ADMIN_SRC / "access" / "permissionCatalog.ts").read_text(encoding="utf-8")
    found = re.findall(
        r"\{ id: '(\w+)', name: '[^']*', boxes: \[([^\]]*)\]([^}]*)\}", source
    )
    assert len(found) == len({line for line, _, _ in found}), "duplicate line"
    editable, fixed = {}, {}
    for line, boxes, rest in found:
        where = fixed if "fixed: true" in rest else editable
        where[line] = len(re.findall(r"'[^']+'", boxes))

    assert editable == {line: len(boxes) for line, boxes in EDITABLE.items()}
    assert fixed == {line: len(boxes) for line, boxes in FIXED.items()}


def test_the_permission_email_uses_the_names_of_the_screen():
    """The email names lines and boxes as the screen does, so people can find them."""
    source = (ADMIN_SRC / "access" / "permissionCatalog.ts").read_text(encoding="utf-8")
    found = re.findall(r"\{ id: '(\w+)', name: '([^']*)', boxes: \[([^\]]*)\]", source)
    screen = {
        item: (name, tuple(re.findall(r"'([^']*)'", boxes)))
        for item, name, boxes in found
    }

    assert LINE_NAMES == {item: screen[item] for item in EDITABLE}


def test_the_frontend_knows_the_search_result_cap():
    """The access search refines a short answer in the browser instead of asking again,
    but only when the server returned fewer than its cap (it then holds every match).
    A cap that is lower on the server than in the frontend would make a cut-off list
    look complete."""
    from app.domains.admin.access import MAX_SEARCH_RESULTS

    source = (ADMIN_SRC / "access" / "useCandidateSearch.ts").read_text(
        encoding="utf-8"
    )
    match = re.search(r"export const CANDIDATE_RESULT_CAP = (\d+);", source)
    assert match, "useCandidateSearch.ts must declare CANDIDATE_RESULT_CAP"
    assert int(match.group(1)) == MAX_SEARCH_RESULTS
