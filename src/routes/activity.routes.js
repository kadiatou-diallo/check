import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { day, id, opt, pageMeta, paginate, paginationShape } from '../lib/schemas.js';
import { addDays, dayToDate } from '../lib/dates.js';

const router = Router();

router.get(
  '/',
  requirePermission('activity:read'),
  validate({ query: z.object({ ...paginationShape, userId: opt(id), chequeId: opt(id), action: opt(z.string().max(60)), entity: opt(z.string().max(40)), from: opt(day), to: opt(day) }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, userId, chequeId, action, entity, from, to } = req.query;
    const where = {
      ...(userId ? { userId } : {}),
      ...(chequeId ? { chequeId } : {}),
      ...(action ? { action } : {}),
      ...(entity ? { entity } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: dayToDate(from) } : {}), ...(to ? { lt: dayToDate(addDays(to, 1)) } : {}) } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.activityLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...paginate(page, limit),
        include: { user: { select: { id: true, firstName: true, lastName: true, email: true } }, cheque: { select: { reference: true } } },
      }),
      prisma.activityLog.count({ where }),
    ]);
    res.json({ data: items, meta: pageMeta(page, limit, total) });
  }),
);

export default router;
