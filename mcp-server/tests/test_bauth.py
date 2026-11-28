import json
import time

import pytest
from websockets.asyncio.client import connect

from bauth_mcp.audit import build_record
from bauth_mcp.bridge import Bridge
from bauth_mcp.registry import BauthError, Registry
from bauth_mcp.secrets_out import write_env_local

EXT = "abcdefghijklmnopabcdefghijklmnop"


def bundle(code="a#1", **kw):
    now = time.time() * 1000
    d = dict(code=code, tabs=[dict(tabId=1, url="http://x.test/a", title="A", host="x.test")],
             createdAt=now, expiresAt=now + 60_000, revoked=False)
    d.update(kw)
    return d


async def start():
    reg = Registry()
    br = Bridge(reg, EXT, port=0)
    import tempfile, pathlib
    br.token_path = pathlib.Path(tempfile.mkdtemp()) / "pairing-token"  # never the user's real token
    br.policy_fn = lambda: {"values": {"allow_cloud_recipes": "ask"}, "source": "test"}
    br.mint = lambda app_id: {"token": "tok-for-" + app_id, "expireTimeMillis": 1}
    await br.start()
    return reg, br


def url(br):
    return f"ws://127.0.0.1:{br.port}"


async def pair(br):
    ws = await connect(url(br), origin=f"chrome-extension://{EXT}")
    await ws.send(json.dumps({"type": "hello", "pairing": br.pairing}))
    ok = json.loads(await ws.recv())
    assert ok["type"] == "hello_ok" and len(ok["token"]) > 30
    pol = json.loads(await ws.recv())
    assert pol["type"] == "policy" and pol["values"]["allow_cloud_recipes"] == "ask"
    return ws


def test_registry_cases():
    from bauth_mcp.registry import Bundle
    r = Registry()
    with pytest.raises(BauthError, match="UNKNOWN_CODE"):
        r.check("zz#9")
    r.upsert(Bundle(**bundle()))
    for _ in range(25):  # no read cap: only the timer limits a code
        r.consume("A#1")  # case-insensitive
    assert r.check("a#1").reads == 25
    # an older extension that still sends mode/maxReads is accepted, and the cap is ignored
    r.upsert(Bundle(**bundle("a#9", mode="once", maxReads=1, readsUsed=1)))
    r.consume("a#9")
    r.upsert(Bundle(**bundle("a#2", expiresAt=1)))
    with pytest.raises(BauthError, match="EXPIRED"):
        r.check("a#2")
    r.upsert(Bundle(**bundle("a#3")))
    r.revoke("a#3")
    with pytest.raises(BauthError, match="REVOKED"):
        r.check("a#3")


async def test_foreign_origin_rejected():
    _, br = await start()
    try:
        with pytest.raises(Exception):
            async with connect(url(br), origin="https://evil.test"):
                pass
    finally:
        await br.stop()


async def test_unpaired_rejected():
    _, br = await start()
    try:
        ws = await connect(url(br), origin=f"chrome-extension://{EXT}")
        await ws.send(json.dumps({"type": "hello", "pairing": "000000x"}))
        with pytest.raises(Exception):
            await ws.recv()
        assert not br.paired
    finally:
        await br.stop()


async def test_read_round_trip_and_audit_has_no_text():
    reg, br = await start()
    try:
        ws = await pair(br)
        await ws.send(json.dumps({"type": "bundle_upsert", "bundle": bundle()}))
        await ws.send(json.dumps({"type": "status", "nanoReady": True}))
        import asyncio
        await asyncio.sleep(0.1)
        assert br.nano_ready

        async def fake_ext():
            req = json.loads(await ws.recv())
            assert req["type"] == "capture_request" and req["code"] == "a#1"
            site = dict(host="x.test", title="A", markdown="hello {{secret:x_stripe}}",
                        receipt=dict(host="x.test", shared=1, redacted=0, withheld=0, handles=1,
                                     steps=[dict(step="judge", engine="On-device")], notes=[]))
            await ws.send(json.dumps({"type": "capture_result", "id": req["id"],
                                      "result": dict(code="a#1", sites=[site])}))

        t = asyncio.create_task(fake_ext())
        res = await br.request_capture("a#1", "why", timeout=5)
        await t
        assert res["sites"][0]["markdown"].startswith("hello")
        rec = build_record("a#1", "http://x.test/a", res["sites"][0]["receipt"])
        assert "hello" not in json.dumps(rec)
        assert reg.check("a#1").reads == 1
    finally:
        await br.stop()


