import { scenarioMoney, scenarioSafetyText, type ScenarioPrice } from './scenario-price-proof';
import { unsafeReply, unsafeReason } from './reply-safety';
import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db';
import { classify, type Decision } from './classifier';
import { parseCity, parseWeight, parsePriceZones, isSurveyAnswer, zonePrice, type ZoneKey } from './price';
import { loadZoneCatalog } from './price-dialog';
import { assetBytes, variantSchema, type Variant } from './template-scenarios';
import { loadScenario, advanceScenario } from './dialog-scenario';
import { humanTakeoverReason } from './human-takeover';
import { welcome, welcomeSchema } from './welcome';
import { contextualContourCity } from './contour-city';
import type { ReplyPart } from './parts';

const SLOT=/^\s*(?:(?:а\s+)?(?:в\s+)?(?:москв[ае]?|каспийск[е]?)|(?:вес\s*)?\d{2,3}(?:[.,]\d)?\s*(?:кг)?|да|нет|верно|\+)\s*[!.?]*\s*$/iu;
export function scenarioSlotAnswer(expected:string,text:string):boolean {
  if(expected==='city') return SLOT.test(text)&&parseCity(text)!==null;
  if(expected==='weight') return SLOT.test(text)&&parseWeight(text)!==null;
  if(expected==='zone') return text.length<=100&&isSurveyAnswer(text)&&parsePriceZones(text).length===1&&!parseCity(text)&&parseWeight(text)===null;
  return /^\s*(?:да|нет|верно|\+)\s*[!.]*\s*$/iu.test(text);
}
interface Config {template_id:string;version:number;topic:string;variants:Variant[]}
export interface ScenarioResult {decision:Decision;parts:ReplyPart[];delivery?:{permit:string};legacy?:boolean}
const blocked=(decision:Decision,reason:string):ScenarioResult=>({decision:{...decision,action:decision.action==='skipped'?'skipped':'draft',reply:null,reason},parts:[]});

