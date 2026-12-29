"""Small text helpers shared by the domains."""

import unicodedata


def plain(text: str) -> str:
    """Without case or accents, to sort and compare names."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c))
