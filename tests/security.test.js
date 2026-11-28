import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSIGNABLE_TO_ASSISTANT, can, effectivePermissions, sanitizePermissions } from '../src/lib/permissions.js';
import { assertCanAssignRole, assertCanManage, assertNotSelf } from '../src/lib/userRules.js';
import { passwordSchema, money, day } from '../src/lib/schemas.js';
import { hasValidSignature } from '../src/middleware/upload.js';

const admin = { id: 'a', role: 'ADMINISTRATEUR', isPrimary: false, permissions: [] };
const primary = { id: 'p', role: 'ADMINISTRATEUR', isPrimary: true, permissions: [] };
const assistant = { id: 's', role: 'ASSISTANT', isPrimary: false, permissions: ['cheques:read', 'users:manage', 'payments:create'] };

test('un administrateur a toutes les permissions', () => assert.equal(can(admin, 'users:manage'), true));
test('un assistant ne peut jamais exercer une permission réservée aux admins, même stockée en base', () => {
  assert.equal(can(assistant, 'cheques:read'), true);
  assert.equal(can(assistant, 'users:manage'), false);
  assert.equal(can(assistant, 'payments:create'), false);
  assert.deepEqual(effectivePermissions(assistant), ['cheques:read']);
});
test('sanitizePermissions refuse les permissions admin pour un assistant', () => {
  assert.throws(() => sanitizePermissions('ASSISTANT', ['users:manage']));
  assert.throws(() => sanitizePermissions('ASSISTANT', ['inconnue']));
  assert.deepEqual(sanitizePermissions('ASSISTANT', ['cheques:read', 'cheques:read']), ['cheques:read']);
  assert.deepEqual(sanitizePermissions('ADMINISTRATEUR', ['cheques:read']), []);
  assert.ok(ASSIGNABLE_TO_ASSISTANT.includes('cheques:create'));
});
test('gouvernance des comptes', () => {
  assert.throws(() => assertCanManage(admin, primary), /protégé/);
  assert.throws(() => assertCanManage(admin, { id: 'b', role: 'ADMINISTRATEUR', isPrimary: false }));
  assert.doesNotThrow(() => assertCanManage(admin, assistant));
  assert.doesNotThrow(() => assertCanManage(primary, admin));
  assert.throws(() => assertNotSelf(admin, admin, 'non'));
  assert.throws(() => assertCanAssignRole(admin, 'ADMINISTRATEUR'));
  assert.doesNotThrow(() => assertCanAssignRole(primary, 'ADMINISTRATEUR'));
  assert.doesNotThrow(() => assertCanAssignRole(admin, 'ASSISTANT'));
});
test('politique de mot de passe', () => {
  assert.equal(passwordSchema.safeParse('court1A').success, false);
  assert.equal(passwordSchema.safeParse('toutenminuscules1').success, false);
  assert.equal(passwordSchema.safeParse('MotDePasseSolide1').success, true);
});
test('validation des montants et dates', () => {
  assert.equal(money.safeParse('1500.50').success, true);
  assert.equal(money.safeParse(1500).success, true);
  assert.equal(money.safeParse('0').success, false);
  assert.equal(money.safeParse('-5').success, false);
  assert.equal(money.safeParse('10.123').success, false);
  assert.equal(day.safeParse('2026-13-01').success, false);
});
test('signature des fichiers', () => {
  assert.equal(hasValidSignature(Buffer.from('%PDF-1.7 ...'), 'application/pdf'), true);
  assert.equal(hasValidSignature(Buffer.from('MZ executable'), 'application/pdf'), false);
  assert.equal(hasValidSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'), true);
});
