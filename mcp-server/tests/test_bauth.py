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
             createdAt=now, expiresAt=now + 60_000, mode="timed", maxReads=2, readsUsed=0, revoked=False)
    d.update(kw)
    return d


async def start():
    reg = Registry()
    br = Bridge(reg, EXT, port=0)
    await br.start()
    return reg, br


def url(br):
    return f"ws://127.0.0.1:{br.port}"


async def pair(br):
    ws = await connect(url(br), origin=f"chrome-extension://{EXT}")
    await ws.send(json.dumps({"type": "hello", "pairing": br.pairing}))
    assert json.loads(await ws.recv())["type"] == "hello_ok"
    return ws


def test_registry_cases():
    from bauth_mcp.registry import Bundle
    r = Registry()
    with pytest.raises(BauthError, match="UNKNOWN_CODE"):
        r.check("zz#9")
    r.upsert(Bundle(**bundle(maxReads=1)))
    r.consume("A#1")  # case-insensitive
    with pytest.raises(BauthError, match="READS_EXHAUSTED"):
        r.consume("a#1")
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
        assert reg.check("a#1").readsUsed == 1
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
