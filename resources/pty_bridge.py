#!/usr/bin/env python3
"""A tiny newline-delimited JSON bridge between Electron and a real PTY.

Using Python's standard-library pty module here keeps the workbench free of
native Node addons that must be rebuilt for every Electron version. Raw
terminal bytes are base64ed only for transport; the shell still sees a real
interactive pseudo-terminal.
"""

import base64
import fcntl
import json
import os
import pty
import select
import shutil
import signal
import struct
import subprocess
import sys
import threading
import termios
import time
import traceback


master_fd = -1
child_pid = 0
write_lock = threading.Lock()


def send(message):
    line = json.dumps(message, separators=(",", ":")) + "\n"
    with write_lock:
        try:
            sys.stdout.write(line)
            sys.stdout.flush()
        except (BrokenPipeError, OSError):
            pass


def set_window_size(cols, rows):
    if master_fd < 0:
        return
    try:
        packed = struct.pack("HHHH", max(1, rows), max(1, cols), 0, 0)
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, packed)
    except OSError:
        pass


def close_child():
    global child_pid
    if child_pid > 0:
        try:
            os.kill(child_pid, signal.SIGHUP)
        except ProcessLookupError:
            pass
        try:
            os.kill(child_pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        child_pid = 0


def input_reader():
    global child_pid
    buffer = b""
    while True:
        try:
            chunk = os.read(0, 65536)
        except OSError:
            chunk = b""
        if not chunk:
            close_child()
            return
        buffer += chunk
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            try:
                message = json.loads(line.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                continue
            kind = message.get("type")
            try:
                if kind == "input" and master_fd >= 0:
                    os.write(master_fd, base64.b64decode(message.get("data", "")))
                elif kind == "resize":
                    set_window_size(int(message.get("cols", 80)), int(message.get("rows", 24)))
                elif kind == "close":
                    close_child()
            except OSError:
                pass


def exit_code_of(status):
    if hasattr(os, "waitstatus_to_exitcode"):
        try:
            return os.waitstatus_to_exitcode(status)
        except ValueError:
            pass
    if os.WIFEXITED(status):
        return os.WEXITSTATUS(status)
    if os.WIFSIGNALED(status):
        return -os.WTERMSIG(status)
    return 1


def process_cwd(pid):
    """Best-effort local cwd of the shell process, without shell integration.

    macOS has no /proc. lsof is shipped with the system and reports the cwd
    file descriptor for a same-user process; Linux uses its procfs symlink.
    A custom prompt or rc file is never modified. Failure simply keeps the
    last known directory.
    """
    if pid <= 0:
        return None
    try:
        return os.readlink("/proc/%d/cwd" % pid)
    except OSError:
        pass
    lsof = shutil.which("lsof") or ("/usr/sbin/lsof" if os.path.exists("/usr/sbin/lsof") else None)
    if lsof is None:
        return None
    try:
        result = subprocess.run(
            [lsof, "-a", "-d", "cwd", "-p", str(pid), "-F0"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=1.5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    for field in result.stdout.split(b"\0"):
        if field.startswith(b"n"):
            try:
                value = field[1:].decode("utf-8", "surrogateescape")
            except Exception:
                return None
            return value if value.startswith("/") else None
    return None


def cwd_watcher(pid, initial):
    last = initial
    # Polling after the shell has had a chance to consume input keeps the
    # spawned helper inexpensive while making interactive `cd` visible quickly.
    while True:
        time.sleep(0.7)
        if child_pid != pid:
            return
        found = process_cwd(pid)
        if found and found != last:
            last = found
            send({"type": "cwd", "cwd": found})


def main():
    global master_fd, child_pid
    try:
        cwd = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
        cols = int(sys.argv[2]) if len(sys.argv) > 2 else 80
        rows = int(sys.argv[3]) if len(sys.argv) > 3 else 24
        shell = sys.argv[4] if len(sys.argv) > 4 else os.environ.get("SHELL", "/bin/zsh")
    except (ValueError, IndexError):
        cwd, cols, rows, shell = os.getcwd(), 80, 24, os.environ.get("SHELL", "/bin/zsh")

    env = os.environ.copy()
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env.setdefault("LANG", "en_US.UTF-8")
    env.pop("ELECTRON_RUN_AS_NODE", None)

    child_pid, master_fd = pty.fork()
    if child_pid == 0:
        try:
            os.chdir(cwd)
            os.execvpe(shell, [shell], env)
        except BaseException:
            try:
                os.write(2, ("Could not start shell: " + traceback.format_exc()).encode("utf-8", "replace"))
            finally:
                os._exit(127)

    set_window_size(cols, rows)
    send({"type": "ready", "shell": shell, "cwd": cwd, "pid": child_pid})
    threading.Thread(target=input_reader, daemon=True).start()
    threading.Thread(target=cwd_watcher, args=(child_pid, cwd), daemon=True).start()

    status = None
    while True:
        try:
            readable, _, _ = select.select([master_fd], [], [], 0.2)
        except (OSError, ValueError):
            break
        if readable:
            try:
                data = os.read(master_fd, 65536)
            except OSError:
                data = b""
            if data:
                send({"type": "data", "data": base64.b64encode(data).decode("ascii")})
        try:
            waited_pid, waited_status = os.waitpid(child_pid, os.WNOHANG)
        except ChildProcessError:
            waited_pid, waited_status = child_pid, 0
        if waited_pid == child_pid:
            status = waited_status
            # Drain output that remained in the PTY when the child exited.
            while True:
                try:
                    ready, _, _ = select.select([master_fd], [], [], 0.03)
                    if not ready:
                        break
                    data = os.read(master_fd, 65536)
                except OSError:
                    break
                if not data:
                    break
                send({"type": "data", "data": base64.b64encode(data).decode("ascii")})
            break
    try:
        os.close(master_fd)
    except OSError:
        pass
    send({"type": "exit", "code": exit_code_of(status) if status is not None else None})
    child_pid = 0


if __name__ == "__main__":
    try:
        main()
    except BaseException:
        send({"type": "fatal", "error": traceback.format_exc()[-2000:]})
        sys.exit(1)