async def test_not_paired_and_timeout():
    reg, br = await start()
    try:
        from bauth_mcp.registry import Bundle
        reg.upsert(Bundle(**bundle()))
        with pytest.raises(BauthError, match="NOT_PAIRED"):
            await br.request_capture("a#1")
        ws = await pair(br)
        with pytest.raises(BauthError, match="TIMEOUT"):
            await br.request_capture("a#1", timeout=0.3)
        await ws.close()
    finally:
        await br.stop()


def test_env_local_handoff(tmp_path):
    p = write_env_local(str(tmp_path), "app_stripe", "sk_test_abc123")
    assert "APP_STRIPE=sk_test_abc123" in p.read_text()
    assert ".env.local" in (tmp_path / ".gitignore").read_text().splitlines()
    with pytest.raises(ValueError):
        write_env_local(str(tmp_path), "bad name", "x")


async def test_appcheck_token_only_for_paired_extension():
    _, br = await start()
    try:
        ws = await pair(br)
        await ws.send(json.dumps({"type": "appcheck_request", "id": "r1", "appId": "1:2:web:3"}))
        msg = json.loads(await ws.recv())
        assert msg == {"type": "appcheck_token", "id": "r1", "token": "tok-for-1:2:web:3", "expireTimeMillis": 1}
        await ws.send(json.dumps({"type": "appcheck_request", "id": "r2", "appId": "nope"}))
        assert json.loads(await ws.recv())["error"]
        await ws.close()
        # an unpaired socket gets closed instead of a token
        ws2 = await connect(url(br), origin=f"chrome-extension://{EXT}")
        await ws2.send(json.dumps({"type": "appcheck_request", "id": "r3", "appId": "1:2:web:3"}))
        with pytest.raises(Exception):
            await ws2.recv()
    finally:
        await br.stop()


def test_policy_falls_back_to_template(monkeypatch):
    from bauth_mcp import policy

    policy._cache.clear()
    monkeypatch.setattr(policy, "_remote", lambda: (_ for _ in ()).throw(RuntimeError("offline")))
    pol = policy.get_policy()
    assert pol["source"] == "template"
    assert pol["values"]["allow_cloud_recipes"] == "on"  # layouts go to Gemini by default (values never do)
    assert "mail.google.com" in pol["values"]["never_send_hosts"]
    assert pol["values"]["spotcheck_rate"] == 0.05
    policy._cache.clear()


