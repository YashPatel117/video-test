/**
 * One-time YouTube OAuth (Desktop app, loopback redirect + PKCE). Opens the
 * browser, receives the code on 127.0.0.1, exchanges it, and stores
 * YT_REFRESH_TOKEN in .env (never printed).
 *
 * Needs YT_CLIENT_ID + YT_CLIENT_SECRET in .env (Google Cloud → OAuth client → Desktop app).
 * Usage: npm run auth:youtube [-- --channel <id>]   (credentials prefix from data/channels.json, default YT)
 */
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {env} from '../lib/env';
import {setEnvValue} from '../lib/envfile';
import {parseArgs} from '../lib/cli';
import {channel} from '../lib/runs';
import {YT_SCOPES} from '../lib/youtube';

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function openBrowser(url: string) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]] : ['xdg-open', [url]];
  spawn(cmd, args as string[], {stdio: 'ignore', detached: true}).unref();
}

async function main() {
  const args = parseArgs();
  const cfg = channel(typeof args.channel === 'string' ? args.channel : undefined);
  const P = cfg.youtube;
  const clientId = env(`${P}_CLIENT_ID`);
  const clientSecret = env(`${P}_CLIENT_SECRET`);
  if (!clientId || !clientSecret) throw new Error(`Set ${P}_CLIENT_ID and ${P}_CLIENT_SECRET in .env first (see docs/UPLOADS.md)`);
  console.log(`Channel "${cfg.id}" (${cfg.name}) — credentials ${P}_*`);

  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const code = await new Promise<{code: string; redirect: string}>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname !== '/') return void res.writeHead(404).end();
      const err = u.searchParams.get('error');
      const ok = !err && u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(ok ? '<h2>YouTube connected. You can close this tab.</h2>' : `<h2>Authorization failed: ${err ?? 'state mismatch'}</h2>`);
      server.close();
      if (ok) resolve({code: u.searchParams.get('code')!, redirect: `http://127.0.0.1:${(server.address() as AddressInfo | null)?.port ?? port}`});
      else reject(new Error(`authorization failed: ${err ?? 'state mismatch'}`));
    });
    let port = 0;
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `http://127.0.0.1:${port}`,
        response_type: 'code',
        scope: YT_SCOPES.join(' '),
        access_type: 'offline',
        prompt: 'consent',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      }).toString();
      console.log('Opening the browser for Google sign-in. Choose the account that owns the channel.');
      console.log(`If it does not open, visit:\n${auth.toString()}\n`);
      openBrowser(auth.toString());
    });
    setTimeout(() => {
      server.close();
      reject(new Error('timed out waiting for the browser (5 min)'));
    }, 5 * 60_000).unref();
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      code: code.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: code.redirect,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  const body = (await res.json()) as {refresh_token?: string; scope?: string; error?: string; error_description?: string};
  if (!res.ok || !body.refresh_token) throw new Error(`token exchange failed: ${body.error ?? res.status} ${body.error_description ?? '(no refresh_token returned)'}`);
  setEnvValue(`${P}_REFRESH_TOKEN`, body.refresh_token);
  console.log(`Saved ${P}_REFRESH_TOKEN to .env (scopes: ${body.scope}).`);

  // Show which channel we are connected to.
  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({client_id: clientId, client_secret: clientSecret, refresh_token: body.refresh_token, grant_type: 'refresh_token'}),
  }).then((r) => r.json() as Promise<{access_token?: string}>);
  const ch = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {headers: {Authorization: `Bearer ${tok.access_token}`}}).then(
    (r) => r.json() as Promise<{items?: {id: string; snippet: {title: string}}[]}>,
  );
  const c = ch.items?.[0];
  console.log(c ? `Connected channel: ${c.snippet.title} (${c.id})` : 'Warning: this Google account has no YouTube channel yet.');
}

main().catch((e) => {
  console.error(`auth:youtube failed: ${(e as Error).message}`);
  process.exit(1);
});
