"""Mint Firebase App Check tokens with the service account (custom provider).

Chrome extensions cannot use reCAPTCHA-based App Check providers, so the paired local server issues tokens:
it signs a custom token with the service account and exchanges it at the App Check API. The extension asks
for a token over the paired, origin-pinned localhost WebSocket only. The service-account key never leaves
this process and is never printed.
"""
import json
import os
import time
import urllib.request

from google.auth import crypt, jwt

EXCHANGE_AUD = "https://firebaseappcheck.googleapis.com/google.firebase.appcheck.v1.TokenExchangeService"


def _sa_path() -> str:
    p = os.environ.get("FIREBASE_SERVICE_ACCOUNT_KEY", "")
    if p and not os.path.isabs(p) and not os.path.exists(p):
        p = os.path.join(os.path.dirname(__file__), "..", "..", p)
    if not p or not os.path.exists(p):
        raise RuntimeError("FIREBASE_SERVICE_ACCOUNT_KEY not set or file missing")
    return p


_cred_cache: dict = {}


def _access_token(path: str) -> str:
    """OAuth token of the service account (the exchange call must be made as the project admin)."""
    from google.oauth2 import service_account
    import google.auth.transport.requests as gtr

    c = _cred_cache.get(path)
    if c is None:
        c = service_account.Credentials.from_service_account_file(
            path, scopes=["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/firebase"]
        )
        _cred_cache[path] = c
    if not c.valid:
        c.refresh(gtr.Request())
    return c.token


def mint_app_check_token(app_id: str, ttl_seconds: int = 3600) -> dict:
    """Returns {"token": str, "expireTimeMillis": int}."""
    path = _sa_path()
    with open(path, encoding="utf-8") as f:
        info = json.load(f)
    signer = crypt.RSASigner.from_service_account_info(info)
    now = int(time.time())
    custom = jwt.encode(
        signer,
        {
            "iss": info["client_email"],
            "sub": info["client_email"],
            "aud": EXCHANGE_AUD,
            "iat": now,
            "exp": now + 300,
            "app_id": app_id,
            "ttl": f"{ttl_seconds}s",
        },
    ).decode()
    project_number = app_id.split(":")[1]
    url = f"https://firebaseappcheck.googleapis.com/v1/projects/{project_number}/apps/{app_id}:exchangeCustomToken"
    req = urllib.request.Request(
        url,
        data=json.dumps({"customToken": custom}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {_access_token(path)}"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        out = json.loads(r.read())
    ttl = int(float(out.get("ttl", f"{ttl_seconds}s").rstrip("s")))
    return {"token": out["token"], "expireTimeMillis": (now + ttl) * 1000}
