import { prisma } from '../lib/prisma.js';
import { verifyAccessToken } from '../lib/security.js';
import { forbidden, unauthorized, AppError } from '../lib/errors.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { can } from '../lib/permissions.js';

export const authenticate = asyncHandler(async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw unauthorized('Session expirée ou invalide');
  }

  const session = await prisma.session.findUnique({ where: { id: payload.sid }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt < new Date() || session.userId !== payload.sub)
    throw unauthorized('Session expirée ou révoquée');
  if (!session.user.isActive) throw unauthorized('Compte désactivé');

  req.user = session.user;
  req.sessionId = session.id;
  next();
});

/** Bloque l'accès aux modules métier tant que le mot de passe provisoire n'a pas été changé */
export const blockIfMustChangePassword = (req, _res, next) => {
  if (req.user?.mustChangePassword)
    return next(new AppError(403, 'Vous devez changer votre mot de passe avant de continuer', 'PASSWORD_CHANGE_REQUIRED'));
  next();
};

export const requirePermission =
  (...permissions) =>
  (req, _res, next) => {
    if (!permissions.every((p) => can(req.user, p)))
      return next(forbidden("Vous n'avez pas la permission d'effectuer cette action"));
    next();
  };
