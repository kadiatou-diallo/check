import Decimal from 'decimal.js';

export { Decimal };
// Convertit Prisma.Decimal / string / number en Decimal (sans perte de précision)
export const D = (v) => new Decimal(v === null || v === undefined ? 0 : v.toString());
export const moneyStr = (v) => D(v).toFixed(2);
export const formatAmount = (v) => `${Number(D(v).toFixed(2)).toLocaleString('fr-FR')} FCFA`;