/** Изолированный runtime: до callback сохраняется только предложение, не cursor. */
export async function configuredReply(args:{company:string;channel:string;thread?:string|null;text:string;name?:string|null;only?:boolean;welcomeIds?:unknown}):Promise<ScenarioResult|null> {
  const {company,channel,thread,text,name,only}=args;
  const {rows}=await pool.query(`SELECT s.template_id,s.version,s.variants,t.topic FROM ai.template_scenarios s
    JOIN ai.reply_templates t ON t.id=s.template_id AND t.company_id=s.company_id WHERE s.company_id=$1`,[company]);
  const configs:Config[]=rows.filter(r=>Array.isArray(r.variants)&&r.variants.length).map(r=>({...r,variants:r.variants.map((v:unknown)=>variantSchema.parse(v))}));
  if (!configs.length) return only ? {decision:{ok:true,topic:null,template:null,confidence:0,action:'skipped',reply:null,reason:'нет разрешённого сценария'},parts:[]} : null;
  const matchers=Object.fromEntries(configs.map(c=>[c.topic,c.variants.map(v=>`[${v.city}] ${v.matcher}`).join('\n')]));
  const actual=thread&&channel==='instagram' ? await pool.query('SELECT thread_id FROM instagram.threads WHERE company_id=$1 AND thread_id=$2',[company,thread]) : null;
  // Ожидаемые версии фиксируются до Jev и больше не обновляются его поздним результатом.
  const ownerSnapshot=actual?.rows[0]&&thread ? await loadScenario(company,channel,thread) : null;
  const savedFlow=thread ? (await pool.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1 AND channel=$2 AND thread_id=$3',[company,channel,thread])).rows[0] : null;
  const flowVersion=String(savedFlow?.version??'0');
  const flow = thread ? (await pool.query(`SELECT f.*,d.provider_ids FROM ai.scenario_flows f
    JOIN ai.scenario_deliveries d ON d.permit=f.delivered_permit AND d.delivered_at IS NOT NULL
    JOIN ai.dialog_scenario o ON o.company_id=f.company_id AND o.channel=f.channel AND o.thread_id=f.thread_id AND o.version=f.owner_version
    JOIN ai.template_scenarios s ON s.company_id=f.company_id AND s.template_id=f.template_id AND s.version=f.settings_version
    WHERE f.company_id=$1 AND f.channel=$2 AND f.thread_id=$3 AND f.expires_at>clock_timestamp() AND NOT o.historical AND o.expires_at>clock_timestamp()
      AND d.decision_log_id=(SELECT l.id FROM ai.reply_log l WHERE l.company_id=f.company_id AND l.channel=f.channel AND l.thread_id=f.thread_id ORDER BY l.id DESC LIMIT 1)
      AND d.provider_ids->>-1=(SELECT m.ig_id FROM instagram.messages m WHERE m.company_id=f.company_id AND m.thread_id=f.thread_id AND m.from_me ORDER BY m.sent_at DESC,m.created_at DESC,m.ig_id DESC LIMIT 1)`,[company,channel,thread])).rows[0] : null;
  const slotLike=SLOT.test(text)||(isSurveyAnswer(text)&&parsePriceZones(text).length>0);
  const continuation = !!flow && !!flow.state.question && flow.state.after!=='stop'
    && scenarioSlotAnswer(flow.state.after==='city'?'city':flow.state.expected,text);
  const flowConfig=configs.find(c=>c.template_id===flow?.template_id);
  const context=continuation&&flowConfig ? {topic:flowConfig.topic,previousQuestion:flow.state.question,expectedField:flow.state.expected} : undefined;
  const legacyContext=!context && thread ? await contextualContourCity(company,channel,thread,text) : null;
  const d=await classify(company,text,name,context??(legacyContext&&legacyContext!=='undelivered'?legacyContext:undefined),matchers);
  const config=configs.find(c=>c.template_id===d.template?.id);
  // Повторная классификация могла повысить confidence и заменить manual_review ответом.
  if (!config) return only ? blocked({...d,action:'skipped'},'выбрана тема без сценария') : {decision:d,parts:[],legacy:true};
  if (!thread||channel!=='instagram') return blocked(d,'канал не подтверждает доставку сценария');
  if (!actual?.rows[0]||!ownerSnapshot) return blocked(d,'диалог не найден');
  if (!d.ok||d.action!=='sent'||!d.template?.enabled||!d.template?.autosend) return blocked(d,d.reason??'отправка запрещена');
  const pending=await pool.query(`SELECT permit FROM ai.scenario_deliveries WHERE company_id=$1 AND channel=$2 AND thread_id=$3
    AND delivered_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() LIMIT 1`,[company,channel,thread]);
  if (pending.rows[0] && slotLike) return blocked(d,'доставка текущего вопроса не подтверждена');
  const continuing=continuation && config.template_id===flow?.template_id;
  if (slotLike && !continuing) return blocked(d,'нет доставленного вопроса сценария');
  const city=parseCity(text)??(continuing?flow.state.resolved_city:null)??'unknown';
  const variant=config.variants.length===1 && config.variants[0].city==='common' ? config.variants[0] : config.variants.find(v=>v.city===city);
  if (!variant) return blocked(d,'городской вариант не настроен');
  if (!variant.enabled) return {decision:{...d,action:'skipped',reply:null,reason:'городской вариант выключен'},parts:[]};
  if (!variant.autosend || (only&&!variant.test_exempt)) return blocked(d,'автоотправка варианта не разрешена');
  const why=await humanTakeoverReason(company,thread).catch(()=> 'участие администратора не проверено');
  if (why) return blocked(d,why);
  const parts:ReplyPart[]=[];
  let cursor=continuing && flow.state.city===variant.city ? flow.state.cursor : 0;
  let expected='none';
  let after='stop';
  let question:string|null=null;
  const weight=parseWeight(text)??(continuing?flow.state.weight:null)??null;
  const zone=continuing && flow.state.expected==='zone' ? parsePriceZones(text)[0] : continuing ? flow.state.zone??null : null;
  const prices:ScenarioPrice[]=[];
  const catalog=variant.steps.some(s=>s.type==='price')?await loadZoneCatalog(company):new Map();
  if (city==='unknown' && variant.steps.some(s=>s.type==='price')) {
    const cityQuestion=variant.steps.find(s=>s.type==='question'&&s.expected==='city'&&(s.after==='city'||s.after==='reply'));
    if(!cityQuestion) return blocked(d,'нет утверждённого вопроса города');
    parts.push({type:'text',text:cityQuestion.text!});expected='city';after='city';question=cityQuestion.text!;
  } else for (;cursor<variant.steps.length;cursor++) {
    const step=variant.steps[cursor];
    if (step.type==='photo') parts.push({type:'image',asset:step.asset!});
    else if (step.type==='text'||step.type==='question') parts.push({type:'text',text:step.text!});
    else if (step.type==='price') {
      if(zone && zone!==step.zone_key) return blocked(d,'выбранная зона не совпадает с утверждённым шагом цены');
      const amount=zonePrice(step.zone_key as ZoneKey,city,weight,catalog);
      if(amount==null||!Number.isFinite(amount)||amount<=0) return blocked(d,'актуальная городская цена недоступна');
      const source=step.text??'{price}';
      const rendered=source.replaceAll('{price}',scenarioMoney(amount));
      if(rendered.length>1000) return blocked(d,'текст цены превышает лимит канала');
      prices.push({part:parts.length,source,zone_key:step.zone_key!,city,weight,amount});
      parts.push({type:'text',text:rendered});
    }
    else if (step.type==='handoff') return {decision:{...d,action:'draft',reply:step.text??null,reason:'сценарий передан администратору'},parts:[]};
    after=step.after;expected=step.expected??'none';question=step.type==='question'?step.text!:null;
    if (after!=='auto') {cursor++;break;}
  }
  if (!parts.length) return blocked(d,'сценарий изменён');

  // В разрешённом сценарии меняем части ДО выпуска permit. Иначе точная
  // проверка payload и ACK не подтвердит доставленный вопрос.
  const request=welcomeSchema.safeParse({company_id:company,thread_id:thread,ids:args.welcomeIds});
  const body=request.success ? await welcome(company,request.data).catch(()=>null) : null;
  let greeting;
  if (body && request.success) {
    const first=parts[0];
    const join=(value:string)=>{
      const rest=value.startsWith(body) ? value.slice(body.length).trimStart()
        : value.replace(/^\s*(?:здравствуйте|здравствуй|добрый (?:день|вечер)|доброе утро|привет)(?=[\s!.,)]|$)[\s!.,)🌷🌹💖🤍❤️]*/iu,'');
      return rest ? `${body}\n\n${rest}` : body;
    };
    const joined=first.type==='text'?join(first.text):body;
    if (first.type==='text' && joined.length<=1000) {
      parts[0]={type:'text',text:joined};
      if(prices[0]?.part===0) prices[0].source=join(prices[0].source);
      greeting={ids:request.data.ids,body};
    } else if (parts.length<40) {
      parts.unshift({type:'text',text:body});
      for(const price of prices) price.part++;
      greeting={ids:request.data.ids,body};
    }
  }
  const renderedText = parts.flatMap(p => p.type === 'text' ? [p.text] : []).join('\n\n');
  const safetyText=scenarioSafetyText(parts,prices,city);
  if (safetyText===null || await unsafeReply(company, safetyText, d.topic)) return blocked(d, unsafeReason);
  const permit=randomBytes(32).toString('hex');
  const payloads=await Promise.all(parts.map(async p=>p.type==='text'?p:{type:'photo',asset:p.asset,sha256:createHash('sha256').update(await assetBytes(p.asset)).digest('hex')}));
  const db=await pool.connect();
  try {
    await db.query('BEGIN');
    // Тот же порядок, что у authorize/ACK: owner → flow. Owner блокирует и absent flow.
    const currentOwner=(await db.query('SELECT version::text FROM ai.dialog_scenario WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR UPDATE',[company,channel,thread])).rows[0];
    const currentFlow=(await db.query('SELECT version::text FROM ai.scenario_flows WHERE company_id=$1 AND channel=$2 AND thread_id=$3 FOR SHARE',[company,channel,thread])).rows[0];
    if(currentOwner?.version!==ownerSnapshot.version||String(currentFlow?.version??'0')!==flowVersion) {
      await db.query('ROLLBACK');return blocked(d,'сценарий изменён');
    }
    const owner=await advanceScenario(ownerSnapshot,d.topic==='contour_lift'?'contour':'other',!continuing,db);
    await db.query(`INSERT INTO ai.scenario_deliveries(permit,company_id,channel,thread_id,recipient_id,template_id,settings_version,city,parts,payloads,owner_version,flow_version,next_state,confidence)
    VALUES($1,$2,$3,$4,$4,$5,$6,$7,$8::jsonb,$13::jsonb,$9,$10,$11::jsonb,$12)`,[permit,company,channel,thread,config.template_id,config.version,variant.city,JSON.stringify(parts),owner.version,flowVersion,JSON.stringify({city:variant.city,resolved_city:city==='unknown'?null:city,cursor,after,expected,question,weight,zone,prices,greeting}),d.confidence,JSON.stringify(payloads)]);
    await db.query('COMMIT');
  } catch(e) {await db.query('ROLLBACK');throw e;} finally {db.release();}
  return {decision:{...d,reply:renderedText||null},parts,delivery:{permit}};
}
