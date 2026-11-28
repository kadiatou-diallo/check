import { badRequest } from './errors.js';

export const PERMISSIONS = {
  'dashboard:read': 'Consulter le tableau de bord',
  'cheques:read': 'Consulter les chèques et leurs échéances',
  'cheques:create': 'Créer des chèques',
  'cheques:update': 'Modifier des chèques',
  'cheques:archive': 'Archiver / désarchiver des chèques',
  'cheques:cancel': 'Annuler / réactiver des chèques',
  'cheques:documents': 'Gérer les documents justificatifs',
  'clients:read': 'Consulter les clients',
  'clients:create': 'Créer des clients',
  'clients:update': 'Modifier des clients',
  'clients:archive': 'Archiver des clients',
  'banks:read': 'Consulter les banques',
  'banks:create': 'Créer des banques',
  'banks:update': 'Modifier des banques',
  'banks:archive': 'Archiver des banques',
  'payments:read': 'Consulter les paiements',
  'payments:create': 'Confirmer des paiements',
  'payments:cancel': 'Annuler des paiements',
  'notifications:read': 'Consulter et gérer ses notifications',
  'calendar:read': 'Consulter le calendrier',
  'reports:read': 'Consulter et exporter les rapports',
  'activity:read': "Consulter l'historique des activités",
  'users:manage': 'Gérer les utilisateurs',
  'settings:manage': 'Gérer les paramètres',
};

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS);

// Réservées aux administrateurs : jamais attribuables à un assistant
export const ADMIN_ONLY = ['users:manage', 'settings:manage', 'payments:create', 'payments:cancel', 'activity:read'];
export const ASSIGNABLE_TO_ASSISTANT = ALL_PERMISSIONS.filter((p) => !ADMIN_ONLY.includes(p));

export const DEFAULT_ASSISTANT_PERMISSIONS = [
  'dashboard:read',
  'cheques:read',
  'clients:read',
  'banks:read',
  'payments:read',
  'notifications:read',
  'calendar:read',
];

export const effectivePermissions = (user) =>
  user.role === 'ADMINISTRATEUR' ? ALL_PERMISSIONS : (user.permissions ?? []).filter((p) => ASSIGNABLE_TO_ASSISTANT.includes(p));

export const can = (user, permission) => effectivePermissions(user).includes(permission);

/** Valide et normalise une liste de permissions pour un rôle donné */
export function sanitizePermissions(role, permissions) {
  if (role === 'ADMINISTRATEUR') return [];
  const list = [...new Set(permissions ?? [])];
  const invalid = list.filter((p) => !ASSIGNABLE_TO_ASSISTANT.includes(p));
  if (invalid.length) throw badRequest(`Permissions invalides ou non attribuables à un assistant : ${invalid.join(', ')}`);
  return list;
}
