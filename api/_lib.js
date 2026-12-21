const DEFAULT_OPENAI_BASE_URL = 'https://codex-everywhere.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
const DEFAULT_GEMINI_MODEL = 'gemini-4-helium';

export const OPENAI_MODELS = [
  'gpt-6-luna',
  'gpt-6.3-astra',
  'gpt-6.2-sol',
  'gpt-6.2-astra',
  'gpt-6.1-terra',
  'gpt-6.1-sol',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-5.6-luna',
  'gpt-5.6-sol',
  'gpt-5.6-terra',
];

export const GEMINI_MODELS = ['gemini-4-helium', 'gemini-3.5-flash-lite'];

export const PLATFORM_LABELS = {
  tiktok: 'TikTok (short-form vertical video, 3-second scroll window, ideal 6-15 spoken words)',
  reels: 'Instagram Reels (short-form vertical video, ideal 6-16 spoken words)',
  shorts: 'YouTube Shorts (fast vertical video, ideal 5-14 spoken words)',
  x: 'X / Twitter Thread (text opener, ideal 8-22 words before the fold)',
  linkedin: "LinkedIn post (professional feed opener, punchy first 1-2 lines before 'see more')",
};

export function getConfig(requestedModel = '') {
  const provider = String(process.env.API_PROVIDER || 'openai').trim().toLowerCase();
  const safeReqModel = /^[a-zA-Z0-9._-]{2,64}$/.test(requestedModel) ? requestedModel : '';

  if (provider === 'gemini') {
    const baseModel = String(process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    const model = safeReqModel || baseModel;
    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const models = GEMINI_MODELS.includes(baseModel) ? GEMINI_MODELS : [baseModel, ...GEMINI_MODELS];
    return { provider: 'gemini', model, apiKey, configured: Boolean(apiKey), models };
  }

  const baseUrl = String(process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL).trim().replace(/\/+$/, '');
  const baseModel = String(process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL).trim() || DEFAULT_OPENAI_MODEL;
  const model = safeReqModel || baseModel;
  const apiKey = String(process.env.OPENAI_API_KEY || '').trim();
  const models = OPENAI_MODELS.includes(baseModel) ? OPENAI_MODELS : [baseModel, ...OPENAI_MODELS];
  return { provider: 'openai', baseUrl, model, apiKey, configured: Boolean(apiKey), models };
}

export function scoreToGrade(score) {
  if (score >= 90) return 'S';
  if (score >= 78) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  return 'D';
}

export function extractJson(text) {
  let cleaned = String(text || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  return JSON.parse(cleaned);
}

export async function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body);
  return {};
}

export function getSupabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  return { url, key, configured: Boolean(url && key) };
}

export async function supabaseRequest(path, options = {}, sb = getSupabaseConfig()) {
  const headers = {
    apikey: sb.key,
    Authorization: `Bearer ${sb.key}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  const resp = await fetch(`${sb.url}${path}`, { ...options, headers });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Supabase error (${resp.status}): ${text.slice(0, 260)}`);
  }
  return text ? JSON.parse(text) : null;
}

export function formatProfileContext(profile, analytics = null) {
  const parts = [];
  if (profile && typeof profile === 'object') {
    if (profile.tiktok_handle) parts.push(`TikTok account: ${profile.tiktok_handle}`);
    if (profile.niche) parts.push(`Niche: ${profile.niche}`);
    if (profile.follower_range) parts.push(`Size: ${profile.follower_range}`);
    if (profile.about) parts.push(`About: ${profile.about}`);
    if (profile.audience) parts.push(`Target audience: ${profile.audience}`);
    if (profile.tone) parts.push(`Preferred tone: ${profile.tone}`);
    if (profile.primary_goal) parts.push(`Primary goal: ${profile.primary_goal}`);
    if (profile.goal_target) parts.push(`90-day target: ${profile.goal_target}`);
    if (profile.post_frequency) parts.push(`Posting cadence: ${profile.post_frequency}`);
    if (profile.bottleneck) parts.push(`Current bottleneck: ${profile.bottleneck}`);
  }
  if (analytics && analytics.connected && analytics.connection) {
    const c = analytics.connection;
    const s = analytics.summary || {};
    parts.push(
      `REAL TIKTOK STATS (official API): @${String(c.username || '').replace(/^@/, '')}, ${Number(c.follower_count || 0).toLocaleString()} followers, ${Number(c.likes_count || 0).toLocaleString()} total likes, ${Number(c.video_count || 0)} videos, avg ${Number(s.avg_views || 0).toLocaleString()} views/video, avg ${Number(s.avg_engagement_rate || 0)}% engagement`
    );
    if (Array.isArray(s.top_videos) && s.top_videos.length > 0) {
      parts.push(
        `Top performing videos: ${s.top_videos.map((v) => `"${v.title}" (${Number(v.view_count || 0).toLocaleString()} views, ${v.eng_rate}%)`).join(' | ')}`
      );
    }
    if (Array.isArray(s.low_videos) && s.low_videos.length > 0) {
      parts.push(
        `Lowest performing videos: ${s.low_videos.map((v) => `"${v.title}" (${Number(v.view_count || 0).toLocaleString()} views, ${v.eng_rate}%)`).join(' | ')}`
      );
    }
  }
  if (parts.length === 0) return '';
  return `\nCREATOR ACCOUNT CONTEXT (tailor feedback, scores & rewrites to this creator's audience, goals, and real performance data):\n- ${parts.join('\n- ')}\n`;
}

export async function callLlmJson(systemPrompt, userPrompt, cfg) {
  if (!cfg.apiKey) {
    const err = new Error('API key is not set in Vercel Environment Variables.');
    err.code = 'MISSING_KEY';
    err.status = 503;
    throw err;
  }

  if (cfg.provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
        generationConfig: { temperature: 0.4, responseMimeType: 'application/json' },
      }),
    });
    const text = await resp.text();
    if (!resp.ok) {
      const err = new Error(`Gemini API error (${resp.status}): ${text.slice(0, 260)}`);
      err.code = 'UPSTREAM_ERROR';
      err.status = 502;
      throw err;
    }
    const body = JSON.parse(text);
    const out = body?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!out) throw new Error('Gemini returned empty response.');
    return extractJson(out);
  }

  const url = `${cfg.baseUrl}/chat/completions`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
      'User-Agent': 'Ariom/1.0',
    },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`API error (${resp.status}): ${text.slice(0, 260)}`);
    err.code = 'UPSTREAM_ERROR';
    err.status = 502;
    throw err;
  }
  const body = JSON.parse(text);
  const out = body?.choices?.[0]?.message?.content || '';
  if (!out) throw new Error('API returned empty response.');
  return extractJson(out);
}
