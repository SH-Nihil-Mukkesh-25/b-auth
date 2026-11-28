"""T3.2/T3.4 Localhost WebSocket bridge to the extension."""
import asyncio
import json
import os
import secrets
import uuid
from pathlib import Path
from typing import Any, Optional

from websockets.asyncio.server import serve

from .audit import Auditor, build_record
from .logutil import get_logger
from .registry import Bundle, BauthError, Registry
from .appcheck import mint_app_check_token
from .policy import get_policy
from . import recipe_store
from .secrets_out import write_env_local

log = get_logger()


class Bridge:
    def __init__(self, registry: Registry, extension_id: Optional[str], host="127.0.0.1", port=8765,
                 auditor: Optional[Auditor] = None):
        self.registry = registry
        self.host, self.port = host, port
        self.origin = f"chrome-extension://{extension_id}" if extension_id else None
        self.pairing = f"{secrets.randbelow(10**6):06d}"
        self.auditor = auditor or Auditor()
        self.ws = None  # paired connection
        self.nano_ready = False
        self._pending: dict[str, asyncio.Future] = {}
        self._server = None
        self.start_error = ""
        self.write_pairing_file = False
        # Long-lived token: after one pairing with the 6-digit code, the extension reconnects with this token on
        # every later server start (new OpenCode sessions included), so the code is needed only once.
        self.token_path = Path.home() / ".bauth" / "pairing-token"
        self._token: Optional[str] = None
        self.mint = mint_app_check_token  # replaced in tests
        self.policy_fn = get_policy  # replaced in tests
        self.recipes = recipe_store  # replaced in tests

    @property
    def paired(self) -> bool:
        return self.ws is not None

    async def start(self):
        origins = [self.origin] if self.origin else None
        try:
            self._server = await serve(self._handler, self.host, self.port, origins=origins)
        except OSError as e:
            # Another B-Auth server (or program) owns the port. Keep MCP alive so the agent sees a clear error.
            self.start_error = f"Port {self.port} is busy ({e.strerror}). Close the other B-Auth server or set BAUTH_PORT."
            log.error(self.start_error)
            return
        if self.port == 0:
            self.port = self._server.sockets[0].getsockname()[1]
        log.info("B-Auth bridge on ws://%s:%s  pairing code: %s", self.host, self.port, self.pairing)
        # Also write it to a git-ignored file, because agents like OpenCode hide the server's stderr.
        if self.write_pairing_file:  # off in tests so they never overwrite the real server's code
            try:
                from pathlib import Path
                Path(__file__).resolve().parent.parent.joinpath("PAIRING_CODE.txt").write_text(self.pairing + "\n")
            except OSError:
                pass
        # Pairing code goes to stderr on purpose (stdout is MCP).
        print(f"B-Auth pairing code: {self.pairing}", file=__import__("sys").stderr, flush=True)

    async def stop(self):
        if self._server:
            self._server.close()
            await self._server.wait_closed()

    async def _handler(self, ws):
        origin = ws.request.headers.get("Origin", "")
        if not origin.startswith("chrome-extension://") and self.origin is None and origin:
            await ws.close(1008, "bad origin")
            return
        authed = False
        try:
            async for raw in ws:
                msg = json.loads(raw)
                t = msg.get("type")
                if not authed:
                    by_code = t == "hello" and secrets.compare_digest(str(msg.get("pairing", "")), self.pairing)
                    tok = self.token()
                    by_token = t == "hello" and bool(msg.get("token")) and tok is not None and secrets.compare_digest(str(msg["token"]), tok)
                    if by_code or by_token:
                        authed, self.ws = True, ws
                        await ws.send(json.dumps({"type": "hello_ok", "token": self.token(create=True)}))
                        await self._send_policy(ws)
                        continue
                    await ws.close(1008, "unpaired")
                    return
                await self._on_message(msg)
        finally:
            if self.ws is ws:
                self.ws = None
                self.nano_ready = False
            for f in self._pending.values():
                if not f.done():
                    f.set_exception(BauthError("EXTENSION_DISCONNECTED", "Extension disconnected"))

    def token(self, create: bool = False) -> Optional[str]:
        """The saved pairing token (user-only file). Created at the first successful code pairing."""
        if self._token:
            return self._token
        try:
            self._token = self.token_path.read_text().strip() or None
        except OSError:
            self._token = None
        if self._token is None and create:
            self._token = secrets.token_urlsafe(32)
            try:
                self.token_path.parent.mkdir(parents=True, exist_ok=True)
                self.token_path.write_text(self._token)
                os.chmod(self.token_path, 0o600)
            except OSError as e:
                log.warning("could not save pairing token (%s); pairing will be needed after restarts", type(e).__name__)
        return self._token

    async def _send_policy(self, ws) -> None:
        try:
            pol = await asyncio.get_running_loop().run_in_executor(None, self.policy_fn)
            await ws.send(json.dumps({"type": "policy", **pol}))
        except Exception as e:
            log.warning("policy send failed: %s", type(e).__name__)

    async def _appcheck(self, msg: dict[str, Any]) -> None:
        """Mint an App Check token for the paired extension (custom provider). Only on the paired socket."""
        rid, app_id = str(msg.get("id", "")), str(msg.get("appId", ""))
        try:
            if not app_id.count(":") >= 3:
                raise ValueError("bad appId")
            tok = await asyncio.get_running_loop().run_in_executor(None, self.mint, app_id)
            reply = {"type": "appcheck_token", "id": rid, **tok}
        except Exception as e:
            log.warning("app check mint failed: %s", type(e).__name__)
            reply = {"type": "appcheck_token", "id": rid, "error": type(e).__name__}
        if self.ws:
            await self.ws.send(json.dumps(reply))

    async def _recipe(self, msg: dict[str, Any]) -> None:
        """Shared recipes in Firestore (C3), on the paired socket only. Errors are reported, never fatal."""
        t, rid = msg.get("type"), str(msg.get("id", ""))
        loop = asyncio.get_running_loop()
        reply: dict[str, Any] = {"type": "recipe_result", "id": rid}
        try:
            host, path, fp = str(msg.get("host", "")), str(msg.get("path", "")), str(msg.get("fingerprint", ""))
            if t == "recipe_get":
                reply.update(await loop.run_in_executor(None, self.recipes.get, host, path, fp))
            elif t == "recipe_put":
                await loop.run_in_executor(None, self.recipes.put, host, path, fp, msg.get("recipe") or {}, msg.get("skeleton"), str(msg.get("model", "")))
                reply["ok"] = True
            elif t == "recipe_stale":
                await loop.run_in_executor(None, self.recipes.mark_stale, host, path, fp, str(msg.get("reason", "")))
                reply["ok"] = True
        except Exception as e:
            log.warning("recipe store %s failed: %s", t, type(e).__name__)
            reply["error"] = type(e).__name__
        if self.ws:
            await self.ws.send(json.dumps(reply))

    async def _on_message(self, msg: dict[str, Any]):
        t = msg.get("type")
        if t == "appcheck_request":
            await self._appcheck(msg)
            return
        if t in ("recipe_get", "recipe_put", "recipe_stale"):
            await self._recipe(msg)
            return
        if t == "bundle_upsert":
            self.registry.upsert(Bundle(**msg["bundle"]))
        elif t == "bundle_revoke":
            self.registry.revoke(msg["code"])
        elif t == "status":
            self.nano_ready = bool(msg.get("nanoReady"))
        elif t == "capture_result":
            f = self._pending.get(msg["id"])
            if f and not f.done():
                f.set_result(msg["result"])
        elif t == "secret_handoff":
            try:
                p = write_env_local(msg["projectDir"], msg["handle"], msg["value"])
                log.info("wrote secret handle %s to %s", msg["handle"], p)
            except Exception as e:
                log.warning("handoff failed: %s", e)

    async def request_capture(self, code: str, purpose: str = "", timeout: float = 150) -> dict[str, Any]:
        b = self.registry.check(code)
        if not self.ws:
            raise BauthError("NOT_PAIRED", "Extension is not paired. Open the B-Auth side panel and enter the pairing code")
        self.registry.consume(code)
        rid = uuid.uuid4().hex
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self._pending[rid] = fut
        try:
            await self.ws.send(json.dumps({"type": "capture_request", "id": rid, "code": b.code, "purpose": purpose}))
            result = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            raise BauthError("TIMEOUT", f"Extension did not answer within {timeout:g}s")
        finally:
            self._pending.pop(rid, None)
        if result.get("error"):
            raise BauthError("READ_FAILED", result["error"])
        for s in result.get("sites", []):
            self.auditor.write(build_record(b.code, s.get("host", ""), s.get("receipt", {})))
        return result
