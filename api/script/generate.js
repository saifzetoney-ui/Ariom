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

  const topic = String(payload.topic || '').trim().slice(0, 600);
  if (!topic) return res.status(400).json({ error: 'Topic is required to generate a script.' });

  const rawPlatform = String(payload.platform || 'tiktok').trim().toLowerCase();
  const platform = rawPlatform in PLATFORM_LABELS ? rawPlatform : 'tiktok';
  const audience = String(payload.audience || '').trim().slice(0, 300);
  const goal = String(payload.goal || '').trim().slice(0, 200);
  const length = String(payload.length || '30–60s').trim().slice(0, 40);
  const tone = String(payload.tone || 'Punchy & direct').trim().slice(0, 60);
  const inspiration = String(payload.inspiration || '').trim().slice(0, 3500);
  const inspirationMode = String(payload.inspiration_mode || 'structure').trim().slice(0, 40);
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  const cfg = getConfig(String(payload.model || '').trim());

  const qaBlock =
    answers
      .filter((a) => a && String(a.question || '').trim() && String(a.answer || '').trim())
      .map((a) => `- Q: ${a.question}\n  A: ${a.answer}`)
      .join('\n') || 'None provided.';

  const inspBlock = inspiration
    ? `\nINSPIRATION SCRIPT (mode: ${inspirationMode} — borrow structure/pacing ONLY, do NOT copy phrases):\n"""${inspiration}"""\n`
    : '\nINSPIRATION SCRIPT: None provided.\n';

  const profileCtx = formatProfileContext(payload.profile, payload.analytics);
  const prompt = [
    'You are an expert short-form video scriptwriter and retention editor.',
    `Write AND review a complete, ready-to-film script for: ${PLATFORM_LABELS[platform]}.`,
    profileCtx,
    `TOPIC: ${topic}`,
    `TARGET AUDIENCE & PAIN: ${audience || 'General viewers interested in this topic'}`,
    `GOAL / CTA: ${goal || 'Follow for more'}`,
    `TARGET LENGTH: ${length}`,
    `TONE: ${tone}`,
    `FOLLOW-UP Q&A:\n${qaBlock}`,
    inspBlock,
    'Return ONLY valid JSON with this exact shape:',
    '{',
    '  "title": "Short punchy working title",',
    '  "hook": "Exact opening line spoken in first 3 seconds",',
    '  "estimated_seconds": 35,',
    '  "full_script": "Complete spoken script formatted with line breaks between beats",',
    '  "sections": [{"beat": "Hook", "time": "0–3s", "spoken": "...", "visual": "..."}],',
    '  "review": {',
    '    "total": 0-100, "grade": "S"|"A"|"B"|"C"|"D", "label": "2-3 word verdict",',
    '    "summary": "1-2 sentence critique",',
    '    "metrics": [{"key": "Hook Retention", "score": 0-100, "note": "..."}, {"key": "Pacing & Flow", "score": 0-100, "note": "..."}, {"key": "Value & Payoff", "score": 0-100, "note": "..."}, {"key": "Clarity", "score": 0-100, "note": "..."}, {"key": "CTA Strength", "score": 0-100, "note": "..."}],',
    '    "notes": ["2-4 sharp delivery/editing tips"]',
    '  },',
    '  "inspiration_notes": ["2-3 notes on what was adapted if inspiration script was provided; otherwise empty array"]',
    '}',
  ].join('\n');

  try {
    const result = await callLlmJson(
      'You are an expert short-form video scriptwriter and retention reviewer. Respond strictly with valid JSON.',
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
