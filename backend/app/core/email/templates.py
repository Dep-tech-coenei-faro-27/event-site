# ruff: noqa: E501
import re
from html import escape
from pathlib import Path

import app.core.config as config

VERIFICATION_EMAIL_SUBJECT = "Confirma o teu email"
PASSWORD_RESET_SUBJECT = "Recuperação de Password"
PASSWORD_CHANGED_SUBJECT = "A tua password foi alterada"
TICKET_EMAIL_SUBJECT = "O teu bilhete para o ENEI 2027"
SHIRT_SIZE_SUBJECT = "Qual é o tamanho da tua camisola?"
DIETARY_SUBJECT = "Tens alguma restrição alimentar?"
ACCESS_CHANGED_SUBJECT = "Acesso ao painel do ENEI alterado"
PERMISSIONS_CHANGED_SUBJECT = "Permissões do painel do ENEI alteradas"
TICKET_QR_CID = "ticket-qr"
TICKET_PATH = "/perfil"
ACCESS_PAGE_PATH = "/admin/acessos"
FORGOT_PASSWORD_PATH = "/conta/recuperar"
EVENT_DATES = "1–4 abril 2027"
EVENT_LOCATION = "Campus de Gambelas, Faro"
MARKER_PATTERN = re.compile(r"\[([A-Z][A-Z_]*)\]")
_TICKET_HTML = Path(__file__).with_name("ticket_email.html")
_TICKET_TEXT = Path(__file__).with_name("ticket_email.txt")
_VERIFICATION_HTML = Path(__file__).with_name("verification_email.html")
_VERIFICATION_TEXT = Path(__file__).with_name("verification_email.txt")
_PASSWORD_RESET_HTML = Path(__file__).with_name("password_reset_email.html")
_PASSWORD_RESET_TEXT = Path(__file__).with_name("password_reset_email.txt")
_PASSWORD_CHANGED_HTML = Path(__file__).with_name("password_changed_email.html")
_PASSWORD_CHANGED_TEXT = Path(__file__).with_name("password_changed_email.txt")
_SHIRT_SIZE_HTML = Path(__file__).with_name("shirt_size_email.html")
_SHIRT_SIZE_TEXT = Path(__file__).with_name("shirt_size_email.txt")
_ACCESS_CHANGED_HTML = Path(__file__).with_name("access_changed_email.html")
_ACCESS_CHANGED_TEXT = Path(__file__).with_name("access_changed_email.txt")
_PERMISSIONS_HTML = Path(__file__).with_name("permissions_changed_email.html")
_PERMISSIONS_TEXT = Path(__file__).with_name("permissions_changed_email.txt")
_DIETARY_HTML = Path(__file__).with_name("dietary_email.html")
_DIETARY_TEXT = Path(__file__).with_name("dietary_email.txt")
# The part of the ticket email that only goes with a modality with meals.
_MEALS_HTML_BLOCK = re.compile(r"<!--meals-->.*?<!--/meals-->", re.DOTALL)
_MEALS_TEXT_LINE = re.compile(r"^Refeições: .*\n\n", re.MULTILINE)


def render_template(
    template: str,
    values: dict[str, str],
    *,
    html: bool = True,
    markup: dict[str, str] | None = None,
) -> str:
    """Fill the ``[MARKER]`` placeholders of a designed email in a single pass.

    HTML values are escaped. A marker without a value, or a value without a
    marker, raises: a renamed field must never reach a customer as ``[TICKET_URL]``.
    The values are not scanned again, so a name written as ``[X]`` stays as typed.
    ``markup`` fills a marker as it is: it is HTML the caller built and escaped.
    """
    markup = markup or {}
    found = set(MARKER_PATTERN.findall(template))
    given = set(values) | set(markup)
    if found != given:
        raise ValueError(
            "template markers and values differ: "
            f"{sorted(found.symmetric_difference(given))}"
        )

    def fill(match: re.Match[str]) -> str:
        if match.group(1) in markup:
            return markup[match.group(1)]
        value = values[match.group(1)]
        return escape(value, quote=True) if html else value

    return MARKER_PATTERN.sub(fill, template)


HELP_PATH = "/informacao-ajuda"


def help_url() -> str:
    """The help and contact page of the site."""
    return f"{config.settings.FRONTEND_URL.rstrip('/')}{HELP_PATH}"


def ticket_url() -> str:
    """The page of the account where the ticket shows, with or without a final /."""
    return f"{config.settings.FRONTEND_URL.rstrip('/')}{TICKET_PATH}"


