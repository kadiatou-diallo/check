import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import { email, passwordSchema } from '../lib/schemas.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { DUMMY_HASH, hashPassword, newRefreshToken, sha256, signAccessToken, verifyPassword } from '../lib/security.js';
import { effectivePermissions } from '../lib/permissions.js';
import { env } from '../config/env.js';
import { ACTIONS, logActivity } from '../services/activity.service.js';

const router = Router();

export const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  role: u.role,
  isPrimary: u.isPrimary,
  isActive: u.isActive,
  mustChangePassword: u.mustChangePassword,
  permissions: effectivePermissions(u),
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Trop de tentatives de connexion. Réessayez dans 15 minutes.' } },
});

const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);

router.post(
  '/login',
  loginLimiter,
  validate({ body: z.object({ email, password: z.string().min(1).max(128) }) }),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    const ok = await verifyPassword(req.body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok || !user.isActive) {
      await logActivity(prisma, {
        userId: user?.id ?? null,
        action: ACTIONS.LOGIN_FAILED,
        entity: 'User',
        entityId: user?.id ?? null,
        details: { email: req.body.email, reason: !user || !ok ? 'identifiants' : 'compte désactivé' },
        ip: req.ip,
      });
      throw unauthorized('E-mail ou mot de passe incorrect');
    }

    const refreshToken = newRefreshToken();
    const session = await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        userAgent: (req.headers['user-agent'] || '').slice(0, 250),
        ip: req.ip,
        expiresAt: refreshExpiry(),
      },
    });
    const updated = await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await logActivity(prisma, { userId: user.id, action: ACTIONS.LOGIN, entity: 'User', entityId: user.id, ip: req.ip });

    res.json({
      data: {
        accessToken: signAccessToken({ userId: user.id, sessionId: session.id, role: user.role }),
        refreshToken,
        user: publicUser(updated),
      },
    });
  }),
);

// Rotation du refresh token : chaque jeton n'est utilisable qu'une fois
router.post(
  '/refresh',
  validate({ body: z.object({ refreshToken: z.string().min(20).max(200) }) }),
  asyncHandler(async (req, res) => {
    const session = await prisma.session.findUnique({ where: { tokenHash: sha256(req.body.refreshToken) }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) throw unauthorized('Session expirée, veuillez vous reconnecter');
    if (!session.user.isActive) throw unauthorized('Compte désactivé');

    const refreshToken = newRefreshToken();
    await prisma.session.update({
      where: { id: session.id },
      data: { tokenHash: sha256(refreshToken), expiresAt: refreshExpiry(), lastUsedAt: new Date() },
    });
    res.json({
      data: {
        accessToken: signAccessToken({ userId: session.userId, sessionId: session.id, role: session.user.role }),
        refreshToken,
        user: publicUser(session.user),
      },
    });
  }),
);

router.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    await prisma.session.update({ where: { id: req.sessionId }, data: { revokedAt: new Date() } });
    await logActivity(prisma, { userId: req.user.id, action: ACTIONS.LOGOUT, entity: 'User', entityId: req.user.id, ip: req.ip });
    res.json({ data: { ok: true } });
  }),
);

router.get('/me', authenticate, (req, res) => res.json({ data: publicUser(req.user) }));

router.patch(
  '/me',
  authenticate,
  validate({ body: z.object({ firstName: z.string().trim().min(1).max(80).optional(), lastName: z.string().trim().min(1).max(80).optional() }) }),
  asyncHandler(async (req, res) => {
    const updated = await prisma.user.update({ where: { id: req.user.id }, data: req.body });
    res.json({ data: publicUser(updated) });
  }),
);

router.post(
  '/change-password',
  authenticate,
  validate({ body: z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }) }),
  asyncHandler(async (req, res) => {
    if (!(await verifyPassword(req.body.currentPassword, req.user.passwordHash))) throw badRequest('Mot de passe actuel incorrect');
    if (req.body.currentPassword === req.body.newPassword) throw badRequest('Le nouveau mot de passe doit être différent');

    await prisma.$transaction([
      prisma.user.update({ where: { id: req.user.id }, data: { passwordHash: await hashPassword(req.body.newPassword), mustChangePassword: false } }),
      // révoque toutes les AUTRES sessions
      prisma.session.updateMany({ where: { userId: req.user.id, id: { not: req.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await logActivity(prisma, { userId: req.user.id, action: ACTIONS.PASSWORD_CHANGED, entity: 'User', entityId: req.user.id, ip: req.ip });
    res.json({ data: { ok: true } });
  }),
);

export default router;