async def test_recipe_store_rpc_paired_only_and_validated():
    from bauth_mcp import recipe_store

    _, br = await start()
    saved = {}

    class FakeStore:
        def get(self, host, path, fp):
            recipe_store.validate(host, path, fp)
            return {"recipe": saved.get(fp), "stale": None, "others": len(saved) - (fp in saved)}

        def put(self, host, path, fp, recipe, skeleton, model):
            recipe_store.validate(host, path, fp, recipe, skeleton)
            saved[fp] = {**recipe, "model": model, "createdAt": 1}

        def mark_stale(self, host, path, fp, reason):
            recipe_store.validate(host, path, fp)

    br.recipes = FakeStore()
    fp, fp2 = "a" * 64, "b" * 64
    try:
        ws = await pair(br)
        ok = {"regions": [{"match": {"header": "name"}, "action": "redact", "kind": "pii.name"}], "fields": []}
        await ws.send(json.dumps({"type": "recipe_put", "id": "p1", "host": "app.test", "path": "/customers", "fingerprint": fp, "recipe": ok, "skeleton": {"v": 1}, "model": "m"}))
        assert json.loads(await ws.recv()) == {"type": "recipe_result", "id": "p1", "ok": True}
        await ws.send(json.dumps({"type": "recipe_get", "id": "g1", "host": "app.test", "path": "/customers", "fingerprint": fp}))
        assert json.loads(await ws.recv())["recipe"]["regions"][0]["action"] == "redact"
        # a new layout (other fingerprint): no recipe, but the store reports that one exists for the page
        await ws.send(json.dumps({"type": "recipe_get", "id": "g2", "host": "app.test", "path": "/customers", "fingerprint": fp2}))
        assert json.loads(await ws.recv()) == {"type": "recipe_result", "id": "g2", "recipe": None, "stale": None, "others": 1}
        # free text in a match, or a path with data in it, is refused
        bad = {"regions": [{"match": {"text": "Alice"}, "action": "keep"}], "fields": []}
        await ws.send(json.dumps({"type": "recipe_put", "id": "p2", "host": "app.test", "path": "/customers", "fingerprint": fp2, "recipe": bad, "skeleton": {}, "model": "m"}))
        assert json.loads(await ws.recv())["error"] == "RecipeStoreError"
        await ws.send(json.dumps({"type": "recipe_get", "id": "g3", "host": "app.test", "path": "/Alice Smith", "fingerprint": fp}))
        assert json.loads(await ws.recv())["error"] == "RecipeStoreError"
        await ws.close()
        ws2 = await connect(url(br), origin=f"chrome-extension://{EXT}")
        await ws2.send(json.dumps({"type": "recipe_get", "id": "g4", "host": "app.test", "path": "/customers", "fingerprint": fp}))
        with pytest.raises(Exception):
            await ws2.recv()
    finally:
        await br.stop()


def test_recipe_store_accepts_value_type_rules():
    """Seen live: a recipe matching { role: gridcell, type: email } was refused by the shared store."""
    from bauth_mcp import recipe_store

    ok = {"regions": [{"match": {"role": "gridcell", "type": "email"}, "action": "redact", "kind": "pii.email"}], "fields": []}
    recipe_store.validate("app.test", "/analytics/dashboard", "a" * 64, ok, {"v": 1})
    bad = {"regions": [{"match": {"type": "jane doe"}, "action": "keep"}], "fields": []}
    with pytest.raises(recipe_store.RecipeStoreError):
        recipe_store.validate("app.test", "/analytics/dashboard", "a" * 64, bad, {"v": 1})


def test_render_shows_the_tab_pathway():
    from bauth_mcp.server import render

    site = lambda path, layout, md: dict(host="x.test", title="T", markdown=md, path=path, layout=layout, seenAt=0, visits=2,
                                         receipt=dict(shared=1, redacted=0, withheld=0, handles=0, steps=[], notes=[]))
    out = render(dict(code="a#1", sites=[site("/receivables", "3fa9c1d2e4b5", "r"), site("/ledger", "77aa01b2c3d4", "l")],
                      notes=["1 page still processing"]))
    assert out.startswith("_1 page still processing_")
    assert "## x.test/receivables — T (layout 3fa9c1d2e4b5" in out and "visited 2x" in out
    assert "## x.test/ledger" in out


async def test_pair_once_then_reconnect_with_token():
    """The 6-digit code is needed once; afterwards (also after a server restart) the saved token is enough."""
    reg, br = await start()
    try:
        ws = await pair(br)
        await ws.close()
        token = br.token()
        assert token and br.token_path.read_text() == token
    finally:
        await br.stop()
    # a new server process: new code, same token file
    br2 = Bridge(Registry(), EXT, port=0)
    br2.token_path = br.token_path
    br2.policy_fn = br.policy_fn
    await br2.start()
    try:
        assert br2.pairing != "" and br2.token() == token
        ws = await connect(url(br2), origin=f"chrome-extension://{EXT}")
        await ws.send(json.dumps({"type": "hello", "token": token}))
        assert json.loads(await ws.recv())["type"] == "hello_ok"
        await ws.close()
        bad = await connect(url(br2), origin=f"chrome-extension://{EXT}")
        await bad.send(json.dumps({"type": "hello", "token": "guess"}))
        with pytest.raises(Exception):
            await bad.recv()
    finally:
        await br2.stop()
