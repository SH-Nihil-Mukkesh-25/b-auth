"""Logging to stderr only (stdout is reserved for MCP). Masks key-like strings."""
import logging
import re
import sys

_MASK = re.compile(
    r"(sk_(?:test|live)_\w+|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|gh[pousr]_\w{20,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+|[A-Za-z0-9_\-]{40,})"
)


def mask(s: str) -> str:
    return _MASK.sub("[masked]", s)


class _MaskFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = mask(record.getMessage())
        record.args = ()
        return True


def get_logger(name: str = "bauth") -> logging.Logger:
    log = logging.getLogger(name)
    if not log.handlers:
        h = logging.StreamHandler(sys.stderr)
        h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        h.addFilter(_MaskFilter())
        log.addHandler(h)
        log.setLevel(logging.INFO)
    return log
