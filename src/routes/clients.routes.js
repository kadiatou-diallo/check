import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { boolish, email, id, opt, pageMeta, paginate, paginationShape, text } from '../lib/schemas.js';
import { notFound } from '../lib/errors.js';
import { todayInDakar } from '../lib/dates.js';
import { summarize, serializeCheque } from '../services/status.service.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';

const router = Router();
const idParam = z.object({ id });

const body = z.object({
  name: z.string().trim().min(2, 'Nom ou raison sociale requis').max(160),
  isCompany: boolish.optional(),
  phone: text(40),
  address: text(250),
  email: z.union([email, z.literal(''), z.null()]).optional().transform((v) => (v ? v : v === undefined ? undefined : null)),
  notes: text(2000),
});

router.get(
  '/',
  requirePermission('clients:read'),
  validate({ query: z.object({ ...paginationShape, search: z.string().trim().max(100).optional(), archived: opt(z.enum(['true', 'false'])), all: opt(z.enum(['true'])) }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, search, archived, all } = req.query;
    const where = {
      archivedAt: archived === 'true' ? { not: null } : null,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { phone: { contains: search } }, { email: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.client.findMany({ where, orderBy: { name: 'asc' }, ...(all ? { take: 500 } : paginate(page, limit)), include: { _count: { select: { cheques: true } } } }),
      prisma.client.count({ where }),
    ]);
    res.json({ data: items, meta: pageMeta(page, limit, total) });
  }),
);

router.post(
  '/',
  requirePermission('clients:create'),
  validate({ body }),
  asyncHandler(async (req, res) => {
    const client = await prisma.client.create({ data: { ...req.body, isCompany: req.body.isCompany ?? false } });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.CLIENT_CREATED, entity: 'Client', entityId: client.id, clientId: client.id, details: { name: client.name } });
    res.status(201).json({ data: client });
  }),
);

// Fiche client : statistiques calculées dynamiquement + derniers chèques + historique
router.get(
  '/:id',
  requirePermission('clients:read'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const client = await prisma.client.findUnique({ where: { id: req.params.id } });
    if (!client) throw notFound('Client introuvable');
    const [cheques, history] = await Promise.all([
      prisma.cheque.findMany({
        where: { clientId: client.id, archivedAt: null },
        orderBy: { dueDate: 'desc' },
        include: { bank: { select: { id: true, name: true } } },
      }),
      prisma.activityLog.findMany({
        where: { clientId: client.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { user: { select: { id: true, firstName: true, lastName: true } } },
      }),
    ]);
    res.json({ data: { ...client, stats: summarize(cheques, today), cheques: cheques.slice(0, 50).map((c) => serializeCheque(c, today)), history } });
  }),
);

router.patch(
  '/:id',
  requirePermission('clients:update'),
  validate({ params: idParam, body: body.partial() }),
  asyncHandler(async (req, res) => {
    const exists = await prisma.client.findUnique({ where: { id: req.params.id } });
    if (!exists) throw notFound('Client introuvable');
    const client = await prisma.client.update({ where: { id: exists.id }, data: req.body });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.CLIENT_UPDATED, entity: 'Client', entityId: client.id, clientId: client.id, details: req.body });
    res.json({ data: client });
  }),
);

const setArchived = (archive) =>
  asyncHandler(async (req, res) => {
    const exists = await prisma.client.findUnique({ where: { id: req.params.id } });
    if (!exists) throw notFound('Client introuvable');
    const client = await prisma.client.update({ where: { id: exists.id }, data: { archivedAt: archive ? new Date() : null } });
    await logActivity(prisma, { ...actor(req), action: archive ? ACTIONS.CLIENT_ARCHIVED : ACTIONS.CLIENT_UNARCHIVED, entity: 'Client', entityId: client.id, clientId: client.id });
    res.json({ data: client });
  });
router.post('/:id/archive', requirePermission('clients:archive'), validate({ params: idParam }), setArchived(true));
router.post('/:id/unarchive', requirePermission('clients:archive'), validate({ params: idParam }), setArchived(false));

export default router;
