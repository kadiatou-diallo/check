import { Router } from 'express';
import { z } from 'zod';
import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { uploadSingle } from '../middleware/upload.js';
import { boolish, day, id, money, opt, pageMeta, paginate, paginationShape, text } from '../lib/schemas.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { D, formatAmount, moneyStr } from '../lib/money.js';
import { dateToDay, dayToDate, todayInDakar } from '../lib/dates.js';
import { STATUSES, buildStatusWhere, serializeCheque, serializePayment } from '../services/status.service.js';
import { ACTIONS, actor, logActivity } from '../services/activity.service.js';
import { notifyEvent } from '../services/notification.service.js';
import { nextChequeReference } from '../services/reference.service.js';
import { registerPayment } from '../services/payment.service.js';

const router = Router();
const idParam = z.object({ id });

const chequeInclude = { client: { select: { id: true, name: true } }, bank: { select: { id: true, name: true } } };
const userSel = { select: { id: true, firstName: true, lastName: true } };

const baseShape = {
  chequeNumber: z.string().trim().min(1, 'Numéro de chèque requis').max(50),
  clientId: id,
  bankId: id,
  amount: money,
  registeredAt: opt(day),
  issueDate: z.preprocess((v) => (v === '' ? null : v), day.nullish()),
  dueDate: day,
  description: text(1000),
  notes: text(2000),
};
const createSchema = z.object(baseShape).refine((v) => !v.issueDate || v.issueDate <= v.dueDate, { path: ['issueDate'], message: "La date d'émission doit précéder l'échéance" });
const updateSchema = z.object(baseShape).partial();

const snapshot = (c) => ({
  chequeNumber: c.chequeNumber,
  clientId: c.clientId,
  bankId: c.bankId,
  amount: moneyStr(c.amount),
  registeredAt: dateToDay(c.registeredAt),
  issueDate: c.issueDate ? dateToDay(c.issueDate) : null,
  dueDate: dateToDay(c.dueDate),
  description: c.description ?? null,
  notes: c.notes ?? null,
});

const listQuery = z
  .object({
    ...paginationShape,
    search: z.string().trim().max(100).optional(),
    status: opt(z.enum(STATUSES)),
    clientId: opt(id),
    bankId: opt(id),
    dueFrom: opt(day),
    dueTo: opt(day),
    minAmount: opt(money),
    maxAmount: opt(money),
    archived: opt(z.enum(['true', 'false', 'all'])),
    sortBy: z.enum(['dueDate', 'amount', 'createdAt', 'reference', 'registeredAt']).default('dueDate'),
    order: z.enum(['asc', 'desc']).default('asc'),
  });

export function buildListWhere(q, today, amountRef) {
  const AND = [q.archived === 'true' ? { archivedAt: { not: null } } : q.archived === 'all' ? {} : { archivedAt: null }];
  if (q.status) AND.push(buildStatusWhere(q.status, today, amountRef));
  if (q.clientId) AND.push({ clientId: q.clientId });
  if (q.bankId) AND.push({ bankId: q.bankId });
  if (q.dueFrom || q.dueTo) AND.push({ dueDate: { ...(q.dueFrom ? { gte: dayToDate(q.dueFrom) } : {}), ...(q.dueTo ? { lte: dayToDate(q.dueTo) } : {}) } });
  if (q.minAmount || q.maxAmount) AND.push({ amount: { ...(q.minAmount ? { gte: q.minAmount } : {}), ...(q.maxAmount ? { lte: q.maxAmount } : {}) } });
  if (q.search) {
    const c = { contains: q.search, mode: 'insensitive' };
    AND.push({ OR: [{ reference: c }, { chequeNumber: c }, { description: c }, { client: { name: c } }, { bank: { name: c } }] });
  }
  return { AND };
}

router.get(
  '/',
  requirePermission('cheques:read'),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const q = req.query;
    const where = buildListWhere(q, today, prisma.cheque.fields.amount);
    const [rows, total] = await Promise.all([
      prisma.cheque.findMany({ where, include: chequeInclude, orderBy: [{ [q.sortBy]: q.order }, { id: 'asc' }], ...paginate(q.page, q.limit) }),
      prisma.cheque.count({ where }),
    ]);
    res.json({ data: rows.map((c) => serializeCheque(c, today)), meta: pageMeta(q.page, q.limit, total) });
  }),
);

