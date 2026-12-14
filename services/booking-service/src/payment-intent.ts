import { createHmac } from 'node:crypto';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { config } from './config';
import { HttpError } from './middleware';

// Отдельный домен ключа: намерение нельзя использовать как пользовательский JWT.
const intentKey = createHmac('sha256', config.JWT_SECRET).update('samaya/booking-payment-intent/v1').digest();
const methods = ['balance', 'card', 'cash', 'certificate', 'online'];
export async function collectBookingPayment(companyId: string, actorId: string, bookingId: string,
  parts: { method: string; amount: number }[], payable: number): Promise<void> {
  const payments = methods.map((method) => ({ method,
    cents: parts.filter((p) => p.method === method).reduce((sum, p) => sum + Math.round(p.amount * 100), 0),
  })).filter((p) => p.cents > 0);
  const intent = await new SignJWT({ type: 'booking_payment_intent', purpose: 'booking.complete',
    company_id: companyId, actor_id: actorId, booking_id: bookingId,
    payments, payable_cents: Math.round(payable * 100), op_date: new Date().toISOString().slice(0, 10),
  }).setProtectedHeader({ alg: 'HS256', typ: 'booking-payment+jwt' }).setIssuer('booking-service')
    .setAudience('finance-service:booking-payments').setSubject(actorId).setIssuedAt().setExpirationTime('60s').sign(intentKey);
  let response: Response;
  try {
    response = await fetch(`${config.FINANCE_SERVICE_URL}/internal/booking-payments`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intent }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Внешний COMMIT мог уже состояться: повтор допустим только с тем же booking business key.
    throw new HttpError(502, 'не удалось подтвердить оплату в кассе — повторите ту же оплату', 'FINANCE_DOWN');
  }
  if (response.status === 409) {
    const result = await response.json().catch(() => ({})) as { code?: string };
    if (result.code === 'NO_ACCOUNT') throw new HttpError(409, 'в финансах нет активного счёта для оплаты', 'NO_ACCOUNT');
    throw new HttpError(409, 'состав оплаты конфликтует с сохранённой кассовой проводкой; требуется проверка кассы', 'PAYMENT_RECEIPT_CONFLICT');
  }
  if (!response.ok) throw new HttpError(502, 'не удалось подтвердить оплату в кассе — повторите ту же оплату', 'FINANCE_DOWN');
  try {
    const receipt = z.object({ receipts: z.array(z.object({
      id: z.string().uuid(), account_id: z.string().uuid(), method: z.enum(['cash', 'card', 'online']),
      amount: z.number().finite().positive(), source_id: z.literal(bookingId), source_type: z.string(),
    }).strict()).min(1).max(3) }).strict().parse(await response.json());
    const expected = payments.filter((p) => ['cash', 'card', 'online'].includes(p.method));
    if (receipt.receipts.length !== expected.length || new Set(receipt.receipts.map((r) => r.id)).size !== expected.length
      || expected.some((p) => !receipt.receipts.some((r) => r.method === p.method && r.source_type === `booking_sale:${p.method}`
        && r.amount === p.cents / 100))) throw new Error('incomplete receipt');
  } catch {
    throw new HttpError(502, 'касса не подтвердила состав оплаты — повторите ту же оплату', 'FINANCE_DOWN');
  }
}
