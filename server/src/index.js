import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { Server } from 'socket.io';
import { config, DATA_DIR } from './config.js';
import { authRouter } from './auth.js';
import { apiRouter } from './routes.js';
import { attachSignaling } from './realtime/signaling.js';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: config.corsOrigin }));
app.use(compression());
app.use(express.json({ limit: '12mb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // camera / mic / screen capture are only allowed for this origin
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
  next();
});

app.use('/api/auth', authRouter);
app.use('/api', apiRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built client (production). In development Vite serves it and proxies /api + /socket.io here.
if (fs.existsSync(config.clientDist)) {
  app.use(express.static(config.clientDist, { maxAge: '1h', index: false }));
  app.get(/^(?!\/(api|socket\.io)\/).*/, (_req, res) => res.sendFile(path.join(config.clientDist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error('[http]', err);
  res.status(err.status || 500).json({ error: err.expose ? err.message : 'Server error' });
});

async function createServer() {
  if (!config.https) return http.createServer(app);
  // HTTPS lets phones / other PCs on the LAN use camera + mic (browsers require a secure origin).
  const keyFile = process.env.SSL_KEY || path.join(DATA_DIR, 'dev-key.pem');
  const certFile = process.env.SSL_CERT || path.join(DATA_DIR, 'dev-cert.pem');
  if (!fs.existsSync(keyFile) || !fs.existsSync(certFile)) {
    const selfsigned = (await import('selfsigned')).default;
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'convene.local' }], { days: 365, keySize: 2048 });
    fs.writeFileSync(keyFile, pems.private);
    fs.writeFileSync(certFile, pems.cert);
    console.log('[https] generated a self-signed development certificate');
  }
  return https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, app);
}

const server = await createServer();
const io = new Server(server, {
  cors: { origin: config.corsOrigin },
  maxHttpBufferSize: config.maxDatasetBytes + 512 * 1024,
  pingInterval: 10000,
  pingTimeout: 15000,
});
attachSignaling(io);

server.listen(config.port, () => {
  const proto = config.https ? 'https' : 'http';
  const lan = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `${proto}://${i.address}:${config.port}`);
  console.log(`\n  Convene server ready on ${proto}://localhost:${config.port}`);
  if (lan.length) console.log(`  LAN: ${lan.join('  ')}${config.https ? '' : '  (camera needs HTTPS off-localhost: set HTTPS=1)'}`);
  console.log('');
});

const shutdown = () => { io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
