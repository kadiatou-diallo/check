import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

const g = globalThis;
export const prisma =
  g.__prisma ??
  new PrismaClient({ log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
if (!env.isProd) g.__prisma = prisma;

// Options des transactions interactives (Neon peut avoir une latence réseau non négligeable)
export const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };
