"""T3.3 Bundle registry mirror: expiry, revoke, unknown code. One code per tab, limited by time only."""
import time
from typing import Callable, Optional

from pydantic import BaseModel


class TabRef(BaseModel):
    tabId: int
    url: str
    title: str
    host: str


class Bundle(BaseModel):
    code: str
    tabs: list[TabRef]
    createdAt: float  # ms epoch
    expiresAt: float
    purpose: Optional[str] = None
    revoked: bool = False
    pages: int = 0  # pages processed so far (informational)
    reads: int = 0  # reads served (informational; there is no read cap, only the timer)

    model_config = {"extra": "ignore"}  # older extensions still send mode/maxReads/readsUsed


class BauthError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code


def norm(code: str) -> str:
    return code.strip().lower()


class Registry:
    def __init__(self, now: Callable[[], float] = lambda: time.time() * 1000):
        self._b: dict[str, Bundle] = {}
        self._now = now

    def upsert(self, b: Bundle) -> None:
        self._b[norm(b.code)] = b

    def revoke(self, code: str) -> None:
        b = self._b.get(norm(code))
        if b:
            b.revoked = True

    def check(self, code: str) -> Bundle:
        b = self._b.get(norm(code))
        if b is None:
            raise BauthError("UNKNOWN_CODE", f"Access code {code!r} is not known")
        if b.revoked:
            raise BauthError("REVOKED", "This code was revoked")
        if self._now() >= b.expiresAt:
            raise BauthError("EXPIRED", "This code has expired")
        return b

    def consume(self, code: str) -> Bundle:
        b = self.check(code)
        b.reads += 1
        return b

    def active(self) -> list[Bundle]:
        out = []
        for b in self._b.values():
            try:
                self.check(b.code)
                out.append(b)
            except BauthError:
                pass
        return out
