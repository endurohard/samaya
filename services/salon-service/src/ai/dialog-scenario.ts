import { pool } from '../db';

export interface Scenario {
  company_id: string;
  channel: string;
  thread_id: string;
  owner: 'legacy' | 'contour' | 'other';
  version: string;
  active: boolean;
}

function decode(row: any, company: string, channel: string, thread: string): Scenario {
  if (!row || row.company_id !== company || row.channel !== channel || row.thread_id !== thread
    || !['legacy', 'contour', 'other'].includes(row.owner)
    || !/^[1-9]\d*$/.test(String(row.version)) || typeof row.active !== 'boolean') {
    throw new Error('недостоверный текущий сценарий');
  }
  return { ...row, version: String(row.version) };
}

const READ_SCENARIO_SQL = `SELECT company_id,channel,thread_id,owner,version::text,
    NOT historical AND expires_at > clock_timestamp() AS active FROM ai.dialog_scenario
    WHERE company_id=$1 AND channel=$2 AND thread_id=$3`;

/** Однократный ленивый bootstrap только своего диалога, без переписывания истории.
 * Берём сохранённый факт выбора Contour (включая draft), а не последний log:
 * давность снимает право продолжения, но не должна воскрешать старые ноги.
 * этот барьер может консервативно потребовать новое явное намерение, но не цену ног.
 * historical запрещает продолжение даже свежей истории: поздняя другая тема
 * не должна исчезнуть за фильтром activated_at. Снимаем маркер только новым CAS-intent.
 */
export async function loadScenario(company: string, channel: string, thread: string): Promise<Scenario> {
  const existing = await pool.query(READ_SCENARIO_SQL,[company,channel,thread]);
  if (existing.rows.length) return decode(existing.rows[0],company,channel,thread);
  await pool.query(`INSERT INTO ai.dialog_scenario(company_id,channel,thread_id,owner,historical,activated_at,expires_at)
    SELECT $1,$2,$3, CASE WHEN q.at IS NULL THEN 'legacy' ELSE 'contour' END, q.at IS NOT NULL,
           COALESCE(q.at,clock_timestamp()), COALESCE(q.at,clock_timestamp()) + interval '24 hours'
      FROM (SELECT max(created_at) AS at FROM ai.reply_log
             WHERE company_id=$1 AND channel=$2 AND thread_id=$3 AND topic='contour_lift') q
    ON CONFLICT (company_id,channel,thread_id) DO NOTHING`, [company,channel,thread]);
  const { rows } = await pool.query(READ_SCENARIO_SQL,[company,channel,thread]);
  return decode(rows[0],company,channel,thread);
}

/** CAS перед любым price write: позднее решение не может сменить нового владельца.
 * Версию не сбрасываем даже после TTL — иначе возникает ABA и оживает старый LL.
 */
export async function advanceScenario(s: Scenario, owner: Scenario['owner'], restart: boolean, db: Pick<typeof pool, 'query'> = pool, expectedFlowVersion?: string): Promise<Scenario> {
  if (expectedFlowVersion !== undefined) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Как у runtime/authorize/ACK: owner → flow. Общий owner lock защищает absent flow.
      // Сравнение и CAS (включая DELETE старого price state) неделимы для late legacy.
      const currentOwner = (await client.query('SELECT version::text FROM ai.dialog_scenario WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR UPDATE',[s.company_id,s.channel,s.thread_id])).rows[0];
      const currentFlow = (await client.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR SHARE',[s.company_id,s.channel,s.thread_id])).rows[0];
      if (currentOwner?.version !== s.version || String(currentFlow?.version ?? '0') !== expectedFlowVersion) throw new Error('текущий сценарий изменился');
      const advanced = await advanceScenario(s, owner, restart, client);
      await client.query('COMMIT');
      return advanced;
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { client.release(); }
  }
  const { rows } = await db.query(`WITH changed AS (UPDATE ai.dialog_scenario SET owner=$5,version=version+1,
      historical=CASE WHEN $6::boolean THEN false ELSE historical END,
      activated_at=CASE WHEN $6::boolean THEN clock_timestamp() ELSE activated_at END,
      expires_at=CASE WHEN $6::boolean THEN clock_timestamp()+interval '24 hours' ELSE expires_at END,
      updated_at=clock_timestamp()
    WHERE company_id=$1 AND channel=$2 AND thread_id=$3 AND version=$4::bigint
    RETURNING company_id,channel,thread_id,owner,version::text,NOT historical AND expires_at > clock_timestamp() AS active),
    cleared AS (DELETE FROM ai.price_dialog p USING changed c
      WHERE $7::boolean AND p.company_id=c.company_id AND p.channel=c.channel AND p.thread_id=c.thread_id)
    SELECT * FROM changed`,
  [s.company_id,s.channel,s.thread_id,s.version,owner,restart,restart && owner === 'legacy' && s.owner !== 'legacy']);
  return decode(rows[0],s.company_id,s.channel,s.thread_id);
}

export async function scenarioCurrent(s: Scenario): Promise<boolean> {
  const { rows } = await pool.query(READ_SCENARIO_SQL,[s.company_id,s.channel,s.thread_id]);
  return decode(rows[0],s.company_id,s.channel,s.thread_id).version === s.version;
}
