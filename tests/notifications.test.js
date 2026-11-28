import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDueNotifications, dueRuleFor } from '../src/services/notification.rules.js';

const TODAY = '2026-11-26';
const mk = (id, dueDate, o = {}) => ({ id, reference: `CHQ-2026-${id}`, amount: '50000', paidAmount: '0', state: 'ACTIF', dueDate, client: { name: 'Awa Diop' }, ...o });

test('règles par nombre de jours', () => {
  assert.equal(dueRuleFor(8), null);
  assert.equal(dueRuleFor(7).type, 'ECHEANCE_7J');
  assert.equal(dueRuleFor(4).type, 'ECHEANCE_7J');
  assert.equal(dueRuleFor(3).type, 'ECHEANCE_3J');
  assert.equal(dueRuleFor(2).type, 'ECHEANCE_3J');
  assert.equal(dueRuleFor(1).type, 'ECHEANCE_DEMAIN');
  assert.equal(dueRuleFor(0).type, 'PAIEMENT_ATTENDU');
  assert.equal(dueRuleFor(-1).type, 'CHEQUE_EN_RETARD');
});
test('génère une seule notification par chèque, avec clé stable (pas de doublon)', () => {
  const cheques = [mk('1', '2026-12-03'), mk('2', '2026-11-27'), mk('3', '2026-11-26'), mk('4', '2026-11-20'), mk('5', '2027-01-01')];
  const a = buildDueNotifications(cheques, TODAY);
  const b = buildDueNotifications(cheques, TODAY);
  assert.deepEqual(a.map((n) => n.type), ['ECHEANCE_7J', 'ECHEANCE_DEMAIN', 'PAIEMENT_ATTENDU', 'CHEQUE_EN_RETARD']);
  assert.deepEqual(a.map((n) => n.key), b.map((n) => n.key));
  assert.equal(new Set(a.map((n) => n.key)).size, a.length);
  assert.equal(a[3].priority, 'CRITIQUE');
});
test('chèques payés ou annulés : aucune notification', () => {
  const out = buildDueNotifications([mk('1', '2026-11-01', { paidAmount: '50000' }), mk('2', '2026-11-01', { state: 'ANNULE' })], TODAY);
  assert.equal(out.length, 0);
});
test('la clé change quand la date d\'échéance change', () => {
  const [a] = buildDueNotifications([mk('1', '2026-11-27')], TODAY);
  const [b] = buildDueNotifications([mk('1', '2026-11-28')], TODAY);
  assert.notEqual(a.key, b.key);
});
test('partiellement payé et en retard : notifié avec le reste à payer', () => {
  const [n] = buildDueNotifications([mk('1', '2026-11-20', { paidAmount: '20000' })], TODAY);
  assert.equal(n.type, 'CHEQUE_EN_RETARD');
  assert.match(n.message, /30[\s\u202f\u00a0]000/);
});
