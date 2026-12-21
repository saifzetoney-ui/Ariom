// Media downloads need yt-dlp + ffmpeg and long-running processes, so they only run in the local server (server.py).
// The hosted site probes this endpoint to switch the downloader into its local-only state instead of failing.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    available: false,
    mode: 'local-only',
    yt_dlp: false,
    ffmpeg: false,
    message: 'Media downloads run in the local app. Start the local server with python server.py and open http://localhost:8080.',
  });
}