def build_ticket_email(
    attendee_name: str, tier_name: str, reference: str, *, meals_note: bool = False
) -> tuple[str, str]:
    """The ticket email as ``(html, plain text)``, with the same data in both.

    ``meals_note`` keeps the sentence about food restrictions.
    """
    parts = attendee_name.split()
    values = {
        "FIRST_NAME": parts[0] if parts else attendee_name,
        "ATTENDEE_NAME": attendee_name,
        "TICKET_TYPE": tier_name,
        "TICKET_REFERENCE": reference,
        "EVENT_DATES": EVENT_DATES,
        "EVENT_LOCATION": EVENT_LOCATION,
        "TICKET_URL": ticket_url(),
    }
    html_template = _TICKET_HTML.read_text(encoding="utf-8")
    text_template = _TICKET_TEXT.read_text(encoding="utf-8")
    # Taken out of the templates, before the values go in: a name cannot interfere.
    if not meals_note:
        html_template = _MEALS_HTML_BLOCK.sub("", html_template)
        text_template = _MEALS_TEXT_LINE.sub("", text_template)
    html = render_template(html_template, values)
    text = render_template(text_template, values, html=False)
    return html, text


def _first_name(name: str) -> str:
    parts = name.split()
    return parts[0] if parts else name


def _render_pair(
    html_file: Path, text_file: Path, values: dict[str, str]
) -> tuple[str, str]:
    html = render_template(html_file.read_text(encoding="utf-8"), values)
    text = render_template(text_file.read_text(encoding="utf-8"), values, html=False)
    return html, text


def build_verification_email(name: str, verify_url: str) -> tuple[str, str]:
    """The email-confirmation email as ``(html, plain text)``."""
    return _render_pair(
        _VERIFICATION_HTML,
        _VERIFICATION_TEXT,
        {
            "FIRST_NAME": _first_name(name),
            "VERIFICATION_URL": verify_url,
            "VERIFICATION_VALIDITY_MINUTES": str(
                config.settings.JWT_EMAIL_VERIFICATION_EXPIRE_MINUTES
            ),
        },
    )


def build_password_reset_email(name: str, reset_url: str) -> tuple[str, str]:
    """The password-recovery email as ``(html, plain text)``."""
    return _render_pair(
        _PASSWORD_RESET_HTML,
        _PASSWORD_RESET_TEXT,
        {
            "FIRST_NAME": _first_name(name),
            "PASSWORD_RESET_URL": reset_url,
            "RESET_VALIDITY_MINUTES": str(
                config.settings.PASSWORD_RESET_TOKEN_EXPIRE_MINUTES
            ),
        },
    )


def build_password_changed_email(name: str) -> tuple[str, str]:
    """The "your password was changed" email, with a link to ask for a reset."""
    request_url = f"{config.settings.FRONTEND_URL.rstrip('/')}{FORGOT_PASSWORD_PATH}"
    return _render_pair(
        _PASSWORD_CHANGED_HTML,
        _PASSWORD_CHANGED_TEXT,
        {"FIRST_NAME": _first_name(name), "PASSWORD_RESET_REQUEST_URL": request_url},
    )


def build_shirt_size_email(name: str) -> tuple[str, str]:
    """The email that asks a student for the shirt size, with a link to the account."""
    return _render_pair(
        _SHIRT_SIZE_HTML,
        _SHIRT_SIZE_TEXT,
        {"FIRST_NAME": _first_name(name), "TICKET_URL": ticket_url()},
    )


def build_dietary_email(name: str) -> tuple[str, str]:
    """The one email that asks who has meals about food restrictions."""
    return _render_pair(
        _DIETARY_HTML,
        _DIETARY_TEXT,
        {"FIRST_NAME": _first_name(name), "TICKET_URL": ticket_url()},
    )


def build_access_changed_email(
    name: str, change_summary: str, actor_name: str
) -> tuple[str, str]:
    """The email that says someone was given, or lost, access to the admin area.

    It goes to the person and to everyone with full access, so a change nobody
    expected does not go unnoticed.
    """
    return _render_pair(
        _ACCESS_CHANGED_HTML,
        _ACCESS_CHANGED_TEXT,
        {
            "FIRST_NAME": _first_name(name),
            "CHANGE_SUMMARY": change_summary,
            "ACTOR_NAME": actor_name,
            "HELP_URL": help_url(),
        },
    )


def build_permissions_changed_email(
    name: str, changes: list[tuple[str, list[str]]], actor_name: str
) -> tuple[str, str]:
    """The email that says what President or Tech changed of the permissions.

    ``changes`` is, per department, its name and one sentence for each line changed.
    """
    values = {
        "FIRST_NAME": _first_name(name),
        "ACTOR_NAME": actor_name,
        "PERMISSIONS_URL": f"{config.settings.FRONTEND_URL.rstrip('/')}"
        f"{ACCESS_PAGE_PATH}",
    }
    as_html = "<br /><br />".join(
        f'<strong style="color:#ffffff;">{escape(department)}</strong><br />'
        + "<br />".join(escape(line) for line in lines)
        for department, lines in changes
    )
    as_text = "\n\n".join(
        "\n".join([department, *(f"- {line}" for line in lines)])
        for department, lines in changes
    )
    html = render_template(
        _PERMISSIONS_HTML.read_text(encoding="utf-8"),
        values,
        markup={"CHANGES": as_html},
    )
    text = render_template(
        _PERMISSIONS_TEXT.read_text(encoding="utf-8"),
        values | {"CHANGES": as_text},
        html=False,
    )
    return html, text
