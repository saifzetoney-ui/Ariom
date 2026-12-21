import { getTikTokConfig, parseCookies, syncTikTokToSupabase } from './_tt.js';

export default async function handler(req, res) {
  const tt = getTikTokConfig(req);
  const query = req.query || {};
  const error = query.error;
  const code = query.code;
  const state = query.state;

  const back = (params) => {
    const u = new URL(`${tt.origin}/`);
    Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, String(v)));
    res.setHeader('Set-Cookie', 'ariom_tt_state=; Path=/; HttpOnly; Max-Age=0');
    res.writeHead(302, { Location: u.toString() });
    res.end();
  };

  if (error) {
    return back({ tiktok: 'error', reason: query.error_description || error });
  }
  if (!tt.configured) {
    return back({ tiktok: 'error', reason: 'TikTok credentials missing on server' });
  }
  if (!code) {
    return back({ tiktok: 'error', reason: 'Missing authorization code' });
  }

  const cookies = parseCookies(req);
  if (!cookies.ariom_tt_state || cookies.ariom_tt_state !== String(state || '')) {
    return back({ tiktok: 'error', reason: 'Invalid OAuth state, please try again' });
  }

  try {
    const body = new URLSearchParams({
      client_key: tt.clientKey,
      client_secret: tt.clientSecret,
      code: String(code),
      grant_type: 'authorization_code',
      redirect_uri: tt.redirectUri,
    });
    const tokenResp = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const tokenData = await tokenResp.json();
    if (!tokenResp.ok || tokenData.error || !tokenData.access_token) {
      return back({
        tiktok: 'error',
        reason: tokenData.error_description || tokenData.error || `Token exchange failed (${tokenResp.status})`,
      });
    }

    await syncTikTokToSupabase({
      connectionId: 'default',
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || '',
      expiresIn: tokenData.expires_in || 0,
    });

    return back({ tiktok: 'connected' });
  } catch (err) {
    return back({ tiktok: 'error', reason: err.message || 'OAuth callback failed' });
  }
}
