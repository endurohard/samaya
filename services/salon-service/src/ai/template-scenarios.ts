import { z } from 'zod';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { config } from '../config';
import { pool } from '../db';
import { HttpError } from '../middleware';

const stepSchema = z.object({
  type: z.enum(['text','question','photo','price','handoff']),
  text: z.string().trim().min(1).max(1000).optional(),
  asset: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/).optional(),
  zone_key: z.string().regex(/^[a-z0-9_]{1,64}$/).optional(),
  expected: z.enum(['none','city','zone','weight']).optional(),
  after: z.enum(['auto','reply','city','stop']),
}).strict().superRefine((s,ctx) => {
  if ((s.type==='text'||s.type==='question') && !s.text) ctx.addIssue({code:'custom',message:'Текст шага обязателен'});
  if (s.type==='photo' && !s.asset) ctx.addIssue({code:'custom',message:'Нужен ключ фотографии'});
  if (s.type==='price' && !s.zone_key) ctx.addIssue({code:'custom',message:'Нужна зона прайса'});
  if (s.type==='price' && s.text && !s.text.includes('{price}')) ctx.addIssue({code:'custom',message:'Для цены нужен {price}'});
  if (s.type==='handoff' && s.after!=='stop') ctx.addIssue({code:'custom',message:'Передача человеку завершает сценарий'});
});
export const variantSchema = z.object({
  city:z.enum(['common','unknown','moscow','kaspiysk']),matcher:z.string().trim().min(1).max(4000),
  enabled:z.boolean(),autosend:z.boolean(),test_exempt:z.boolean().default(false),
  steps:z.array(stepSchema).min(1).max(40),
}).strict();
const saveSchema = z.object({
  expected_version:z.number().int().min(0).max(2147483646),variants:z.array(variantSchema).max(4),
}).strict().superRefine((s,ctx) => {
  if (new Set(s.variants.map(v=>v.city)).size!==s.variants.length) ctx.addIssue({code:'custom',message:'Город повторяется'});
});
export type Variant = z.infer<typeof variantSchema>;
export interface Snapshot {template_id:string;version:number;variants:Variant[]}
export async function assetBytes(asset:string):Promise<Buffer> {
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(asset)) throw new HttpError(400,'Недопустимый ключ фото');
  for (const ext of ['jpg','jpeg','png','webp']) {
    try {return await fsp.readFile(path.join(config.MEDIA_DIR,'ai-templates',`${asset}.${ext}`));} catch(e) {if ((e as any).code!=='ENOENT') throw e;}
  }
  throw new HttpError(400,'Фото недоступно');
}
export async function uploadScenarioAsset(company:string,id:string,body:unknown,contentType:string) {
  await readSettings(company,id);
  if (!Buffer.isBuffer(body)||!body.length) throw new HttpError(400,'Файл не получен');
  if (body.length>25*1024*1024) throw new HttpError(413,'Фото слишком большое');
  const ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'} as Record<string,string>)[contentType.split(';')[0].trim().toLowerCase()];
  if (!ext) throw new HttpError(415,'Поддерживаются JPG, PNG, WEBP');
  const asset=`tpl-${id.slice(0,8)}-${randomBytes(12).toString('hex')}`;
  const dir=path.join(config.MEDIA_DIR,'ai-templates');
  await fsp.mkdir(dir,{recursive:true});
  const dest=path.join(dir,`${asset}.${ext}`);
  try {
    await fsp.writeFile(dest,body,{flag:'wx'});
    await pool.query('INSERT INTO ai.scenario_assets(asset,company_id,template_id,sha256) VALUES ($1,$2,$3,$4)',[asset,company,id,createHash('sha256').update(body).digest('hex')]);
  } catch(e) {await fsp.unlink(dest).catch(()=>{});throw e;}
  return {asset};
}
export async function readSettings(company:string,id:string):Promise<Snapshot> {
  const {rows}=await pool.query(`SELECT t.id AS template_id,COALESCE(s.version,0) AS version,COALESCE(s.variants,'[]'::jsonb) AS variants
    FROM ai.reply_templates t LEFT JOIN ai.template_scenarios s ON s.company_id=t.company_id AND s.template_id=t.id
    WHERE t.company_id=$1 AND t.id=$2`,[company,id]);
  if (!rows[0]) throw new HttpError(404,'Шаблон не найден');
  return rows[0];
}
export async function saveSettings(company:string,id:string,body:unknown,approveExemption=false):Promise<Snapshot> {
  const input=saveSchema.parse(body);
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    const {rows:templates}=await db.query('SELECT id,body FROM ai.reply_templates WHERE company_id=$1 AND id=$2 FOR UPDATE',[company,id]);
    if (!templates[0]) throw new HttpError(404,'Шаблон не найден');
    for (const variant of input.variants) for (const step of variant.steps) {
      if (step.type!=='photo') continue;
      const owned=await db.query('SELECT asset FROM ai.scenario_assets WHERE company_id=$1 AND template_id=$2 AND asset=$3',[company,id,step.asset]);
      // Разметка legacy редактируема: вставка чужого ключа не доказывает ownership.
      if (!owned.rows[0]) throw new HttpError(400,'Фото не принадлежит шаблону — загрузите его в редактор сценария');
      await assetBytes(step.asset!);
    }
    const {rows}=await db.query('SELECT version,variants FROM ai.template_scenarios WHERE company_id=$1 AND template_id=$2',[company,id]);
    if ((rows[0]?.version??0)!==input.expected_version) throw new HttpError(409,'Сценарий уже изменён','SCENARIO_CHANGED');
    const variants=input.variants.map(v=>{
      const previous:Variant|undefined=rows[0]?.variants.find((p:Variant)=>p.city===v.city);
      // Редактирование одобренного ответа всегда снимает исключение только с него.
      const signature=(x:Variant)=>({...x,test_exempt:false});
      const test_exempt=!!previous && isDeepStrictEqual(signature(previous),signature(v)) && v.test_exempt;
      if(test_exempt&&!previous?.test_exempt&&!approveExemption) throw new HttpError(403,'Исключение обкатки подтверждает только владелец');
      return {...v,test_exempt};
    });
    const saved=await db.query(`INSERT INTO ai.template_scenarios(company_id,template_id,version,variants) VALUES ($1,$2,$3,$4::jsonb)
      ON CONFLICT(company_id,template_id) DO UPDATE SET version=EXCLUDED.version,variants=EXCLUDED.variants,updated_at=clock_timestamp()
      RETURNING template_id,version,variants`,[company,id,input.expected_version+1,JSON.stringify(variants)]);
    await db.query('COMMIT');
    return saved.rows[0];
  } catch(e) {await db.query('ROLLBACK');throw e;} finally {db.release();}
}
