// Règles PURES des notifications d'échéance (calculées à la volée, jamais stockées).
import { formatAmount } from '../lib/money.js';
import { addDays, dateToDay, diffDays } from '../lib/dates.js';
import { computeStatus } from './status.service.js';

export const CATEGORY_OF = {
  ECHEANCE_7J: 'echeances',
  ECHEANCE_3J: 'echeances',
  ECHEANCE_DEMAIN: 'echeances',
  PAIEMENT_ATTENDU: 'echeances',
  CHEQUE_EN_RETARD: 'echeances',
  PAIEMENT_CONFIRME: 'paiements',
  PAIEMENT_PARTIEL: 'paiements',
  PAIEMENT_ANNULE: 'paiements',
  CHEQUE_CREE: 'cheques',
  CHEQUE_MODIFIE: 'cheques',
  ECHEANCE_MODIFIEE: 'cheques',
};

/** Détermine la notification d'échéance applicable (ou null) pour un chèque ouvert */
export function dueRuleFor(daysUntilDue) {
  if (daysUntilDue < 0) return { type: 'CHEQUE_EN_RETARD', priority: 'CRITIQUE', since: (due) => addDays(due, 1) };
  if (daysUntilDue === 0) return { type: 'PAIEMENT_ATTENDU', priority: 'CRITIQUE', since: (due) => due };
  if (daysUntilDue === 1) return { type: 'ECHEANCE_DEMAIN', priority: 'HAUTE', since: (due) => addDays(due, -1) };
  if (daysUntilDue <= 3) return { type: 'ECHEANCE_3J', priority: 'HAUTE', since: (due) => addDays(due, -3) };
  if (daysUntilDue <= 7) return { type: 'ECHEANCE_7J', priority: 'NORMALE', since: (due) => addDays(due, -7) };
  return null;
}

/**
 * @param cheques chèques avec { id, reference, amount, paidAmount, dueDate, state, client:{name} }
 * La clé inclut la date d'échéance : si l'échéance change, une nouvelle notification apparaît
 * (et une notification donnée n'est jamais dupliquée).
 */
export function buildDueNotifications(cheques, today) {
  const out = [];
  for (const c of cheques) {
    const s = computeStatus(c, today);
    if (!s.isOpen) continue; // payés / annulés : jamais de rappel ni de retard
    const rule = dueRuleFor(s.daysUntilDue);
    if (!rule) continue;
    const due = typeof c.dueDate === 'string' ? c.dueDate : dateToDay(c.dueDate);
    const who = c.client?.name ? ` (${c.client.name})` : '';
    const rest = formatAmount(s.remaining);
    const n = Math.abs(s.daysUntilDue);
    const texts = {
      CHEQUE_EN_RETARD: [
        `Chèque en retard : ${c.reference}`,
        `Le chèque ${c.reference}${who} est en retard de ${n} jour${n > 1 ? 's' : ''} (échéance du ${due}). Reste à payer : ${rest}.`,
      ],
      PAIEMENT_ATTENDU: [
        `Paiement attendu aujourd'hui : ${c.reference}`,
        `Le chèque ${c.reference}${who} arrive à échéance aujourd'hui. Reste à payer : ${rest}.`,
      ],
      ECHEANCE_DEMAIN: [
        `Échéance demain : ${c.reference}`,
        `Le chèque ${c.reference}${who} arrive à échéance demain (${due}). Reste à payer : ${rest}.`,
      ],
      ECHEANCE_3J: [
        `Échéance dans ${s.daysUntilDue} jours : ${c.reference}`,
        `Le chèque ${c.reference}${who} arrive à échéance le ${due}. Reste à payer : ${rest}.`,
      ],
      ECHEANCE_7J: [
        `Échéance dans ${s.daysUntilDue} jours : ${c.reference}`,
        `Le chèque ${c.reference}${who} arrive à échéance le ${due}. Reste à payer : ${rest}.`,
      ],
    };
    const [title, message] = texts[rule.type];
    out.push({
      key: `due:${rule.type}:${c.id}:${due}`,
      type: rule.type,
      category: CATEGORY_OF[rule.type],
      title,
      message,
      priority: rule.priority,
      chequeId: c.id,
      reference: c.reference,
      createdAt: `${rule.since(due)}T00:00:00.000Z`,
      dynamic: true,
    });
  }
  return out;
}

export const daysBetween = diffDays;
