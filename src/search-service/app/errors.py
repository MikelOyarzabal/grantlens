"""An HTTP error with its own code ({"error": {"code": "NO_TEXT", ...}}), when the name of the
status (409 -> CONFLICT) would not say enough."""

from starlette.exceptions import HTTPException


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(status_code, message)
        self.code = code
