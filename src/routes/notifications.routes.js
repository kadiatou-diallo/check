import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { boolish, opt, paginationShape } from '../lib/schemas.js';
import { listNotifications, markAllRead, markRead } from '../services/notification.service.js';

const router = Router();
router.use(requirePermission('notifications:read'));

router.get(
  '/',
  validate({
    query: z.object({
      ...paginationShape,
      category: opt(z.enum(['echeances', 'paiements', 'cheques'])),
      priority: opt(z.enum(['BASSE', 'NORMALE', 'HAUTE', 'CRITIQUE'])),
      unread: opt(boolish),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, meta } = await listNotifications(req.user, { ...req.query, unread: req.query.unread === true });
    res.json({ data: items, meta });
  }),
);

router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const { meta } = await listNotifications(req.user, { page: 1, limit: 1 });
    res.json({ data: { unreadCount: meta.unreadCount } });
  }),
);

router.post(
  '/read',
  validate({ body: z.object({ keys: z.array(z.string().min(1).max(200)).min(1).max(200) }) }),
  asyncHandler(async (req, res) => {
    const marked = await markRead(req.user, req.body.keys);
    res.json({ data: { marked } });
  }),
);

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const marked = await markAllRead(req.user);
    res.json({ data: { marked } });
  }),
);

export default router;
