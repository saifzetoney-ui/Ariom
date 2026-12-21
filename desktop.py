"""Ariom Desktop Launcher — opens Ariom in a standalone Edge/Chrome app window."""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

import server as ariom_server


def pick_port(preferred: int = 8080) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", preferred))
            return preferred
        except OSError:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]


def wait_for_server(url: str, timeout: float = 5.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=0.5):
                return
        except Exception:
            time.sleep(0.1)


def find_app_browser() -> str | None:
    candidates = [
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("chrome"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if path and Path(path).is_file():
            return path
    return None


def main() -> None:
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")

    if len(sys.argv) >= 2 and sys.argv[1] == "--run-ytdlp":
        import yt_dlp
        sys.argv = ["yt-dlp", *sys.argv[2:]]
        raise SystemExit(yt_dlp.main())

    ariom_server.load_dotenv(ariom_server.ENV_PATH)
    port = pick_port(8080)
    handler = partial(ariom_server.AriomHandler, directory=str(ariom_server.ROOT_DIR))
    httpd = ThreadingHTTPServer(("127.0.0.1", port), handler)

    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    base_url = f"http://127.0.0.1:{port}"
    wait_for_server(f"{base_url}/api/status")

    browser = find_app_browser()
    try:
        if browser:
            profile_dir = os.path.join(tempfile.gettempdir(), "ariom_desktop_profile")
            os.makedirs(profile_dir, exist_ok=True)
            t0 = time.time()
            proc = subprocess.Popen(
                [
                    browser,
                    f"--app={base_url}",
                    "--window-size=1280,860",
                    f"--user-data-dir={profile_dir}",
                    "--no-first-run",
                    "--no-default-browser-check",
                ]
            )
            proc.wait()
            # On Windows, Edge sometimes delegates to a child process and exits immediately.
            # If the launcher exited in under 4s, keep the local server alive.
            if time.time() - t0 < 4.0:
                while True:
                    time.sleep(1)
        else:
            webbrowser.open(base_url)
            while True:
                time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
