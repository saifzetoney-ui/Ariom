import { getSupabaseConfig, parseBody, supabaseRequest } from './_lib.js';

function cleanProfile(raw = {}) {
  const handle = String(raw.tiktok_handle || '').trim().replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '').split(/[/?#]/)[0].replace(/^@+/, '');
  return {
    id: String(raw.id || 'default').trim().slice(0, 64) || 'default',
    tiktok_handle: handle ? `@${handle}` : '',
    display_name: String(raw.display_name || '').trim().slice(0, 80),
    follower_range: String(raw.follower_range || '').trim().slice(0, 40),
    niche: String(raw.niche || '').trim().slice(0, 80),
    about: String(raw.about || '').trim().slice(0, 1000),
    audience: String(raw.audience || '').trim().slice(0, 400),
    tone: String(raw.tone || 'Punchy & direct').trim().slice(0, 60),
    primary_goal: String(raw.primary_goal || '').trim().slice(0, 80),
    goal_target: String(raw.goal_target || '').trim().slice(0, 200),
    post_frequency: String(raw.post_frequency || '').trim().slice(0, 40),
    bottleneck: String(raw.bottleneck || '').trim().slice(0, 300),
    updated_at: new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const sb = getSupabaseConfig();

  if (req.method === 'GET') {
    const id = String(req.query?.id || 'default').trim() || 'default';
    if (!sb.configured) {
      return res.status(200).json({ storage: 'local', configured: false, profile: null });
    }
    try {
      const rows = await supabaseRequest(
        `/rest/v1/creator_profiles?id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
        { method: 'GET' },
        sb
      );
      const profile = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      return res.status(200).json({ storage: 'supabase', configured: true, profile });
    } catch (err) {
      return res.status(502).json({ error: err.message, storage: 'supabase', configured: true });
    }
  }

  if (req.method === 'POST') {
    let payload;
    try {
      payload = await parseBody(req);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    const profile = cleanProfile(payload);
    if (!sb.configured) {
      return res.status(200).json({ storage: 'local', configured: false, profile });
    }
    try {
      const rows = await supabaseRequest(
        '/rest/v1/creator_profiles?on_conflict=id',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(profile),
        },
        sb
      );
      const saved = Array.isArray(rows) && rows.length > 0 ? rows[0] : profile;
      return res.status(200).json({ storage: 'supabase', configured: true, profile: saved });
    } catch (err) {
      return res.status(502).json({ error: err.message, storage: 'supabase', configured: true });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