router.post(
  '/',
  requirePermission('cheques:create'),
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const b = req.body;
    const cheque = await prisma.$transaction(async (tx) => {
      const client = await tx.client.findUnique({ where: { id: b.clientId } });
      if (!client || client.archivedAt) throw badRequest('Client introuvable ou archivé');
      const bank = await tx.bank.findUnique({ where: { id: b.bankId } });
      if (!bank || bank.archivedAt) throw badRequest('Banque introuvable ou archivée');
      const dup = await tx.cheque.findUnique({ where: { bankId_chequeNumber: { bankId: b.bankId, chequeNumber: b.chequeNumber } } });
      if (dup) throw conflict(`Le chèque n° ${b.chequeNumber} existe déjà pour cette banque (${dup.reference})`);

      const reference = await nextChequeReference(tx);
      const created = await tx.cheque.create({
        data: {
          reference,
          chequeNumber: b.chequeNumber,
          clientId: b.clientId,
          bankId: b.bankId,
          amount: b.amount,
          registeredAt: dayToDate(b.registeredAt ?? today),
          issueDate: b.issueDate ? dayToDate(b.issueDate) : null,
          dueDate: dayToDate(b.dueDate),
          description: b.description ?? null,
          notes: b.notes ?? null,
          createdById: req.user.id,
          updatedById: req.user.id,
        },
        include: chequeInclude,
      });
      await logActivity(tx, { ...actor(req), action: ACTIONS.CHEQUE_CREATED, entity: 'Cheque', entityId: created.id, chequeId: created.id, clientId: created.clientId, details: { reference, amount: b.amount, dueDate: b.dueDate } });
      await notifyEvent(tx, {
        key: `evt:CREATED:${created.id}`,
        type: 'CHEQUE_CREE',
        title: `Nouveau chèque enregistré : ${reference}`,
        message: `Chèque n° ${b.chequeNumber} de ${client.name} (${bank.name}) : ${formatAmount(b.amount)}, échéance le ${b.dueDate}.`,
        priority: 'NORMALE',
        chequeId: created.id,
      });
      return created;
    }, TX_OPTIONS);
    res.status(201).json({ data: serializeCheque(cheque, today) });
  }),
);

// Fiche détaillée : chèque + client + banque + paiements + documents + historique
router.get(
  '/:id',
  requirePermission('cheques:read'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const cheque = await prisma.cheque.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        bank: true,
        createdBy: userSel,
        updatedBy: userSel,
        payments: {
          orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
          include: { confirmedBy: userSel, cancelledBy: userSel, documents: { select: { id: true, filename: true, mimeType: true, size: true, createdAt: true } } },
        },
        documents: { where: { paymentId: null }, orderBy: { createdAt: 'desc' }, select: { id: true, kind: true, filename: true, mimeType: true, size: true, createdAt: true, uploadedBy: userSel } },
      },
    });
    if (!cheque) throw notFound('Chèque introuvable');
    const history = await prisma.activityLog.findMany({ where: { chequeId: cheque.id }, orderBy: { createdAt: 'desc' }, take: 200, include: { user: userSel } });
    res.json({ data: { ...serializeCheque(cheque, today), history } });
  }),
);

router.get(
  '/:id/history',
  requirePermission('cheques:read'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    const history = await prisma.activityLog.findMany({ where: { chequeId: req.params.id }, orderBy: { createdAt: 'desc' }, take: 500, include: { user: userSel } });
    res.json({ data: history });
  }),
);

