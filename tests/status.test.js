import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStatusWhere, computeStatus, summarize, serializeCheque } from '../src/services/status.service.js';

const TODAY = '2026-11-26';
const mk = (dueDate, o = {}) => ({ amount: '100000.00', paidAmount: '0', state: 'ACTIF', dueDate, ...o });
const st = (c) => computeStatus(c, TODAY).status;

test('statuts dynamiques selon la date d\'échéance', () => {
  assert.equal(st(mk('2026-12-10')), 'EN_ATTENTE'); // +14
  assert.equal(st(mk('2026-12-04')), 'EN_ATTENTE'); // +8
  assert.equal(st(mk('2026-12-03')), 'ECHEANCE_PROCHE'); // +7
  assert.equal(st(mk('2026-11-30')), 'ECHEANCE_PROCHE'); // +4
  assert.equal(st(mk('2026-11-29')), 'ECHEANCE_IMMINENTE'); // +3
  assert.equal(st(mk('2026-11-27')), 'ECHEANCE_IMMINENTE'); // +1
  assert.equal(st(mk('2026-11-26')), 'A_PAYER_AUJOURD_HUI');
  assert.equal(st(mk('2026-11-25')), 'EN_RETARD');
});
test('payé / annulé ne sont jamais en retard', () => {
  const paid = computeStatus(mk('2026-01-01', { paidAmount: '100000' }), TODAY);
  assert.equal(paid.status, 'PAYE');
  assert.equal(paid.isOverdue, false);
  const cancelled = computeStatus(mk('2026-01-01', { state: 'ANNULE' }), TODAY);
  assert.equal(cancelled.status, 'ANNULE');
  assert.equal(cancelled.isOverdue, false);
});
test('paiement partiel : statut PARTIELLEMENT_PAYE, reste calculé, retard signalé', () => {
  const s = computeStatus(mk('2026-11-01', { paidAmount: '40000.50' }), TODAY);
  assert.equal(s.status, 'PARTIELLEMENT_PAYE');
  assert.equal(s.remaining.toFixed(2), '59999.50');
  assert.equal(s.isOverdue, true);
});
test('échéance dépassée mais non payée => jamais marqué payé', () => assert.equal(st(mk('2020-01-01')), 'EN_RETARD'));
test('accepte des dates Date (colonnes @db.Date) sans décalage', () => assert.equal(st(mk(new Date('2026-11-26T00:00:00.000Z'))), 'A_PAYER_AUJOURD_HUI'));
test('précision décimale', () => {
  const s = computeStatus(mk('2026-12-31', { amount: '0.30', paidAmount: '0.10' }), TODAY);
  assert.equal(s.remaining.toFixed(2), '0.20');
});
test('buildStatusWhere : bornes de dates', () => {
  const ref = { __ref: 'amount' };
  const w = buildStatusWhere('ECHEANCE_IMMINENTE', TODAY, ref);
  assert.equal(w.dueDate.gte.toISOString().slice(0, 10), '2026-11-27');
  assert.equal(w.dueDate.lte.toISOString().slice(0, 10), '2026-11-29');
  assert.deepEqual(w.paidAmount, { lte: 0 });
  assert.equal(buildStatusWhere('PAYE', TODAY, ref).paidAmount.gte, ref);
  assert.equal(buildStatusWhere('EN_RETARD', TODAY, ref).dueDate.lt.toISOString().slice(0, 10), '2026-11-26');
  assert.throws(() => buildStatusWhere('NOPE', TODAY, ref));
});
test('summarize : totaux et compteurs', () => {
  const list = [
    mk('2026-11-01'), // retard
    mk('2026-12-20', { paidAmount: '100000' }), // payé
    mk('2026-12-20', { paidAmount: '25000' }), // partiel
    mk('2026-12-20', { state: 'ANNULE' }),
  ];
  const s = summarize(list, TODAY);
  assert.equal(s.total, 4);
  assert.equal(s.paid, 1);
  assert.equal(s.partial, 1);
  assert.equal(s.cancelled, 1);
  assert.equal(s.pending, 2);
  assert.equal(s.late, 1);
  assert.equal(s.totalAmount, '300000.00'); // annulé exclu
  assert.equal(s.paidAmount, '125000.00');
  assert.equal(s.remainingAmount, '175000.00');
});
test('serializeCheque expose les champs calculés', () => {
  const o = serializeCheque({ id: 'x', ...mk(new Date('2026-11-25T00:00:00Z'), { registeredAt: new Date('2026-11-01T00:00:00Z') }) }, TODAY);
  assert.equal(o.status, 'EN_RETARD');
  assert.equal(o.statusColor, 'red');
  assert.equal(o.daysUntilDue, -1);
  assert.equal(o.dueDate, '2026-11-25');
  assert.equal(o.remainingAmount, '100000.00');
});
