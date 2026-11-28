import asyncio
import json
import sys

async def main():
    if len(sys.argv) < 2:
        print("Usage: test_read.py <code> [purpose]")
        sys.exit(1)

    code = sys.argv[1]
    purpose = sys.argv[2] if len(sys.argv) > 2 else "read page"

    try:
        reader, writer = await asyncio.open_connection("127.0.0.1", 8766)
    except ConnectionRefusedError:
        print("ERROR: Could not connect to B-Auth control port on 127.0.0.1:8766.")
        print("Ensure 'python -m bauth_mcp' is running in another terminal.")
        sys.exit(1)

    req = {"op": "read", "code": code, "purpose": purpose}
    writer.write((json.dumps(req) + "\n").encode("utf-8"))
    await writer.drain()

    line = await reader.readline()
    resp = json.loads(line.decode("utf-8"))

    if resp.get("status") == "error":
        print(f"ERROR {resp.get('code')}: {resp.get('error')}")
    else:
        print(resp.get("text", ""))

    writer.close()
    await writer.wait_closed()

if __name__ == "__main__":
    asyncio.run(main())
