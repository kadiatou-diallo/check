import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { email, id, opt, pageMeta, paginate, paginationShape, passwordSchema } from '../lib/schemas.js';
import { conflict, notFound } from '../lib/errors.js';
import { PERMISSIONS, ADMIN_ONLY, ASSIGNABLE_TO_ASSISTANT, DEFAULT_ASSISTANT_PERMISSIONS, sanitizePermissions } from '../lib/permissions.js';
import { assertCanAssignRole, assertCanManage, assertNotSelf } from '../lib/userRules.js';
import { generateTempPassword, hashPassword } from '../lib/security.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';
import { publicUser } from './auth.routes.js';

const router = Router();
router.use(requirePermission('users:manage'));

const role = z.enum(['ADMINISTRATEUR', 'ASSISTANT']);
const idParam = z.object({ id });

const getUser = async (userId) => {
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u) throw notFound('Utilisateur introuvable');
  return u;
};
const revokeSessions = (userId) => prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });

router.get('/permissions', (_req, res) =>
  res.json({
    data: {
      permissions: Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label, assignableToAssistant: ASSIGNABLE_TO_ASSISTANT.includes(key), adminOnly: ADMIN_ONLY.includes(key) })),
      defaultAssistantPermissions: DEFAULT_ASSISTANT_PERMISSIONS,
    },
  }),
);

router.get(
  '/',
  validate({ query: z.object({ ...paginationShape, search: z.string().trim().max(100).optional(), role: role.optional(), isActive: opt(z.enum(['true', 'false'])) }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, search, role: r } = req.query;
    const where = {
      ...(r ? { role: r } : {}),
      ...(req.query.isActive ? { isActive: req.query.isActive === 'true' } : {}),
      ...(search ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { firstName: { contains: search, mode: 'insensitive' } }, { lastName: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({ where, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], ...paginate(page, limit) }),
      prisma.user.count({ where }),
    ]);
    res.json({ data: items.map(publicUser), meta: pageMeta(page, limit, total) });
  }),
);

router.post(
  '/',
  validate({
    body: z.object({
      email,
      firstName: z.string().trim().min(1).max(80),
      lastName: z.string().trim().min(1).max(80),
      role: role.default('ASSISTANT'),
      password: passwordSchema.optional(),
      permissions: z.array(z.string()).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const b = req.body;
    assertCanAssignRole(req.user, b.role);
    const permissions = sanitizePermissions(b.role, b.permissions ?? DEFAULT_ASSISTANT_PERMISSIONS);
    if (await prisma.user.findUnique({ where: { email: b.email } })) throw conflict('Un compte existe déjà avec cet e-mail');

    const temporaryPassword = b.password ? null : generateTempPassword();
    const user = await prisma.user.create({
      data: {
        email: b.email,
        firstName: b.firstName,
        lastName: b.lastName,
        role: b.role,
        permissions,
        passwordHash: await hashPassword(b.password ?? temporaryPassword),
        mustChangePassword: true,
      },
    });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_CREATED, entity: 'User', entityId: user.id, details: { email: user.email, role: user.role, permissions } });
    // Le mot de passe provisoire n'est renvoyé QU'UNE fois, à l'administrateur qui crée le compte
    res.status(201).json({ data: publicUser(user), ...(temporaryPassword ? { temporaryPassword } : {}) });
  }),
);

router.get('/:id', validate({ params: idParam }), asyncHandler(async (req, res) => res.json({ data: publicUser(await getUser(req.params.id)) })));

router.patch(
  '/:id',
  validate({ params: idParam, body: z.object({ email: email.optional(), firstName: z.string().trim().min(1).max(80).optional(), lastName: z.string().trim().min(1).max(80).optional() }) }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertCanManage(req.user, target);
    if (req.body.email && req.body.email !== target.email && (await prisma.user.findUnique({ where: { email: req.body.email } })))
      throw conflict('Un compte existe déjà avec cet e-mail');
    const updated = await prisma.user.update({ where: { id: target.id }, data: req.body });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_UPDATED, entity: 'User', entityId: target.id, details: req.body });
    res.json({ data: publicUser(updated) });
  }),
);

// Changement de rôle : administrateur principal uniquement, jamais sur soi-même
router.patch(
  '/:id/role',
  validate({ params: idParam, body: z.object({ role }) }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertNotSelf(req.user, target, 'Vous ne pouvez pas modifier votre propre rôle');
    assertCanManage(req.user, target);
    assertCanAssignRole(req.user, req.body.role);
    if (!req.user.isPrimary) assertCanAssignRole(req.user, 'ADMINISTRATEUR'); // seul le principal change les rôles
    const permissions = req.body.role === 'ADMINISTRATEUR' ? [] : target.permissions.length ? target.permissions : DEFAULT_ASSISTANT_PERMISSIONS;
    const updated = await prisma.user.update({ where: { id: target.id }, data: { role: req.body.role, permissions } });
    await revokeSessions(target.id); // le nouveau rôle s'applique à la prochaine connexion
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_ROLE_CHANGED, entity: 'User', entityId: target.id, details: { from: target.role, to: req.body.role } });
    res.json({ data: publicUser(updated) });
  }),
);

router.patch(
  '/:id/permissions',
  validate({ params: idParam, body: z.object({ permissions: z.array(z.string()).max(50) }) }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertNotSelf(req.user, target, 'Vous ne pouvez pas modifier vos propres permissions');
    assertCanManage(req.user, target);
    const permissions = sanitizePermissions(target.role, req.body.permissions);
    const updated = await prisma.user.update({ where: { id: target.id }, data: { permissions } });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_PERMISSIONS_CHANGED, entity: 'User', entityId: target.id, details: { from: target.permissions, to: permissions } });
    res.json({ data: publicUser(updated) });
  }),
);

router.post(
  '/:id/deactivate',
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertNotSelf(req.user, target, 'Vous ne pouvez pas désactiver votre propre compte');
    assertCanManage(req.user, target);
    const updated = await prisma.user.update({ where: { id: target.id }, data: { isActive: false } });
    await revokeSessions(target.id);
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_DEACTIVATED, entity: 'User', entityId: target.id });
    res.json({ data: publicUser(updated) });
  }),
);

router.post(
  '/:id/reactivate',
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertCanManage(req.user, target);
    const updated = await prisma.user.update({ where: { id: target.id }, data: { isActive: true } });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_REACTIVATED, entity: 'User', entityId: target.id });
    res.json({ data: publicUser(updated) });
  }),
);

router.post(
  '/:id/reset-password',
  validate({ params: idParam, body: z.object({ password: passwordSchema.optional() }) }),
  asyncHandler(async (req, res) => {
    const target = await getUser(req.params.id);
    assertNotSelf(req.user, target, 'Utilisez « changer mon mot de passe » pour votre propre compte');
    assertCanManage(req.user, target);
    const temporaryPassword = req.body.password ? null : generateTempPassword();
    await prisma.user.update({ where: { id: target.id }, data: { passwordHash: await hashPassword(req.body.password ?? temporaryPassword), mustChangePassword: true } });
    await revokeSessions(target.id);
    await logActivity(prisma, { ...actor(req), action: ACTIONS.USER_PASSWORD_RESET, entity: 'User', entityId: target.id });
    res.json({ data: { ok: true }, ...(temporaryPassword ? { temporaryPassword } : {}) });
  }),
);

export default router;
