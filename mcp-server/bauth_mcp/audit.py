"""T3.7 Metadata-only audit via firebase-admin. Credentials come from .env via dotenv only. No page text is ever written."""
import hashlib
import os
import time
from typing import Any

from .logutil import get_logger

log = get_logger()
ALLOWED = {"code", "urlHash", "shared", "redacted", "withheld", "handles", "inferenceSource", "ts"}


def build_record(code: str, url: str, receipt: dict[str, Any]) -> dict[str, Any]:
    rec = {
        "code": code,
        "urlHash": hashlib.sha256(url.encode()).hexdigest()[:16],
        "shared": receipt.get("shared", 0),
        "redacted": receipt.get("redacted", 0),
        "withheld": receipt.get("withheld", 0),
        "handles": receipt.get("handles", 0),
        "inferenceSource": ",".join(sorted({s["engine"] for s in receipt.get("steps", [])})),
        "ts": int(time.time()),
    }
    assert set(rec) <= ALLOWED
    return rec


class Auditor:
    def __init__(self) -> None:
        self._db = None
        path = os.environ.get("FIREBASE_SERVICE_ACCOUNT_KEY")
        if not path or not os.path.exists(path):
            return
        try:
            import firebase_admin
            from firebase_admin import credentials, firestore

            if not firebase_admin._apps:
                firebase_admin.initialize_app(credentials.Certificate(path))
            self._db = firestore.client()
        except Exception as e:  # never break reads because of audit
            log.warning("audit disabled: %s", type(e).__name__)

    def write(self, rec: dict[str, Any]) -> None:
        if self._db is None:
            return
        try:
            self._db.collection("audit").add(rec)
        except Exception as e:
            log.warning("audit write failed: %s", type(e).__name__)
