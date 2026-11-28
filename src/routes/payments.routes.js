import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { day, id, opt, pageMeta, paginate, paginationShape } from '../lib/schemas.js';
import { dayToDate } from '../lib/dates.js';
import { serializePayment } from '../services/status.service.js';
import { cancelPayment } from '../services/payment.service.js';

const router = Router();
const userSel = { select: { id: true, firstName: true, lastName: true } };

router.get(
  '/',
  requirePermission('payments:read'),
  validate({ query: z.object({ ...paginationShape, chequeId: opt(id), from: opt(day), to: opt(day), status: opt(z.enum(['CONFIRME', 'ANNULE'])) }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, chequeId, from, to, status } = req.query;
    const where = {
      ...(chequeId ? { chequeId } : {}),
      ...(status ? { status } : {}),
      ...(from || to ? { paidAt: { ...(from ? { gte: dayToDate(from) } : {}), ...(to ? { lte: dayToDate(to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        ...paginate(page, limit),
        include: {
          cheque: { select: { id: true, reference: true, chequeNumber: true, client: { select: { id: true, name: true } } } },
          confirmedBy: userSel,
          documents: { select: { id: true, filename: true, mimeType: true, size: true } },
        },
      }),
      prisma.payment.count({ where }),
    ]);
    res.json({ data: rows.map(serializePayment), meta: pageMeta(page, limit, total) });
  }),
);

router.post(
  '/:id/cancel',
  requirePermission('payments:cancel'),
  validate({ params: z.object({ id }), body: z.object({ reason: z.string().trim().min(3, 'Motif requis').max(500) }) }),
  asyncHandler(async (req, res) => {
    const payment = await cancelPayment({ paymentId: req.params.id, reason: req.body.reason, user: req.user, ip: req.ip });
    res.json({ data: serializePayment(payment) });
  }),
);

export default router;