router.patch(
  '/:id',
  requirePermission('cheques:update'),
  validate({ params: idParam, body: updateSchema }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const b = req.body;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Cheque" WHERE id = ${req.params.id} FOR UPDATE`;
      const before = await tx.cheque.findUnique({ where: { id: req.params.id } });
      if (!before) throw notFound('Chèque introuvable');
      if (before.state === 'ANNULE') throw conflict('Un chèque annulé ne peut pas être modifié (réactivez-le d\'abord)');

      if (b.amount && D(b.amount).lt(D(before.paidAmount))) throw badRequest(`Le montant ne peut pas être inférieur au montant déjà payé (${moneyStr(before.paidAmount)})`);
      const issue = b.issueDate === undefined ? (before.issueDate ? dateToDay(before.issueDate) : null) : b.issueDate;
      const due = b.dueDate ?? dateToDay(before.dueDate);
      if (issue && issue > due) throw badRequest("La date d'émission doit précéder l'échéance");

      if (b.clientId && b.clientId !== before.clientId) {
        const c = await tx.client.findUnique({ where: { id: b.clientId } });
        if (!c || c.archivedAt) throw badRequest('Client introuvable ou archivé');
      }
      if ((b.bankId && b.bankId !== before.bankId) || (b.chequeNumber && b.chequeNumber !== before.chequeNumber)) {
        const bankId = b.bankId ?? before.bankId;
        const bank = await tx.bank.findUnique({ where: { id: bankId } });
        if (!bank || bank.archivedAt) throw badRequest('Banque introuvable ou archivée');
        const dup = await tx.cheque.findUnique({ where: { bankId_chequeNumber: { bankId, chequeNumber: b.chequeNumber ?? before.chequeNumber } } });
        if (dup && dup.id !== before.id) throw conflict(`Le chèque n° ${b.chequeNumber ?? before.chequeNumber} existe déjà pour cette banque (${dup.reference})`);
      }

      const data = { updatedById: req.user.id };
      for (const k of ['chequeNumber', 'clientId', 'bankId', 'amount', 'description', 'notes']) if (b[k] !== undefined) data[k] = b[k];
      for (const k of ['registeredAt', 'issueDate', 'dueDate']) if (b[k] !== undefined) data[k] = b[k] ? dayToDate(b[k]) : null;

      const newAmount = D(data.amount ?? before.amount);
      const fullyPaid = D(before.paidAmount).gt(0) && D(before.paidAmount).gte(newAmount);
      data.paidAt = fullyPaid ? before.paidAt ?? dayToDate(today) : null;

      const after = await tx.cheque.update({ where: { id: before.id }, data, include: chequeInclude });

      const was = snapshot(before);
      const now = snapshot(after);
      const changes = Object.fromEntries(Object.keys(was).filter((k) => was[k] !== now[k]).map((k) => [k, { from: was[k], to: now[k] }]));
      if (!Object.keys(changes).length) return after;

      const dueChanged = Boolean(changes.dueDate);
      const base = { ...actor(req), entity: 'Cheque', entityId: after.id, chequeId: after.id, clientId: after.clientId };
      if (dueChanged) {
        await logActivity(tx, { ...base, action: ACTIONS.DUE_DATE_CHANGED, details: changes.dueDate });
        await notifyEvent(tx, {
          key: `evt:DUE:${after.id}:${was.dueDate}>${now.dueDate}`,
          type: 'ECHEANCE_MODIFIEE',
          title: `Échéance modifiée : ${after.reference}`,
          message: `L'échéance du chèque ${after.reference} (${after.client.name}) passe du ${was.dueDate} au ${now.dueDate}.`,
          priority: 'HAUTE',
          chequeId: after.id,
        });
      }
      const otherChanges = Object.fromEntries(Object.entries(changes).filter(([k]) => k !== 'dueDate'));
      if (Object.keys(otherChanges).length) {
        await logActivity(tx, { ...base, action: ACTIONS.CHEQUE_UPDATED, details: otherChanges });
        await notifyEvent(tx, {
          key: `evt:MOD:${after.id}:${Math.floor(Date.now() / 600_000)}`, // au plus une notification par tranche de 10 min
          type: 'CHEQUE_MODIFIE',
          title: `Chèque modifié : ${after.reference}`,
          message: `Le chèque ${after.reference} (${after.client.name}) a été modifié : ${Object.keys(otherChanges).join(', ')}.`,
          priority: 'BASSE',
          chequeId: after.id,
        });
      }
      return after;
    }, TX_OPTIONS);
    res.json({ data: serializeCheque(updated, today) });
  }),
);

const transition = ({ permission, action, apply, guard, bodySchema }) => [
  requirePermission(permission),
  validate({ params: idParam, ...(bodySchema ? { body: bodySchema } : {}) }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const result = await prisma.$transaction(async (tx) => {
      const c = await tx.cheque.findUnique({ where: { id: req.params.id } });
      if (!c) throw notFound('Chèque introuvable');
      guard?.(c);
      const updated = await tx.cheque.update({ where: { id: c.id }, data: { ...apply(req), updatedById: req.user.id }, include: chequeInclude });
      await logActivity(tx, { ...actor(req), action, entity: 'Cheque', entityId: c.id, chequeId: c.id, clientId: c.clientId, details: req.body?.reason ? { reason: req.body.reason } : null });
      return updated;
    }, TX_OPTIONS);
    res.json({ data: serializeCheque(result, today) });
  }),
];

