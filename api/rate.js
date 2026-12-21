import { PLATFORM_LABELS, callLlmJson, formatProfileContext, getConfig, parseBody, scoreToGrade } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let payload;
  try {
    payload = await parseBody(req);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const hook = String(payload.hook || '').trim();
  const rawPlatform = String(payload.platform || 'tiktok').trim().toLowerCase();
  const platform = rawPlatform in PLATFORM_LABELS ? rawPlatform : 'tiktok';
  const cfg = getConfig(String(payload.model || '').trim());

  if (!hook) return res.status(400).json({ error: 'Hook text is required' });
  if (hook.length > 500) return res.status(400).json({ error: 'Hook text must be 500 characters or fewer' });

  const profileCtx = formatProfileContext(payload.profile, payload.analytics);
  const prompt = [
    'You are a sharp short-form social media strategist and copy editor.',
    `Evaluate this opening hook for: ${PLATFORM_LABELS[platform]}.`,
    profileCtx,
    `HOOK:\n"""${hook}"""`,
    '',
    'Return ONLY valid JSON with this exact shape:',
    '{',
    '  "total": 0-100 integer,',
    '  "grade": "S"|"A"|"B"|"C"|"D",',
    '  "label": "Short 2-3 word verdict",',
    '  "summary": "Concise 1-2 sentence critique specific to the hook and platform",',
    '  "metrics": [',
    '    {"key": "Curiosity Gap", "score": 0-100, "note": "4-7 word note"},',
    '    {"key": "Clarity & Punch", "score": 0-100, "note": "4-7 word note"},',
    '    {"key": "Specificity", "score": 0-100, "note": "4-7 word note"},',
    '    {"key": "Stakes & Emotion", "score": 0-100, "note": "4-7 word note"},',
    '    {"key": "Scroll Pacing", "score": 0-100, "note": "4-7 word note"},',
    '    {"key": "Directness", "score": 0-100, "note": "4-7 word note"}',
    '  ],',
    '  "signals": [{"kind": "good"|"warn"|"bad", "text": "concrete observation"}],',
    '  "highlights": [{"phrase": "exact verbatim substring from hook", "kind": "good"|"bad"|"num"}],',
    '  "rewrites": [{"angle": "angle name", "text": "ready-to-post rewritten hook"}]',
    '}',
    '',
    'Be honest and calibrated. Catch logical jumps, cliches, and vague claims. Provide 3-6 signals and EXACTLY 3 natural rewrites.',
  ].join('\n');

  try {
    const result = await callLlmJson(
      'You are an expert social media hook critic. Respond strictly with valid JSON.',
      prompt,
      cfg
    );
    const total = Math.max(0, Math.min(100, Math.round(Number(result.total || 0))));
    result.total = total;
    result.grade = scoreToGrade(total);
    result.source = 'ai';
    result.provider = cfg.provider;
    result.model = cfg.model;
    result.text = hook;
    result.platform = platform;
    result.wc = hook.split(/\s+/).filter(Boolean).length;
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'PARSE_ERROR' });
  }
}
