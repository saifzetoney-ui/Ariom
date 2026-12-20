import { getSupabaseConfig, parseBody, supabaseRequest } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const sb = getSupabaseConfig();

  if (req.method === 'GET') {
    const profileId = String(req.query?.profile_id || 'default').trim() || 'default';
    if (!sb.configured) {
      return res.status(200).json({ storage: 'local', configured: false, items: [] });
    }
    try {
      const rows = await supabaseRequest(
        `/rest/v1/hook_history?profile_id=eq.${encodeURIComponent(profileId)}&select=*&order=created_at.desc&limit=30`,
        { method: 'GET' },
        sb
      );
      return res.status(200).json({ storage: 'supabase', configured: true, items: Array.isArray(rows) ? rows : [] });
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
    const item = {
      id: String(payload.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`).slice(0, 64),
      profile_id: String(payload.profile_id || 'default').slice(0, 64),
      text: String(payload.text || '').trim().slice(0, 500),
      platform: String(payload.platform || 'tiktok').slice(0, 24),
      total: Math.max(0, Math.min(100, Math.round(Number(payload.total || 0)))),
      grade: String(payload.grade || 'C').slice(0, 2),
      model: String(payload.model || '').slice(0, 64),
    };
    if (!item.text) return res.status(400).json({ error: 'text is required' });
    if (!sb.configured) {
      return res.status(200).json({ storage: 'local', configured: false, item });
    }
    try {
      const rows = await supabaseRequest(
        '/rest/v1/hook_history',
        {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(item),
        },
        sb
      );
      return res.status(200).json({ storage: 'supabase', configured: true, item: Array.isArray(rows) ? rows[0] : item });
    } catch (err) {
      return res.status(502).json({ error: err.message, storage: 'supabase', configured: true });
    }
  }

  if (req.method === 'DELETE') {
    const id = String(req.query?.id || '').trim();
    const profileId = String(req.query?.profile_id || 'default').trim();
    if (!sb.configured) {
      return res.status(200).json({ storage: 'local', configured: false, ok: true });
    }
    try {
      if (id) {
        await supabaseRequest(`/rest/v1/hook_history?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }, sb);
      } else {
        await supabaseRequest(`/rest/v1/hook_history?profile_id=eq.${encodeURIComponent(profileId)}`, { method: 'DELETE' }, sb);
      }
      return res.status(200).json({ storage: 'supabase', configured: true, ok: true });
    } catch (err) {
      return res.status(502).json({ error: err.message, storage: 'supabase', configured: true });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
