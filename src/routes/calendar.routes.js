import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { day, id, opt } from '../lib/schemas.js';
import { badRequest } from '../lib/errors.js';
import { diffDays, dayToDate, todayInDakar } from '../lib/dates.js';
import { computeStatus } from '../services/status.service.js';
import { moneyStr } from '../lib/money.js';

const router = Router();

// Événements du calendrier : une échéance = un événement. Les vues mois/semaine/jour sont gérées côté React
// en demandant simplement la plage [from, to] visible.
router.get(
  '/',
  requirePermission('calendar:read'),
  validate({ query: z.object({ from: day, to: day, clientId: opt(id), bankId: opt(id) }) }),
  asyncHandler(async (req, res) => {
    const { from, to, clientId, bankId } = req.query;
    if (to < from) throw badRequest('La date de fin doit suivre la date de début');
    if (diffDays(to, from) > 93) throw badRequest('Plage maximale : 93 jours');
    const today = todayInDakar();
    const rows = await prisma.cheque.findMany({
      where: { archivedAt: null, dueDate: { gte: dayToDate(from), lte: dayToDate(to) }, ...(clientId ? { clientId } : {}), ...(bankId ? { bankId } : {}) },
      orderBy: [{ dueDate: 'asc' }, { reference: 'asc' }],
      include: { client: { select: { id: true, name: true } }, bank: { select: { id: true, name: true } } },
      take: 2000,
    });
    const events = rows.map((c) => {
      const s = computeStatus(c, today);
      const date = c.dueDate.toISOString().slice(0, 10);
      return {
        id: c.id,
        chequeId: c.id,
        title: `${c.reference} · ${c.client.name}`,
        reference: c.reference,
        client: c.client,
        bank: c.bank,
        start: date,
        end: date,
        allDay: true,
        amount: moneyStr(c.amount),
        remainingAmount: moneyStr(s.remaining),
        status: s.status,
        statusLabel: s.label,
        color: s.color,
        isOverdue: s.isOverdue,
      };
    });
    res.json({ data: events, meta: { from, to, today, count: events.length } });
  }),
);

export default router;
