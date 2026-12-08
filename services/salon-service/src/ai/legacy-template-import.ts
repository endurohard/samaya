import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../db';
import { HttpError } from '../middleware';
import { parseParts } from './parts';
import { assetBytes, variantSchema, type Variant } from './template-scenarios';

// Миграция 065 явно подтверждает статические classifier-ответы только для этих тем.
const STATIC_TOPICS=new Set(['greeting','hours','address','thanks']);
function isStaticTopic(topic:string):boolean {
  const reserved=[
    process.env.AI_PRICE_TOPIC||'liposakciya_ruk',
    ...(process.env.AI_LL_PRICE_TOPICS||'price_belly,price_arms,arms_interest,price_all_zones').split(','),
    process.env.AI_PRICE_TEXTS_TOPIC||'price_quote_texts',process.env.AI_LEGS_INTRO_TOPIC||'legs_intro',
    process.env.AI_LEGS_METHOD_TOPIC||'legs_method',process.env.AI_HOLKA_TOPIC||'holka_shoulders',
  ].map(s=>s.trim());
  return STATIC_TOPICS.has(topic)&&!reserved.includes(topic);
}
interface Source {
  id:string;company_id:string;topic:string;matcher:string;body:string;enabled:boolean;autosend:boolean;
}
interface Preview {
  template_id:string;expected_version:number;eligible:boolean;reason_code:string;message:string;
  source_revision:string;candidate:Variant|null;warnings:string[];
}
// parseParts терпим к ошибкам редактора и может пропустить фото/маркер; импорт обязан отказать целиком.
function safeMarkup(body:string):boolean {
  if(/[{}<>]|!\[|[\u0000-\u0008\u000b\u000c\u000e-\u001f]|\r(?!\n)/.test(body)) return false;
  let pendingText=false;
  for(const line of body.split(/\r?\n/)) {
    if(/^\s*--/.test(line)) {
      if(pendingText) return false;
      if(/^\s*---\s*текст\s*$/i.test(line)) pendingText=true;
      else if(!/^\s*---\s*фото\s*:\s*[a-z0-9][a-z0-9._-]{0,63}\s*$/.test(line)) return false;
    } else if(line.trim()) pendingText=false;
  }
  return !pendingText;
}
async function preview(db:PoolClient,source:Source,version:number,variants:Variant[]):Promise<Preview> {
  const binding=[source.company_id,source.id,source.topic,source.matcher,source.body,source.enabled,source.autosend];
  const revision=(photos:unknown[]=[])=>createHash('sha256').update(JSON.stringify([...binding,photos])).digest('hex');
  const result:Preview={template_id:source.id,expected_version:version,eligible:false,reason_code:'UNSUPPORTED_TOPIC',message:'Эта тема требует отдельной обработки; создайте сценарий вручную.',source_revision:revision(),candidate:null,warnings:[]};
  if(variants.length) return {...result,reason_code:'SCENARIO_EXISTS',message:'Сценарий уже настроен.'};
  if(!isStaticTopic(source.topic)) return result;
  if(!safeMarkup(source.body)) return {...result,reason_code:'UNSAFE_CONTENT',message:'Ответ содержит подстановки или неподдержанную/повреждённую разметку. Исправьте его вручную.'};
  if(source.body.length>2000) return {...result,reason_code:'CONTENT_LIMIT',message:'Ответ длиннее 2000 символов. Импорт не обрезает текст.'};
  if(!source.matcher.trim()||source.matcher!==source.matcher.trim()||source.matcher.length>4000) return {...result,reason_code:'INVALID_MATCHER',message:'Условие распознавания должно содержать от 1 до 4000 символов без краевых пробелов.'};
  const parts=parseParts(source.body);
  if(!parts.length||parts.length>40||parts.some(p=>p.type==='text'&&p.text.length>1000)) return {...result,reason_code:'CONTENT_LIMIT',message:'Нужны 1–40 частей, не более 1000 символов в каждой. Импорт не обрезает текст.'};
  const proofs:unknown[]=[];let verified=true;
  for(const part of parts) {
    if(part.type!=='image') continue;
    const {rows}=await db.query('SELECT sha256 FROM ai.scenario_assets WHERE company_id=$1 AND template_id=$2 AND asset=$3 FOR SHARE',[source.company_id,source.id,part.asset]);
    const declared=rows[0]?.sha256??null;let observed:string|null=null,size:number|null=null;
    // Имя в редактируемом body не даёт права даже читать чужой asset.
    if(declared!==null) {
      try {const bytes=await assetBytes(part.asset);size=bytes.length;observed=createHash('sha256').update(bytes).digest('hex');}
      catch { /* Недоступный файл не превращается в разрешение на импорт. */ }
    }
    proofs.push([part.asset,declared,observed,size]);
    if(!declared||declared!==observed||!size||size>25*1024*1024) verified=false;
  }
  result.source_revision=revision(proofs);
  if(!verified) return {...result,reason_code:'UNVERIFIED_PHOTO',message:'Фото не подтверждено для этого шаблона или недоступно — загрузите его заново в редактор сценария.'};
  const candidate:Variant={city:'common',matcher:source.matcher,enabled:source.enabled,autosend:source.autosend,test_exempt:false,steps:parts.map((p,i)=>{
    const after=i===parts.length-1?'stop' as const:'auto' as const;
    return p.type==='image'?{type:'photo' as const,asset:p.asset,after}:{type:'text' as const,text:p.text,after};
  })};
  if(!variantSchema.safeParse(candidate).success) return {...result,reason_code:'UNSAFE_CONTENT',message:'Ответ несовместим с форматом сценария.'};
  return {...result,eligible:true,reason_code:'ELIGIBLE',message:'Текущий ответ можно сохранить как один общий вариант.',candidate,warnings:source.enabled&&source.autosend?[]:['Сохранение не включает исходный шаблон и автоотправку; ограничения исходного ответа сохраняются.']};
}
const importSchema=z.object({expected_version:z.number().int().min(0).max(2147483646),source_revision:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export async function importLegacyTemplate(company:string,id:string,body:unknown) {
  const input=importSchema.parse(body);
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    // Тот же порядок блокировок, что у обычного PUT; вложенный checkout запрещён.
    const {rows:parents}=await db.query('SELECT * FROM ai.reply_templates WHERE company_id=$1 AND id=$2 FOR UPDATE',[company,id]);
    if(!parents[0]) throw new HttpError(404,'Шаблон не найден');
    const {rows}=await db.query('SELECT version,variants FROM ai.template_scenarios WHERE company_id=$1 AND template_id=$2 FOR UPDATE',[company,id]);
    const version=rows[0]?.version??0,variants=rows[0]?.variants??[];
    if(version!==input.expected_version||variants.length) throw new HttpError(409,'Сценарий уже изменён','SCENARIO_CHANGED');
    const current=await preview(db,parents[0],version,variants);
    if(current.source_revision!==input.source_revision) throw new HttpError(409,'Текущий ответ изменён — откройте его заново','LEGACY_SOURCE_CHANGED');
    if(!current.eligible||!current.candidate) throw new HttpError(400,current.message,current.reason_code);
    const saved=await db.query(`INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES($1,$2,$3,$4::jsonb)
      ON CONFLICT(company_id,template_id) DO UPDATE SET version=EXCLUDED.version,variants=EXCLUDED.variants,updated_at=clock_timestamp()
      RETURNING template_id,version,variants`,[company,id,version+1,JSON.stringify([current.candidate])]);
    await db.query('COMMIT');return saved.rows[0];
  } catch(e) {await db.query('ROLLBACK');throw e;} finally {db.release();}
}
export async function previewLegacyImport(company:string,id:string):Promise<Preview> {
  const db=await pool.connect();
  try {
    const {rows}=await db.query(`SELECT t.*,COALESCE(s.version,0) AS version,COALESCE(s.variants,'[]'::jsonb) AS variants
      FROM ai.reply_templates t LEFT JOIN ai.template_scenarios s ON s.company_id=t.company_id AND s.template_id=t.id
      WHERE t.company_id=$1 AND t.id=$2`,[company,id]);
    if(!rows[0]) throw new HttpError(404,'Шаблон не найден');
    return await preview(db,rows[0],rows[0].version,rows[0].variants);
  } finally {db.release();}
}
