"""Shared recipe storage in Firestore (CLOUD_RECIPE_PLAN §4, task C3).

Layout: recipes/{host}/layouts/{fingerprint}
  path, recipe (JSON string), skeleton (JSON string), model, createdAt, author, approved, stale, staleReason

Only this local server touches Firestore, as the service account; the project's security rules deny every client,
so the extension's network allowlist stays limited to the one cloud door. Recipes and skeletons hold no page values
by construction (the skeleton passed the egress guard and the recipe only references skeleton terms). This module
still checks shapes and sizes, and the extension parses whatever comes back as untrusted.
"""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Optional

from .appcheck import _access_token, _sa_path

ACTIONS = {"drop", "redact", "handle", "untrusted", "keep"}
MATCH_KEYS = {"tag", "role", "header", "label", "classToken", "type"}
# Value types a recipe may match on (pipeline/src/site-vocab.ts TYPES).
TYPES = {"email", "phone", "card", "iban", "govid", "secret", "url", "date", "time", "money", "percent", "number", "id",
         "name", "word", "text", "mixed"}
HOST_RE = re.compile(r"^[a-z0-9.-]{1,253}$")
PATH_RE = re.compile(r"^/[a-z:/-]*$")
FP_RE = re.compile(r"^[0-9a-f]{64}$")


class RecipeStoreError(Exception):
    pass


def _project_and_token() -> tuple[str, str]:
    path = _sa_path()
    with open(path, encoding="utf-8") as f:
        project = json.load(f)["project_id"]
    return project, _access_token(path)


def _doc_url(project: str, host: str, fp: str = "") -> str:
    base = f"https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents/recipes/{urllib.parse.quote(host)}/layouts"
    return f"{base}/{fp}" if fp else base


def _call(url: str, token: str, method: str = "GET", body: Optional[dict] = None) -> dict:
    req = urllib.request.Request(
        url, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read() or b"{}")


def validate(host: str, path: str, fp: str, recipe: Any = None, skeleton: Any = None) -> None:
    if not HOST_RE.match(host) or not PATH_RE.match(path) or not FP_RE.match(fp):
        raise RecipeStoreError("bad host/path/fingerprint")
    if recipe is not None:
        if not isinstance(recipe, dict) or not isinstance(recipe.get("regions"), list) or len(recipe["regions"]) > 60:
            raise RecipeStoreError("bad recipe")
        for r in recipe["regions"]:
            if r.get("action") not in ACTIONS or not set(r.get("match", {})) <= MATCH_KEYS:
                raise RecipeStoreError("bad region")
            if "type" in r["match"] and r["match"]["type"] not in TYPES:
                raise RecipeStoreError("bad type")
        if len(json.dumps(recipe)) > 64_000:
            raise RecipeStoreError("recipe too large")
    if skeleton is not None and len(json.dumps(skeleton)) > 30_000:
        raise RecipeStoreError("skeleton too large")


def _fields(doc: dict) -> dict:
    f = doc.get("fields", {})
    def v(k):
        x = f.get(k, {})
        return x.get("stringValue", x.get("booleanValue", x.get("integerValue")))
    return {k: v(k) for k in ("path", "recipe", "model", "createdAt", "stale", "staleReason", "approved")}


def get(host: str, path: str, fp: str) -> dict:
    """{"recipe": dict | None, "stale": str | None, "others": int} where others = layouts stored for host+path."""
    validate(host, path, fp)
    project, token = _project_and_token()
    try:
        listing = _call(_doc_url(project, host) + "?pageSize=100", token)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {"recipe": None, "stale": None, "others": 0}
        raise
    found, others, candidates = None, 0, []
    for doc in listing.get("documents", []):
        fp_doc = doc["name"].rsplit("/", 1)[-1]
        f = _fields(doc)
        if f["path"] != path:
            continue
        if fp_doc == fp:
            found = f
            continue
        others += 1
        if not f.get("stale"):
            # Recipes for other layouts of the same page: the extension applies one only if every term its rules
            # refer to is still on the current page (layout drift: counters, tooltips, row counts).
            c = json.loads(f["recipe"])
            c.update(fingerprint=fp_doc, model=f.get("model") or "", createdAt=int(f.get("createdAt") or 0))
            candidates.append(c)
    candidates = sorted(candidates, key=lambda c: -c["createdAt"])[:5]
    if not found:
        return {"recipe": None, "stale": None, "others": others, "candidates": candidates}
    rec = json.loads(found["recipe"])
    rec.update(model=found.get("model") or "", createdAt=int(found.get("createdAt") or 0))
    return {"recipe": rec, "stale": found.get("staleReason") if found.get("stale") else None, "others": others, "candidates": candidates}


def put(host: str, path: str, fp: str, recipe: dict, skeleton: Any, model: str) -> None:
    body = {k: recipe[k] for k in ("regions", "fields") if k in recipe}
    validate(host, path, fp, body, skeleton)
    project, token = _project_and_token()
    doc = {"fields": {
        "path": {"stringValue": path},
        "recipe": {"stringValue": json.dumps(body)},
        "skeleton": {"stringValue": json.dumps(skeleton)},
        "model": {"stringValue": str(model)[:80]},
        "createdAt": {"integerValue": str(int(time.time() * 1000))},
        "author": {"stringValue": "bauth-local-server"},
        "approved": {"booleanValue": True},  # written only after the user clicked "Send" on the consent screen
        "stale": {"booleanValue": False},
        "staleReason": {"stringValue": ""},
    }}
    _call(_doc_url(project, host, fp), token, "PATCH", doc)


def mark_stale(host: str, path: str, fp: str, reason: str) -> None:
    validate(host, path, fp)
    project, token = _project_and_token()
    url = _doc_url(project, host, fp) + "?updateMask.fieldPaths=stale&updateMask.fieldPaths=staleReason&currentDocument.exists=true"
    _call(url, token, "PATCH", {"fields": {"stale": {"booleanValue": True}, "staleReason": {"stringValue": reason[:300]}}})
