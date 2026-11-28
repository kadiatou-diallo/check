import { Router } from 'express';
import { authenticate, blockIfMustChangePassword } from '../middleware/auth.js';
import { prisma } from '../lib/prisma.js';
import { APP_TIMEZONE, todayInDakar } from '../lib/dates.js';
import authRoutes from './auth.routes.js';
import usersRoutes from './users.routes.js';
import clientsRoutes from './clients.routes.js';
import banksRoutes from './banks.routes.js';
import chequesRoutes from './cheques.routes.js';
import documentsRoutes from './documents.routes.js';
import paymentsRoutes from './payments.routes.js';
import notificationsRoutes from './notifications.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import calendarRoutes from './calendar.routes.js';
import reportsRoutes from './reports.routes.js';
import activityRoutes from './activity.routes.js';
import settingsRoutes from './settings.routes.js';
import searchRoutes from './search.routes.js';

const router = Router();

router.get('/health', async (req, res) => {
  const out = { status: 'ok', timezone: APP_TIMEZONE, today: todayInDakar() };
  if (req.query.db) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      out.database = 'ok';
    } catch {
      return res.status(503).json({ ...out, status: 'degraded', database: 'unreachable' });
    }
  }
  res.json(out);
});

router.use('/auth', authRoutes);

// Tout ce qui suit exige un jeton valide ET un mot de passe définitif
const secured = [authenticate, blockIfMustChangePassword];
router.use('/users', ...secured, usersRoutes);
router.use('/clients', ...secured, clientsRoutes);
router.use('/banks', ...secured, banksRoutes);
router.use('/cheques', ...secured, chequesRoutes);
router.use('/documents', ...secured, documentsRoutes);
router.use('/payments', ...secured, paymentsRoutes);
router.use('/notifications', ...secured, notificationsRoutes);
router.use('/dashboard', ...secured, dashboardRoutes);
router.use('/calendar', ...secured, calendarRoutes);
router.use('/reports', ...secured, reportsRoutes);
router.use('/activity', ...secured, activityRoutes);
router.use('/settings', ...secured, settingsRoutes);
router.use('/search', ...secured, searchRoutes);

export default router;
