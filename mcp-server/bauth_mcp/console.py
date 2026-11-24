"""Manual test mode: `python -m bauth_mcp --console`. Owns the bridge + control port; type reads yourself."""
import asyncio
import sys

from . import server
from .server import bridge, local_list, local_read, local_status


async def run() -> None:
    await server.start_owner()
    if server.mode == "proxy":
        print("Another B-Auth process already owns the bridge. Close it first.")
        return
    print(f"\nPairing code: {bridge.pairing}   (also in mcp-server/PAIRING_CODE.txt)")
    print("OpenCode's bauth tools will now proxy to this process.")
    print("Commands:  read a#1 [purpose...]   |   list   |   status   |   quit\n")
    loop = asyncio.get_running_loop()
    while True:
        line = (await loop.run_in_executor(None, sys.stdin.readline)).strip()
        if not line:
            continue
        cmd, _, rest = line.partition(" ")
        if cmd == "quit":
            break
        if cmd == "status":
            print(local_status())
        elif cmd == "list":
            print(local_list())
        elif cmd == "read":
            code, _, purpose = rest.partition(" ")
            print(await local_read(code, purpose))
        else:
            print("unknown command")
    await bridge.stop()


def main() -> None:
    asyncio.run(run())
