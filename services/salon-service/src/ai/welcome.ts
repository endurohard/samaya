import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../db';
import { humanTakeoverReason } from './human-takeover';

// На кнопки Business Suite сам отвечает «Здравствуйте». Это фильтр только
// дополнительного приветствия, не классификатор и не запрет ответа по теме.
const normalize = (s:string) => s.toLowerCase().replace(/[^а-яёa-z0-9]/gu, '');
const faq = new Set([
  'Лазерная липосакция подбородка(овала лица) сколько стоит ? 🌷',
  'Хочу узнать стоимость лазерной липосакции 🌼',
  'Лазерная липосакция ‼️НОГ‼️',
  'Лазерная липосакция холки - подробнее ‼️',
].map(normalize));
export const welcomeSchema = z.object({
  company_id:z.string().uuid(), thread_id:z.string().min(1).max(200),
  ids:z.array(z.string().regex(/^dm:[a-f0-9]{64}$/)).min(1).max(100),
  body:z.string().min(1).max(1000).optional(),
}).strict();

// Без body — только просмотр. С body — точное сравнение и одноразовый
// захват, в том числе при двух воркерах с разными пачками одного диалога.
export async function welcome(company:string, input:z.infer<typeof welcomeSchema>, tx?:PoolClient):Promise<string|null> {
  const {thread_id:thread,ids,body} = input;
  if(company!==input.company_id || new Set(ids).size!==ids.length) return null;
  const db = tx ?? await pool.connect();
  try {
    if (!tx) await db.query('BEGIN');
    const result = await db.query(`SELECT t.body,w.idle_days,c.test_users,c.test_mode,
      -- Через JS Date потерялись бы микросекунды на границе паузы.
      first_in.sent_at::text AS inbound_at,
      (SELECT array_agg(m.body) FROM instagram.messages m
       WHERE m.company_id=w.company_id AND m.thread_id=$2 AND NOT m.from_me
         AND m.ig_id=ANY($3::text[]) AND m.sent_at BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()
         AND m.created_at>clock_timestamp()-interval '5 minutes') AS incoming
      FROM ai.welcome_settings w JOIN ai.reply_templates t ON t.company_id=w.company_id AND t.topic='greeting'
      JOIN ai.channel_settings c ON c.company_id=w.company_id AND c.channel='instagram'
      JOIN instagram.threads h ON h.company_id=w.company_id AND h.thread_id=$2
      CROSS JOIN LATERAL (
        SELECT sent_at,created_at,ig_id FROM instagram.messages
        WHERE company_id=w.company_id AND thread_id=$2 AND NOT from_me AND ig_id=ANY($3::text[])
        ORDER BY sent_at,created_at,ig_id LIMIT 1
      ) AS first_in
      WHERE w.company_id=$1 AND w.enabled AND w.idle_days BETWEEN 1 AND 365
        AND t.enabled AND t.autosend AND w.approved_body=t.body
        -- Позднее входящее другого воркера не отменяет старт. При равных датах
        -- порядок задаёт MID. Исходящее блокирует и после начала пачки.
        AND NOT EXISTS (SELECT 1 FROM instagram.messages other
          WHERE other.company_id=w.company_id AND other.thread_id=$2
            AND ((other.from_me AND other.sent_at >= first_in.sent_at - interval '5 minutes')
              OR (NOT other.from_me AND other.sent_at > first_in.sent_at - w.idle_days*interval '24 hours'
                AND (other.sent_at,other.created_at,other.ig_id) < (first_in.sent_at,first_in.created_at,first_in.ig_id))))
        AND NOT EXISTS (SELECT 1 FROM instagram.welcome_claims a WHERE a.company_id=w.company_id AND a.thread_id=$2
          AND a.inbound_at > first_in.sent_at - w.idle_days*interval '24 hours')
      FOR SHARE OF w,t,c,h`,[company,thread,ids]);
    const row=result.rows[0];
    let allowed = result.rowCount===1 && row.incoming?.length===ids.length
      && !row.incoming.some((text:string)=>faq.has(normalize(text)))
      && typeof row.test_mode==='boolean' && Array.isArray(row.test_users)
      && row.test_users.every((v:unknown)=>typeof v==='string')
      && row.body?.trim() && row.body.length<=1000 && !/^\s*---/m.test(row.body)
      && (body===undefined || body===row.body)
      && !await humanTakeoverReason(company,thread,undefined,db);
    if(allowed && body!==undefined) {
      const claim=await db.query(`INSERT INTO instagram.welcome_claims(company_id,thread_id,inbound_at)
        VALUES($1,$2,$3::timestamptz)
        ON CONFLICT(company_id,thread_id) DO UPDATE SET inbound_at=EXCLUDED.inbound_at,claimed_at=clock_timestamp()
        WHERE instagram.welcome_claims.inbound_at <= EXCLUDED.inbound_at - $4::int*interval '24 hours'`,
        [company,thread,row.inbound_at,row.idle_days]);
      allowed=claim.rowCount===1;
    }
    if (!tx) await db.query('COMMIT');
    return allowed ? row.body : null;
  } catch(e) {
    if (!tx) await db.query('ROLLBACK');
    throw e;
  } finally { if (!tx) db.release(); }
}
