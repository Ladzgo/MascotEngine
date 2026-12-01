// npm run yt:auth | yt:upload -- <id> [--privacy private|unlisted|public] [--at ISO] | yt:analytics   (docs/PUBLISH.md)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {finalFile} from '../engine/checks.js';
import {loadChannel} from '../channel/channel.js';
import {langCode} from '../channel/lang.js';
import {loadRetention, saveRetention, RETENTION_FILE} from '../analytics/retention.js';
import {accessToken, authRequest, clientFromEnv, exchangeCode, mergeApi, saveToken, setThumbnail, uploadProblems, uploadVideo, videoAnalytics, videoResource} from './youtube.js';

const root = path.resolve(new URL('../../', import.meta.url).pathname);
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env optional */ }
const TOKEN_FILE = path.join(root, 'data/yt-token.json');
const {positionals, values} = parseArgs({allowPositionals: true, options: {privacy: {type: 'string'}, at: {type: 'string'}}});
const [cmd, id] = positionals;
const die = (m: string): never => { console.error(m); process.exit(1); };
const readJson = (f: string) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };

try {
  const client = clientFromEnv();
  if (cmd === 'auth') {
    // loopback redirect on a free port; the user opens the printed URL in their own browser
    const server = http.createServer();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const redirect = `http://127.0.0.1:${(server.address() as {port: number}).port}`, req = authRequest(client, redirect);
    console.log(`Open this URL in your browser and allow access:\n\n${req.url}\n\nWaiting for Google to redirect back to ${redirect} ...`);
    const code = await new Promise<string>((ok, fail) => server.on('request', (q, res) => {
      const u = new URL(q.url ?? '/', redirect), c = u.searchParams.get('code');
      if (!c && !u.searchParams.get('error')) { res.writeHead(404).end(); return; } // favicon etc.
      const good = c && u.searchParams.get('state') === req.state;
      res.writeHead(good ? 200 : 400, {'Content-Type': 'text/plain'}).end(good ? 'MascotEngine is authorised. You can close this tab.' : 'Authorisation failed; see the terminal.');
      server.close();
      good ? ok(c) : fail(new Error(`auth: ${u.searchParams.get('error') ?? 'state mismatch'}`));
    }));
    saveToken(TOKEN_FILE, await exchangeCode(fetch, client, code, req.verifier, redirect));
    console.log('YT_AUTH_OK token saved to data/yt-token.json (gitignored)');
  } else if (cmd === 'upload') {
    if (!id) die('Usage: npm run yt:upload -- <episode-id> [--privacy private|unlisted|public] [--at ISO]');
    const dir = path.join(root, 'episodes', id), problems = uploadProblems(dir, values);
    if (problems.length) die(`Upload refused:\n${problems.map(p => `  - ${p}`).join('\n')}`);
    const pack = readJson(path.join(dir, 'build/publish.json'));
    const lang = (() => { try { return langCode(loadChannel(readJson(path.join(dir, 'episode.json'))?.channel ?? 'default').language); } catch { return 'en'; } })();
    const resource = videoResource(pack, values, lang), token = await accessToken(fetch, client, TOKEN_FILE);
    console.log(`uploading ${id} as ${resource.status.privacyStatus}${values.at ? ` (public at ${values.at})` : ''}: ${resource.snippet.title}`);
    const {id: videoId} = await uploadVideo(fetch, token, resource, fs.readFileSync(finalFile(dir)));
    fs.writeFileSync(path.join(dir, 'publish.json'), JSON.stringify({videoId, privacy: resource.status.privacyStatus, ...(values.at ? {publishAt: values.at} : {}), title: resource.snippet.title, uploadedAt: new Date().toISOString()}, null, 2) + '\n');
    const thumb = path.join(dir, 'build/thumbnail.png');
    if (fs.existsSync(thumb)) await setThumbnail(fetch, token, videoId, fs.readFileSync(thumb)).catch(e => console.warn(`warning: ${(e as Error).message} (custom thumbnails need a verified channel)`));
    console.log(`YT_UPLOAD_OK https://youtu.be/${videoId} -> episodes/${id}/publish.json`);
  } else if (cmd === 'analytics') {
    const token = await accessToken(fetch, client, TOKEN_FILE), data = loadRetention(RETENTION_FILE);
    let n = 0;
    for (const ep of fs.readdirSync(path.join(root, 'episodes'))) {
      const videoId = readJson(path.join(root, 'episodes', ep, 'publish.json'))?.videoId;
      if (!videoId) continue;
      const a = await videoAnalytics(fetch, token, videoId);
      mergeApi(data, ep, readJson(path.join(root, 'episodes', ep, 'episode.json'))?.title ?? ep, a);
      console.log(`  ${ep}: ${a.views ?? 0} views, ${a.curve ? 'retention curve' : 'no curve yet'}`);
      n++;
    }
    saveRetention(data, RETENTION_FILE);
    console.log(`YT_ANALYTICS_OK ${n} video(s) -> data/retention.json (npm run analytics -- summary)`);
  } else die('Commands: auth | upload <id> | analytics');
} catch (e) { die(`yt ${cmd}: ${(e as Error).message}`); }
