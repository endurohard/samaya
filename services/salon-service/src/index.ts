import express from 'express';
import helmet from 'helmet';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { config } from './config';
import { pool } from './db';
import { errorHandler, authenticate, requirePermission } from './middleware';
import { startTelegramPolling } from './ai/telegram-replies';
import { startLowStockDelivery } from './ai/low-stock-delivery';
import type { Request, Response, NextFunction } from 'express';
import categoriesRoutes from './routes/categories';
import servicesRoutes from './routes/services';
import siteRoutes from './routes/site';
import mastersRoutes from './routes/masters';
import scheduleRoutes from './routes/schedule';
import publicRoutes from './routes/public';
import companyRoutes from './routes/company';
import templatesRoutes from './routes/templates';
import positionsRoutes from './routes/positions';
import catalogsRoutes from './routes/catalogs';
import integrationsRoutes from './routes/integrations';
import aiRoutes from './routes/ai';

const log = pino({ level: config.LOG_LEVEL });

const app = express();
app.set('trust proxy', true);
app.use(helmet());
app.use(express.json({ limit: '500kb' }));
app.use(pinoHttp({ logger: log }));

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ ok: true, service: 'salon-service' });
  } catch {
    return res.status(500).json({ ok: false });
  }
});

// Public routes — без auth (для виджета записи)
app.use('/api/salons/public', publicRoutes);
// SSR-страницы каталога услуг (/services, /services/:slug на фронт-домене)
app.use('/api/salons/public/site', siteRoutes);

// RBAC (фаза 2): гейт по методу — GET=viewKey, изменения=writeKeys. owner всегда.
const gate = (viewKey: string, ...writeKeys: string[]) =>
  (req: Request, res: Response, next: NextFunction) =>
    (req.method === 'GET' ? requirePermission(viewKey) : requirePermission(...writeKeys))(req, res, next);
// company GET открыт (профиль/виджет), PUT — settings.manage
const companyGate = (req: Request, res: Response, next: NextFunction) =>
  (req.method === 'GET' ? (_r: Request, _s: Response, n: NextFunction) => n() : requirePermission('settings.manage'))(req, res, next);

// Auth-protected routes
app.use('/api/salons/categories', authenticate, gate('services.view', 'services.manage'), categoriesRoutes);
app.use('/api/salons/services', authenticate, gate('services.view', 'services.manage'), servicesRoutes);
// Каталоги услуг по ссылке — те же права, что и на услуги
app.use('/api/salons/catalogs', authenticate, gate('services.view', 'services.manage'), catalogsRoutes);
app.use('/api/salons/schedule', authenticate, gate('schedule.view', 'schedule.edit'), scheduleRoutes);   // /:masterId
// Должности нужны и в журнале (какие сотрудники получают колонку), поэтому
// читаются под тем же гейтом, что и мастера — без отдельного права.
app.use('/api/salons/positions', positionsRoutes);
app.use('/api/salons/masters', mastersRoutes);   // без гейта: список мастеров нужен во всех разделах (запись/журнал), запись — role-gated
app.use('/api/salons/company', authenticate, companyGate, companyRoutes);
app.use('/api/salons/schedule-templates', authenticate, gate('schedule.view', 'schedule.edit'), templatesRoutes);
// Секреты интеграций: роль проверяется внутри роутера (owner/admin), токен
// наружу не отдаётся никогда — только маска и состояние.
app.use('/api/salons/integrations', integrationsRoutes);
// ИИ-ассистент: шаблоны ответов и классификация тем. Роль проверяется
// внутри роутера; /reply открыт для сервисов каналов по их JWT.
import controlRoutes from './routes/ai-control';
app.use('/api/salons/ai/control', authenticate, controlRoutes);
app.use('/api/salons/ai', aiRoutes);

app.use(errorHandler);

const stopLowStockDelivery = startLowStockDelivery(config.DEFAULT_COMPANY_ID ?? '');
const server = app.listen(config.PORT, () => {
  log.info({ port: config.PORT, env: config.NODE_ENV }, 'salon-service listening');
  // Ответы менеджеров из Telegram. Читатель очереди getUpdates должен быть
  // ровно один — поэтому запуск здесь, а не в каждом обработчике.
  startTelegramPolling();
});

const shutdown = (signal: string) => {
  log.info({ signal }, 'shutting down');
  const lowStockStopped = stopLowStockDelivery();
  server.close(async () => {
    await lowStockStopped;
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
