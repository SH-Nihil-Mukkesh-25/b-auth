import asyncio
import json
import sys

code = sys.argv[1] if len(sys.argv) > 1 else "a#1"
purpose = sys.argv[2] if len(sys.argv) > 2 else "summarize the README"

async def main():
    try:
        r, w = await asyncio.open_connection("127.0.0.1", 8766)
    except OSError as e:
        print(f"Error connecting to B-Auth on port 8766: {e}")
        print("Make sure the B-Auth server is running in another terminal (`python -m bauth_mcp`)")
        return

    req = json.dumps({"op": "read", "code": code, "purpose": purpose}) + "\n"
    w.write(req.encode())
    await w.drain()
    line = await r.readline()
    try:
        data = json.loads(line)
        print(data.get("text", data))
    except Exception:
        print(line.decode(errors="replace"))
    finally:
        w.close()

if __name__ == "__main__":
    asyncio.run(main())
