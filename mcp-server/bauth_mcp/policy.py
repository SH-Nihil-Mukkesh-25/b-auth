"""Cloud-recipe policy (CLOUD_RECIPE_PLAN §2.6, §4): Remote Config via the service account, with the repo template's
defaults as fallback when Remote Config is empty or unreachable. Values are policy, never secrets."""
import json
import os
import time
import urllib.request
from typing import Any

from .logutil import get_logger

log = get_logger()
TEMPLATE = os.path.join(os.path.dirname(__file__), "..", "..", "firebase", "remoteconfig.template.json")
_cache: dict[str, Any] = {}


def _coerce(p: dict) -> Any:
    v = p.get("defaultValue", {}).get("value", "")
    t = p.get("valueType", "STRING")
    if t == "JSON":
        return json.loads(v or "null")
    if t == "NUMBER":
        return float(v)
    if t == "BOOLEAN":
        return v == "true"
    return v


def _from_params(params: dict) -> dict:
    return {k: _coerce(v) for k, v in params.items()}


def _template() -> dict:
    with open(TEMPLATE, encoding="utf-8") as f:
        return _from_params(json.load(f)["parameters"])


def _remote() -> dict:
    from .appcheck import _access_token, _sa_path

    path = _sa_path()
    with open(path, encoding="utf-8") as f:
        project = json.load(f)["project_id"]
    req = urllib.request.Request(
        f"https://firebaseremoteconfig.googleapis.com/v1/projects/{project}/remoteConfig",
        headers={"Authorization": f"Bearer {_access_token(path)}"},
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        return _from_params(json.loads(r.read()).get("parameters", {}))


def get_policy(max_age: float = 300) -> dict:
    """Returns {"values": {...}, "source": "remote-config" | "template"}; remote values override the template."""
    if _cache and time.time() - _cache["at"] < max_age:
        return _cache["policy"]
    values, source = _template(), "template"
    try:
        remote = _remote()
        if remote:
            values.update(remote)
            source = "remote-config"
    except Exception as e:  # unreachable or no credentials: the template is the safe default
        log.warning("remote config unavailable (%s); using template defaults", type(e).__name__)
    pol = {"values": values, "source": source}
    _cache.update(at=time.time(), policy=pol)
    return pol
