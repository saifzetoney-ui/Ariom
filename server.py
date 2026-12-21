"""Ariom local server with OpenAI-compatible & Gemini API proxy.

Serves static files from the project directory and exposes:
  GET  /api/status  - Reports whether API key is configured, active provider, and model.
  POST /api/rate    - Rates a social media hook and returns structured JSON.

Uses only Python standard library (no pip installs required).
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

if getattr(sys, "frozen", False):
    ROOT_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    _exe_dir = Path(sys.executable).resolve().parent
    DATA_ROOT = _exe_dir if (_exe_dir / ".env").is_file() or (_exe_dir / "data").is_dir() else (
        _exe_dir.parent if (_exe_dir.parent / ".env").is_file() else _exe_dir
    )
else:
    ROOT_DIR = Path(__file__).resolve().parent
    DATA_ROOT = ROOT_DIR

ENV_PATH = DATA_ROOT / ".env"
LOCAL_DB_PATH = DATA_ROOT / "data" / "ariom_db.json"

DEFAULT_GEMINI_MODEL = "gemini-4-helium"
DEFAULT_OPENAI_MODEL = "gpt-6-luna"
DEFAULT_OPENAI_BASE_URL = "https://codex-everywhere.com/v1"

OPENAI_MODELS = [
    "gpt-6-luna",
    "gpt-6.3-astra",
    "gpt-6.2-sol",
    "gpt-6.2-astra",
    "gpt-6.1-terra",
    "gpt-6.1-sol",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-5.6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
]

GEMINI_MODELS = [
    "gemini-4-helium",
    "gemini-3.5-flash-lite",
]

PLATFORM_LABELS = {
    "tiktok": "TikTok (short-form vertical video, 3-second scroll window, ideal 6-15 spoken words)",
    "reels": "Instagram Reels (short-form vertical video, ideal 6-16 spoken words)",
    "shorts": "YouTube Shorts (fast vertical video, ideal 5-14 spoken words)",
    "x": "X / Twitter Thread (text opener, ideal 8-22 words before the fold)",
    "linkedin": "LinkedIn post (professional feed opener, punchy first 1-2 lines before 'see more')",
}

GEMINI_RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "total": {"type": "INTEGER"},
        "grade": {"type": "STRING"},
        "label": {"type": "STRING"},
        "summary": {"type": "STRING"},
        "metrics": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "key": {"type": "STRING"},
                    "score": {"type": "INTEGER"},
                    "note": {"type": "STRING"},
                },
                "required": ["key", "score", "note"],
            },
        },
        "signals": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "kind": {"type": "STRING", "enum": ["good", "warn", "bad"]},
                    "text": {"type": "STRING"},
                },
                "required": ["kind", "text"],
            },
        },
        "highlights": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "phrase": {"type": "STRING"},
                    "kind": {"type": "STRING", "enum": ["good", "bad", "num"]},
                },
                "required": ["phrase", "kind"],
            },
        },
        "rewrites": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "angle": {"type": "STRING"},
                    "text": {"type": "STRING"},
                },
                "required": ["angle", "text"],
            },
        },
    },
    "required": ["total", "grade", "label", "summary", "metrics", "signals", "highlights", "rewrites"],
}


def load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            os.environ[key] = value


def get_config() -> dict[str, Any]:
    load_dotenv(ENV_PATH)
    provider = os.environ.get("API_PROVIDER", "openai").strip().lower()
    if provider == "gemini":
        model = os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        return {"provider": "gemini", "model": model, "api_key": api_key, "configured": bool(api_key)}

    base_url = os.environ.get("OPENAI_BASE_URL", DEFAULT_OPENAI_BASE_URL).strip().rstrip("/")
    model = os.environ.get("OPENAI_MODEL", DEFAULT_OPENAI_MODEL).strip() or DEFAULT_OPENAI_MODEL
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    return {
        "provider": "openai",
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "configured": bool(api_key),
    }


def get_supabase_config() -> dict[str, Any]:
    load_dotenv(ENV_PATH)
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "") or os.environ.get("SUPABASE_ANON_KEY", "")).strip()
    return {"url": url, "key": key, "configured": bool(url and key)}


def supabase_request(path: str, method: str = "GET", payload: Any = None, extra_headers: dict[str, str] | None = None) -> Any:
    sb = get_supabase_config()
    headers = {
        "apikey": sb["key"],
        "Authorization": f"Bearer {sb['key']}",
        "Content-Type": "application/json",
    }
    if extra_headers:
        headers.update(extra_headers)
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(f"{sb['url']}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None


def probe_video_meta(video_path: Path, ffmpeg_exe: str) -> dict[str, Any]:
    """Read duration (seconds) and resolution (width x height) from ffmpeg stderr."""
    proc = subprocess.run([ffmpeg_exe, "-i", str(video_path)], capture_output=True, text=True, timeout=20)
    info = (proc.stderr or "") + (proc.stdout or "")
    duration = 0.0
    dm = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", info)
    if dm:
        duration = int(dm.group(1)) * 3600 + int(dm.group(2)) * 60 + float(dm.group(3))
    width, height = 0, 0
    rm = re.search(r"Video:.*?(\d{2,5})x(\d{2,5})", info)
    if rm:
        width, height = int(rm.group(1)), int(rm.group(2))
    return {"duration": round(duration, 1), "width": width, "height": height}


def analyze_video_file(
    video_path: Path,
    ffmpeg_exe: str,
    cfg: dict[str, Any],
    transcript: str = "",
    platform: str = "tiktok",
    profile: Any = None,
    analytics: Any = None,
    source_label: str = "uploaded video",
) -> dict[str, Any]:
    meta = probe_video_meta(video_path, ffmpeg_exe)
    duration = meta["duration"] or 15.0
    size_mb = round(video_path.stat().st_size / (1024 * 1024), 2)

    # Extract 5 evenly spaced key frames (0.5s, 25%, 50%, 75%, near end)
    raw_points = [
        min(0.6, max(0.0, duration * 0.04)),
        duration * 0.25,
        duration * 0.50,
        duration * 0.75,
        max(0.0, duration - 1.0),
    ]
    # Deduplicate close timestamps
    points: list[float] = []
    for t in raw_points:
        t_round = round(max(0.0, min(t, max(0.0, duration - 0.1))), 1)
        if not points or abs(t_round - points[-1]) >= 0.4:
            points.append(t_round)

    frames: list[dict[str, str]] = []
    tmp_dir = video_path.parent
    for idx, ts in enumerate(points):
        fp = tmp_dir / f"va_frame_{idx}.jpg"
        subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-ss",
                str(ts),
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-vf",
                "scale='min(640,iw)':-2",
                "-q:v",
                "5",
                str(fp),
            ],
            capture_output=True,
            timeout=25,
        )
        if fp.is_file():
            b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
            frames.append({"time": f"{ts:.1f}s", "data_url": f"data:image/jpeg;base64,{b64}", "b64": b64})

    if not frames:
        raise RuntimeError("Could not extract any frames from this video.")

    platform_desc = PLATFORM_LABELS.get(platform, PLATFORM_LABELS["tiktok"])
    profile_ctx = format_profile_context(profile)
    if isinstance(analytics, dict) and analytics.get("connected") and isinstance(analytics.get("connection"), dict):
        c = analytics["connection"]
        s = analytics.get("summary") or {}
        profile_ctx += (
            f"\nREAL TIKTOK STATS: @{str(c.get('username', '')).lstrip('@')}, "
            f"{int(c.get('follower_count', 0)):,} followers, avg {int(s.get('avg_views', 0)):,} views, "
            f"{s.get('avg_engagement_rate', 0)}% avg engagement.\n"
        )

    transcript_block = (
        f'\nSPOKEN TRANSCRIPT (extracted):\n"""{transcript[:2000]}"""\n'
        if transcript.strip()
        else "\nSPOKEN TRANSCRIPT: Not available (analyze visuals, pacing, framing, and on-screen text).\n"
    )
    frame_times = ", ".join(f"Frame {i + 1} ({fr['time']})" for i, fr in enumerate(frames))

    prompt_text = (
        "You are an expert short-form video editor, director, and retention strategist.\n"
        f"Analyze this {duration:.1f}s video ({meta['width']}x{meta['height']}, {size_mb} MB, source: {source_label}) "
        f"for {platform_desc}.\n"
        f"You are given {len(frames)} sequential frames in order: {frame_times}.\n"
        f"{profile_ctx}{transcript_block}\n"
        "Return ONLY valid JSON with this exact shape:\n"
        "{\n"
        '  "total": 0-100 integer,\n'
        '  "grade": "S"|"A"|"B"|"C"|"D",\n'
        '  "label": "Short 2-3 word verdict",\n'
        '  "summary": "Sharp 2-sentence overall critique of visuals, hook, pacing, and viewer retention",\n'
        '  "suggested_hook": "A stronger opening hook line tailored to this exact video",\n'
        '  "metrics": [\n'
        '    {"key": "Hook Visuals (0–3s)", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Pacing & Cuts", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Text & Readability", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Retention Potential", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Payoff & CTA", "score": 0-100, "note": "4-7 word note"}\n'
        "  ],\n"
        '  "frame_notes": [\n'
        '    {"frame": 1, "time": "0.6s", "verdict": "good"|"warn"|"bad", "note": "Sharp 1-sentence critique of this frame"}\n'
        "  ],\n"
        '  "fixes": ["3-5 concrete edits to make BEFORE posting (cuts, captions, zoom, framing, hook)"]\n'
        "}\n"
        f"Include EXACTLY {len(frames)} items in `frame_notes`, one per frame in order."
    )

    if cfg["provider"] == "gemini":
        if not cfg["api_key"]:
            raise RuntimeError("MISSING_KEY")
        parts: list[dict[str, Any]] = [{"text": prompt_text}]
        for fr in frames:
            parts.append({"inlineData": {"mimeType": "image/jpeg", "data": fr["b64"]}})
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{cfg['model']}:generateContent"
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "contents": [{"parts": parts}],
                "generationConfig": {"temperature": 0.35, "responseMimeType": "application/json"},
            }).encode("utf-8"),
            headers={"Content-Type": "application/json", "x-goog-api-key": cfg["api_key"]},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=65) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        out_text = (((body.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "")
        result = extract_json(out_text)
    else:
        if not cfg["api_key"]:
            raise RuntimeError("MISSING_KEY")
        content_parts: list[dict[str, Any]] = [{"type": "text", "text": prompt_text}]
        for fr in frames:
            content_parts.append({"type": "image_url", "image_url": {"url": fr["data_url"]}})
        req = urllib.request.Request(
            f"{cfg['base_url']}/chat/completions",
            data=json.dumps({
                "model": cfg["model"],
                "temperature": 0.35,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": "You are an expert short-form video retention editor. Respond strictly with valid JSON."},
                    {"role": "user", "content": content_parts},
                ],
            }).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {cfg['api_key']}",
                "User-Agent": "Ariom/1.0",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=65) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        out_text = ((body.get("choices") or [{}])[0].get("message") or {}).get("content", "")
        result = extract_json(out_text)

    total = max(0, min(100, int(round(float(result.get("total", 0))))))
    result["total"] = total
    result["grade"] = score_to_grade(total)
    result["model"] = cfg["model"]
    result["provider"] = cfg["provider"]
    result["platform"] = platform
    result["meta"] = {**meta, "size_mb": size_mb}
    result["has_transcript"] = bool(transcript.strip())
    result["frames"] = [{"time": fr["time"], "data_url": fr["data_url"]} for fr in frames]
    return result


def analyze_video_request(payload: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    caps = get_media_capabilities()
    ffmpeg_exe = caps.get("ffmpeg_exe")
    if not ffmpeg_exe:
        raise RuntimeError("ffmpeg is required on the local server for Video Analyzer.")

    platform = str(payload.get("platform", "tiktok")).strip().lower()
    if platform not in PLATFORM_LABELS:
        platform = "tiktok"
    video_url = str(payload.get("url", "")).strip()
    video_b64 = str(payload.get("video_base64", "")).strip()
    filename = str(payload.get("filename", "upload.mp4")).strip()
    browser_cookies = str(payload.get("browser_cookies", "")).strip()
    profile = payload.get("profile") if isinstance(payload.get("profile"), dict) else None
    analytics = payload.get("analytics") if isinstance(payload.get("analytics"), dict) else None

    with tempfile.TemporaryDirectory(prefix="ariom_va_") as tmpdir:
        tmp = Path(tmpdir)
        transcript = ""

        if video_b64:
            if "," in video_b64 and video_b64.startswith("data:"):
                video_b64 = video_b64.split(",", 1)[1]
            ext = Path(filename).suffix.lower() or ".mp4"
            if ext not in (".mp4", ".mov", ".webm", ".mkv", ".m4v"):
                ext = ".mp4"
            vpath = tmp / f"input{ext}"
            vpath.write_bytes(base64.b64decode(video_b64))
            return analyze_video_file(
                vpath, ffmpeg_exe, cfg, transcript="", platform=platform,
                profile=profile, analytics=analytics, source_label=filename or "uploaded video",
            )

        if not video_url or not is_valid_media_url(video_url):
            raise RuntimeError("Paste a valid TikTok/YouTube link or upload a video file.")
        if not caps["yt_dlp"]:
            raise RuntimeError("yt-dlp is not installed on the local server.")

        # Try pulling subtitles for transcript first
        sub_tmpl = os.path.join(tmpdir, "sub")
        sub_cmd = [
            *caps["yt_dlp_cmd"], "--no-warnings", "--no-playlist", "--skip-download",
            "--write-subs", "--write-auto-subs", "--sub-langs", "en.*,en,eng.*",
            "--sub-format", "vtt", "-o", sub_tmpl,
        ]
        if caps.get("node_exe"):
            sub_cmd.extend(["--js-runtimes", "node"])
        sub_cmd.extend(cookie_args_for(browser_cookies))
        sub_cmd.append(video_url)
        subprocess.run(sub_cmd, capture_output=True, text=True, timeout=30)
        vtt_files = list(tmp.glob("*.vtt"))
        if vtt_files:
            transcript = parse_vtt_first_seconds(vtt_files[0].read_text(encoding="utf-8", errors="replace"), max_sec=180.0)

        # Download compact video stream for fast frame extraction
        vid_tmpl = os.path.join(tmpdir, "clip.%(ext)s")
        vid_cmd = [
            *caps["yt_dlp_cmd"], "--no-warnings", "--no-playlist",
            "-f", "worst[height>=360][ext=mp4]/worst[ext=mp4]/best[height<=720][ext=mp4]/best",
            "-o", vid_tmpl,
        ]
        if caps.get("node_exe"):
            vid_cmd.extend(["--js-runtimes", "node"])
        vid_cmd.extend(cookie_args_for(browser_cookies))
        vid_cmd.append(video_url)
        proc = subprocess.run(vid_cmd, capture_output=True, text=True, timeout=90)
        if proc.returncode != 0:
            raise RuntimeError(clean_ytdlp_error(proc.stderr or proc.stdout or "Failed to download video for analysis."))

        files = [f for f in tmp.iterdir() if f.is_file() and f.name.startswith("clip.") and f.suffix.lower() not in (".part", ".ytdl")]
        if not files:
            raise RuntimeError("Could not download video file for analysis.")

        return analyze_video_file(
            files[0], ffmpeg_exe, cfg, transcript=transcript, platform=platform,
            profile=profile, analytics=analytics, source_label=video_url,
        )


def parse_vtt_first_seconds(vtt_text: str, max_sec: float = 5.8) -> str:
    """Extract spoken words occurring inside the first `max_sec` seconds from a WebVTT file."""
    lines = vtt_text.splitlines()
    snippets: list[str] = []
    seen: set[str] = set()
    in_range = False
    ts_rx = re.compile(r"(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*-->")

    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("WEBVTT") or line.startswith("NOTE") or line.startswith("Kind:") or line.startswith("Language:"):
            continue
        m = ts_rx.search(line)
        if m:
            hrs = int(m.group(1) or 0)
            mins = int(m.group(2) or 0)
            secs = float(m.group(3) or 0)
            start_s = hrs * 3600 + mins * 60 + secs
            in_range = start_s <= max_sec
            continue
        if in_range and not re.fullmatch(r"\d+", line):
            cleaned = re.sub(r"<[^>]+>", "", line).strip()
            cleaned = re.sub(r"\s+", " ", cleaned)
            if cleaned and cleaned not in seen:
                seen.add(cleaned)
                snippets.append(cleaned)
    return " ".join(snippets).strip()


ALLOWED_COOKIE_BROWSERS = {"chrome", "edge", "brave", "firefox", "opera", "chromium", "vivaldi"}


LOCAL_COOKIES_PATH = DATA_ROOT / "data" / "tiktok_cookies.txt"


def cookie_args_for(browser: str) -> list[str]:
    if LOCAL_COOKIES_PATH.is_file():
        return ["--cookies", str(LOCAL_COOKIES_PATH)]
    b = str(browser or "").strip().lower()
    if b in ALLOWED_COOKIE_BROWSERS:
        return ["--cookies-from-browser", b]
    return []


def extract_hook_from_video(video_url: str, fallback_caption: str = "", browser_cookies: str = "") -> dict[str, Any]:
    """Extract the real opening hook from the first ~5 seconds of a TikTok/YouTube video.

    Priority:
      1. Auto/manual VTT subtitles for 0-5.8s (fast, exact spoken words).
      2. Gemini multimodal audio+frame (if GEMINI_API_KEY is configured).
      3. OpenAI-compatible vision check on 2 opening frames (0.5s & 2.5s) for on-screen text hooks.
      4. Fallback to video caption with clear source label.
    """
    caps = get_media_capabilities()
    if not caps["yt_dlp"]:
        raise RuntimeError("yt-dlp is not installed on the local server.")
    ffmpeg_exe = caps.get("ffmpeg_exe")

    with tempfile.TemporaryDirectory(prefix="ariom_hook_") as tmpdir:
        spoken_hook = ""
        on_screen_hook = ""
        source = ""

        # 1. Try extracting VTT subtitles (0-5.8s) without downloading full video
        sub_tmpl = os.path.join(tmpdir, "sub")
        sub_cmd = [
            *caps["yt_dlp_cmd"],
            "--no-warnings",
            "--no-playlist",
            "--skip-download",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "en.*,en,eng.*",
            "--sub-format",
            "vtt",
            "-o",
            sub_tmpl,
        ]
        if caps.get("node_exe"):
            sub_cmd.extend(["--js-runtimes", "node"])
        sub_cmd.extend(cookie_args_for(browser_cookies))
        sub_cmd.append(video_url)
        subprocess.run(sub_cmd, capture_output=True, text=True, timeout=30)

        vtt_files = list(Path(tmpdir).glob("*.vtt"))
        if vtt_files:
            vtt_text = vtt_files[0].read_text(encoding="utf-8", errors="replace")
            spoken_hook = parse_vtt_first_seconds(vtt_text, max_sec=5.8)
            if spoken_hook:
                source = "subtitles (0–5s)"

        # 2. If no subtitles OR we want on-screen text hook, download video and grab first 5s
        if not spoken_hook and ffmpeg_exe:
            vid_tmpl = os.path.join(tmpdir, "clip.%(ext)s")
            vid_cmd = [
                *caps["yt_dlp_cmd"],
                "--no-warnings",
                "--no-playlist",
                "-f",
                "worst[ext=mp4]/best[ext=mp4]/best",
                "-o",
                vid_tmpl,
            ]
            if caps.get("node_exe"):
                vid_cmd.extend(["--js-runtimes", "node"])
            vid_cmd.extend(cookie_args_for(browser_cookies))
            vid_cmd.append(video_url)
            vid_proc = subprocess.run(vid_cmd, capture_output=True, text=True, timeout=45)
            vid_files = [
                f for f in Path(tmpdir).iterdir()
                if f.is_file() and f.name.startswith("clip.") and f.suffix.lower() not in (".part", ".ytdl")
            ]
            if vid_proc.returncode == 0 and vid_files:
                clip = vid_files[0]
                gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
                if gemini_key:
                    # Trim first 6s audio -> mp3 and send to Gemini multimodal
                    audio_path = Path(tmpdir) / "first6s.mp3"
                    subprocess.run(
                        [ffmpeg_exe, "-y", "-i", str(clip), "-t", "6", "-vn", "-acodec", "libmp3lame", "-q:a", "4", str(audio_path)],
                        capture_output=True,
                        timeout=30,
                    )
                    if audio_path.is_file():
                        b64_audio = base64.b64encode(audio_path.read_bytes()).decode("ascii")
                        model = os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
                        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                        body = {
                            "contents": [{
                                "parts": [
                                    {"text": "Transcribe ONLY the exact opening hook spoken in this 6-second clip. Return plain text only, no quotes or commentary."},
                                    {"inlineData": {"mimeType": "audio/mpeg", "data": b64_audio}},
                                ]
                            }]
                        }
                        req = urllib.request.Request(
                            url,
                            data=json.dumps(body).encode("utf-8"),
                            headers={"Content-Type": "application/json", "x-goog-api-key": gemini_key},
                            method="POST",
                        )
                        try:
                            with urllib.request.urlopen(req, timeout=30) as r:
                                gdata = json.loads(r.read().decode("utf-8"))
                            txt = (((gdata.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "").strip()
                            if txt:
                                spoken_hook = txt
                                source = "audio transcription (0–5s)"
                        except Exception:
                            pass

                # Extract opening frames (0.6s and 2.5s) to read any on-screen text hook via OpenAI-compatible vision
                cfg = get_config()
                if not spoken_hook and cfg["provider"] == "openai" and cfg["api_key"]:
                    frames_b64 = []
                    for ts in ("0.6", "2.5"):
                        fp = Path(tmpdir) / f"f_{ts}.jpg"
                        subprocess.run(
                            [ffmpeg_exe, "-y", "-ss", ts, "-i", str(clip), "-frames:v", "1", "-q:v", "5", str(fp)],
                            capture_output=True,
                            timeout=20,
                        )
                        if fp.is_file():
                            frames_b64.append(base64.b64encode(fp.read_bytes()).decode("ascii"))
                    if frames_b64:
                        content_parts: list[dict[str, Any]] = [
                            {
                                "type": "text",
                                "text": (
                                    "Look at these opening frames from the first 3 seconds of a TikTok video. "
                                    "Read the EXACT on-screen hook text / headline shown in the video (ignore UI icons, usernames, or watermarks). "
                                    "Return strictly JSON: {\"hook\": \"exact text or empty string if none\"}."
                                ),
                            }
                        ]
                        for b64 in frames_b64:
                            content_parts.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}})
                        req = urllib.request.Request(
                            f"{cfg['base_url']}/chat/completions",
                            data=json.dumps({
                                "model": cfg["model"],
                                "temperature": 0.1,
                                "response_format": {"type": "json_object"},
                                "messages": [{"role": "user", "content": content_parts}],
                            }).encode("utf-8"),
                            headers={
                                "Content-Type": "application/json",
                                "Authorization": f"Bearer {cfg['api_key']}",
                                "User-Agent": "Ariom/1.0",
                            },
                            method="POST",
                        )
                        try:
                            with urllib.request.urlopen(req, timeout=30) as r:
                                odata = json.loads(r.read().decode("utf-8"))
                            parsed = extract_json(((odata.get("choices") or [{}])[0].get("message") or {}).get("content", "{}"))
                            txt = str(parsed.get("hook") or "").strip()
                            if txt:
                                on_screen_hook = txt
                                source = "on-screen hook (0–3s frames)"
                        except Exception:
                            pass

        final_hook = spoken_hook or on_screen_hook or fallback_caption.strip()
        if not source:
            source = "caption fallback (no subtitles/text hook found in first 5s)"

        return {
            "hook": final_hook,
            "spoken_hook": spoken_hook,
            "on_screen_hook": on_screen_hook,
            "source": source,
            "used_fallback": not bool(spoken_hook or on_screen_hook),
        }


def sync_public_tiktok_handle(handle: str, max_count: int = 15, browser_cookies: str = "") -> dict[str, Any]:
    caps = get_media_capabilities()
    if not caps["yt_dlp"]:
        raise RuntimeError("yt-dlp is not installed on the local server.")
    clean = re.sub(r"^https?://(www\.)?tiktok\.com/@?", "", handle.strip(), flags=re.I)
    clean = re.split(r"[/?#]", clean)[0].lstrip("@")
    if not clean:
        raise RuntimeError("Enter a valid TikTok @handle.")
    profile_url = f"https://www.tiktok.com/@{clean}"
    cmd = [
        *caps["yt_dlp_cmd"],
        "--no-warnings",
        "--dump-single-json",
        "--playlist-end",
        str(min(25, max(1, max_count))),
        *cookie_args_for(browser_cookies),
        profile_url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(clean_ytdlp_error(proc.stderr or proc.stdout or "Could not fetch public TikTok profile."))

    data = json.loads(proc.stdout)
    entries = data.get("entries") or []
    videos = []
    total_likes = 0
    for e in entries:
        if not isinstance(e, dict):
            continue
        vid_id = str(e.get("id") or "")
        if not vid_id:
            continue
        likes = int(e.get("like_count") or 0)
        total_likes += likes
        videos.append({
            "id": vid_id,
            "connection_id": "default",
            "title": str(e.get("title") or e.get("description") or "")[:500],
            "duration": int(e.get("duration") or 0),
            "cover_image_url": str(e.get("thumbnail") or ""),
            "share_url": str(e.get("webpage_url") or e.get("url") or f"{profile_url}/video/{vid_id}"),
            "view_count": int(e.get("view_count") or 0),
            "like_count": likes,
            "comment_count": int(e.get("comment_count") or 0),
            "share_count": int(e.get("repost_count") or e.get("share_count") or 0),
            "create_time": int(e.get("timestamp") or 0),
        })

    uploader = str(data.get("uploader") or data.get("channel") or clean)
    conn = {
        "id": "default",
        "open_id": f"public:{clean}",
        "display_name": uploader,
        "username": clean,
        "avatar_url": "",
        "bio_description": "Synced from public TikTok profile (no OAuth required)",
        "follower_count": int(data.get("follower_count") or 0),
        "following_count": 0,
        "likes_count": total_likes,
        "video_count": len(videos),
        "access_token": "",
        "refresh_token": "",
    }

    sb = get_supabase_config()
    if sb["configured"]:
        try:
            supabase_request(
                "/rest/v1/tiktok_connections?on_conflict=id",
                method="POST",
                payload=conn,
                extra_headers={"Prefer": "resolution=merge-duplicates"},
            )
            if videos:
                supabase_request(
                    "/rest/v1/tiktok_videos?on_conflict=id",
                    method="POST",
                    payload=videos,
                    extra_headers={"Prefer": "resolution=merge-duplicates"},
                )
        except Exception:
            pass
    else:
        db = read_local_db()
        db["tiktok_connection"] = {k: v for k, v in conn.items() if k not in ("access_token", "refresh_token")}
        db["tiktok_videos"] = videos
        write_local_db(db)

    safe_conn = {k: v for k, v in conn.items() if k not in ("access_token", "refresh_token")}
    return {
        "oauth_configured": False,
        "supabase_configured": sb["configured"],
        "connected": True,
        "connection": safe_conn,
        "videos": videos,
        "summary": summarize_tiktok_videos(videos),
    }


def summarize_tiktok_videos(videos: list[dict[str, Any]]) -> dict[str, Any]:
    if not videos:
        return {"avg_views": 0, "avg_engagement_rate": 0, "top_videos": [], "low_videos": []}
    enriched = []
    for v in videos:
        views = int(v.get("view_count") or 0)
        eng = int(v.get("like_count") or 0) + int(v.get("comment_count") or 0) + int(v.get("share_count") or 0)
        rate = round((eng / views) * 100, 2) if views > 0 else 0
        enriched.append({**v, "view_count": views, "eng_rate": rate})
    avg_views = round(sum(v["view_count"] for v in enriched) / len(enriched))
    avg_eng = round(sum(v["eng_rate"] for v in enriched) / len(enriched), 2)
    by_views = sorted(enriched, key=lambda x: x["view_count"], reverse=True)
    return {
        "avg_views": avg_views,
        "avg_engagement_rate": avg_eng,
        "top_videos": [{"title": v["title"], "view_count": v["view_count"], "eng_rate": v["eng_rate"]} for v in by_views[:3]],
        "low_videos": [{"title": v["title"], "view_count": v["view_count"], "eng_rate": v["eng_rate"]} for v in reversed(by_views[-3:])],
    }


def read_local_db() -> dict[str, Any]:
    try:
        if LOCAL_DB_PATH.is_file():
            return json.loads(LOCAL_DB_PATH.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {"profiles": {}, "history": []}


def write_local_db(db: dict[str, Any]) -> None:
    LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    LOCAL_DB_PATH.write_text(json.dumps(db, indent=2), encoding="utf-8")


def clean_profile(raw: dict[str, Any]) -> dict[str, Any]:
    handle = str(raw.get("tiktok_handle", "")).strip()
    handle = re.sub(r"^https?://(www\.)?tiktok\.com/@?", "", handle, flags=re.I)
    handle = re.split(r"[/?#]", handle)[0].lstrip("@")
    return {
        "id": (str(raw.get("id", "default")).strip()[:64] or "default"),
        "tiktok_handle": f"@{handle}" if handle else "",
        "display_name": str(raw.get("display_name", "")).strip()[:80],
        "follower_range": str(raw.get("follower_range", "")).strip()[:40],
        "niche": str(raw.get("niche", "")).strip()[:80],
        "about": str(raw.get("about", "")).strip()[:1000],
        "audience": str(raw.get("audience", "")).strip()[:400],
        "tone": str(raw.get("tone", "Punchy & direct")).strip()[:60],
        "primary_goal": str(raw.get("primary_goal", "")).strip()[:80],
        "goal_target": str(raw.get("goal_target", "")).strip()[:200],
        "post_frequency": str(raw.get("post_frequency", "")).strip()[:40],
        "bottleneck": str(raw.get("bottleneck", "")).strip()[:300],
    }


def format_profile_context(profile: Any) -> str:
    if not isinstance(profile, dict):
        return ""
    parts = []
    for label, key in [
        ("TikTok account", "tiktok_handle"),
        ("Niche", "niche"),
        ("Size", "follower_range"),
        ("About", "about"),
        ("Target audience", "audience"),
        ("Preferred tone", "tone"),
        ("Primary goal", "primary_goal"),
        ("90-day target", "goal_target"),
        ("Posting cadence", "post_frequency"),
        ("Current bottleneck", "bottleneck"),
    ]:
        val = str(profile.get(key, "")).strip()
        if val:
            parts.append(f"{label}: {val}")
    if not parts:
        return ""
    return "\nCREATOR ACCOUNT CONTEXT (tailor feedback & rewrites to this creator):\n- " + "\n- ".join(parts) + "\n"


def score_to_grade(score: int) -> str:
    if score >= 90:
        return "S"
    if score >= 78:
        return "A"
    if score >= 65:
        return "B"
    if score >= 50:
        return "C"
    return "D"


def build_prompt(hook: str, platform_key: str, profile: Any = None) -> str:
    platform_desc = PLATFORM_LABELS.get(platform_key, PLATFORM_LABELS["tiktok"])
    profile_ctx = format_profile_context(profile)
    return (
        "You are a sharp short-form social media strategist and copy editor.\n"
        f"Evaluate this opening hook for: {platform_desc}.\n"
        f"{profile_ctx}\n"
        f'HOOK:\n"""{hook}"""\n\n'
        "Return ONLY valid JSON with this exact shape:\n"
        "{\n"
        '  "total": 0-100 integer,\n'
        '  "grade": "S"|"A"|"B"|"C"|"D",\n'
        '  "label": "Short 2-3 word verdict (e.g. Scroll-Stopper, Strong Hook, Needs Tension, Weak Opener)",\n'
        '  "summary": "Concise 1-2 sentence critique specific to the hook and platform",\n'
        '  "metrics": [\n'
        '    {"key": "Curiosity Gap", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Clarity & Punch", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Specificity", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Stakes & Emotion", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Scroll Pacing", "score": 0-100, "note": "4-7 word note"},\n'
        '    {"key": "Directness", "score": 0-100, "note": "4-7 word note"}\n'
        "  ],\n"
        '  "signals": [{"kind": "good"|"warn"|"bad", "text": "concrete observation"}],\n'
        '  "highlights": [{"phrase": "exact verbatim substring from hook", "kind": "good"|"bad"|"num"}],\n'
        '  "rewrites": [{"angle": "angle name", "text": "ready-to-post rewritten hook"}]\n'
        "}\n\n"
        "Rubric:\n"
        "- Be honest and calibrated: generic intros ('Hey guys', 'In this video') score 20-45. "
        "Decent hooks score 55-74. Strong hooks score 75-87. Only truly scroll-stopping hooks score 88+.\n"
        "- Catch logical jumps, cliches, overused templates, and vague claims.\n"
        "- Provide 3-6 signals and EXACTLY 3 natural, ready-to-post rewrites (no template splicing).\n"
        "- Highlights must be exact substrings from the hook (good = power/curiosity, bad = filler/cliche, num = concrete proof/numbers).\n"
        "- Grade scale: S (90-100), A (78-89), B (65-77), C (50-64), D (0-49)."
    )


def build_script_questions_prompt(topic: str, platform_key: str, inspiration: str) -> str:
    platform_desc = PLATFORM_LABELS.get(platform_key, PLATFORM_LABELS["tiktok"])
    insp_block = (
        f'\nINSPIRATION SCRIPT (optional reference for pacing/structure):\n"""{inspiration}"""\n'
        if inspiration
        else ""
    )
    return (
        "You are an expert short-form video scriptwriter and retention strategist.\n"
        f"Before writing a script for {platform_desc}, ask EXACTLY 3 sharp, specific clarifying questions "
        "that will make the script sound original, specific, and believable (not generic AI fluff).\n\n"
        f'TOPIC:\n"""{topic}"""\n'
        f"{insp_block}\n"
        "Return ONLY valid JSON with this exact shape:\n"
        "{\n"
        '  "questions": [\n'
        '    {"id": "q1", "question": "Specific short question", "placeholder": "Short example answer"},\n'
        '    {"id": "q2", "question": "Specific short question", "placeholder": "Short example answer"},\n'
        '    {"id": "q3", "question": "Specific short question", "placeholder": "Short example answer"}\n'
        "  ]\n"
        "}\n"
        "- Keep each question under 14 words and directly tied to the topic.\n"
        "- If an inspiration script was provided, make one question about how to adapt its structure or proof."
    )


def build_script_generate_prompt(data: dict[str, Any]) -> str:
    platform_key = data["platform"]
    platform_desc = PLATFORM_LABELS.get(platform_key, PLATFORM_LABELS["tiktok"])
    qa_lines = []
    for item in data.get("answers", []):
        q = str(item.get("question", "")).strip()
        a = str(item.get("answer", "")).strip()
        if q and a:
            qa_lines.append(f"- Q: {q}\n  A: {a}")
    qa_block = "\n".join(qa_lines) if qa_lines else "None provided."

    inspiration = data.get("inspiration", "").strip()
    insp_mode = data.get("inspiration_mode", "structure").strip()
    insp_block = (
        f'\nINSPIRATION SCRIPT (mode: {insp_mode} — borrow structure/pacing/rhythm ONLY, do NOT copy phrases):\n"""{inspiration}"""\n'
        if inspiration
        else "\nINSPIRATION SCRIPT: None provided.\n"
    )

    profile_ctx = format_profile_context(data.get("profile"))
    return (
        "You are an expert short-form video scriptwriter and retention editor.\n"
        f"Write AND review a complete, ready-to-film script for: {platform_desc}.\n"
        f"{profile_ctx}\n"
        f"TOPIC: {data['topic']}\n"
        f"TARGET AUDIENCE & PAIN: {data['audience'] or 'General viewers interested in this topic'}\n"
        f"GOAL / CTA: {data['goal'] or 'Follow for more'}\n"
        f"TARGET LENGTH: {data['length']}\n"
        f"TONE: {data['tone']}\n"
        f"FOLLOW-UP Q&A:\n{qa_block}\n"
        f"{insp_block}\n"
        "Return ONLY valid JSON with this exact shape:\n"
        "{\n"
        '  "title": "Short punchy working title",\n'
        '  "hook": "Exact opening line spoken in first 3 seconds",\n'
        '  "estimated_seconds": 35,\n'
        '  "full_script": "Complete spoken script formatted with line breaks between beats",\n'
        '  "sections": [\n'
        '    {"beat": "Hook", "time": "0–3s", "spoken": "Exact spoken lines", "visual": "Brief b-roll/on-screen text cue"},\n'
        '    {"beat": "Context", "time": "3–8s", "spoken": "...", "visual": "..."},\n'
        '    {"beat": "Core Value", "time": "8–28s", "spoken": "...", "visual": "..."},\n'
        '    {"beat": "Payoff / CTA", "time": "28–35s", "spoken": "...", "visual": "..."}\n'
        "  ],\n"
        '  "review": {\n'
        '    "total": 0-100,\n'
        '    "grade": "S"|"A"|"B"|"C"|"D",\n'
        '    "label": "2-3 word verdict",\n'
        '    "summary": "1-2 sentence honest critique of this script",\n'
        '    "metrics": [\n'
        '      {"key": "Hook Retention", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Pacing & Flow", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Value & Payoff", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Clarity", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "CTA Strength", "score": 0-100, "note": "4-7 word note"}\n'
        "    ],\n"
        '    "notes": ["2-4 sharp delivery/editing tips to make it perform better"]\n'
        "  },\n"
        '  "inspiration_notes": ["If inspiration script was provided, 2-3 notes on what structural/pacing moves were adapted; otherwise empty array"]\n'
        "}\n"
        "Keep spoken language crisp, conversational, and natural to say out loud. Zero cheesy fluff."
    )


def build_script_review_prompt(script: str, platform_key: str, goal: str) -> str:
    platform_desc = PLATFORM_LABELS.get(platform_key, PLATFORM_LABELS["tiktok"])
    return (
        "You are an expert short-form video retention editor and script critic.\n"
        f"Review this EXISTING script for: {platform_desc}.\n"
        f"Goal / CTA: {goal or 'Maximize retention and engagement'}\n\n"
        f'EXISTING SCRIPT:\n"""{script}"""\n\n'
        "Return ONLY valid JSON with this exact shape:\n"
        "{\n"
        '  "title": "Short label summarizing this script",\n'
        '  "hook": "The opening line extracted from the script (or a sharper suggested opener)",\n'
        '  "estimated_seconds": 35,\n'
        '  "full_script": "Your improved, tighter, ready-to-film rewrite of the script",\n'
        '  "sections": [\n'
        '    {"beat": "Improved Hook", "time": "0–3s", "spoken": "Tighter spoken lines", "visual": "Suggested b-roll/on-screen cue"},\n'
        '    {"beat": "Improved Body", "time": "3–25s", "spoken": "...", "visual": "..."},\n'
        '    {"beat": "Improved CTA", "time": "25–35s", "spoken": "...", "visual": "..."}\n'
        "  ],\n"
        '  "review": {\n'
        '    "total": 0-100,\n'
        '    "grade": "S"|"A"|"B"|"C"|"D",\n'
        '    "label": "2-3 word verdict",\n'
        '    "summary": "Honest 1-2 sentence critique of the ORIGINAL script",\n'
        '    "metrics": [\n'
        '      {"key": "Hook Retention", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Pacing & Flow", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Value & Payoff", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "Clarity", "score": 0-100, "note": "4-7 word note"},\n'
        '      {"key": "CTA Strength", "score": 0-100, "note": "4-7 word note"}\n'
        "    ],\n"
        '    "notes": ["3-5 specific fixes: what to cut, move earlier, tighten, or rephrase from the ORIGINAL script"]\n'
        "  },\n"
        '  "inspiration_notes": []\n'
        "}\n"
        "Be honest and calibrated when scoring the ORIGINAL script, then deliver a genuinely tighter improved version."
    )


def call_llm_json(system_prompt: str, user_prompt: str, cfg: dict[str, Any], timeout: int = 55) -> dict[str, Any]:
    if not cfg["api_key"]:
        raise RuntimeError("MISSING_KEY")

    if cfg["provider"] == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{cfg['model']}:generateContent"
        payload = {
            "contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}],
            "generationConfig": {"temperature": 0.5, "responseMimeType": "application/json"},
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "x-goog-api-key": cfg["api_key"]},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Gemini API error ({exc.code}): {detail[:300]}") from exc
        except urllib.error.URLError as exc:
            raise RuntimeError(f"Network error contacting Gemini API: {exc.reason}") from exc
        parts = ((body.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        if not parts or "text" not in parts[0]:
            raise RuntimeError("Gemini response missing text payload.")
        return extract_json(parts[0]["text"])

    url = f"{cfg['base_url']}/chat/completions"
    payload = {
        "model": cfg["model"],
        "temperature": 0.5,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {cfg['api_key']}",
            "User-Agent": "Ariom/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"API error ({exc.code}): {detail[:300]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error contacting API: {exc.reason}") from exc
    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("API returned no choices.")
    content = (choices[0].get("message") or {}).get("content", "")
    if not content:
        raise RuntimeError("API returned empty message content.")
    return extract_json(content)


ALLOWED_TIKTOK_HOSTS = {
    "tiktok.com",
    "www.tiktok.com",
    "m.tiktok.com",
    "vm.tiktok.com",
    "vt.tiktok.com",
}

ALLOWED_YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
}


def detect_media_platform(raw_url: str) -> str | None:
    try:
        parsed = urllib.parse.urlparse(raw_url.strip())
    except Exception:
        return None
    if parsed.scheme not in ("http", "https"):
        return None
    host = (parsed.hostname or "").lower()
    if host in ALLOWED_TIKTOK_HOSTS or host.endswith(".tiktok.com"):
        return "tiktok"
    if host in ALLOWED_YOUTUBE_HOSTS or host.endswith(".youtube.com"):
        return "youtube"
    return None


def is_valid_media_url(raw_url: str) -> bool:
    return detect_media_platform(raw_url) is not None


def safe_filename(title: str, ext: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "", title or "tiktok_media").strip()
    cleaned = re.sub(r"\s+", " ", cleaned)[:80].strip(". ")
    if not cleaned:
        cleaned = "tiktok_media"
    ext = ext.lstrip(".") or "mp4"
    return f"{cleaned}.{ext}"


def get_ffmpeg_exe() -> str | None:
    sys_ff = shutil.which("ffmpeg")
    if sys_ff:
        return sys_ff
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def get_media_capabilities() -> dict[str, Any]:
    ytdlp_bin = shutil.which("yt-dlp")
    has_ytdlp_mod = False
    try:
        import yt_dlp  # noqa: F401
        has_ytdlp_mod = True
    except Exception:
        has_ytdlp_mod = False
    ffmpeg_exe = get_ffmpeg_exe()
    node_exe = shutil.which("node")
    if getattr(sys, "frozen", False):
        yt_dlp_cmd = [sys.executable, "--run-ytdlp"]
    else:
        yt_dlp_cmd = [ytdlp_bin] if ytdlp_bin else [sys.executable, "-m", "yt_dlp"]

    return {
        "yt_dlp": bool(ytdlp_bin or has_ytdlp_mod or getattr(sys, "frozen", False)),
        "yt_dlp_cmd": yt_dlp_cmd,
        "ffmpeg": bool(ffmpeg_exe),
        "ffmpeg_exe": ffmpeg_exe,
        "node_exe": node_exe,
    }


def clean_ytdlp_error(text: str) -> str:
    lines = [
        ln.strip()
        for ln in (text or "").splitlines()
        if ln.strip() and "Deprecated Feature: Support for Python version 3.10" not in ln
    ]
    return "\n".join(lines)[:280] or "Download failed."


def fetch_tiktok_info(url: str, browser_cookies: str = "") -> dict[str, Any]:
    caps = get_media_capabilities()
    if not caps["yt_dlp"]:
        raise RuntimeError("MISSING_YTDLP")

    cmd = [*caps["yt_dlp_cmd"], "--dump-single-json", "--no-warnings", "--no-playlist"]
    if caps.get("node_exe"):
        cmd.extend(["--js-runtimes", "node"])
    cmd.extend(cookie_args_for(browser_cookies))
    cmd.append(url)
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(clean_ytdlp_error(proc.stderr or proc.stdout or "Failed to fetch media info."))

    data = json.loads(proc.stdout)
    by_height: dict[int, dict[str, Any]] = {}
    for f in data.get("formats") or []:
        if not isinstance(f, dict):
            continue
        vcodec = f.get("vcodec") or "none"
        if vcodec == "none":
            continue
        height = f.get("height")
        width = f.get("width")
        if not isinstance(height, int) or height <= 0:
            continue
        has_width = isinstance(width, int) and width > 0
        filesize = f.get("filesize") or f.get("filesize_approx") or 0
        is_h264 = str(vcodec).startswith("avc1") or str(vcodec).startswith("h264")
        has_audio = (f.get("acodec") or "none") != "none"
        score = (1 if is_h264 else 0, 1 if has_audio else 0, int(f.get("tbr") or 0), int(filesize or 0))
        prev = by_height.get(height)
        if prev is None or score > prev["_score"]:
            label = f"{width}×{height}" if has_width else f"{height}p"
            by_height[height] = {
                "width": width if has_width else 0,
                "height": height,
                "label": label,
                "filesize": int(filesize or 0),
                "_score": score,
            }

    qualities = [
        {"width": v["width"], "height": v["height"], "label": v["label"], "filesize": v["filesize"]}
        for v in sorted(by_height.values(), key=lambda x: x["height"])
    ]
    if not qualities:
        w = data.get("width") or 0
        h = data.get("height") or 0
        label = f"{w}×{h}" if (w and h) else (f"{h}p" if h else "Source px")
        qualities = [{"width": int(w or 0), "height": int(h or 0), "label": label, "filesize": 0}]

    return {
        "platform": detect_media_platform(url) or "tiktok",
        "title": data.get("title") or data.get("description") or "Media video",
        "uploader": data.get("uploader") or data.get("creator") or data.get("channel") or "Unknown creator",
        "duration": data.get("duration") or 0,
        "thumbnail": data.get("thumbnail") or "",
        "url": url,
        "ffmpeg": caps["ffmpeg"],
        "qualities": qualities,
    }


def download_media(url: str, fmt: str, max_height: int = 0, browser_cookies: str = "") -> tuple[bytes, str, str]:
    caps = get_media_capabilities()
    if not caps["yt_dlp"]:
        raise RuntimeError("MISSING_YTDLP")
    ffmpeg_exe = caps.get("ffmpeg_exe")
    platform = detect_media_platform(url) or "media"

    with tempfile.TemporaryDirectory(prefix="ariom_") as tmpdir:
        out_tmpl = os.path.join(tmpdir, "%(id)s.%(ext)s")
        if fmt == "mp3" and platform == "youtube":
            # YouTube's audio-only stream contains the full audio track and downloads much faster.
            format_spec = "bestaudio/best"
        elif fmt == "mp4" and max_height > 0:
            hf = f"[height<={max_height}]"
            format_spec = (
                f"best{hf}[vcodec^=avc1][acodec!=none][ext=mp4]/"
                f"best{hf}[ext=mp4][acodec!=none]/"
                f"bv*{hf}[ext=mp4]+ba[ext=m4a]/"
                f"bv*{hf}+ba/"
                f"best{hf}[ext=mp4]/best{hf}/best"
            )
        else:
            format_spec = (
                "best[vcodec^=avc1][acodec!=none][ext=mp4]/"
                "best[ext=mp4][acodec!=none]/"
                "bv*[ext=mp4]+ba[ext=m4a]/"
                "bv*+ba/"
                "best[ext=mp4]/best"
            )

        # For TikTok MP3, download the full video stream first so MP3 includes voiceover + SFX + music.
        cmd = [
            *caps["yt_dlp_cmd"],
            "--no-warnings",
            "--no-playlist",
            "-f",
            format_spec,
            "-o",
            out_tmpl,
        ]
        if fmt == "mp4":
            cmd.extend(["--merge-output-format", "mp4"])
        if ffmpeg_exe:
            cmd.extend(["--ffmpeg-location", ffmpeg_exe])
        if caps.get("node_exe"):
            cmd.extend(["--js-runtimes", "node"])
        cmd.extend(cookie_args_for(browser_cookies))
        cmd.append(url)

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if proc.returncode != 0:
            raise RuntimeError(clean_ytdlp_error(proc.stderr or proc.stdout or "Download failed."))

        files = [f for f in Path(tmpdir).iterdir() if f.is_file() and f.suffix.lower() not in (".part", ".ytdl")]
        if not files:
            raise RuntimeError("No output file produced by yt-dlp.")

        target = max(files, key=lambda p: p.stat().st_size)

        if fmt == "mp3":
            if not ffmpeg_exe:
                raise RuntimeError("ffmpeg is required to extract full MP3 audio from video.")
            mp3_path = Path(tmpdir) / f"{target.stem}_full.mp3"
            ff_cmd = [
                ffmpeg_exe,
                "-y",
                "-i",
                str(target),
                "-vn",
                "-acodec",
                "libmp3lame",
                "-q:a",
                "2",
                str(mp3_path),
            ]
            ff_proc = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=180)
            if ff_proc.returncode != 0 or not mp3_path.is_file():
                err = (ff_proc.stderr or ff_proc.stdout or "MP3 conversion failed.").strip()
                raise RuntimeError(err[:280])
            raw = mp3_path.read_bytes()
            fname = safe_filename(f"{platform}_{target.stem}", "mp3")
            return raw, fname, "audio/mpeg"

        # Ensure MP4 is universally playable (H.264 yuv420p + AAC + faststart)
        if ffmpeg_exe:
            probe = subprocess.run([ffmpeg_exe, "-i", str(target)], capture_output=True, text=True, timeout=20)
            info_text = (probe.stderr or "") + (probe.stdout or "")
            has_h264 = "Video: h264" in info_text
            has_aac = "Audio: aac" in info_text
            is_mp4 = target.suffix.lower() == ".mp4"
            if not (has_h264 and is_mp4 and (has_aac or "Audio:" not in info_text)):
                fixed_path = Path(tmpdir) / f"{target.stem}_h264.mp4"
                ff_cmd = [
                    ffmpeg_exe,
                    "-y",
                    "-i",
                    str(target),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "22",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-movflags",
                    "+faststart",
                    str(fixed_path),
                ]
                ff_proc = subprocess.run(ff_cmd, capture_output=True, text=True, timeout=180)
                if ff_proc.returncode == 0 and fixed_path.is_file():
                    target = fixed_path

        raw = target.read_bytes()
        ext = target.suffix.lower().lstrip(".") or "mp4"
        fname = safe_filename(f"{platform}_{target.stem}", ext)
        mime_map = {
            "mp4": "video/mp4",
            "webm": "video/webm",
        }
        mime = mime_map.get(ext, "application/octet-stream")
        return raw, fname, mime


def extract_json(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned)


def normalize_result(result: dict[str, Any], hook: str, platform_key: str, model: str, provider: str) -> dict[str, Any]:
    total = max(0, min(100, int(round(float(result.get("total", 0))))))
    result["total"] = total
    result["grade"] = score_to_grade(total)
    result["source"] = "ai"
    result["provider"] = provider
    result["model"] = model
    result["text"] = hook
    result["platform"] = platform_key
    result["wc"] = len(hook.split())
    return result


def call_openai(hook: str, platform_key: str, cfg: dict[str, Any], profile: Any = None) -> dict[str, Any]:
    if not cfg["api_key"]:
        raise RuntimeError("MISSING_KEY")

    url = f"{cfg['base_url']}/chat/completions"
    payload = {
        "model": cfg["model"],
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": "You are an expert social media hook critic. Respond strictly with valid JSON."},
            {"role": "user", "content": build_prompt(hook, platform_key, profile)},
        ],
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {cfg['api_key']}",
            "User-Agent": "Ariom/1.0",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"API error ({exc.code}): {detail[:300]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error contacting API: {exc.reason}") from exc

    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("API returned no choices.")
    content = (choices[0].get("message") or {}).get("content", "")
    if not content:
        raise RuntimeError("API returned empty message content.")

    result = extract_json(content)
    return normalize_result(result, hook, platform_key, cfg["model"], "openai")


def call_gemini(hook: str, platform_key: str, cfg: dict[str, Any], profile: Any = None) -> dict[str, Any]:
    if not cfg["api_key"]:
        raise RuntimeError("MISSING_KEY")

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{cfg['model']}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": build_prompt(hook, platform_key, profile)}]}],
        "generationConfig": {
            "temperature": 0.4,
            "responseMimeType": "application/json",
            "responseSchema": GEMINI_RESPONSE_SCHEMA,
        },
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": cfg["api_key"],
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Gemini API error ({exc.code}): {detail[:300]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error contacting Gemini API: {exc.reason}") from exc

    candidates = body.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    if not parts or "text" not in parts[0]:
        raise RuntimeError("Gemini response missing text payload.")

    result = extract_json(parts[0]["text"])
    return normalize_result(result, hook, platform_key, cfg["model"], "gemini")


class AriomHandler(SimpleHTTPRequestHandler):
    def _send_cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        allowed = (
            origin.endswith(".ariom.xyz")
            or origin == "https://ariom.xyz"
            or origin.endswith(".vercel.app")
            or origin.startswith("http://localhost:")
            or origin.startswith("http://127.0.0.1:")
        )
        if origin and allowed:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Expose-Headers", "X-Filename, Content-Disposition")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        raw = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        route = self.path.split("?", 1)[0]
        if route == "/api/status":
            cfg = get_config()
            models = GEMINI_MODELS if cfg["provider"] == "gemini" else OPENAI_MODELS
            if cfg["model"] not in models:
                models = [cfg["model"], *models]
            self._send_json(
                200,
                {
                    "configured": cfg["configured"],
                    "provider": cfg["provider"],
                    "model": cfg["model"],
                    "models": models,
                },
            )
            return
        if route == "/api/tiktok/analytics":
            sb = get_supabase_config()
            if sb["configured"]:
                try:
                    rows = supabase_request(
                        "/rest/v1/tiktok_connections?id=eq.default&select=id,open_id,display_name,username,avatar_url,bio_description,follower_count,following_count,likes_count,video_count,synced_at&limit=1"
                    )
                    conn = rows[0] if isinstance(rows, list) and rows else None
                    if conn:
                        vids = supabase_request(
                            "/rest/v1/tiktok_videos?connection_id=eq.default&select=*&order=create_time.desc&limit=20"
                        )
                        vlist = vids if isinstance(vids, list) else []
                        self._send_json(200, {
                            "oauth_configured": False,
                            "supabase_configured": True,
                            "connected": True,
                            "connection": conn,
                            "videos": vlist,
                            "summary": summarize_tiktok_videos(vlist),
                        })
                        return
                except Exception:
                    pass
            db = read_local_db()
            conn = db.get("tiktok_connection")
            vids = db.get("tiktok_videos") or []
            self._send_json(200, {
                "oauth_configured": False,
                "supabase_configured": sb["configured"],
                "connected": bool(conn),
                "connection": conn,
                "videos": vids,
                "summary": summarize_tiktok_videos(vids),
            })
            return
        if route == "/api/media/status":
            caps = get_media_capabilities()
            self._send_json(
                200,
                {
                    "available": True,
                    "mode": "local",
                    "yt_dlp": caps["yt_dlp"],
                    "ffmpeg": caps["ffmpeg"],
                },
            )
            return
        if route == "/api/profile":
            sb = get_supabase_config()
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            pid = (qs.get("id", ["default"])[0] or "default").strip()
            if sb["configured"]:
                try:
                    rows = supabase_request(
                        f"/rest/v1/creator_profiles?id=eq.{urllib.parse.quote(pid)}&select=*&limit=1"
                    )
                    prof = rows[0] if isinstance(rows, list) and rows else None
                    self._send_json(200, {"storage": "supabase", "configured": True, "profile": prof})
                except Exception as exc:
                    self._send_json(502, {"error": str(exc), "storage": "supabase", "configured": True})
                return
            db = read_local_db()
            self._send_json(200, {"storage": "local-file", "configured": False, "profile": db.get("profiles", {}).get(pid)})
            return
        if route == "/api/history":
            sb = get_supabase_config()
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            pid = (qs.get("profile_id", ["default"])[0] or "default").strip()
            if sb["configured"]:
                try:
                    rows = supabase_request(
                        f"/rest/v1/hook_history?profile_id=eq.{urllib.parse.quote(pid)}&select=*&order=created_at.desc&limit=30"
                    )
                    self._send_json(200, {"storage": "supabase", "configured": True, "items": rows if isinstance(rows, list) else []})
                except Exception as exc:
                    self._send_json(502, {"error": str(exc), "storage": "supabase", "configured": True})
                return
            db = read_local_db()
            items = [i for i in db.get("history", []) if i.get("profile_id", "default") == pid][:30]
            self._send_json(200, {"storage": "local-file", "configured": False, "items": items})
            return
        super().do_GET()

    def do_DELETE(self) -> None:
        route = self.path.split("?", 1)[0]
        if route == "/api/tiktok/analytics":
            sb = get_supabase_config()
            if sb["configured"]:
                try:
                    supabase_request("/rest/v1/tiktok_connections?id=eq.default", method="DELETE")
                except Exception:
                    pass
            db = read_local_db()
            db.pop("tiktok_connection", None)
            db.pop("tiktok_videos", None)
            write_local_db(db)
            self._send_json(200, {"ok": True, "connected": False})
            return
        if route != "/api/history":
            self._send_json(404, {"error": "Not found"})
            return
        sb = get_supabase_config()
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        item_id = (qs.get("id", [""])[0] or "").strip()
        pid = (qs.get("profile_id", ["default"])[0] or "default").strip()
        if sb["configured"]:
            try:
                if item_id:
                    supabase_request(f"/rest/v1/hook_history?id=eq.{urllib.parse.quote(item_id)}", method="DELETE")
                else:
                    supabase_request(f"/rest/v1/hook_history?profile_id=eq.{urllib.parse.quote(pid)}", method="DELETE")
                self._send_json(200, {"storage": "supabase", "configured": True, "ok": True})
            except Exception as exc:
                self._send_json(502, {"error": str(exc)})
            return
        db = read_local_db()
        if item_id:
            db["history"] = [i for i in db.get("history", []) if i.get("id") != item_id]
        else:
            db["history"] = [i for i in db.get("history", []) if i.get("profile_id", "default") != pid]
        write_local_db(db)
        self._send_json(200, {"storage": "local-file", "configured": False, "ok": True})

    def do_POST(self) -> None:
        route = self.path.split("?", 1)[0]
        if route not in ("/api/rate", "/api/script/questions", "/api/script/generate", "/api/script/review", "/api/media/info", "/api/media/download", "/api/profile", "/api/history", "/api/tiktok/public", "/api/tiktok/extract-hook", "/api/video/analyze"):
            self._send_json(404, {"error": "Not found"})
            return

        cfg = get_config()
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length) if content_length > 0 else b"{}"
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        requested_model = str(payload.get("model", "")).strip()
        allowed_models = GEMINI_MODELS if cfg["provider"] == "gemini" else OPENAI_MODELS
        if requested_model and (requested_model in allowed_models or re.fullmatch(r"[a-zA-Z0-9._-]{2,64}", requested_model)):
            cfg = {**cfg, "model": requested_model}

        if route == "/api/video/analyze":
            try:
                res = analyze_video_request(payload, cfg)
                self._send_json(200, res)
            except RuntimeError as exc:
                code = "MISSING_KEY" if str(exc) == "MISSING_KEY" else "VIDEO_ERROR"
                status = 503 if code == "MISSING_KEY" else 400
                self._send_json(status, {"error": str(exc), "code": code})
            except Exception as exc:
                self._send_json(502, {"error": f"Video analysis failed: {exc}", "code": "VIDEO_ERROR"})
            return

        if route == "/api/tiktok/extract-hook":
            video_url = str(payload.get("url", "")).strip()
            caption = str(payload.get("caption", "")).strip()
            browser_cookies = str(payload.get("browser_cookies", "")).strip()
            if not is_valid_media_url(video_url):
                self._send_json(400, {"error": "Enter a valid TikTok or YouTube video URL."})
                return
            try:
                res = extract_hook_from_video(video_url, fallback_caption=caption, browser_cookies=browser_cookies)
                self._send_json(200, res)
            except Exception as exc:
                self._send_json(502, {"error": str(exc)})
            return

        if route == "/api/tiktok/public":
            handle = str(payload.get("handle", "")).strip()
            browser_cookies = str(payload.get("browser_cookies", "")).strip()
            if not handle:
                self._send_json(400, {"error": "Enter your TikTok @handle."})
                return
            try:
                res = sync_public_tiktok_handle(handle, max_count=15, browser_cookies=browser_cookies)
                self._send_json(200, res)
            except Exception as exc:
                self._send_json(502, {"error": str(exc)})
            return

        if route == "/api/profile":
            profile = clean_profile(payload)
            sb = get_supabase_config()
            if sb["configured"]:
                try:
                    rows = supabase_request(
                        "/rest/v1/creator_profiles?on_conflict=id",
                        method="POST",
                        payload=profile,
                        extra_headers={"Prefer": "resolution=merge-duplicates,return=representation"},
                    )
                    saved = rows[0] if isinstance(rows, list) and rows else profile
                    self._send_json(200, {"storage": "supabase", "configured": True, "profile": saved})
                except Exception as exc:
                    self._send_json(502, {"error": str(exc), "storage": "supabase", "configured": True})
                return
            db = read_local_db()
            db.setdefault("profiles", {})[profile["id"]] = profile
            write_local_db(db)
            self._send_json(200, {"storage": "local-file", "configured": False, "profile": profile})
            return

        if route == "/api/history":
            item = {
                "id": str(payload.get("id", f"{os.urandom(4).hex()}"))[:64],
                "profile_id": str(payload.get("profile_id", "default"))[:64],
                "text": str(payload.get("text", "")).strip()[:500],
                "platform": str(payload.get("platform", "tiktok"))[:24],
                "total": max(0, min(100, int(round(float(payload.get("total", 0)))))),
                "grade": str(payload.get("grade", "C"))[:2],
                "model": str(payload.get("model", ""))[:64],
            }
            if not item["text"]:
                self._send_json(400, {"error": "text is required"})
                return
            sb = get_supabase_config()
            if sb["configured"]:
                try:
                    rows = supabase_request(
                        "/rest/v1/hook_history",
                        method="POST",
                        payload=item,
                        extra_headers={"Prefer": "return=representation"},
                    )
                    saved = rows[0] if isinstance(rows, list) and rows else item
                    self._send_json(200, {"storage": "supabase", "configured": True, "item": saved})
                except Exception as exc:
                    self._send_json(502, {"error": str(exc)})
                return
            db = read_local_db()
            hist = db.get("history", [])
            hist.insert(0, item)
            db["history"] = hist[:30]
            write_local_db(db)
            self._send_json(200, {"storage": "local-file", "configured": False, "item": item})
            return

        if route == "/api/media/info":
            url = str(payload.get("url", "")).strip()
            browser_cookies = str(payload.get("browser_cookies", "")).strip()
            if not is_valid_media_url(url):
                self._send_json(400, {"error": "Please enter a valid TikTok or YouTube URL."})
                return
            try:
                info = fetch_tiktok_info(url, browser_cookies=browser_cookies)
                self._send_json(200, info)
            except RuntimeError as exc:
                if str(exc) == "MISSING_YTDLP":
                    self._send_json(503, {"error": "yt-dlp is not installed on the server. Run: pip install yt-dlp", "code": "MISSING_YTDLP"})
                    return
                self._send_json(502, {"error": str(exc), "code": "MEDIA_ERROR"})
            except Exception as exc:
                self._send_json(500, {"error": f"Failed to inspect URL: {exc}", "code": "MEDIA_ERROR"})
            return

        if route == "/api/media/download":
            url = str(payload.get("url", "")).strip()
            fmt = str(payload.get("format", "mp4")).strip().lower()
            browser_cookies = str(payload.get("browser_cookies", "")).strip()
            try:
                max_height = max(0, int(payload.get("max_height") or 0))
            except (TypeError, ValueError):
                max_height = 0
            if fmt not in ("mp4", "mp3"):
                fmt = "mp4"
            if not is_valid_media_url(url):
                self._send_json(400, {"error": "Please enter a valid TikTok or YouTube URL."})
                return
            try:
                raw, fname, mime = download_media(url, fmt, max_height=max_height, browser_cookies=browser_cookies)
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("X-Filename", fname)
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
            except RuntimeError as exc:
                if str(exc) == "MISSING_YTDLP":
                    self._send_json(503, {"error": "yt-dlp is not installed on the server. Run: pip install yt-dlp", "code": "MISSING_YTDLP"})
                    return
                self._send_json(502, {"error": str(exc), "code": "MEDIA_ERROR"})
            except Exception as exc:
                self._send_json(500, {"error": f"Download failed: {exc}", "code": "MEDIA_ERROR"})
            return

        if route == "/api/script/questions":
            topic = str(payload.get("topic", "")).strip()
            platform = str(payload.get("platform", "tiktok")).strip().lower()
            inspiration = str(payload.get("inspiration", "")).strip()[:2500]
            if not topic:
                self._send_json(400, {"error": "Topic is required before generating follow-up questions."})
                return
            if platform not in PLATFORM_LABELS:
                platform = "tiktok"
            try:
                res = call_llm_json(
                    "You are an expert short-form video strategist. Respond strictly with valid JSON.",
                    build_script_questions_prompt(topic, platform, inspiration),
                    cfg,
                )
                res["model"] = cfg["model"]
                res["provider"] = cfg["provider"]
                self._send_json(200, res)
            except RuntimeError as exc:
                code = "MISSING_KEY" if str(exc) == "MISSING_KEY" else "UPSTREAM_ERROR"
                status = 503 if code == "MISSING_KEY" else 502
                self._send_json(status, {"error": str(exc), "code": code})
            except Exception as exc:
                self._send_json(500, {"error": f"Failed to parse AI response: {exc}", "code": "PARSE_ERROR"})
            return

        if route == "/api/script/review":
            script = str(payload.get("script", "")).strip()
            platform = str(payload.get("platform", "tiktok")).strip().lower()
            goal = str(payload.get("goal", "")).strip()[:200]
            if not script:
                self._send_json(400, {"error": "Paste your script to review it."})
                return
            if len(script) > 5000:
                self._send_json(400, {"error": "Script must be 5,000 characters or fewer."})
                return
            if platform not in PLATFORM_LABELS:
                platform = "tiktok"
            try:
                res = call_llm_json(
                    "You are an expert short-form video retention reviewer and editor. Respond strictly with valid JSON.",
                    build_script_review_prompt(script, platform, goal),
                    cfg,
                    timeout=65,
                )
                rev = res.get("review") or {}
                total = max(0, min(100, int(round(float(rev.get("total", 0))))))
                rev["total"] = total
                rev["grade"] = score_to_grade(total)
                res["review"] = rev
                res["model"] = cfg["model"]
                res["provider"] = cfg["provider"]
                res["platform"] = platform
                self._send_json(200, res)
            except RuntimeError as exc:
                code = "MISSING_KEY" if str(exc) == "MISSING_KEY" else "UPSTREAM_ERROR"
                status = 503 if code == "MISSING_KEY" else 502
                self._send_json(status, {"error": str(exc), "code": code})
            except Exception as exc:
                self._send_json(500, {"error": f"Failed to parse AI response: {exc}", "code": "PARSE_ERROR"})
            return

        if route == "/api/script/generate":
            topic = str(payload.get("topic", "")).strip()
            if not topic:
                self._send_json(400, {"error": "Topic is required to generate a script."})
                return
            platform = str(payload.get("platform", "tiktok")).strip().lower()
            if platform not in PLATFORM_LABELS:
                platform = "tiktok"
            data = {
                "topic": topic[:600],
                "audience": str(payload.get("audience", "")).strip()[:300],
                "goal": str(payload.get("goal", "")).strip()[:200],
                "platform": platform,
                "length": str(payload.get("length", "30–60s")).strip()[:40],
                "tone": str(payload.get("tone", "Punchy & direct")).strip()[:60],
                "inspiration": str(payload.get("inspiration", "")).strip()[:3500],
                "inspiration_mode": str(payload.get("inspiration_mode", "structure")).strip()[:40],
                "answers": payload.get("answers") if isinstance(payload.get("answers"), list) else [],
                "profile": payload.get("profile") if isinstance(payload.get("profile"), dict) else None,
            }
            try:
                res = call_llm_json(
                    "You are an expert short-form video scriptwriter and retention reviewer. Respond strictly with valid JSON.",
                    build_script_generate_prompt(data),
                    cfg,
                    timeout=65,
                )
                rev = res.get("review") or {}
                total = max(0, min(100, int(round(float(rev.get("total", 0))))))
                rev["total"] = total
                rev["grade"] = score_to_grade(total)
                res["review"] = rev
                res["model"] = cfg["model"]
                res["provider"] = cfg["provider"]
                res["platform"] = platform
                self._send_json(200, res)
            except RuntimeError as exc:
                code = "MISSING_KEY" if str(exc) == "MISSING_KEY" else "UPSTREAM_ERROR"
                status = 503 if code == "MISSING_KEY" else 502
                self._send_json(status, {"error": str(exc), "code": code})
            except Exception as exc:
                self._send_json(500, {"error": f"Failed to parse AI response: {exc}", "code": "PARSE_ERROR"})
            return

        hook = str(payload.get("hook", "")).strip()
        platform = str(payload.get("platform", "tiktok")).strip().lower()
        if not hook:
            self._send_json(400, {"error": "Hook text is required"})
            return
        if len(hook) > 500:
            self._send_json(400, {"error": "Hook text must be 500 characters or fewer"})
            return
        if platform not in PLATFORM_LABELS:
            platform = "tiktok"

        profile = payload.get("profile") if isinstance(payload.get("profile"), dict) else None
        try:
            if cfg["provider"] == "gemini":
                result = call_gemini(hook, platform, cfg, profile)
            else:
                result = call_openai(hook, platform, cfg, profile)
        except RuntimeError as exc:
            if str(exc) == "MISSING_KEY":
                self._send_json(
                    503,
                    {
                        "error": "API key is not set in .env.",
                        "code": "MISSING_KEY",
                    },
                )
                return
            self._send_json(502, {"error": str(exc), "code": "UPSTREAM_ERROR"})
            return
        except Exception as exc:
            self._send_json(500, {"error": f"Failed to parse AI response: {exc}", "code": "PARSE_ERROR"})
            return

        self._send_json(200, result)

    def log_message(self, format: str, *args: Any) -> None:
        if sys.stdout is not None:
            try:
                sys.stdout.write(f"[Ariom] {self.address_string()} - {format % args}\n")
                sys.stdout.flush()
            except Exception:
                pass


def main() -> None:
    cfg = get_config()
    port = int(os.environ.get("PORT", "8080"))
    handler = partial(AriomHandler, directory=str(ROOT_DIR))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Ariom running at http://localhost:{port}")
    print(
        f"Provider: {cfg['provider']} | model: {cfg['model']} | "
        f"key: {'configured' if cfg['configured'] else 'NOT SET'}"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Ariom server.")
        server.server_close()


if __name__ == "__main__":
    main()
