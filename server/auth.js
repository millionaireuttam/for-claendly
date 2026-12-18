import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { q } from './db.js';

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
if (!process.env.JWT_SECRET) console.warn('[auth] JWT_SECRET not set; using an insecure development secret.');

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 64).toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(':') || !pw) return false; // accounts made with a phone code have no password
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = scryptSync(pw, salt, 64);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const signToken = (user) => jwt.sign({ uid: user.id }, SECRET, { expiresIn: '30d' });

/** The signed-in user's id if the request carries a valid token, else null (never throws). */
export function userIdFromRequest(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try { return jwt.verify(token, SECRET).uid ?? null; } catch { return null; }
}

export async function requireAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    const { uid } = jwt.verify(token, SECRET);
    const user = await q.get('SELECT * FROM users WHERE id = ?', uid);
    if (!user) throw new Error('no user');
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Not authenticated' });
  }
}

export const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, username: u.username,
  timezone: u.timezone, phone: u.phone, welcome_message: u.welcome_message,
  login_phone: u.login_phone || null, has_password: !!u.password_hash,
  email_confirmed: u.email_confirmed == null ? null : Number(u.email_confirmed) === 1,
});
