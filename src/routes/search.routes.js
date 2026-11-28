import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { can } from '../lib/permissions.js';
import { moneyStr } from '../lib/money.js';

const router = Router();

// Recherche globale (barre du header) : ne renvoie que ce que l'utilisateur a le droit de consulter
router.get(
  '/',
  validate({ query: z.object({ q: z.string().trim().min(2, 'Au moins 2 caractères').max(80) }) }),
  asyncHandler(async (req, res) => {
    const c = { contains: req.query.q, mode: 'insensitive' };
    const [cheques, clients, banks] = await Promise.all([
      can(req.user, 'cheques:read')
        ? prisma.cheque.findMany({
            where: { archivedAt: null, OR: [{ reference: c }, { chequeNumber: c }, { client: { name: c } }] },
            take: 6,
            orderBy: { createdAt: 'desc' },
            select: { id: true, reference: true, chequeNumber: true, amount: true, client: { select: { name: true } } },
          })
        : [],
      can(req.user, 'clients:read')
        ? prisma.client.findMany({ where: { archivedAt: null, OR: [{ name: c }, { phone: c }, { email: c }] }, take: 6, select: { id: true, name: true, phone: true } })
        : [],
      can(req.user, 'banks:read')
        ? prisma.bank.findMany({ where: { archivedAt: null, OR: [{ name: c }, { code: c }, { branch: c }] }, take: 6, select: { id: true, name: true, branch: true } })
        : [],
    ]);
    res.json({ data: { cheques: cheques.map((x) => ({ ...x, amount: moneyStr(x.amount) })), clients, banks } });
  }),
);

export default router;
