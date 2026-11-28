import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { day, id, opt } from '../lib/schemas.js';
import { badRequest } from '../lib/errors.js';
import { diffDays } from '../lib/dates.js';
import { STATUSES } from '../services/status.service.js';
import { buildReport, writeExcel, writePdf } from '../services/report.service.js';

const router = Router();
router.use(requirePermission('reports:read'));

const query = z
  .object({
    period: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom']).default('monthly'),
    date: opt(day),
    from: opt(day),
    to: opt(day),
    clientId: opt(id),
    bankId: opt(id),
    status: opt(z.enum(STATUSES)),
    format: opt(z.enum(['pdf', 'xlsx'])),
  })
  .superRefine((v, ctx) => {
    if (v.period === 'custom') {
      if (!v.from || !v.to) return ctx.addIssue({ code: 'custom', path: ['from'], message: 'from et to sont requis pour une période personnalisée' });
      if (v.to < v.from) return ctx.addIssue({ code: 'custom', path: ['to'], message: 'to doit être postérieur à from' });
      if (diffDays(v.to, v.from) > 731) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Plage maximale : 2 ans' });
    }
  });

router.get(
  '/',
  validate({ query }),
  asyncHandler(async (req, res) => res.json({ data: await buildReport(req.query) })),
);

router.get(
  '/export',
  validate({ query }),
  asyncHandler(async (req, res) => {
    const format = req.query.format;
    if (!format) throw badRequest('Paramètre format requis : pdf ou xlsx');
    const report = await buildReport(req.query);
    if (format === 'xlsx') return writeExcel(report, res);
    return writePdf(report, res);
  }),
);

export default router;
