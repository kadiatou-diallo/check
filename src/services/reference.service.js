import { todayInDakar } from '../lib/dates.js';

/** Référence interne unique et séquentielle : CHQ-2026-000001. Atomique grâce à l'upsert sur la table Sequence. */
export async function nextChequeReference(tx) {
  const year = todayInDakar().slice(0, 4);
  const seq = await tx.sequence.upsert({
    where: { key: `cheque:${year}` },
    create: { key: `cheque:${year}`, value: 1 },
    update: { value: { increment: 1 } },
  });
  return `CHQ-${year}-${String(seq.value).padStart(6, '0')}`;
}
