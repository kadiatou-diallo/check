import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

export const notFoundHandler = (req, _res, next) => next(new AppError(404, `Route introuvable : ${req.method} ${req.path}`, 'NOT_FOUND'));

const send = (res, status, code, message, details) =>
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError)
    return send(res, 422, 'VALIDATION_ERROR', 'Données invalides', err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  if (err instanceof AppError) return send(res, err.status, err.code, err.message, err.details);
  if (err?.type === 'entity.parse.failed') return send(res, 400, 'INVALID_JSON', 'Corps JSON invalide');
  if (err?.type === 'entity.too.large') return send(res, 413, 'PAYLOAD_TOO_LARGE', 'Requête trop volumineuse');
  if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') return send(res, 401, 'UNAUTHORIZED', 'Session invalide');
  if (typeof err?.code === 'string' && /^P\d{4}$/.test(err.code)) {
    if (err.code === 'P2002') return send(res, 409, 'CONFLICT', 'Cet enregistrement existe déjà (valeur en doublon)', { fields: err.meta?.target });
    if (err.code === 'P2025') return send(res, 404, 'NOT_FOUND', 'Ressource introuvable');
    if (err.code === 'P2003') return send(res, 409, 'CONFLICT', "Opération impossible : des données liées existent ou la référence est invalide");
  }
  console.error('[ERREUR]', err);
  return send(res, 500, 'INTERNAL_ERROR', env.isProd ? 'Erreur interne du serveur' : String(err?.message ?? err));
}
