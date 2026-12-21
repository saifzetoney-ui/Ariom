"""Ariom Desktop Launcher — opens Ariom in a native Windows window via pywebview."""

from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.request
from functools import partial
from http.server import ThreadingHTTPServer

# Force .NET Framework runtime so System.Windows.Forms loads cleanly in PyInstaller builds
os.environ.setdefault("PYTHONNET_RUNTIME", "netfx")

import webview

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


def main() -> None:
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

    try:
        webview.create_window(
            "Ariom — AI Social Media Studio",
            base_url,
            width=1280,
            height=860,
            min_size=(900, 640),
            background_color="#ffffff",
        )
        webview.start()
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
