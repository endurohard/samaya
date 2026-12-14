import { Router } from 'express';
import type { PoolClient } from 'pg';
import { createHash, createHmac } from 'node:crypto';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { config } from '../config';
import { pool } from '../db';
import { HttpError } from '../middleware';
import { insertOpAndUpdateBalance } from '../operations.service';

const router = Router();
const key = createHmac('sha256', config.JWT_SECRET).update('samaya/booking-payment-intent/v1').digest();
const method = z.enum(['balance', 'card', 'cash', 'certificate', 'online']);
const cents = z.number().int().positive().max(999999999999);
const manifestSchema = z.object({
  type: z.literal('booking_payment_intent'), purpose: z.literal('booking.complete'),
  iss: z.literal('booking-service'), aud: z.literal('finance-service:booking-payments'),
  sub: z.string().uuid(), iat: z.number().int(), exp: z.number().int(),
  company_id: z.string().uuid(), actor_id: z.string().uuid(), booking_id: z.string().uuid(),
  payments: z.array(z.object({ method, cents }).strict()).min(1).max(5),
  payable_cents: cents,
  op_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s),
}).strict();

router.post('/', async (req, res, next) => {
  // Никакие поля unsigned body, caller headers или обычные access JWT не дают полномочий кассира.
  let manifest: z.infer<typeof manifestSchema>;
  try {
    const body = z.object({ intent: z.string().max(6000) }).strict().parse(req.body);
    const { payload, protectedHeader } = await jwtVerify(body.intent, key, {
      algorithms: ['HS256'], issuer: 'booking-service', audience: 'finance-service:booking-payments',
      typ: 'booking-payment+jwt', maxTokenAge: '60s', requiredClaims: ['iat', 'exp', 'sub'],
    });
    manifest = manifestSchema.parse(payload);
    if (protectedHeader.alg !== 'HS256' || manifest.sub !== manifest.actor_id
      || manifest.exp <= manifest.iat || manifest.exp - manifest.iat > 60) throw new Error('invalid lifetime/actor');
    const sorted = [...manifest.payments].sort((a, b) => a.method.localeCompare(b.method));
    if (JSON.stringify(sorted) !== JSON.stringify(manifest.payments)
      || new Set(sorted.map((p) => p.method)).size !== sorted.length
      || sorted.reduce((sum, p) => sum + p.cents, 0) !== manifest.payable_cents) throw new Error('noncanonical payment');
  } catch { return res.status(403).json({ error: 'недействительное намерение оплаты', code: 'INVALID_PAYMENT_INTENT' }); }

  const cash = manifest.payments.filter((p) => ['cash', 'card', 'online'].includes(p.method));
  if (!cash.length) return res.status(403).json({ error: 'нет кассовой оплаты', code: 'INVALID_PAYMENT_INTENT' });
  const fingerprint = 'booking-payment:v1:' + createHash('sha256').update(JSON.stringify({
    company_id: manifest.company_id, booking_id: manifest.booking_id,
    payments: manifest.payments, payable_cents: manifest.payable_cents,
  })).digest('hex');
  let client: PoolClient | undefined;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    // Не блокируем booking: вызывающий сервис держит её в отдельной транзакции.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`booking-payment:${manifest.company_id}:${manifest.booking_id}`]);
    const existing = (await client.query(
      `SELECT id,account_id,kind,amount::text,balance_delta::text,source_type,source_id,is_deleted,note
       FROM finance.operations WHERE company_id=$1 AND source_id=$2
       AND (source_type LIKE 'booking_sale:%' OR source_type='booking_sale') ORDER BY source_type FOR UPDATE`,
      [manifest.company_id, manifest.booking_id],
    )).rows;
    if (existing.length) {
      if (existing.length !== cash.length || cash.some((p) => !existing.some((row) =>
        row.source_type === `booking_sale:${p.method}` && !row.is_deleted && row.kind === 'income'
        && Math.round(Number(row.amount) * 100) === p.cents
        && Math.round(Number(row.balance_delta) * 100) === p.cents && row.note === fingerprint))) {
        throw new HttpError(409, 'кассовая проводка удалена, неполна или отличается от оплаты', 'PAYMENT_RECEIPT_CONFLICT');
      }
      await client.query('COMMIT');
      return res.json({ receipts: existing.map((row) => ({ id: row.id, account_id: row.account_id,
        method: row.source_type.slice('booking_sale:'.length), amount: Number(row.amount), source_id: row.source_id, source_type: row.source_type })) });
    }
    // Выбор и блокировка счетов принадлежат finance, одинаковый порядок исключает взаимную блокировку частей.
    const accounts = (await client.query(
      `SELECT id,type FROM finance.accounts WHERE company_id=$1 AND is_active=TRUE ORDER BY id FOR UPDATE`, [manifest.company_id],
    )).rows;
    const receipts = [];
    for (const part of cash) {
      const account = accounts.find((a) => a.type === (part.method === 'cash' ? 'cash' : 'bank'));
      if (!account) throw new HttpError(409, 'нет активного счёта для метода оплаты', 'NO_ACCOUNT');
      const sourceType = `booking_sale:${part.method}`;
      const { id } = await insertOpAndUpdateBalance(client, { companyId: manifest.company_id, accountId: account.id,
        kind: 'income', amount: part.cents / 100, opDate: manifest.op_date, categoryId: null, counterpartyId: null,
        note: fingerprint, transferGroupId: null, createdByUserId: manifest.actor_id,
        sourceType, sourceId: manifest.booking_id,
      });
      // Глобальный legacy helper не проверяет совпадение payload при конфликте.
      // Не принимаем такую гонку с обычным finance income за подтверждение своего набора.
      const row = (await client.query('SELECT account_id,kind,balance_delta::text,note,amount::text,is_deleted FROM finance.operations WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row || row.account_id !== account.id || row.kind !== 'income' || Math.round(Number(row.balance_delta) * 100) !== part.cents
        || row.note !== fingerprint || row.is_deleted || Math.round(Number(row.amount) * 100) !== part.cents) {
        throw new HttpError(409, 'конфликт кассовой проводки', 'PAYMENT_RECEIPT_CONFLICT');
      }
      receipts.push({ id, account_id: account.id, method: part.method, amount: part.cents / 100,
        source_id: manifest.booking_id, source_type: sourceType });
    }
    await client.query('COMMIT');
    return res.status(201).json({ receipts });
  } catch (e) {
    // Потеря соединения может сломать и ROLLBACK; исходная ошибка всё равно должна дойти до HTTP handler.
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    return next(e);
  } finally { client?.release(); }
});
export default router;
