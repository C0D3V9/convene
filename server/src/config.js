import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

/** Persist a random JWT secret on first boot so tokens survive restarts. */
function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, '.jwt-secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function parseIceServers() {
  if (process.env.ICE_SERVERS) {
    try { return JSON.parse(process.env.ICE_SERVERS); } catch { console.warn('[config] ICE_SERVERS is not valid JSON, using defaults'); }
  }
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    servers.push({ urls: process.env.TURN_URL, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  return servers;
}

export const config = {
  port: Number(process.env.PORT || 4000),
  https: process.env.HTTPS === '1',
  jwtSecret: loadSecret(),
  jwtTtl: process.env.JWT_TTL || '7d',
  maxParticipants: Number(process.env.MAX_PARTICIPANTS || 50),
  maxDatasetBytes: Number(process.env.MAX_DATASET_BYTES || 8 * 1024 * 1024),
  iceServers: parseIceServers(),
  clientDist: path.resolve(ROOT, '..', 'client', 'dist'),
  corsOrigin: process.env.CORS_ORIGIN || true,
};
