import crypto from 'node:crypto';
import { getTikTokConfig } from './_tt.js';

export default async function handler(req, res) {
  const tt = getTikTokConfig(req);
  if (!tt.configured) {
    return res.status(503).json({
      error: 'TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET are not set in environment variables.',
    });
  }

  const state = crypto.randomBytes(16).toString('hex');
  const scope = 'user.info.basic,user.info.stats,video.list';
  const authUrl = new URL('https://www.tiktok.com/v2/auth/authorize/');
  authUrl.searchParams.set('client_key', tt.clientKey);
  authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', tt.redirectUri);
  authUrl.searchParams.set('state', state);

  const isLocal = tt.origin.startsWith('http://');
  res.setHeader(
    'Set-Cookie',
    `ariom_tt_state=${encodeURIComponent(state)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${isLocal ? '' : '; Secure'}`
  );
  res.writeHead(302, { Location: authUrl.toString() });
  res.end();
}
