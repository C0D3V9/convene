import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { nanoid } from 'nanoid';
import { config } from './config.js';
import { store } from './db.js';

const AVATAR_COLORS = ['#6d8cff', '#ff8a5b', '#2ec4a6', '#f5b83d', '#e86aa6', '#4fb860', '#a28bff', '#ef6b6b', '#38b6e0', '#c58cf0'];
export const pickColor = (seed = '') => AVATAR_COLORS[[...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR_COLORS.length];

export const signToken = (user) => jwt.sign({ sub: user.id, name: user.name, color: user.color, kind: 'user' }, config.jwtSecret, { expiresIn: config.jwtTtl });
export const signGuestToken = (name) => {
  const id = `guest_${nanoid(10)}`;
  return { id, token: jwt.sign({ sub: id, name, color: pickColor(id), kind: 'guest' }, config.jwtSecret, { expiresIn: '1d' }) };
};

/** Returns the identity in a token, or null. Guests are valid identities but have no DB row. */
export function verifyToken(token) {
  if (!token) return null;
  try {
    const p = jwt.verify(token, config.jwtSecret);
    if (p.kind === 'user') {
      const user = store.userById(p.sub);
      return user ? { id: user.id, name: user.name, color: user.color, email: user.email, guest: false } : null;
    }
    return { id: p.sub, name: p.name, color: p.color, guest: true };
  } catch {
    return null;
  }
}

const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || null;

export function optionalAuth(req, _res, next) {
  req.user = verifyToken(bearer(req));
  next();
}
export function requireUser(req, res, next) {
  const user = verifyToken(bearer(req));
  if (!user || user.guest) return res.status(401).json({ error: 'Sign in required' });
  req.user = user;
  next();
}

const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const authRouter = Router();

authRouter.post('/register', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = cleanName(req.body?.name);
  const password = String(req.body?.password || '');
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (store.userByEmail(email)) return res.status(409).json({ error: 'An account with this email already exists' });

  const user = { id: `u_${nanoid(12)}`, email, name, color: pickColor(email), passwordHash: await bcrypt.hash(password, 11) };
  store.createUser(user);
  res.status(201).json({ token: signToken(user), user: { id: user.id, email, name, color: user.color, guest: false } });
});

authRouter.post('/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const row = store.userByEmail(email);
  const ok = row && (await bcrypt.compare(String(req.body?.password || ''), row.password_hash));
  if (!ok) return res.status(401).json({ error: 'Incorrect email or password' });
  res.json({ token: signToken(row), user: { id: row.id, email: row.email, name: row.name, color: row.color, guest: false } });
});

authRouter.post('/guest', (req, res) => {
  const name = cleanName(req.body?.name);
  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
  const { id, token } = signGuestToken(name);
  res.json({ token, user: { id, name, color: pickColor(id), guest: true } });
});

authRouter.get('/me', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  res.json({ user: req.user });
});

authRouter.patch('/me', requireUser, (req, res) => {
  const name = cleanName(req.body?.name);
  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
  store.renameUser(req.user.id, name);
  const user = store.userById(req.user.id);
  res.json({ token: signToken(user), user: { ...user, guest: false } });
});
