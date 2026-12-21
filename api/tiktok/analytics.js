import { getSupabaseConfig, supabaseRequest } from '../_lib.js';
import { getTikTokConfig, refreshTikTokToken, syncTikTokToSupabase } from './_tt.js';

function summarizeVideos(videos = []) {
  if (!Array.isArray(videos) || videos.length === 0) {
    return { avg_views: 0, avg_engagement_rate: 0, top_videos: [], low_videos: [] };
  }
  const enriched = videos.map((v) => {
    const views = Number(v.view_count || 0);
    const eng = Number(v.like_count || 0) + Number(v.comment_count || 0) + Number(v.share_count || 0);
    const eng_rate = views > 0 ? Number(((eng / views) * 100).toFixed(2)) : 0;
    return { ...v, view_count: views, eng_rate };
  });
  const totalViews = enriched.reduce((a, b) => a + b.view_count, 0);
  const avgViews = Math.round(totalViews / enriched.length);
  const avgEng = Number((enriched.reduce((a, b) => a + b.eng_rate, 0) / enriched.length).toFixed(2));
  const sorted = [...enriched].sort((a, b) => b.view_count - a.view_count);
  return {
    avg_views: avgViews,
    avg_engagement_rate: avgEng,
    top_videos: sorted.slice(0, 3).map((v) => ({ title: v.title, view_count: v.view_count, eng_rate: v.eng_rate })),
    low_videos: sorted.slice(-3).reverse().map((v) => ({ title: v.title, view_count: v.view_count, eng_rate: v.eng_rate })),
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const tt = getTikTokConfig(req);
  const sb = getSupabaseConfig();

  if (!sb.configured) {
    return res.status(200).json({
      oauth_configured: tt.configured,
      supabase_configured: false,
      connected: false,
      connection: null,
      videos: [],
      summary: summarizeVideos([]),
    });
  }

  if (req.method === 'DELETE') {
    try {
      await supabaseRequest('/rest/v1/tiktok_connections?id=eq.default', { method: 'DELETE' }, sb);
      return res.status(200).json({ ok: true, connected: false });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const rows = await supabaseRequest(
        '/rest/v1/tiktok_connections?id=eq.default&select=*&limit=1',
        { method: 'GET' },
        sb
      );
      const conn = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      if (!conn || !conn.access_token) {
        return res.status(404).json({ error: 'No TikTok account connected yet.' });
      }
      let accessToken = conn.access_token;
      let refreshToken = conn.refresh_token || '';
      let expiresIn = 0;

      const expMs = conn.expires_at ? Date.parse(conn.expires_at) : 0;
      if (refreshToken && expMs && expMs < Date.now() + 60_000) {
        const refreshed = await refreshTikTokToken(refreshToken, tt);
        accessToken = refreshed.access_token;
        refreshToken = refreshed.refresh_token || refreshToken;
        expiresIn = refreshed.expires_in || 0;
      }

      const synced = await syncTikTokToSupabase({
        connectionId: 'default',
        accessToken,
        refreshToken,
        expiresIn,
      });
      return res.status(200).json({
        oauth_configured: tt.configured,
        supabase_configured: true,
        connected: true,
        connection: synced.connection,
        videos: synced.videos,
        summary: summarizeVideos(synced.videos),
      });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  if (req.method === 'GET') {
    try {
      const rows = await supabaseRequest(
        '/rest/v1/tiktok_connections?id=eq.default&select=id,open_id,display_name,username,avatar_url,bio_description,follower_count,following_count,likes_count,video_count,synced_at&limit=1',
        { method: 'GET' },
        sb
      );
      const conn = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      if (!conn) {
        return res.status(200).json({
          oauth_configured: tt.configured,
          supabase_configured: true,
          connected: false,
          connection: null,
          videos: [],
          summary: summarizeVideos([]),
        });
      }
      const videos = await supabaseRequest(
        '/rest/v1/tiktok_videos?connection_id=eq.default&select=*&order=create_time.desc&limit=20',
        { method: 'GET' },
        sb
      );
      const list = Array.isArray(videos) ? videos : [];
      return res.status(200).json({
        oauth_configured: tt.configured,
        supabase_configured: true,
        connected: true,
        connection: conn,
        videos: list,
        summary: summarizeVideos(list),
      });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
