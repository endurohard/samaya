import type { PoolClient } from 'pg';
import { HttpError } from './middleware';

// Только внутри существующей транзакции booking. Здесь нет собственного COMMIT,
// отдельного соединения, HTTP-запроса или выдачи общего финансового доступа.
export async function collectBookingPayment(client: PoolClient, companyId: string, actorId: string,
  bookingId: string, parts: { method: string; amount: number }[], payable: number): Promise<void> {
  const cents = (n: unknown) => Math.round(Number(n) * 100);
  if (parts.reduce((s,p)=>s+cents(p.amount),0)!==cents(payable)) {
    throw new HttpError(400, 'состав оплаты не совпадает с суммой', 'SPLIT_MISMATCH');
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`booking-payment:${companyId}:${bookingId}`]);
  const previous = await client.query(`SELECT id FROM finance.operations WHERE company_id=$1 AND source_id=$2
    AND (source_type LIKE 'booking_sale:%' OR source_type='booking_sale') FOR UPDATE`,[companyId,bookingId]);
  // Непроведённая запись с прежним отдельным кассовым COMMIT требует сверки.
  // Не принимаем legacy/удалённую/частичную проводку за разрешение взыскать ещё раз.
  if (previous.rows.length) throw new HttpError(409,
    'по записи уже есть кассовая проводка; требуется сверка оплаты', 'PAYMENT_RECEIPT_CONFLICT');
  const certificateHistory = await client.query(`SELECT u.id FROM finance.cert_usages u
    JOIN finance.gift_certificates c ON c.id=u.certificate_id WHERE c.company_id=$1 AND u.booking_id=$2`,
    [companyId,bookingId]);
  if(certificateHistory.rows.length)throw new HttpError(409,
    'по записи уже есть погашение сертификата; требуется сверка','PAYMENT_RECEIPT_CONFLICT');
  const cash = ['cash','card','online'].map(method=>({method,
    amount:parts.filter(p=>p.method===method).reduce((s,p)=>s+cents(p.amount),0)/100})).filter(p=>p.amount>0);
  if (!cash.length) return;
  // UUID задаёт только стабильный порядок блокировок. Выбор счёта остаётся
  // прежним: первый активный по имени, как в GET finance/accounts.
  const accounts=(await client.query(`WITH locked AS MATERIALIZED (
    SELECT id,type,name FROM finance.accounts
    WHERE company_id=$1 AND is_active=TRUE ORDER BY id FOR UPDATE
  ) SELECT id,type FROM locked ORDER BY name`,[companyId])).rows;
  for(const p of cash){
    const account=accounts.find(a=>a.type===(p.method==='cash'?'cash':'bank'));
    if(!account)throw new HttpError(409,'нет активного счёта для метода оплаты','NO_ACCOUNT');
    const inserted=await client.query(`INSERT INTO finance.operations
      (company_id,account_id,kind,amount,op_date,note,created_by_user_id,source_type,source_id,balance_delta)
      VALUES($1,$2,'income',$3,$4,$5,$6,$7,$8,$3)
      ON CONFLICT(company_id,source_type,source_id)
      WHERE source_type IS NOT NULL AND source_id IS NOT NULL AND is_deleted=FALSE
      DO NOTHING RETURNING id`,[companyId,account.id,p.amount,new Date().toISOString().slice(0,10),
      `Продажа: запись ${bookingId.slice(0,8)} (${p.method})`,actorId,`booking_sale:${p.method}`,bookingId]);
    if(!inserted.rows.length)throw new HttpError(409,'конфликт кассовой проводки','PAYMENT_RECEIPT_CONFLICT');
    await client.query('UPDATE finance.accounts SET current_balance=current_balance+$1 WHERE company_id=$2 AND id=$3',
      [p.amount,companyId,account.id]);
  }
}

export async function redeemBookingCertificate(client:PoolClient,companyId:string,actorId:string,
  bookingId:string,certificateId:string|undefined,amount:number):Promise<void>{
  if(amount<=0){if(certificateId)throw new HttpError(400,'сертификат указан без оплаты сертификатом','INVALID_CERTIFICATE_PAYMENT');return;}
  if(!certificateId)throw new HttpError(400,'укажите сертификат и обновите форму оплаты','CERTIFICATE_REQUIRED');
  const row=(await client.query(`SELECT id,balance::float8 AS balance,status,expires_at FROM finance.gift_certificates
    WHERE company_id=$1 AND id=$2 FOR UPDATE`,[companyId,certificateId])).rows[0];
  if(!row)throw new HttpError(404,'сертификат не найден','CERTIFICATE_NOT_FOUND');
  if(row.status!=='active'||(row.expires_at&&new Date(row.expires_at)<new Date()))throw new HttpError(409,'сертификат недействителен','INVALID_CERTIFICATE_STATUS');
  const need=Math.round(amount*100),have=Math.round(Number(row.balance)*100);
  if(have<need)throw new HttpError(409,'недостаточно средств на сертификате','INSUFFICIENT_CERTIFICATE');
  const prior=(await client.query(`SELECT u.id FROM finance.cert_usages u
    JOIN finance.gift_certificates c ON c.id=u.certificate_id
    WHERE c.company_id=$1 AND u.booking_id=$2`,[companyId,bookingId])).rows;
  if(prior.length)throw new HttpError(409,'по записи уже есть погашение сертификата; требуется сверка','PAYMENT_RECEIPT_CONFLICT');
  await client.query(`UPDATE finance.gift_certificates SET balance=$1,status=$2 WHERE company_id=$3 AND id=$4`,
    [(have-need)/100,have===need?'used':'active',companyId,certificateId]);
  await client.query(`INSERT INTO finance.cert_usages(certificate_id,booking_id,amount_used,used_by,notes)
    VALUES($1,$2,$3,$4,$5)`,[certificateId,bookingId,amount,actorId,'Оплата записи']);
}
