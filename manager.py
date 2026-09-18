#!/usr/bin/env python3
"""
Battleship: Evolved — service manager.
Runs via Unix socket. Can start/stop/restart server.py.
"""

import json
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent
RUN_DIR = BASE / "run"
MANAGER_SOCKET = RUN_DIR / "manager.sock"
SERVER_PID_FILE = RUN_DIR / "server.pid"
SERVER_LOG_FILE = BASE / "server.log"


def server_running():
    if not SERVER_PID_FILE.exists():
        return False, None
    try:
        pid = int(SERVER_PID_FILE.read_text().strip())
        os.kill(pid, 0)
        return True, pid
    except (ValueError, ProcessLookupError, OSError):
        return False, None


def start_server():
    running, _ = server_running()
    if running:
        return True, "Server already running"

    log = open(SERVER_LOG_FILE, "a")
    proc = subprocess.Popen(
        [sys.executable, str(BASE / "server.py")],
        stdout=log,
        stderr=log,
        cwd=str(BASE),
    )
    SERVER_PID_FILE.write_text(str(proc.pid))

    # Wait briefly for socket creation
    for _ in range(20):
        if (BASE / "run" / "battleship.sock").exists():
            return True, f"Server started (pid {proc.pid})"
        time.sleep(0.1)
    return True, f"Server started (pid {proc.pid}, socket pending)"


def stop_server():
    running, pid = server_running()
    if not running:
        if SERVER_PID_FILE.exists():
            SERVER_PID_FILE.unlink()
        return True, "Server was not running"
    try:
        os.kill(pid, signal.SIGTERM)
        for _ in range(20):
            if not server_running()[0]:
                break
            time.sleep(0.1)
        if server_running()[0]:
            os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    if SERVER_PID_FILE.exists():
        SERVER_PID_FILE.unlink()
    sock = BASE / "run" / "battleship.sock"
    if sock.exists():
        sock.unlink()
    return True, "Server stopped"


def restart_server():
    stop_server()
    return start_server()


def send_json(conn, status_code, data):
    body = json.dumps(data).encode()
    headers = (
        f"HTTP/1.1 {status_code}\r\n"
        "Content-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode()
    conn.sendall(headers + body)


def parse_request(conn):
    data = b""
    while True:
        chunk = conn.recv(4096)
        if not chunk:
            break
        data += chunk
        if b"\r\n\r\n" in data:
            break
    if not data:
        return None, None
    lines = data.split(b"\r\n")
    first = lines[0].decode().split()
    if len(first) < 2:
        return None, None
    return first[0], first[1]


def route(method, path):
    running, pid = server_running()
    if method == "GET" and path == "/manager/status":
        return 200, {"running": running, "pid": pid}

    if method == "POST" and path == "/manager/start":
        ok, msg = start_server()
        running, pid = server_running()
        return 200 if ok else 500, {"running": running, "pid": pid, "message": msg}

    if method == "POST" and path == "/manager/stop":
        ok, msg = stop_server()
        running, pid = server_running()
        return 200 if ok else 500, {"running": running, "pid": pid, "message": msg}

    if method == "POST" and path == "/manager/restart":
        ok, msg = restart_server()
        running, pid = server_running()
        return 200 if ok else 500, {"running": running, "pid": pid, "message": msg}

    return 404, {"error": "Not found"}


def main():
    RUN_DIR.mkdir(parents=True, exist_ok=True)
    if MANAGER_SOCKET.exists():
        MANAGER_SOCKET.unlink()

    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(str(MANAGER_SOCKET))
    server.listen(128)
    os.chmod(MANAGER_SOCKET, 0o666)

    while True:
        try:
            conn, _ = server.accept()
            with conn:
                method, path = parse_request(conn)
                if method is None:
                    continue
                status, response = route(method, path)
                send_json(conn, status, response)
        except Exception as e:
            print(f"Error: {e}", file=sys.stderr)


if __name__ == "__main__":
    main()