const reasonBody = z.object({ reason: z.string().trim().min(3, 'Motif requis').max(500) });

router.post('/:id/archive', ...transition({ permission: 'cheques:archive', action: ACTIONS.CHEQUE_ARCHIVED, apply: () => ({ archivedAt: new Date() }), guard: (c) => { if (c.archivedAt) throw conflict('Déjà archivé'); } }));
router.post('/:id/unarchive', ...transition({ permission: 'cheques:archive', action: ACTIONS.CHEQUE_UNARCHIVED, apply: () => ({ archivedAt: null }) }));
router.post(
  '/:id/cancel',
  ...transition({
    permission: 'cheques:cancel',
    action: ACTIONS.CHEQUE_CANCELLED,
    bodySchema: reasonBody,
    apply: (req) => ({ state: 'ANNULE', cancelledAt: new Date(), cancelReason: req.body.reason }),
    guard: (c) => {
      if (c.state === 'ANNULE') throw conflict('Chèque déjà annulé');
      if (D(c.paidAmount).gt(0)) throw conflict('Annulez d\'abord les paiements confirmés avant d\'annuler le chèque');
    },
  }),
);
router.post(
  '/:id/reactivate',
  ...transition({
    permission: 'cheques:cancel',
    action: ACTIONS.CHEQUE_REACTIVATED,
    apply: () => ({ state: 'ACTIF', cancelledAt: null, cancelReason: null }),
    guard: (c) => {
      if (c.state !== 'ANNULE') throw conflict("Ce chèque n'est pas annulé");
    },
  }),
);

// ---- Paiements d'un chèque ("Marquer comme payé" ou paiement partiel). JSON ou multipart (preuve facultative).
const confirmFlag = z.preprocess((v) => v === true || v === 'true', z.literal(true, { errorMap: () => ({ message: 'Confirmation requise (confirm: true)' }) }));
const paymentBody = z
  .object({
    confirm: confirmFlag,
    full: opt(boolish),
    amount: opt(money),
    paidAt: opt(day),
    bankReference: opt(z.string().trim().max(120)),
    notes: opt(z.string().trim().max(1000)),
  })
  .refine((v) => v.full || v.amount, { path: ['amount'], message: 'Indiquez un montant ou « full: true » pour solder le chèque' });

router.post(
  '/:id/payments',
  requirePermission('payments:create'),
  uploadSingle('proof'),
  validate({ params: idParam, body: paymentBody }),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const { payment, cheque } = await registerPayment({
      chequeId: req.params.id,
      amount: req.body.amount,
      full: Boolean(req.body.full),
      paidAt: req.body.paidAt,
      bankReference: req.body.bankReference,
      notes: req.body.notes,
      file: req.file,
      user: req.user,
      ip: req.ip,
    });
    const full = await prisma.cheque.findUnique({ where: { id: cheque.id }, include: chequeInclude });
    res.status(201).json({ data: { payment: serializePayment(payment), cheque: serializeCheque(full, today) } });
  }),
);

// ---- Documents justificatifs
router.post(
  '/:id/documents',
  requirePermission('cheques:documents'),
  uploadSingle('file'),
  validate({ params: idParam }),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Aucun fichier reçu (champ « file »)');
    const cheque = await prisma.cheque.findUnique({ where: { id: req.params.id }, select: { id: true, clientId: true } });
    if (!cheque) throw notFound('Chèque introuvable');
    const doc = await prisma.document.create({
      data: { kind: 'JUSTIFICATIF', filename: req.file.filename, mimeType: req.file.mimetype, size: req.file.size, data: req.file.buffer, chequeId: cheque.id, uploadedById: req.user.id },
      select: { id: true, kind: true, filename: true, mimeType: true, size: true, createdAt: true },
    });
    await logActivity(prisma, { ...actor(req), action: ACTIONS.DOCUMENT_ADDED, entity: 'Document', entityId: doc.id, chequeId: cheque.id, clientId: cheque.clientId, details: { filename: doc.filename } });
    res.status(201).json({ data: doc });
  }),
);

export default router;
