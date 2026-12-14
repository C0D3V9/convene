// Starts the Convene server and a free Cloudflare quick tunnel, then prints the
// public HTTPS link and saves it to "public-link.txt" in the project folder.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = process.env.PORT || '4000';
const linkFile = path.join(root, 'public-link.txt');
const children = [];
let closing = false;

const removeLink = () => fs.rmSync(linkFile, { force: true });

function stop(code = 0) {
  if (closing) return;
  closing = true;
  removeLink();
  for (const c of children) c.kill();
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => stop(0));

function findCloudflared() {
  const known = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'cloudflared', 'cloudflared.exe'),
    path.join(process.env.ProgramFiles || '', 'cloudflared', 'cloudflared.exe'),
  ];
  return known.find((f) => fs.existsSync(f)) || 'cloudflared';
}

async function isConvene() {
  try {
    const res = await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch { return false; }
}

removeLink();

if (await isConvene()) {
  console.log('Convene is already running, using it.');
} else {
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.js'], { cwd: path.join(root, 'server'), stdio: 'inherit' });
  server.on('exit', (code) => { if (!closing) { console.error(`The Convene server stopped (${code}).`); stop(1); } });
  children.push(server);
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 500));
    ready = await isConvene();
  }
  if (!ready) { console.error('The Convene server did not start.'); stop(1); }
}

console.log('Opening the public link...');
const tunnel = spawn(findCloudflared(), ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
children.push(tunnel);
tunnel.on('error', () => { console.error('cloudflared is missing. Install it with: winget install Cloudflare.cloudflared'); stop(1); });
tunnel.on('exit', (code) => { if (!closing) { console.error(`The public link closed (${code}). Run this again for a new one.`); stop(1); } });

let link = null;
let connected = false;
let shown = false;
let log = '';
tunnel.stdout.resume();
tunnel.stderr.on('data', (d) => {
  if (shown) return;
  log += d;
  link ??= log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null;
  connected ||= log.includes('Registered tunnel connection');
  if (!link || !connected) return;
  shown = true;
  fs.writeFileSync(linkFile, `${link}\n`);
  console.log(`\n  ==========================================================\n   Share this link:  ${link}\n  ==========================================================\n\n  Keep this window open and the PC awake. Closing it ends the link.\n`);
});
setTimeout(() => { if (!shown) console.error(`Still no link. Last messages from cloudflared:\n${log.slice(-1500)}`); }, 45000).unref();
