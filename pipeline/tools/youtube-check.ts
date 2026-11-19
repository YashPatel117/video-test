/** Checks YouTube credentials: refreshes a token and prints the connected channel. Usage: npm run check:youtube */
import {parseArgs} from '../lib/cli';
import {channel} from '../lib/runs';
import {accessToken, useYoutubeChannel} from '../lib/youtube';

async function main() {
  const a = parseArgs();
  const ch = channel(typeof a.channel === 'string' ? a.channel : undefined);
  useYoutubeChannel(ch.youtube);
  console.log(`channel config: ${ch.id} (${ch.name}), credentials ${ch.youtube}_*`);
  const token = await accessToken();
  const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${token}`).then((r) => r.json() as Promise<{scope?: string}>);
  const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,status&mine=true', {headers: {Authorization: `Bearer ${token}`}});
  const body = (await res.json()) as {items?: {id: string; snippet: {title: string}; status?: {longUploadsStatus?: string}}[]; error?: {message: string}};
  if (!res.ok) throw new Error(`channels.list ${res.status}: ${body.error?.message}`);
  const c = body.items?.[0];
  console.log(`scopes: ${info.scope ?? '?'}`);
  console.log(c ? `channel: ${c.snippet.title} (${c.id}), long uploads: ${c.status?.longUploadsStatus ?? '?'}` : 'no YouTube channel on this account');
}
main().catch((e) => {
  console.error(`check:youtube failed: ${(e as Error).message}`);
  process.exit(1);
});
