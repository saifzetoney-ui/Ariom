import { getConfig } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const cfg = getConfig();
  return res.status(200).json({
    configured: cfg.configured,
    provider: cfg.provider,
    model: cfg.model,
    models: cfg.models,
  });
}
