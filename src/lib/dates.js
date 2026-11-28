// Toutes les comparaisons se font en JOURS CALENDAIRES (chaînes AAAA-MM-JJ) dans le fuseau Africa/Dakar.
// Les colonnes @db.Date de Prisma sont lues comme minuit UTC : dateToDay() les ramène à AAAA-MM-JJ sans décalage.
export const APP_TIMEZONE = 'Africa/Dakar';

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const dakarDay = (d = new Date()) => dayFmt.format(d);
export const todayInDakar = () => dakarDay(new Date());

export function isValidDay(s) {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export const dayToDate = (s) => new Date(`${s}T00:00:00.000Z`);
export const dateToDay = (d) => d.toISOString().slice(0, 10);
/** a - b en jours calendaires */
export const diffDays = (a, b) => Math.round((dayToDate(a).getTime() - dayToDate(b).getTime()) / 86_400_000);
export const addDays = (s, n) => dateToDay(new Date(dayToDate(s).getTime() + n * 86_400_000));

export const startOfWeek = (s) => addDays(s, -((dayToDate(s).getUTCDay() + 6) % 7)); // lundi
export const endOfWeek = (s) => addDays(startOfWeek(s), 6);
export const startOfMonth = (s) => `${s.slice(0, 7)}-01`;
export function endOfMonth(s) {
  const [y, m] = s.split('-').map(Number);
  return dateToDay(new Date(Date.UTC(y, m, 0)));
}
export const startOfYear = (s) => `${s.slice(0, 4)}-01-01`;
export const endOfYear = (s) => `${s.slice(0, 4)}-12-31`;

export function periodRange(period, anchor) {
  switch (period) {
    case 'daily':
      return { from: anchor, to: anchor };
    case 'weekly':
      return { from: startOfWeek(anchor), to: endOfWeek(anchor) };
    case 'monthly':
      return { from: startOfMonth(anchor), to: endOfMonth(anchor) };
    case 'yearly':
      return { from: startOfYear(anchor), to: endOfYear(anchor) };
    default:
      throw new Error(`Période inconnue : ${period}`);
  }
}
