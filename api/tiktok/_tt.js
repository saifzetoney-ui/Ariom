import { getSupabaseConfig, supabaseRequest } from '../_lib.js';

export function getTikTokConfig(req) {
  const clientKey = String(process.env.TIKTOK_CLIENT_KEY || '').trim();
  const clientSecret = String(process.env.TIKTOK_CLIENT_SECRET || '').trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'ariom-ten.vercel.app';
  const proto = req.headers['x-forwarded-proto'] || (String(host).startsWith('localhost') ? 'http' : 'https');
  const origin = `${proto}://${host}`;
  const redirectUri = String(process.env.TIKTOK_REDIRECT_URI || `${origin}/api/tiktok/callback`).trim();
  return {
    clientKey,
    clientSecret,
    redirectUri,
    origin,
    configured: Boolean(clientKey && clientSecret),
  };
}

export function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export async function refreshTikTokToken(refreshToken, ttCfg) {
  const body = new URLSearchParams({
    client_key: ttCfg.clientKey,
    client_secret: ttCfg.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  const resp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await resp.json();
  if (!resp.ok || data.error) {
    throw new Error(data.error_description || data.error || `TikTok token refresh failed (${resp.status})`);
  }
  return data;
}

export async function fetchTikTokUser(accessToken) {
  const fields = [
    'open_id',
    'display_name',
    'username',
    'avatar_url',
    'bio_description',
    'follower_count',
    'following_count',
    'likes_count',
    'video_count',
  ].join(',');
  const resp = await fetch(`https://open.tiktokapis.com/v2/user/info/?fields=${encodeURIComponent(fields)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await resp.json();
  if (!resp.ok || (data.error && data.error.code && data.error.code !== 'ok')) {
    throw new Error(data?.error?.message || `TikTok user info failed (${resp.status})`);
  }
  return data?.data?.user || {};
}

export async function fetchTikTokVideos(accessToken, maxCount = 20) {
  const fields = [
    'id',
    'title',
    'duration',
    'cover_image_url',
    'share_url',
    'view_count',
    'like_count',
    'comment_count',
    'share_count',
    'create_time',
  ].join(',');
  const resp = await fetch(`https://open.tiktokapis.com/v2/video/list/?fields=${encodeURIComponent(fields)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ max_count: Math.min(20, Math.max(1, maxCount)) }),
  });
  const data = await resp.json();
  if (!resp.ok || (data.error && data.error.code && data.error.code !== 'ok')) {
    // Video scope might be pending review; degrade gracefully
    return [];
  }
  return Array.isArray(data?.data?.videos) ? data.data.videos : [];
}

export async function syncTikTokToSupabase({ connectionId = 'default', accessToken, refreshToken, expiresIn }) {
  const sb = getSupabaseConfig();
  if (!sb.configured) {
    throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  }

  const user = await fetchTikTokUser(accessToken);
  const videos = await fetchTikTokVideos(accessToken, 20);
  const nowIso = new Date().toISOString();
  const expiresAt = expiresIn ? new Date(Date.now() + Number(expiresIn) * 1000).toISOString() : null;

  const connRow = {
    id: connectionId,
    open_id: String(user.open_id || ''),
    display_name: String(user.display_name || ''),
    username: String(user.username || ''),
    avatar_url: String(user.avatar_url || ''),
    bio_description: String(user.bio_description || ''),
    follower_count: Number(user.follower_count || 0),
    following_count: Number(user.following_count || 0),
    likes_count: Number(user.likes_count || 0),
    video_count: Number(user.video_count || 0),
    access_token: String(accessToken || ''),
    refresh_token: String(refreshToken || ''),
    expires_at: expiresAt,
    synced_at: nowIso,
  };

  await supabaseRequest(
    '/rest/v1/tiktok_connections?on_conflict=id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(connRow),
    },
    sb
  );

  // Sync creator_profiles handle if present or create light profile entry
  if (connRow.username) {
    try {
      const existing = await supabaseRequest(
        `/rest/v1/creator_profiles?id=eq.${encodeURIComponent(connectionId)}&select=id,tiktok_handle,display_name&limit=1`,
        { method: 'GET' },
        sb
      );
      if (Array.isArray(existing) && existing.length > 0) {
        await supabaseRequest(
          `/rest/v1/creator_profiles?id=eq.${encodeURIComponent(connectionId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              tiktok_handle: `@${connRow.username.replace(/^@+/, '')}`,
              display_name: existing[0].display_name || connRow.display_name,
              updated_at: nowIso,
            }),
          },
          sb
        );
      }
    } catch {
      // non-fatal
    }
  }

  if (videos.length > 0) {
    const videoRows = videos.map((v) => ({
      id: String(v.id),
      connection_id: connectionId,
      title: String(v.title || '').slice(0, 500),
      duration: Number(v.duration || 0),
      cover_image_url: String(v.cover_image_url || ''),
      share_url: String(v.share_url || ''),
      view_count: Number(v.view_count || 0),
      like_count: Number(v.like_count || 0),
      comment_count: Number(v.comment_count || 0),
      share_count: Number(v.share_count || 0),
      create_time: Number(v.create_time || 0),
      synced_at: nowIso,
    }));

    await supabaseRequest(
      '/rest/v1/tiktok_videos?on_conflict=id',
      {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(videoRows),
      },
      sb
    );
  }

  const { access_token, refresh_token, ...safeConn } = connRow;
  return { connection: safeConn, videos };
}
