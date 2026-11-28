import { forbidden } from './errors.js';

/** Règles de gouvernance des comptes (pures, testables) */
export function assertCanManage(actor, target) {
  if (target.isPrimary && actor.id !== target.id) throw forbidden("Le compte de l'administrateur principal est protégé");
  if (target.role === 'ADMINISTRATEUR' && !actor.isPrimary && actor.id !== target.id)
    throw forbidden("Seul l'administrateur principal peut gérer un autre administrateur");
}
export function assertNotSelf(actor, target, message) {
  if (actor.id === target.id) throw forbidden(message);
}
export function assertCanAssignRole(actor, role) {
  if (role === 'ADMINISTRATEUR' && !actor.isPrimary)
    throw forbidden("Seul l'administrateur principal peut créer ou promouvoir un administrateur");
}
