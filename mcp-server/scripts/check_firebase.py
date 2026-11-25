"""Read-only Firebase setup check. Loads credentials via dotenv like the app; never prints key material.

Checks: service account usable, Remote Config template (parameter names + values), Firestore reachable,
and (optional, --gemini) one trivial cloud Gemini call through Firebase AI Logic with the public web key.
"""
import json
import os
import sys
import urllib.error
import urllib.request

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))


def line(name: str, ok: bool, detail: str = "") -> None:
    print(f"[{'OK ' if ok else 'FAIL'}] {name}{(': ' + detail) if detail else ''}")


def main() -> int:
    path = os.environ.get("FIREBASE_SERVICE_ACCOUNT_KEY")
    if not path or not os.path.exists(os.path.join(os.path.dirname(__file__), "..", "..", path)) and not os.path.exists(path):
        line("service account file", False, "FIREBASE_SERVICE_ACCOUNT_KEY missing or file not found")
        return 1
    if not os.path.isabs(path) and not os.path.exists(path):
        path = os.path.join(os.path.dirname(__file__), "..", "..", path)

    from google.oauth2 import service_account
    import google.auth.transport.requests as gtr

    creds = service_account.Credentials.from_service_account_file(
        path, scopes=["https://www.googleapis.com/auth/cloud-platform", "https://www.googleapis.com/auth/firebase.remoteconfig"]
    )
    project = creds.project_id
    creds.refresh(gtr.Request())
    line("service account", True, f"project={project}")

    def get(url: str):
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {creds.token}"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read() or b"{}")

    # Remote Config
    try:
        t = get(f"https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig")
        params = t.get("parameters", {})
        shown = {k: v.get("defaultValue", {}).get("value") for k, v in params.items()}
        line("Remote Config", True, f"{len(params)} parameter(s) {json.dumps(shown)}")
    except urllib.error.HTTPError as e:
        line("Remote Config", False, f"HTTP {e.code} {e.read()[:200]!r}")

    # Firestore
    try:
        dbs = get(f"https://firestore.googleapis.com/v1/projects/{project}/databases")
        names = [d.get("name", "").split("/")[-1] for d in dbs.get("databases", [])]
        line("Firestore databases", bool(names), ", ".join(names) or "none created")
    except urllib.error.HTTPError as e:
        line("Firestore", False, f"HTTP {e.code} {e.read()[:200]!r}")

    # Cloud Gemini via Firebase AI Logic (public web key, same path the extension uses)
    if "--gemini" in sys.argv:
        cfg = open(os.path.join(os.path.dirname(__file__), "..", "..", "packages", "extension", "src", "firebase.config.ts"), encoding="utf-8").read()
        import re

        key = re.search(r'apiKey:\s*"([^"]+)"', cfg).group(1)
        url = f"https://firebasevertexai.googleapis.com/v1beta/projects/{project}/models/gemini-3.8-flash:generateContent"
        body = json.dumps({"contents": [{"role": "user", "parts": [{"text": "Reply with the single word: ok"}]}]}).encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", "x-goog-api-key": key})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                out = json.loads(r.read())
            text = out["candidates"][0]["content"]["parts"][0]["text"].strip()
            line("Gemini via Firebase AI Logic (no App Check token)", True, f"reply={text!r}")
            print("      note: succeeded WITHOUT App Check, so App Check is not enforced yet (plan B3 requires it).")
        except urllib.error.HTTPError as e:
            line("Gemini via Firebase AI Logic (no App Check token)", False, f"HTTP {e.code} {e.read()[:300]!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
