// Single-process, in-memory callback for a personal ZPLAYER TV.
import http from 'node:http';
import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const loopback = 'http://127.0.0.1:17654';
const token = () => randomBytes(32).toString('base64url');
const valid = value => /^[A-Za-z0-9_-]{43}$/.test(value ?? '');

export function relay(origin = loopback, now = Date.now) {
  const base = new URL(origin);
  if (base.origin !== origin || (origin !== loopback && base.protocol !== 'https:')) {
    throw Error('Set a trusted HTTPS origin without a path or trailing slash.');
  }
  const sessions = new Map();
  const expire = () => {
    for (const [key, entry] of sessions) if (entry.until <= now()) sessions.delete(key);
  };
  const handler = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    const send = (status, body = '') => {
      res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json' });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.headers.host !== base.host || !req.url.startsWith('/') || req.url.startsWith('//')) return send(400);
    let url;
    try { url = new URL(req.url, base); } catch { return send(400); }
    if (url.origin !== origin) return send(400);
    expire();
    const params = url.searchParams;
    const gone = () => send(410, 'This code has expired or was used. Request another code on your TV.');
    if (req.method === 'POST') {
      // Browser pages cannot make these requests cross-origin with custom headers.
      if (req.headers.origin || req.headers['x-zplayer'] !== 'tv') return send(403);
      if (url.pathname === '/start') {
        if (sessions.size >= 32) return send(429);
        const challenge = req.headers['x-challenge'], client = req.headers['x-client'], scopes = req.headers['x-scope'];
        if (!valid(challenge) || !/^[a-f0-9]{32}$/i.test(client ?? '') ||
            !/^[a-z -]{1,500}$/.test(scopes ?? '')) return send(400);
        const state = token(), ticket = token(), secret = token();
        sessions.set(state, { ticket, secret, challenge, client, scopes, until: now() + 300000 });
        return send(201, { state, ticket, secret });
      }
      const entry = sessions.get(req.headers['x-state']);
      if (!entry || req.headers.authorization !== 'Bearer ' + entry.secret) return gone();
      if (url.pathname === '/cancel') {
        sessions.delete(req.headers['x-state']);
        return send(204);
      }
      if (url.pathname === '/poll') {
        if (!entry.result) return send(204);
        sessions.delete(req.headers['x-state']);
        return send(200, entry.result);
      }
    }
    if (req.method === 'GET' && url.pathname === '/callback') {
      const state = params.get('state');
      const entry = sessions.get(state);
      if (!entry || entry.result || !entry.opened || params.getAll('state').length !== 1) return gone();
      const code = params.get('code');
      if (params.has('error')) {
        entry.result = { denied: true };
        return send(200, 'Spotify sign-in cancelled. You can close this tab.');
      }
      if (!code || code.length > 4096 || params.getAll('code').length !== 1) return send(400, 'Missing or invalid Spotify response.');
      entry.result = { code };
      return send(200, 'Authorization received. Check ZPLAYER on your TV to finish signing in. You can close this tab.');
    }
    if (req.method === 'GET' && url.pathname === '/pair') {
      const ticket = params.get('ticket');
      if (!valid(ticket)) return send(400);
      for (const [state, entry] of sessions) {
        if (entry.ticket !== ticket || entry.result) continue;
        const { client, scopes, challenge } = entry;
        entry.opened = true;
        const spotify = new URL('https://accounts.spotify.com/authorize');
        spotify.search = new URLSearchParams({ client_id: client, response_type: 'code',
          redirect_uri: origin + '/callback', scope: scopes, state,
          code_challenge_method: 'S256', code_challenge: challenge });
        res.writeHead(302, { Location: spotify.href });
        return res.end();
      }
      return gone();
    }
    return send(404);
  };
  const timer = setInterval(expire, 10000);
  timer.unref();
  return { handler, close: () => clearInterval(timer) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = process.env.ZPLAYER_RELAY_ORIGIN || loopback;
  const { handler, close } = relay(origin);
  const url = new URL(origin);
  const server = origin === loopback ? http.createServer(handler) :
    https.createServer({ key: readFileSync(process.env.ZPLAYER_TLS_KEY), cert: readFileSync(process.env.ZPLAYER_TLS_CERT) }, handler);
  server.on('close', close);
  server.listen(Number(url.port || 443), origin === loopback ? '127.0.0.1' : process.env.ZPLAYER_BIND || '127.0.0.1',
    () => console.log('ZPLAYER TV pairing relay ready at ' + origin + '. Stop with Ctrl+C.'));
}
