import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { requirePermission } from '../middleware/auth.js';
import { can } from '../lib/permissions.js';
import { D, moneyStr } from '../lib/money.js';
import { addDays, dakarDay, dateToDay, dayToDate, startOfMonth, todayInDakar } from '../lib/dates.js';
import { STATUSES, STATUS_META, buildStatusWhere, serializeCheque, serializePayment } from '../services/status.service.js';
import { listNotifications } from '../services/notification.service.js';

const router = Router();
const chequeInclude = { client: { select: { id: true, name: true } }, bank: { select: { id: true, name: true } } };

function lastMonths(today, n) {
  const out = [];
  let cursor = startOfMonth(today);
  for (let i = 0; i < n; i++) {
    out.unshift(cursor.slice(0, 7));
    cursor = startOfMonth(addDays(cursor, -1));
  }
  return out;
}

// Toutes les statistiques sont calculées à la demande à partir de la date du jour (Africa/Dakar) : aucun cron.
router.get(
  '/',
  requirePermission('dashboard:read'),
  asyncHandler(async (req, res) => {
    const today = todayInDakar();
    const amountRef = prisma.cheque.fields.amount;
    const at = (n) => dayToDate(addDays(today, n));
    const base = { archivedAt: null };
    const open = { ...base, state: 'ACTIF', paidAmount: { lt: amountRef } };
    const canPay = can(req.user, 'payments:read');
    const months = lastMonths(today, 12);

    const [total, statusCounts, pending, due7, due3, dueToday, late, sums, upcoming, overdue, latest, payments, chartPayments, notifications] = await Promise.all([
      prisma.cheque.count({ where: base }),
      Promise.all(STATUSES.map((s) => prisma.cheque.count({ where: { ...base, ...buildStatusWhere(s, today, amountRef) } }))),
      prisma.cheque.count({ where: open }),
      prisma.cheque.count({ where: { ...open, dueDate: { gte: at(1), lte: at(7) } } }),
      prisma.cheque.count({ where: { ...open, dueDate: { gte: at(1), lte: at(3) } } }),
      prisma.cheque.count({ where: { ...open, dueDate: at(0) } }),
      prisma.cheque.count({ where: { ...open, dueDate: { lt: at(0) } } }),
      prisma.cheque.aggregate({ where: { ...base, state: 'ACTIF' }, _sum: { amount: true, paidAmount: true } }),
      prisma.cheque.findMany({ where: { ...open, dueDate: { gte: at(0) } }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 8, include: chequeInclude }),
      prisma.cheque.findMany({ where: { ...open, dueDate: { lt: at(0) } }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 8, include: chequeInclude }),
      prisma.cheque.findMany({ where: base, orderBy: { createdAt: 'desc' }, take: 5, include: chequeInclude }),
      canPay
        ? prisma.payment.findMany({
            where: { status: 'CONFIRME' },
            orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
            take: 5,
            include: { cheque: { select: { id: true, reference: true, client: { select: { name: true } } } }, confirmedBy: { select: { firstName: true, lastName: true } } },
          })
        : [],
      canPay ? prisma.payment.findMany({ where: { status: 'CONFIRME', paidAt: { gte: dayToDate(`${months[0]}-01`) } }, select: { amount: true, paidAt: true } }) : [],
      listNotifications(req.user, { page: 1, limit: 6 }),
    ]);

    const totalAmount = D(sums._sum.amount);
    const paidAmount = D(sums._sum.paidAmount);
    const byStatus = STATUSES.map((s, i) => ({ status: s, ...STATUS_META[s], count: statusCounts[i] }));

    const monthly = Object.fromEntries(months.map((m) => [m, { month: m, total: D(0), count: 0 }]));
    for (const p of chartPayments) {
      const m = dateToDay(p.paidAt).slice(0, 7);
      if (monthly[m]) {
        monthly[m].total = monthly[m].total.plus(D(p.amount));
        monthly[m].count += 1;
      }
    }

    res.json({
      data: {
        generatedAt: new Date().toISOString(),
        today,
        timezone: 'Africa/Dakar',
        cards: {
          totalCheques: total,
          paidCheques: statusCounts[STATUSES.indexOf('PAYE')],
          pendingCheques: pending, // actifs et non soldés (inclut les paiements partiels)
          dueIn7Days: due7,
          dueIn3Days: due3,
          dueToday,
          lateCheques: late, // échéance dépassée et reste à payer > 0 (inclut les paiements partiels)
          totalAmount: moneyStr(totalAmount),
          paidAmount: moneyStr(paidAmount),
          remainingAmount: moneyStr(totalAmount.minus(paidAmount)),
        },
        byStatus,
        monthlyPayments: months.map((m) => ({ month: m, total: moneyStr(monthly[m].total), count: monthly[m].count })),
        upcomingDueDates: upcoming.map((c) => serializeCheque(c, today)),
        overdueCheques: overdue.map((c) => serializeCheque(c, today)),
        latestCheques: latest.map((c) => serializeCheque(c, today)),
        latestPayments: payments.map(serializePayment),
        notifications: { items: notifications.items, unreadCount: notifications.meta.unreadCount },
      },
    });
  }),
);

export default router;
