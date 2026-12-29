class ContentError(Exception):
    """A refused change; ``code`` is stable, ``message`` is for people."""

    def __init__(self, code: str, message: str, status_code: int):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status_code = status_code
