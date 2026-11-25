"""Publish firebase/remoteconfig.template.json to the project's Remote Config (CLOUD_RECIPE_PLAN §4).

Usage:  .venv/Scripts/python.exe mcp-server/scripts/publish_remote_config.py [--dry-run]

Validates first (validate_only=true), then publishes with the current ETag so a concurrent edit is never
overwritten silently. Prints parameter names and values (policy, never secrets). The service-account key is read
by application code only (FIREBASE_SERVICE_ACCOUNT_KEY via python-dotenv) and never printed.
"""
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", ".env"))
from bauth_mcp.appcheck import _access_token, _sa_path  # noqa: E402

TEMPLATE = os.path.join(os.path.dirname(__file__), "..", "..", "firebase", "remoteconfig.template.json")


def main() -> int:
    path = _sa_path()
    with open(path, encoding="utf-8") as f:
        project = json.load(f)["project_id"]
    base = f"https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig"
    auth = {"Authorization": f"Bearer {_access_token(path)}"}

    with urllib.request.urlopen(urllib.request.Request(base, headers=auth), timeout=20) as r:
        etag = r.headers.get("ETag")
        current = json.loads(r.read())
    print(f"current version: {current.get('version', {}).get('versionNumber', 'none')}  params: {sorted(current.get('parameters', {}))}")

    with open(TEMPLATE, encoding="utf-8") as f:
        body = json.load(f)
    # Keep any conditions/groups already in the project; replace only our parameters.
    out = {k: v for k, v in current.items() if k in ("conditions", "parameterGroups")}
    out["parameters"] = {**current.get("parameters", {}), **body["parameters"]}
    data = json.dumps(out).encode()
    headers = {**auth, "Content-Type": "application/json; UTF-8", "If-Match": etag or "*"}

    for validate in (True, False):
        if not validate and "--dry-run" in sys.argv:
            print("dry run: validated, not published")
            return 0
        url = base + ("?validate_only=true" if validate else "")
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers, method="PUT"), timeout=20) as r:
                res = json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            print(f"{'validate' if validate else 'publish'} failed: HTTP {e.code} {e.read()[:300]!r}")
            return 1
        print(("validated" if validate else f"published version {res.get('version', {}).get('versionNumber')}"))
    for k, v in out["parameters"].items():
        print(f"  {k} = {v.get('defaultValue', {}).get('value')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
