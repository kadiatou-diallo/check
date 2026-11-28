import multer from 'multer';
import path from 'node:path';
import { AppError } from '../lib/errors.js';
import { env } from '../config/env.js';

const ALLOWED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

const SIGNATURES = {
  'application/pdf': (b) => b.subarray(0, 4).toString('latin1') === '%PDF',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};

export const hasValidSignature = (buffer, mime) => Boolean(SIGNATURES[mime]?.(buffer));
export const safeFilename = (name) =>
  path.basename(String(name || 'document')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120) || 'document';

/** Upload mémoire (stocké en base) : un seul fichier, type et signature vérifiés */
export const uploadSingle = (field) => {
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.floor(env.MAX_UPLOAD_MB * 1024 * 1024), files: 1 },
    fileFilter: (_req, file, cb) =>
      ALLOWED.has(file.mimetype)
        ? cb(null, true)
        : cb(new AppError(415, 'Type de fichier non autorisé (PDF, JPG, PNG ou WEBP uniquement)', 'UNSUPPORTED_MEDIA')),
  }).single(field);

  return (req, res, next) =>
    parser(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          const tooBig = err.code === 'LIMIT_FILE_SIZE';
          return next(new AppError(tooBig ? 413 : 400, tooBig ? `Fichier trop volumineux (max ${env.MAX_UPLOAD_MB} Mo)` : err.message, 'UPLOAD_ERROR'));
        }
        return next(err);
      }
      if (req.file) {
        if (!hasValidSignature(req.file.buffer, req.file.mimetype))
          return next(new AppError(415, 'Le contenu du fichier ne correspond pas à son type', 'UNSUPPORTED_MEDIA'));
        req.file.filename = safeFilename(req.file.originalname);
      }
      next();
    });
};
