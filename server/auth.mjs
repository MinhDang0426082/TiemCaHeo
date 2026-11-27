import {
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const COOKIE_NAME = 'tch_session';
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

export async function hashPassword(password) {
  if (
    typeof password !== 'string' ||
    password.length < 12 ||
    password.length > 1024
  ) {
    throw new Error('Mật khẩu cần từ 12 đến 1024 ký tự.');
  }
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length > 1024 || !stored)
    return false;
  const [salt, expected] = stored.split(':');
  if (!/^[0-9a-f]{32}$/.test(salt) || !/^[0-9a-f]{128}$/.test(expected))
    return false;
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + MAX_AGE;
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(tokenHash(token), userId, expiresAt, Date.now());
  return token;
}

export function createUser(db, email, passwordHash, role = 'customer') {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, email, passwordHash, role, Date.now());
  return id;
}

export function sessionCookie(token, secure) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  };
}

export function getSessionUser(db, token) {
  if (!token || token.length > 100) return null;
  return (
    db
      .prepare(
        `SELECT users.id, users.email, users.role FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
      )
      .get(tokenHash(token), Date.now()) ?? null
  );
}

export { COOKIE_NAME };
