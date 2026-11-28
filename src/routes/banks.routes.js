import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { id, opt, pageMeta, paginate, paginationShape, text } from '../lib/schemas.js';
import { notFound } from '../lib/errors.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';

const router = Router();
const idParam = z.object({ id });

const body = z.object({
  name: z.string().trim().min(2, 'Nom de la banque requis').max(120),
  code: text(30),
  branch: text(120),
  address: text(250),
  notes: text(2000),
});

router.get(
  '/',
  requirePermission('banks:read'),
  validate({ query: z.object({ ...paginationShape, search: z.string().trim().max(100).optional(), archived: opt(z.enum(['true', 'false'])), all: opt(z.enum(['true'])) }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, search, archived, all } = req.query;
    const where = {
      archivedAt: archived === 'true' ? { not: null } : null,
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }, { branch: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.bank.findMany({ where, orderBy: { name: 'asc' }, ...(all ? { take: 500 } : paginate(page, limit)), include: { _count: { select: { cheques: true } } } }),
      prisma.bank.count({ where }),
    ]);
    res.json({ data: items, meta: pageMeta(page, limit, total) });
  }),
);

router.post(
  '/',
  requirePermission('banks:create'),
  validate({ body }),
  asyncHandler(async (req, res) => {
    const bank = await prisma.bank.create({ data: req.body });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.BANK_CREATED, entity: 'Bank', entityId: bank.id, details: { name: bank.name } });
    res.status(201).json({ data: bank });
  }),
);

router.get(
  '/:id',
  requirePermission('banks:read'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const bank = await prisma.bank.findUnique({ where: { id: req.params.id }, include: { _count: { select: { cheques: true } } } });
    if (!bank) throw notFound('Banque introuvable');
    res.json({ data: bank });
  }),
);

router.patch(
  '/:id',
  requirePermission('banks:update'),
  validate({ params: idParam, body: body.partial() }),
  asyncHandler(async (req, res) => {
    const exists = await prisma.bank.findUnique({ where: { id: req.params.id } });
    if (!exists) throw notFound('Banque introuvable');
    const bank = await prisma.bank.update({ where: { id: exists.id }, data: req.body });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.BANK_UPDATED, entity: 'Bank', entityId: bank.id, details: req.body });
    res.json({ data: bank });
  }),
);

const setArchived = (archive) =>
  asyncHandler(async (req, res) => {
    const exists = await prisma.bank.findUnique({ where: { id: req.params.id } });
    if (!exists) throw notFound('Banque introuvable');
    const bank = await prisma.bank.update({ where: { id: exists.id }, data: { archivedAt: archive ? new Date() : null } });
    await logActivity(prisma, { ...actor(req), action: archive ? ACTIONS.BANK_ARCHIVED : ACTIONS.BANK_UNARCHIVED, entity: 'Bank', entityId: bank.id });
    res.json({ data: bank });
  });
router.post('/:id/archive', requirePermission('banks:archive'), validate({ params: idParam }), setArchived(true));
router.post('/:id/unarchive', requirePermission('banks:archive'), validate({ params: idParam }), setArchived(false));

export default router;
