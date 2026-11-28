import { prisma, TX_OPTIONS } from '../lib/prisma.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { D, Decimal, formatAmount, moneyStr } from '../lib/money.js';
import { dayToDate, diffDays, todayInDakar } from '../lib/dates.js';
import { ACTIONS, logActivity } from './activity.service.js';
import { notifyEvent } from './notification.service.js';

// Verrou de ligne : sérialise les paiements concurrents sur un même chèque
const lockCheque = (tx, id) => tx.$queryRaw`SELECT id FROM "Cheque" WHERE id = ${id} FOR UPDATE`;

/**
 * Enregistre un paiement (total ou partiel) dans UNE transaction :
 * paiement + mise à jour du cumul + preuve + journal + notification.
 */
export async function registerPayment({ chequeId, amount, full, paidAt, bankReference, notes, file, user, ip }) {
  const today = todayInDakar();
  const day = paidAt ?? today;
  if (diffDays(day, today) > 0) throw badRequest("La date effective du paiement ne peut pas être dans le futur");

  return prisma.$transaction(async (tx) => {
    await lockCheque(tx, chequeId);
    const cheque = await tx.cheque.findUnique({ where: { id: chequeId }, include: { client: { select: { name: true } } } });
    if (!cheque) throw notFound('Chèque introuvable');
    if (cheque.state === 'ANNULE') throw conflict('Impossible de payer un chèque annulé');
    if (cheque.archivedAt) throw conflict('Impossible de payer un chèque archivé');

    const remaining = Decimal.max(D(cheque.amount).minus(D(cheque.paidAmount)), 0);
    if (remaining.lte(0)) throw conflict('Ce chèque est déjà intégralement payé');

    const toPay = full ? remaining : D(amount);
    if (!full && toPay.gt(remaining))
      throw badRequest(`Le montant dépasse le reste à payer (${moneyStr(remaining)})`);
    if (toPay.lte(0)) throw badRequest('Le montant doit être supérieur à 0');

    const payment = await tx.payment.create({
      data: {
        chequeId,
        amount: toPay.toFixed(2),
        paidAt: dayToDate(day),
        bankReference: bankReference ?? null,
        notes: notes ?? null,
        confirmedById: user.id,
      },
    });

    if (file) {
      await tx.document.create({
        data: {
          kind: 'PREUVE_PAIEMENT',
          filename: file.filename,
          mimeType: file.mimetype,
          size: file.size,
          data: file.buffer,
          paymentId: payment.id,
          chequeId,
          uploadedById: user.id,
        },
      });
    }

    const newPaid = D(cheque.paidAmount).plus(toPay);
    const nowFull = newPaid.gte(D(cheque.amount));
    const updated = await tx.cheque.update({
      where: { id: chequeId },
      data: { paidAmount: newPaid.toFixed(2), paidAt: nowFull ? dayToDate(day) : null, updatedById: user.id },
    });

    await logActivity(tx, {
      userId: user.id,
      ip,
      action: ACTIONS.PAYMENT_CONFIRMED,
      entity: 'Payment',
      entityId: payment.id,
      chequeId,
      clientId: cheque.clientId,
      details: { amount: moneyStr(toPay), paidAt: day, bankReference: bankReference ?? null, fullyPaid: nowFull, remaining: moneyStr(D(cheque.amount).minus(newPaid)) },
    });

    await notifyEvent(tx, {
      key: `evt:PAY:${payment.id}`,
      type: nowFull ? 'PAIEMENT_CONFIRME' : 'PAIEMENT_PARTIEL',
      title: nowFull ? `Paiement confirmé : ${cheque.reference}` : `Paiement partiel : ${cheque.reference}`,
      message: nowFull
        ? `Le chèque ${cheque.reference} (${cheque.client.name}) est intégralement payé (${formatAmount(toPay)} reçus).`
        : `Paiement partiel de ${formatAmount(toPay)} sur ${cheque.reference} (${cheque.client.name}). Reste à payer : ${formatAmount(D(cheque.amount).minus(newPaid))}.`,
      priority: 'BASSE',
      chequeId,
    });

    return { payment, cheque: updated };
  }, TX_OPTIONS);
}

export async function cancelPayment({ paymentId, reason, user, ip }) {
  return prisma.$transaction(async (tx) => {
    const found = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!found) throw notFound('Paiement introuvable');
    await lockCheque(tx, found.chequeId);
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (payment.status === 'ANNULE') throw conflict('Ce paiement est déjà annulé');

    const cheque = await tx.cheque.findUnique({ where: { id: payment.chequeId }, include: { client: { select: { name: true } } } });
    const newPaid = Decimal.max(D(cheque.paidAmount).minus(D(payment.amount)), 0);

    const cancelled = await tx.payment.update({
      where: { id: paymentId },
      data: { status: 'ANNULE', cancelledAt: new Date(), cancelledById: user.id, cancelReason: reason },
    });
    await tx.cheque.update({
      where: { id: cheque.id },
      data: { paidAmount: newPaid.toFixed(2), paidAt: null, updatedById: user.id },
    });

    await logActivity(tx, {
      userId: user.id,
      ip,
      action: ACTIONS.PAYMENT_CANCELLED,
      entity: 'Payment',
      entityId: paymentId,
      chequeId: cheque.id,
      clientId: cheque.clientId,
      details: { amount: moneyStr(payment.amount), reason },
    });
    await notifyEvent(tx, {
      key: `evt:PAYCANCEL:${paymentId}`,
      type: 'PAIEMENT_ANNULE',
      title: `Paiement annulé : ${cheque.reference}`,
      message: `Le paiement de ${formatAmount(payment.amount)} sur ${cheque.reference} (${cheque.client.name}) a été annulé. Motif : ${reason}.`,
      priority: 'HAUTE',
      chequeId: cheque.id,
    });
    return cancelled;
  }, TX_OPTIONS);
}
