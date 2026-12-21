# Ariom AI

A clean, local-first social media suite for short-form creators:

- **Hook Analyzer** — Score hooks `0–100` across curiosity, clarity, specificity, stakes, pacing, and directness, with exact phrase highlights, AI rewrite angles, and saved iteration history.
- **Script Maker & Reviewer** —
  - **Script Maker**: Guided Q&A builder with AI follow-up questions and optional inspiration script matching.
  - **Script Reviewer**: Paste an existing script for a retention score, line-by-line fixes, and an improved rewrite.
- **Media Downloader** — Download public **TikTok** and **YouTube** videos as playable H.264/AAC **MP4** (with an exact pixel resolution slider) or full-audio **MP3**.

## Setup

1. Copy `.env.example` to `.env` and add your API key (`OPENAI_API_KEY` or `GEMINI_API_KEY`).
2. For the Media Downloader, install `yt-dlp` and `imageio-ffmpeg`:
   ```bash
   pip install yt-dlp imageio-ffmpeg
   ```
   (Node.js is also used automatically by `yt-dlp` for YouTube JS challenges when available.)
3. Start the local server:
   ```bash
   python server.py
   ```
4. Open `http://localhost:8080`.

> The Media Downloader runs on the local server (`yt-dlp` + `ffmpeg`). The hosted Vercel preview has no media engine and shows a local-only notice in the Downloader tab instead.
