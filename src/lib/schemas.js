import { z } from 'zod';
import { isValidDay } from './dates.js';

export const id = z.string().trim().min(1).max(40);
export const day = z.string().trim().refine(isValidDay, 'Date invalide (format AAAA-MM-JJ)');
export const money = z.preprocess(
  (v) => (typeof v === 'number' ? String(v) : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Montant invalide (12 chiffres max, 2 décimales max)')
    .refine((v) => Number(v) > 0, 'Le montant doit être supérieur à 0'),
);
export const emptyToUndefined = (v) => (v === '' || v === null ? undefined : v);
export const opt = (schema) => z.preprocess(emptyToUndefined, schema.optional());
/** Texte libre : '' ou null => null, absent => undefined (champ non modifié) */
export const text = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v));
export const boolish = z.preprocess((v) => v === true || v === 'true' || v === '1' || v === 1, z.boolean());
export const email = z.string().trim().toLowerCase().email('E-mail invalide').max(160);
export const passwordSchema = z
  .string()
  .min(10, 'Au moins 10 caractères')
  .max(128)
  .regex(/[a-z]/, 'Au moins une minuscule')
  .regex(/[A-Z]/, 'Au moins une majuscule')
  .regex(/\d/, 'Au moins un chiffre');

export const paginationShape = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const paginate = (page, limit) => ({ skip: (page - 1) * limit, take: limit });
export const pageMeta = (page, limit, total) => ({ page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
