import { D, Decimal, moneyStr } from '../lib/money.js';
import { addDays, dateToDay, dayToDate, diffDays } from '../lib/dates.js';

export const STATUSES = [
  'EN_ATTENTE',
  'ECHEANCE_PROCHE',
  'ECHEANCE_IMMINENTE',
  'A_PAYER_AUJOURD_HUI',
  'EN_RETARD',
  'PAYE',
  'PARTIELLEMENT_PAYE',
  'ANNULE',
];

export const STATUS_META = {
  EN_ATTENTE: { label: 'En attente', color: 'blue' },
  ECHEANCE_PROCHE: { label: 'Échéance proche', color: 'yellow' },
  ECHEANCE_IMMINENTE: { label: 'Échéance imminente', color: 'orange' },
  A_PAYER_AUJOURD_HUI: { label: "À payer aujourd'hui", color: 'orange' },
  EN_RETARD: { label: 'En retard', color: 'red' },
  PAYE: { label: 'Payé', color: 'green' },
  PARTIELLEMENT_PAYE: { label: 'Partiellement payé', color: 'violet' },
  ANNULE: { label: 'Annulé', color: 'gray' },
};

const asDay = (v) => (typeof v === 'string' ? v : dateToDay(v));

/**
 * Calcule le statut dynamique d'un chèque. AUCUNE écriture en base : tout dépend de
 * la date du jour (Africa/Dakar), de l'échéance et des paiements réellement confirmés.
 * `isOverdue` signale aussi les chèques partiellement payés dont l'échéance est dépassée.
 */
export function computeStatus(c, today) {
  const amount = D(c.amount);
  const paid = D(c.paidAmount);
  const remaining = Decimal.max(amount.minus(paid), 0);
  const daysUntilDue = diffDays(asDay(c.dueDate), today);
  const fullyPaid = amount.gt(0) && paid.gte(amount);
  const cancelled = c.state === 'ANNULE';
  const open = !cancelled && !fullyPaid;

  let status;
  if (cancelled) status = 'ANNULE';
  else if (fullyPaid) status = 'PAYE';
  else if (paid.gt(0)) status = 'PARTIELLEMENT_PAYE';
  else if (daysUntilDue < 0) status = 'EN_RETARD';
  else if (daysUntilDue === 0) status = 'A_PAYER_AUJOURD_HUI';
  else if (daysUntilDue <= 3) status = 'ECHEANCE_IMMINENTE';
  else if (daysUntilDue <= 7) status = 'ECHEANCE_PROCHE';
  else status = 'EN_ATTENTE';

  return {
    status,
    ...STATUS_META[status],
    daysUntilDue,
    isOverdue: open && daysUntilDue < 0,
    isOpen: open,
    remaining,
  };
}

/**
 * Traduit un statut dynamique en filtre Prisma (pour listes/compteurs côté base).
 * `amountRef` = prisma.cheque.fields.amount (comparaison colonne à colonne).
 */
export function buildStatusWhere(status, today, amountRef) {
  const live = { state: 'ACTIF' };
  const unpaid = { ...live, paidAmount: { lte: 0 } };
  const at = (n) => dayToDate(addDays(today, n));
  switch (status) {
    case 'ANNULE':
      return { state: 'ANNULE' };
    case 'PAYE':
      return { ...live, paidAmount: { gte: amountRef } };
    case 'PARTIELLEMENT_PAYE':
      return { ...live, AND: [{ paidAmount: { gt: 0 } }, { paidAmount: { lt: amountRef } }] };
    case 'EN_RETARD':
      return { ...unpaid, dueDate: { lt: at(0) } };
    case 'A_PAYER_AUJOURD_HUI':
      return { ...unpaid, dueDate: at(0) };
    case 'ECHEANCE_IMMINENTE':
      return { ...unpaid, dueDate: { gte: at(1), lte: at(3) } };
    case 'ECHEANCE_PROCHE':
      return { ...unpaid, dueDate: { gte: at(4), lte: at(7) } };
    case 'EN_ATTENTE':
      return { ...unpaid, dueDate: { gt: at(7) } };
    default:
      throw new Error(`Statut inconnu : ${status}`);
  }
}

/** Chèques "ouverts" : actifs et non soldés (inclut les partiellement payés) */
export const openWhere = (amountRef) => ({ state: 'ACTIF', paidAmount: { lt: amountRef } });

export function serializePayment(p) {
  if (!p) return p;
  return { ...p, amount: moneyStr(p.amount), paidAt: p.paidAt ? asDay(p.paidAt) : null };
}

export function serializeCheque(c, today) {
  const s = computeStatus(c, today);
  const { amount, paidAmount, dueDate, registeredAt, issueDate, paidAt, payments, ...rest } = c;
  return {
    ...rest,
    amount: moneyStr(amount),
    paidAmount: moneyStr(paidAmount),
    remainingAmount: moneyStr(s.remaining),
    dueDate: asDay(dueDate),
    registeredAt: registeredAt ? asDay(registeredAt) : null,
    issueDate: issueDate ? asDay(issueDate) : null,
    paidAt: paidAt ? asDay(paidAt) : null,
    ...(payments ? { payments: payments.map(serializePayment) } : {}),
    status: s.status,
    statusLabel: s.label,
    statusColor: s.color,
    daysUntilDue: s.daysUntilDue,
    isOverdue: s.isOverdue,
  };
}

/** Agrège une liste de chèques (clients, rapports) */
export function summarize(cheques, today) {
  const byStatus = Object.fromEntries(
    STATUSES.map((s) => [s, { count: 0, amount: new Decimal(0), paid: new Decimal(0), remaining: new Decimal(0) }]),
  );
  let totalAmount = new Decimal(0);
  let paidAmount = new Decimal(0);
  let remainingAmount = new Decimal(0);
  let pending = 0;
  let late = 0;

  for (const c of cheques) {
    const s = computeStatus(c, today);
    const bucket = byStatus[s.status];
    const amount = D(c.amount);
    const paid = D(c.paidAmount);
    bucket.count += 1;
    bucket.amount = bucket.amount.plus(amount);
    bucket.paid = bucket.paid.plus(paid);
    bucket.remaining = bucket.remaining.plus(s.remaining);
    if (c.state !== 'ANNULE') {
      totalAmount = totalAmount.plus(amount);
      paidAmount = paidAmount.plus(paid);
      remainingAmount = remainingAmount.plus(s.remaining);
    }
    if (s.isOpen) pending += 1;
    if (s.isOverdue) late += 1;
  }

  return {
    total: cheques.length,
    paid: byStatus.PAYE.count,
    partial: byStatus.PARTIELLEMENT_PAYE.count,
    cancelled: byStatus.ANNULE.count,
    pending,
    late,
    totalAmount: moneyStr(totalAmount),
    paidAmount: moneyStr(paidAmount),
    remainingAmount: moneyStr(remainingAmount),
    byStatus: STATUSES.map((s) => ({
      status: s,
      ...STATUS_META[s],
      count: byStatus[s].count,
      amount: moneyStr(byStatus[s].amount),
      paid: moneyStr(byStatus[s].paid),
      remaining: moneyStr(byStatus[s].remaining),
    })),
  };
}
