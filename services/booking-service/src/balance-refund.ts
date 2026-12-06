import type { PoolClient } from 'pg';
import { HttpError } from './middleware';

const cents = (value: number) => Math.round(value * 100);

// Вызывается только внутри транзакции, ПОСЛЕ SELECT booking FOR UPDATE.
// Журнал возвратов, а не изменяемая цена, делает повторный PATCH безопасным.
export async function refundBookingToBalance(
  client: PoolClient, companyId: string, bookingId: string, clientId: string | null,
  actorId: string, retainAmount = 0,
): Promise<number> {
  const pays = await client.query(
    `SELECT method, amount::float8 AS amount FROM bookings.booking_payments
      WHERE company_id = $1 AND booking_id = $2`, [companyId, bookingId]);
  if (pays.rows.some((p) => p.method === 'certificate')) {
    throw new HttpError(409, 'оплата сертификатом: нужен отдельный согласованный возврат сертификата', 'CERTIFICATE_REFUND_UNSUPPORTED');
  }
  if (!pays.rows.length) {
    throw new HttpError(409, 'нет журнала оплаты — автоматический возврат небезопасен', 'PAYMENT_HISTORY_REQUIRED');
  }
  const refunds = await client.query(
    `SELECT COALESCE(SUM(amount), 0)::float8 AS refunded FROM clients.balance_operations
      WHERE company_id = $1 AND booking_id = $2 AND kind = 'refund'`, [companyId, bookingId]);
  const paid = pays.rows.reduce((sum, p) => sum + cents(Number(p.amount)), 0);
  const refunded = cents(Number(refunds.rows[0]?.refunded ?? 0));
  const amount = (paid - refunded - cents(retainAmount)) / 100;
  if (amount < 0) {
    throw new HttpError(409, 'новая сумма больше оставшейся оплаты — оформите доплату отдельно', 'PAYMENT_ADJUSTMENT_REQUIRED');
  }
  if (amount === 0) return 0;
  if (!clientId) throw new HttpError(409, 'сначала привяжите карточку клиента для возврата на баланс', 'NO_CLIENT');
  const updated = await client.query(
    `UPDATE clients.clients SET balance = balance + $1, updated_at = NOW()
      WHERE company_id = $2 AND id = $3 RETURNING id`, [amount, companyId, clientId]);
  if (!updated.rowCount) throw new HttpError(409, 'карточка клиента не найдена в компании', 'NO_CLIENT');
  await client.query(
    `INSERT INTO clients.balance_operations
      (company_id, client_id, kind, amount, booking_id, note, created_by)
      VALUES ($1, $2, 'refund', $3, $4, $5, $6)`,
    [companyId, clientId, amount, bookingId,
      retainAmount === 0 ? 'Возврат на баланс: отмена продажи' : 'Возврат переплаты на баланс: корректировка продажи', actorId]);
  return amount;
}
