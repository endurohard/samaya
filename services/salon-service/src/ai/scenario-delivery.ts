import { scenarioSafetyText } from './scenario-price-proof';
import { blockedChin } from './price';
import { unsafeReply } from './reply-safety';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { pool } from '../db';
import { HttpError } from '../middleware';
import { humanTakeoverReason } from './human-takeover';
import { welcome } from './welcome';
import { variantSchema } from './template-scenarios';
const deny=()=>new HttpError(409,'Доставка сценария не подтверждена','SCENARIO_DELIVERY_DENIED');
const part=z.discriminatedUnion('type',[
  z.object({type:z.literal('text'),text:z.string().min(1).max(1000)}).strict(),
  z.object({type:z.literal('photo'),asset:z.string(),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);
const identity=z.object({permit:z.string().regex(/^[a-f0-9]{64}$/),thread_id:z.string().min(1),channel:z.literal('instagram')});
const authorizeSchema=identity.extend({company_id:z.string().uuid(),recipient_id:z.string().min(1),part_index:z.number().int().min(0),payload:part,consume:z.boolean()}).strict();
const ackSchema=identity.extend({parts:z.array(z.unknown()).min(1).max(40),provider_ids:z.array(z.string().min(1).max(400)).min(1).max(40)}).strict();

/** Все права перечитываются под блокировками; HTTP decision не даёт права на sink. */
async function current(db:PoolClient,company:string,p:any) {
  const latest=(await db.query('SELECT id::text,action,template_id FROM ai.reply_log WHERE company_id=$1 AND channel=$2 AND thread_id=$3 ORDER BY id DESC LIMIT 1',[company,p.channel,p.thread_id])).rows[0];
  if(!p.decision_log_id||latest?.id!==String(p.decision_log_id)||latest.action!=='sent'||latest.template_id!==p.template_id) throw deny();
  const t=(await db.query('SELECT enabled,autosend,topic FROM ai.reply_templates WHERE company_id=$1 AND id=$2 FOR SHARE',[company,p.template_id])).rows[0];
  const s=(await db.query('SELECT version,variants FROM ai.template_scenarios WHERE company_id=$1 AND template_id=$2 FOR SHARE',[company,p.template_id])).rows[0];
  const o=(await db.query(`SELECT version::text,NOT historical AND expires_at>clock_timestamp() AS active FROM ai.dialog_scenario
    WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR UPDATE`,[company,p.channel,p.thread_id])).rows[0];
  // Owner — общий mutex с ACK, защищающий и отсутствие flow (version=0).
  const flow=(await db.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR SHARE',[company,p.channel,p.thread_id])).rows[0];
  if(String(flow?.version??'0')!==String(p.flow_version)) throw deny();
  const v=s?.variants?.find((x:any)=>x.city===p.city);
  if (!t?.enabled||!t.autosend||s?.version!==p.settings_version||!v||!o?.active||o.version!==String(p.owner_version)
    ||!Number.isFinite(p.confidence)||p.confidence<Number(process.env.AI_AUTO_CONFIDENCE||0.85)) throw deny();
  const text=scenarioSafetyText(p.payloads,p.next_state.prices??[],p.next_state.resolved_city);
  if (text===null || await unsafeReply(company, text, t.topic, db)) throw deny();
  const variant=variantSchema.parse(v);
  if(!variant.enabled||!variant.autosend) throw deny();
  const policy=(await db.query('SELECT test_mode,test_users FROM ai.channel_settings WHERE company_id=$1 AND channel=$2 FOR SHARE',[company,p.channel])).rows[0];
  const thread=(await db.query('SELECT thread_id,username FROM instagram.threads WHERE company_id=$1 AND thread_id=$2 FOR SHARE',[company,p.thread_id])).rows[0];
  if(!thread||thread.thread_id!==p.recipient_id||!policy||typeof policy.test_mode!=='boolean'||!Array.isArray(policy.test_users)) throw deny();
  const norm=(x:unknown)=>typeof x==='string'?x.trim().replace(/^@/,'').toLowerCase():'';
  const users=policy.test_users.map(norm);
  if(users.some((u:string)=>!/^(?!.*\.\.)[a-z0-9_](?:[a-z0-9._]{0,28}[a-z0-9_])?$/.test(u))) throw deny();
  const username=norm(thread.username);
  const whitelisted=username.length>0&&users.includes(username);
  if(policy.test_mode&&!whitelisted&&!variant.test_exempt) throw deny();
  for(const price of p.next_state.prices??[]) {
    if (blockedChin(company, price.zone_key)) throw deny();
    const zone=(await db.query(`SELECT by_weight,price_moscow,price_kaspiysk FROM ai.price_zones
      WHERE company_id=$1 AND zone_key=$2 AND enabled
        AND NOT EXISTS (SELECT FROM ai.retired_services WHERE company_id=$1 AND zone_key=$2) FOR SHARE`,[company,price.zone_key])).rows[0];
    if(!zone||!['moscow','kaspiysk'].includes(price.city)) throw deny();
    let row=zone;
    if(zone.by_weight) {
      if(price.weight==null) throw deny();
      row=(await db.query(`SELECT price_moscow,price_kaspiysk FROM ai.price_steps WHERE company_id=$1 AND zone_key=$2 AND (max_weight IS NULL OR max_weight>=$3)
        ORDER BY sort_order LIMIT 1 FOR SHARE`,[company,price.zone_key,price.weight])).rows[0];
    }
    const amount=Number(row?.[price.city==='moscow'?'price_moscow':'price_kaspiysk']);
    if(!Number.isFinite(amount)||amount<=0||amount!==price.amount) throw deny();
  }
  if(await humanTakeoverReason(company,p.thread_id,undefined,db)) throw deny();
}
async function transaction<T>(fn:(db:PoolClient)=>Promise<T>):Promise<T> {
  const db=await pool.connect();
  try {await db.query('BEGIN');const value=await fn(db);await db.query('COMMIT');return value;}
  catch(e) {await db.query('ROLLBACK');throw e;} finally {db.release();}
}
export async function authorizeScenario(company:string,body:unknown) {
  const input=authorizeSchema.parse(body);
  if(input.company_id!==company||input.recipient_id!==input.thread_id) throw deny();
  return transaction(async db=>{
    const p=(await db.query(`SELECT *,expires_at>clock_timestamp() AS valid FROM ai.scenario_deliveries WHERE permit=$1 AND company_id=$2 FOR UPDATE`,[input.permit,company])).rows[0];
    if(!p||!p.valid||p.revoked_at||p.delivered_at||p.channel!==input.channel||p.thread_id!==input.thread_id||p.recipient_id!==input.recipient_id
      ||p.consumed!==input.part_index||!isDeepStrictEqual(p.payloads[input.part_index],input.payload)) throw deny();
    await current(db,company,p);
    const greeting=p.next_state.greeting;
    if(input.consume && input.part_index===0 && greeting) {
      if(!await welcome(company,{company_id:company,thread_id:p.thread_id,ids:greeting.ids,body:greeting.body},db)) throw deny();
    }
    if(input.consume) await db.query('UPDATE ai.scenario_deliveries SET consumed=consumed+1 WHERE permit=$1',[input.permit]);
    return {ok:true};
  });
}
export async function acknowledgeScenario(company:string,body:unknown) {
  const input=ackSchema.parse(body);
  return transaction(async db=>{
    const p=(await db.query(`SELECT *,expires_at>clock_timestamp() AS valid FROM ai.scenario_deliveries WHERE permit=$1 AND company_id=$2 FOR UPDATE`,[input.permit,company])).rows[0];
    if(!p||p.channel!==input.channel||p.thread_id!==input.thread_id||!isDeepStrictEqual(p.parts,input.parts)||new Set(input.provider_ids).size!==input.parts.length||input.provider_ids.length!==input.parts.length) throw deny();
    if(p.delivered_at) {if(!isDeepStrictEqual(p.provider_ids,input.provider_ids)) throw deny();return {ok:true};}
    if(!p.valid||p.revoked_at||p.consumed!==input.parts.length) throw deny();
    await current(db,company,p);
    const msgs=(await db.query(`SELECT ig_id,body,msg_type,media_name,sent_at,created_at FROM instagram.messages
      WHERE company_id=$1 AND thread_id=$2 AND from_me AND author_name='Ассистент' AND ig_id=ANY($3::text[])
        AND sent_at>$4 AND created_at>$4`,[company,p.thread_id,input.provider_ids,p.created_at])).rows;
    if(msgs.length!==input.parts.length) throw deny();
    let last=0;
    for(let i=0;i<input.parts.length;i++) {
      const m=msgs.find(x=>x.ig_id===input.provider_ids[i]);
      const part=p.parts[i];
      if(!m||m.sent_at.getTime()<last||(part.type==='text'?m.body!==part.text:m.msg_type!=='media'||m.media_name!==part.asset)) throw deny();
      last=m.sent_at.getTime();
    }
    const saved=await db.query(`INSERT INTO ai.scenario_flows(company_id,channel,thread_id,version,template_id,settings_version,owner_version,state,delivered_permit,expires_at)
      SELECT $1,$2,$3,1,$4,$5,$6,$7::jsonb,$8,clock_timestamp()+interval '30 minutes' WHERE $9::bigint=0
      ON CONFLICT(company_id,channel,thread_id) DO NOTHING RETURNING version`,[company,p.channel,p.thread_id,p.template_id,p.settings_version,p.owner_version,JSON.stringify(p.next_state),p.permit,p.flow_version]);
    if(!saved.rowCount) {
      const updated=await db.query(`UPDATE ai.scenario_flows SET version=version+1,template_id=$4,settings_version=$5,owner_version=$6,state=$7::jsonb,delivered_permit=$8,expires_at=clock_timestamp()+interval '30 minutes'
        WHERE company_id=$1 AND channel=$2 AND thread_id=$3 AND version=$9 RETURNING version`,[company,p.channel,p.thread_id,p.template_id,p.settings_version,p.owner_version,JSON.stringify(p.next_state),p.permit,p.flow_version]);
      if(!updated.rowCount) throw deny();
    }
    await db.query('UPDATE ai.scenario_deliveries SET delivered_at=clock_timestamp(),provider_ids=$2::jsonb WHERE permit=$1',[p.permit,JSON.stringify(input.provider_ids)]);
    return {ok:true};
  });
}
