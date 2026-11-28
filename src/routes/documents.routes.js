import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { id, opt } from '../lib/schemas.js';
import { notFound } from '../lib/errors.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';

const router = Router();
const idParam = z.object({ id });

// Téléchargement protégé : authentification + permission, jamais d'URL publique
router.get(
  '/:id/download',
  requirePermission('cheques:read'),
  validate({ params: idParam, query: z.object({ inline: opt(z.enum(['1', 'true'])) }) }),
  asyncHandler(async (req, res) => {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id } });
    if (!doc) throw notFound('Document introuvable');
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Length', doc.size);
    res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.filename)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(doc.data));
  }),
);

router.delete(
  '/:id',
  requirePermission('cheques:documents'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const doc = await prisma.document.findUnique({ where: { id: req.params.id }, select: { id: true, filename: true, kind: true, chequeId: true, cheque: { select: { clientId: true } } } });
    if (!doc) throw notFound('Document introuvable');
    if (doc.kind === 'PREUVE_PAIEMENT') throw notFound('Les preuves de paiement ne peuvent pas être supprimées (traçabilité)');
    await prisma.document.delete({ where: { id: doc.id } });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.DOCUMENT_REMOVED, entity: 'Document', entityId: doc.id, chequeId: doc.chequeId, clientId: doc.cheque?.clientId, details: { filename: doc.filename } });
    res.json({ data: { ok: true } });
  }),
);

export default router;
