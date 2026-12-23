import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../db';
import { dialogReport } from '../ai/dialogs';
import { HttpError, requirePermission, requireRole } from '../middleware';

const router = Router();
const owner = requireRole(['owner']);
const conflict = (message: string) => new HttpError(409, message);
const zone = z.string().regex(/^[a-z0-9_]{1,80}$/);
const welcome = z.object({ enabled:z.boolean(), body:z.string().max(8000) }).strict();
const retire = z.object({ zone_key:zone, replacement_key:zone.nullable(), confirm:z.literal(true),
  aliases:z.array(z.string().trim().min(3).max(100).regex(/^[\p{L}\p{N}][\p{L}\p{N} .()—-]+$/u)).max(25) }).strict();

async function transaction<T>(fn:(c:PoolClient)=>Promise<T>) {
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout='3s'");
    const result=await fn(c);
    await c.query('COMMIT');
    return result;
  } catch(e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); }
}
const norm=(s:string)=>s.toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim();
function matches(text:string,aliases:string[]) {
  const haystack=norm(text);
  return aliases.some(a=>haystack.includes(norm(a)));
}
const eligible=(t:any)=>!!(t?.enabled && t.autosend && t.body.trim() && t.body.length<=1000 && !/---|\{цена:|\(текст не заполнен/i.test(t.body));
const survey=new Set((process.env.AI_LL_PRICE_TOPICS||'price_belly,price_arms,arms_interest,price_all_zones').split(',').map(s=>s.trim()));
const parts=new Set(['legs_intro','legs_method','price_quote_texts']);
router.get('/dialogs', requirePermission('ai.view'), async (req, res, next) => {
  try {
    res.json(await dialogReport(req.auth!.company_id, req.query));
  } catch (e) { next(e); }
});

router.get('/',requirePermission('ai.view','ai.manage'),async(req,res,next)=>{
 try {
  const id=req.auth!.company_id;
  const data=await transaction(async c=>{
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const query=async (q:string)=>(await c.query(q,[id])).rows;
    const [policy]=await query(`SELECT test_mode,cardinality(test_users) AS test_count FROM ai.channel_settings WHERE company_id=$1 AND channel='instagram'`);
    const [setting]=await query('SELECT enabled,approved_body FROM ai.welcome_settings WHERE company_id=$1');
    const ts=await query(`SELECT t.topic,t.title,t.enabled,t.autosend,t.body,t.matcher,t.shortcut,s.variants
      FROM ai.reply_templates t LEFT JOIN ai.template_scenarios s ON s.company_id=t.company_id AND s.template_id=t.id WHERE t.company_id=$1 ORDER BY t.title`);
    const greeting=ts.find(t=>t.topic==='greeting');
    const approved=!!(setting?.enabled && eligible(greeting) && setting.approved_body===greeting.body);
    const welcome={enabled:!!setting?.enabled,first_only:true,approved,available:eligible(greeting),body:greeting?.body??''};
    const zones=await query(`SELECT z.zone_key,z.title,z.enabled,r.zone_key IS NOT NULL AS retired,r.aliases,r.replacement_key,
       (SELECT count(*)::int FROM ai.retired_drafts d WHERE d.company_id=z.company_id AND d.zone_key=z.zone_key) AS archived_count
       FROM ai.price_zones z LEFT JOIN ai.retired_services r USING(company_id,zone_key) WHERE z.company_id=$1 ORDER BY z.title`);
    const drafts=await query('SELECT ai_draft FROM instagram.threads WHERE company_id=$1 AND ai_draft IS NOT NULL');
    const services=zones.map(z=>{
      const aliases:string[]=z.aliases??[z.title];
      const links=ts.flatMap(t=>Object.entries({matcher:t.matcher,body:t.body,scenario:JSON.stringify(t.variants),title:t.title})
        .filter(([,v])=>v && (matches(v,aliases)||v.includes(`{цена:${z.zone_key}:`)))
        .map(([field])=>({topic:t.topic,title:t.title,field})));
      return {...z,aliases:z.aliases??[],links,draft_count:drafts.filter(d=>matches(d.ai_draft,aliases)).length};
    });
    const templates=ts.map(({topic,title,enabled,autosend,shortcut,variants})=>{
      const kind=parts.has(topic)?'part':topic==='holka_shoulders'?'manual':survey.has(topic)||topic==='liposakciya_ruk'?'survey':'direct';
      const audience=!enabled?'Выключен':variants?.length?'По вариантам сценария':kind==='part'?'В составе сценария':kind==='manual'?'По коду менеджера':
        topic==='greeting'&&approved?'Всем при новом обращении':survey.has(topic)?'По правилам общего опросника':!autosend?'Без автоотправки':
        policy?.test_mode===true?'Только список обкатки':policy?.test_mode===false?'Все при соблюдении условий':'Нет данных о режиме';
      return {topic,title,enabled,autosend,shortcut,kind,audience};
    });
    return {can_manage:req.auth!.role==='owner',test_mode:policy?.test_mode??null,test_count:policy?.test_count??0,welcome,services,templates};
  });
  res.json(data);
 }catch(e){next(e);}
});
router.put('/welcome',owner,async(req,res,next)=>{
 try {
  const {company_id:id,sub}=req.auth!;
  const input=welcome.parse(req.body);
  await transaction(async c=>{
   const {rows:[t]}=await c.query(`SELECT enabled,autosend,body FROM ai.reply_templates WHERE company_id=$1 AND topic='greeting' FOR UPDATE`,[id]);
   if(input.enabled && (!eligible(t)||input.body!==t.body)) throw conflict('Проверьте актуальный текст и разрешение автоотправки приветствия');
   await c.query(`INSERT INTO ai.welcome_settings(company_id,enabled,approved_body,updated_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(company_id) DO UPDATE SET enabled=excluded.enabled,approved_body=excluded.approved_body,updated_by=excluded.updated_by,updated_at=now()`,[id,input.enabled,input.enabled?t.body:'',sub]);
  });res.json({ok:true});
 }catch(e){next(e);}
});
router.post('/retire',owner,async(req,res,next)=>{
 try {
  const {company_id:id,sub}=req.auth!;
  const {zone_key:key,replacement_key:replacement,aliases}=retire.parse(req.body);
  await transaction(async c=>{
   const {rows}=await c.query('SELECT zone_key,title,enabled FROM ai.price_zones WHERE company_id=$1 ORDER BY zone_key FOR UPDATE',[id]);
   const current=rows.find(z=>z.zone_key===key);
   if(!current) throw new HttpError(404,'Услуга не найдена');
   if(replacement && (key===replacement||!rows.some(z=>z.zone_key===replacement && z.enabled))) throw conflict('Выберите другую действующую услугу');
   if((await c.query('SELECT 1 FROM ai.retired_services WHERE company_id=$1 AND (zone_key=$2 OR replacement_key=$2)',[id,key])).rowCount) throw conflict('Услуга уже снята или используется как замена');
   const names=[...new Set([current.title,...aliases].map(norm))];
   if(names.some(n=>!n || rows.some(z=>z.zone_key!==key && norm(z.title)===n))) throw conflict('Название совпадает с другой услугой');
   await c.query('UPDATE ai.price_zones SET enabled=false,updated_at=now() WHERE company_id=$1 AND zone_key=$2',[id,key]);
   await c.query('INSERT INTO ai.retired_services(company_id,zone_key,title,aliases,replacement_key,retired_by) VALUES($1,$2,$3,$4,$5,$6)',[id,key,current.title,names,replacement,sub]);
   const drafts=await c.query('SELECT thread_id,ai_draft FROM instagram.threads WHERE company_id=$1 AND ai_draft IS NOT NULL FOR UPDATE',[id]);
   const ids=drafts.rows.filter(d=>matches(d.ai_draft,names)).map(d=>d.thread_id);
   if(ids.length){
    await c.query(`INSERT INTO ai.retired_drafts(company_id,zone_key,thread_id,draft,draft_at,safe) SELECT company_id,$2,thread_id,ai_draft,ai_draft_at,ai_safe FROM instagram.threads WHERE company_id=$1 AND thread_id=ANY($3::text[])`,[id,key,ids]);
    await c.query(`UPDATE instagram.threads SET ai_draft=NULL,ai_draft_at=NULL,ai_safe=NULL WHERE company_id=$1 AND thread_id=ANY($2::text[])`,[id,ids]);
   }
  });res.json({ok:true});
 }catch(e){next(e);}
});
export default router;
