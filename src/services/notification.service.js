import { prisma } from '../lib/prisma.js';
import { addDays, dayToDate, todayInDakar } from '../lib/dates.js';
import { CATEGORY_OF, buildDueNotifications } from './notification.rules.js';
import { openWhere } from './status.service.js';
import { pageMeta } from '../lib/schemas.js';

const RETENTION_DAYS = 60;

/** Crée une notification persistante, sans doublon (clé unique). `db` = prisma ou client de transaction. */
export async function notifyEvent(db, { key, type, title, message, priority = 'NORMALE', chequeId = null }) {
  return db.notification.upsert({
    where: { key },
    update: {},
    create: { key, type, title, message, priority, chequeId },
  });
}

export async function listNotifications(user, { category, unread, priority, page = 1, limit = 20 } = {}) {
  const today = todayInDakar();
  const amountRef = prisma.cheque.fields.amount;
  const since = new Date(Date.now() - RETENTION_DAYS * 86_400_000);

  const [persistedRows, dueCheques] = await Promise.all([
    prisma.notification.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { cheque: { select: { reference: true } } },
    }),
    prisma.cheque.findMany({
      where: { archivedAt: null, ...openWhere(amountRef), dueDate: { lte: dayToDate(addDays(today, 7)) } },
      select: { id: true, reference: true, amount: true, paidAmount: true, dueDate: true, state: true, client: { select: { name: true } } },
      orderBy: { dueDate: 'desc' },
      take: 500,
    }),
  ]);

  const persisted = persistedRows.map((n) => ({
    key: n.key,
    type: n.type,
    category: CATEGORY_OF[n.type] ?? 'cheques',
    title: n.title,
    message: n.message,
    priority: n.priority,
    chequeId: n.chequeId,
    reference: n.cheque?.reference ?? null,
    createdAt: n.createdAt.toISOString(),
    dynamic: false,
  }));

  const all = [...persisted, ...buildDueNotifications(dueCheques, today)].sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
  );

  const reads = all.length
    ? await prisma.notificationRead.findMany({ where: { userId: user.id, key: { in: all.map((n) => n.key) } }, select: { key: true } })
    : [];
  const readSet = new Set(reads.map((r) => r.key));
  const withState = all.map((n) => ({ ...n, isRead: readSet.has(n.key) }));

  const unreadCount = withState.filter((n) => !n.isRead).length;
  const filtered = withState.filter(
    (n) => (!category || n.category === category) && (!priority || n.priority === priority) && (!unread || !n.isRead),
  );
  const start = (page - 1) * limit;
  return {
    items: filtered.slice(start, start + limit),
    meta: { ...pageMeta(page, limit, filtered.length), unreadCount },
    allKeys: withState.filter((n) => !n.isRead).map((n) => n.key),
  };
}

export async function markRead(user, keys) {
  if (!keys.length) return 0;
  const r = await prisma.notificationRead.createMany({
    data: keys.map((key) => ({ userId: user.id, key })),
    skipDuplicates: true,
  });
  return r.count;
}

export async function markAllRead(user) {
  const { allKeys } = await listNotifications(user, { page: 1, limit: 1 });
  return markRead(user, allKeys);
}
