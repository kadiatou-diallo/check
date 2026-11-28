import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const hashPassword = (plain) => bcrypt.hash(plain, env.BCRYPT_ROUNDS);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);
// Hash factice pour égaliser le temps de réponse quand l'e-mail est inconnu
export const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

export const signAccessToken = ({ userId, sessionId, role }) =>
  jwt.sign({ sub: userId, sid: sessionId, role }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL,
    algorithm: 'HS256',
    issuer: 'cheques-api',
  });
export const verifyAccessToken = (token) =>
  jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: 'cheques-api' });

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newRefreshToken = () => crypto.randomBytes(48).toString('base64url');

export function generateTempPassword() {
  const pick = (chars) => chars[crypto.randomInt(chars.length)];
  const all = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const base = [pick('abcdefghijkmnpqrstuvwxyz'), pick('ABCDEFGHJKLMNPQRSTUVWXYZ'), pick('23456789')];
  while (base.length < 14) base.push(pick(all));
  for (let i = base.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }
  return base.join('');
}
