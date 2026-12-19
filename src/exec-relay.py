"""Tunnel one native WebSocket into a network namespace over inherited pipes.

No model protocol, commands or credentials are interpreted here. The native
executor handles authentication. This script runs with Python isolated mode.
"""
import os
import socket
import subprocess
import sys
import threading
import time


def connect(executor):
    for _ in range(250):
        if executor.poll() is not None:
            break
        try:
            sock = socket.create_connection(("127.0.0.1", 5200), timeout=1)
            sock.settimeout(None)
            return sock
        except OSError:
            time.sleep(0.04)
    raise RuntimeError("Native executor unavailable")


def upload(sock):
    try:
        while chunk := os.read(0, 65536):
            sock.sendall(chunk)
        sock.shutdown(socket.SHUT_WR)
    except OSError:
        pass


def main():
    executor = subprocess.Popen([
        "/opt/codex/bin/codex", "exec-server", "--listen", "ws://127.0.0.1:5200",
        "--ws-auth", "capability-token", "--ws-token-sha256", sys.argv[1],
    ], stdin=subprocess.DEVNULL, stdout=sys.stderr)
    try:
        with connect(executor) as sock:
            threading.Thread(target=upload, args=(sock,), daemon=True).start()
            while chunk := sock.recv(65536):
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
    finally:
        executor.terminate()
        executor.wait(timeout=2)


if __name__ == "__main__":
    main()
