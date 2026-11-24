"""T3.5 Secret handoff: write a value to .env.local in the agent's project dir. Never returned to the agent."""
import os
import re
import tempfile
from pathlib import Path

_NAME = re.compile(r"^[A-Za-z0-9_]{1,80}$")


def write_env_local(project_dir: str, handle: str, value: str) -> Path:
    if not _NAME.match(handle):
        raise ValueError("bad handle")
    if "\n" in value or "\r" in value:
        raise ValueError("bad value")
    root = Path(project_dir).resolve()
    if not root.is_dir():
        raise ValueError("project dir does not exist")
    key = handle.upper()
    target = root / ".env.local"
    lines = target.read_text(encoding="utf-8").splitlines() if target.exists() else []
    lines = [ln for ln in lines if not ln.startswith(f"{key}=")]
    lines.append(f"{key}={value}")
    fd, tmp = tempfile.mkstemp(dir=root, prefix=".env.local.")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    os.replace(tmp, target)
    gi = root / ".gitignore"
    cur = gi.read_text(encoding="utf-8") if gi.exists() else ""
    if ".env.local" not in cur.splitlines():
        gi.write_text(cur + ("" if cur.endswith("\n") or not cur else "\n") + ".env.local\n", encoding="utf-8")
    return target
