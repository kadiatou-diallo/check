import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';
import { APP_TIMEZONE } from '../lib/dates.js';

const router = Router();
const DEFAULTS = { companyName: 'Gestion des chèques', currency: 'XOF', currencyLabel: 'FCFA' };

const load = async () => {
  const rows = await prisma.setting.findMany();
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])), timezone: APP_TIMEZONE };
};

router.get('/', asyncHandler(async (_req, res) => res.json({ data: await load() })));

router.put(
  '/',
  requirePermission('settings:manage'),
  validate({
    body: z.object({
      companyName: z.string().trim().min(1).max(120).optional(),
      currency: z.string().trim().length(3).toUpperCase().optional(),
      currencyLabel: z.string().trim().min(1).max(10).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    await prisma.$transaction(Object.entries(req.body).map(([key, value]) => prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } })));
    await logActivity(prisma, { ...actor(req), action: ACTIONS.SETTINGS_UPDATED, entity: 'Setting', details: req.body });
    res.json({ data: await load() });
  }),
);

export default router;
