import express from 'express';
import helmet from 'helmet';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { config } from './config';
import { pool } from './db';
import { errorHandler, authenticate, requirePermission } from './middleware';
import productsRoutes from './routes/products';
import suppliersRoutes from './routes/suppliers';
import warehousesRoutes from './routes/warehouses';
import receiptsRoutes from './routes/receipts';
import stockRoutes from './routes/stock';
import techCardsRoutes from './routes/tech-cards';
import lowStockRoutes from './routes/low-stock';
import { startConsumeWorker } from './worker';
import { startLowStockWorker } from './low-stock-worker';

const log = pino({ level: config.LOG_LEVEL, redact: ['req.headers.authorization'] });

const app = express();
app.set('trust proxy', true);
app.use(helmet());
app.use(express.json({ limit: '500kb' }));
app.use(pinoHttp({ logger: log }));

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ ok: true, service: 'inventory-service' });
  } catch {
    return res.status(500).json({ ok: false });
  }
});

// Личный ящик проверяет назначение, а не выдаёт доступ к остальному складу.
app.use('/api/inventory/low-stock', lowStockRoutes);

// RBAC (фаза 2): просмотр — inventory.view, изменения — inventory.manage. owner всегда.
app.use('/api/inventory', authenticate, (req, res, next) => {
  const key = req.method === 'GET' ? 'inventory.view' : 'inventory.manage';
  return requirePermission(key)(req, res, next);
});

app.use('/api/inventory/products', productsRoutes);
app.use('/api/inventory/suppliers', suppliersRoutes);
app.use('/api/inventory/warehouses', warehousesRoutes);
app.use('/api/inventory/receipts', receiptsRoutes);
app.use('/api/inventory/stock', stockRoutes);
app.use('/api/inventory/tech-cards', techCardsRoutes);

app.use(errorHandler);

const server = app.listen(config.PORT, () => {
  log.info({ port: config.PORT, env: config.NODE_ENV }, 'inventory-service listening');
});

const workerHandle = startConsumeWorker(log);
const stopLowStockWorker = startLowStockWorker(log);

const shutdown = (signal: string) => {
  log.info({ signal }, 'shutting down');
  if (workerHandle) clearInterval(workerHandle);
  const lowStockStopped = stopLowStockWorker();
  server.close(async () => {
    await lowStockStopped;
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
