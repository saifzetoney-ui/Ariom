import { PLATFORM_LABELS, callLlmJson, formatProfileContext, getConfig, parseBody } from '../_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let payload;
  try {
    payload = await parseBody(req);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const topic = String(payload.topic || '').trim();
  const rawPlatform = String(payload.platform || 'tiktok').trim().toLowerCase();
  const platform = rawPlatform in PLATFORM_LABELS ? rawPlatform : 'tiktok';
  const inspiration = String(payload.inspiration || '').trim().slice(0, 2500);
  const cfg = getConfig(String(payload.model || '').trim());

  if (!topic) return res.status(400).json({ error: 'Topic is required before generating follow-up questions.' });

  const profileCtx = formatProfileContext(payload.profile, payload.analytics);
  const inspBlock = inspiration ? `\nINSPIRATION SCRIPT:\n"""${inspiration}"""\n` : '';
  const prompt = [
    'You are an expert short-form video scriptwriter and retention strategist.',
    `Before writing a script for ${PLATFORM_LABELS[platform]}, ask EXACTLY 3 sharp, specific clarifying questions.`,
    profileCtx,
    `TOPIC:\n"""${topic}"""`,
    inspBlock,
    'Return ONLY valid JSON:',
    '{ "questions": [',
    '  {"id": "q1", "question": "Specific short question", "placeholder": "Short example answer"},',
    '  {"id": "q2", "question": "Specific short question", "placeholder": "Short example answer"},',
    '  {"id": "q3", "question": "Specific short question", "placeholder": "Short example answer"}',
    '] }',
  ].join('\n');

  try {
    const result = await callLlmJson(
      'You are an expert short-form video strategist. Respond strictly with valid JSON.',
      prompt,
      cfg
    );
    result.model = cfg.model;
    result.provider = cfg.provider;
    return res.status(200).json(result);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'PARSE_ERROR' });
  }
}
