#!/usr/bin/env python3
"""Protocol-only terminal bridge used by unit tests (no PTY allocation)."""
import base64
import json
import sys

args = sys.argv[1:]
cwd = args[0] if len(args) > 0 else ""
cols = args[1] if len(args) > 1 else "80"
rows = args[2] if len(args) > 2 else "24"
shell = args[3] if len(args) > 3 else "/bin/sh"


def send(kind, **payload):
    print(json.dumps({"type": kind, **payload}), flush=True)


send("ready", cwd=cwd, shell=shell)
send("data", data=base64.b64encode(b"boot\n").decode("ascii"))
for line in sys.stdin:
    try:
        message = json.loads(line)
    except ValueError:
        continue
    kind = message.get("type")
    if kind == "input":
        raw = base64.b64decode(message.get("data", ""))
        if raw == b"exit\n":
            send("exit", code=0)
            break
        if raw.startswith(b"cwd "):
            send("cwd", cwd=raw[4:].decode("utf-8").strip())
            continue
        send("data", data=base64.b64encode(b"echo:" + raw).decode("ascii"))
    elif kind == "resize":
        send("data", data=base64.b64encode(("resize:%sx%s\n" % (message.get("cols"), message.get("rows"))).encode("ascii")).decode("ascii"))
    elif kind == "close":
        send("exit", code=0)
        break
