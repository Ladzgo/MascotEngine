// Render a spec on the PC (BLENDER_REMOTE), in chunks if needed, for callers with a short time limit (agents):
//   npx tsx src/blender/remote-cli.ts <spec.json> <out.mp4> [--preview] [--frames A-B --no-encode]
// Chunks keep their frames on the PC; a last call without --no-encode encodes the mp4 there and copies it back. Exit 2 = PC unreachable (render locally).
import {chunkArgs, reachable, remoteConfig, renderRemote} from './remote.js';
try { process.loadEnvFile(); } catch { /* .env optional */ }
const [spec, out, ...rest] = process.argv.slice(2);
if (!spec || !out) { console.error('usage: npx tsx src/blender/remote-cli.ts <spec.json> <out.mp4> [--preview] [--frames A-B --no-encode]'); process.exit(1); }
const r = remoteConfig();
if (!r) { console.error('BLENDER_REMOTE is not set in .env'); process.exit(2); }
if (!reachable(r)) { console.error(`${r.host} is unreachable: render locally`); process.exit(2); }
renderRemote(r, spec, out, {preview: rest.includes('--preview'), args: chunkArgs(rest.filter(a => a !== '--preview'))});
