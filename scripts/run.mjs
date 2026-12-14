// Cross-platform runner: `dev` starts the API server (auto-restart) and the Vite
// dev server together; `start-https` starts the production server over HTTPS so
// phones and laptops on the LAN can use their cameras.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const mode = process.argv[2];
const children = [];

function run(name, cwd, args, env = {}) {
  const child = spawn(npm, args, { cwd: path.join(root, cwd), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = name === 'api' ? '\x1b[33m[api]\x1b[0m ' : '\x1b[36m[web]\x1b[0m ';
  const pipe = (stream, out) => stream.on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => out.write(tag + l + '\n')));
  pipe(child.stdout, process.stdout); pipe(child.stderr, process.stderr);
  child.on('exit', (code) => { console.log(`${tag}exited (${code})`); shutdown(code ?? 0); });
  children.push(child);
}

function shutdown(code) {
  for (const c of children) if (!c.killed) c.kill();
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (mode === 'dev') {
  run('api', 'server', ['run', 'dev']);
  run('web', 'client', ['run', 'dev']);
} else if (mode === 'start-https') {
  run('api', 'server', ['start'], { HTTPS: '1' });
} else {
  console.error('usage: node scripts/run.mjs dev|start-https');
  process.exit(1);
}
