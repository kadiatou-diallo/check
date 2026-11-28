import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, diffDays, endOfMonth, isValidDay, periodRange, startOfWeek, todayInDakar, dakarDay } from '../src/lib/dates.js';

test('todayInDakar renvoie AAAA-MM-JJ', () => assert.match(todayInDakar(), /^\d{4}-\d{2}-\d{2}$/));
test('dakarDay : 23:30 UTC reste le même jour (Dakar = UTC+0)', () => assert.equal(dakarDay(new Date('2026-03-10T23:30:00Z')), '2026-03-10'));
test('isValidDay rejette les dates impossibles', () => {
  assert.equal(isValidDay('2026-02-30'), false);
  assert.equal(isValidDay('2026-2-3'), false);
  assert.equal(isValidDay('2028-02-29'), true);
});
test('diffDays / addDays en jours calendaires (sans décalage)', () => {
  assert.equal(diffDays('2026-03-08', '2026-03-01'), 7);
  assert.equal(diffDays('2026-03-01', '2026-03-08'), -7);
  assert.equal(diffDays('2026-01-01', '2025-12-31'), 1);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});
test('semaine commence le lundi, fin de mois', () => {
  assert.equal(startOfWeek('2026-11-26'), '2026-11-23'); // jeudi -> lundi
  assert.equal(startOfWeek('2026-11-29'), '2026-11-23'); // dimanche -> lundi précédent
  assert.equal(endOfMonth('2028-02-10'), '2028-02-29');
});
test('periodRange', () => {
  assert.deepEqual(periodRange('weekly', '2026-11-26'), { from: '2026-11-23', to: '2026-11-29' });
  assert.deepEqual(periodRange('monthly', '2026-11-26'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(periodRange('yearly', '2026-11-26'), { from: '2026-01-01', to: '2026-12-31' });
  assert.deepEqual(periodRange('daily', '2026-11-26'), { from: '2026-11-26', to: '2026-11-26' });
});
