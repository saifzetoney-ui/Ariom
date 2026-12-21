import { PLATFORM_LABELS, callLlmJson, formatProfileContext, getConfig, parseBody, scoreToGrade } from '../_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let payload;
  try {
    payload = await parseBody(req);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const script = String(payload.script || '').trim();
  const rawPlatform = String(payload.platform || 'tiktok').trim().toLowerCase();
  const platform = rawPlatform in PLATFORM_LABELS ? rawPlatform : 'tiktok';
  const goal = String(payload.goal || '').trim().slice(0, 200);
  const cfg = getConfig(String(payload.model || '').trim());

  if (!script) return res.status(400).json({ error: 'Paste your script to review it.' });
  if (script.length > 5000) return res.status(400).json({ error: 'Script must be 5,000 characters or fewer.' });

  const profileCtx = formatProfileContext(payload.profile, payload.analytics);
  const prompt = [
    'You are an expert short-form video retention editor and script critic.',
    `Review this EXISTING script for: ${PLATFORM_LABELS[platform]}.`,
    `Goal / CTA: ${goal || 'Maximize retention and engagement'}`,
    profileCtx,
    `EXISTING SCRIPT:\n"""${script}"""`,
    '',
    'Return ONLY valid JSON with this exact shape:',
    '{',
    '  "title": "Short label summarizing this script",',
    '  "hook": "Opening line or sharper suggested opener",',
    '  "estimated_seconds": 35,',
    '  "full_script": "Improved, tighter, ready-to-film rewrite of the script",',
    '  "sections": [{"beat": "Improved Hook", "time": "0–3s", "spoken": "...", "visual": "..."}],',
    '  "review": {',
    '    "total": 0-100, "grade": "S"|"A"|"B"|"C"|"D", "label": "2-3 word verdict",',
    '    "summary": "Honest 1-2 sentence critique of the ORIGINAL script",',
    '    "metrics": [{"key": "Hook Retention", "score": 0-100, "note": "..."}, {"key": "Pacing & Flow", "score": 0-100, "note": "..."}, {"key": "Value & Payoff", "score": 0-100, "note": "..."}, {"key": "Clarity", "score": 0-100, "note": "..."}, {"key": "CTA Strength", "score": 0-100, "note": "..."}],',
    '    "notes": ["3-5 specific fixes to cut, move earlier, tighten, or rephrase"]',
    '  },',
    '  "inspiration_notes": []',
    '}',
  ].join('\n');

  try {
    const result = await callLlmJson(
      'You are an expert short-form video retention reviewer and editor. Respond strictly with valid JSON.',
      prompt,
      cfg
    );
    const rev = result.review || {};
    const total = Math.max(0, Math.min(100, Math.round(Number(rev.total || 0))));
    rev.total = total;
    rev.grade = scoreToGrade(total);
    result.review = rev;
    result.model = cfg.model;
    result.provider = cfg.provider;
    result.platform = platform;
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'PARSE_ERROR' });
  }
}
