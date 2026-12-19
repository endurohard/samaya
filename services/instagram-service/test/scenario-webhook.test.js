// Real webhook queue -> parts -> Graph -> mandatory policy; only storage,
// salon service and provider network are replaced with controlled fixtures.
import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID='company-a';
process.env.INTERNAL_TOKEN='fixture-service';
process.env.SALON_SERVICE_URL='http://salon.fixture';
process.env.INSTAGRAM_AUTOREPLY='true';
process.env.INSTAGRAM_REPLY_DELAY_MS='1';
process.env.INSTAGRAM_REPLY_JITTER_MS='0';
const persisted=[], requests=[], posts=[];
let providerId='provider-1',persistFails=false,cleared=0;
let decision={ok:true,action:'sent',reply:'approved',reply_in_parts:true,reply_parts:[{type:'text',text:'approved'}],scenario_delivery:{permit:'a'.repeat(64)}};
mock.module('../src/store.js',{namedExports:{
  pool:{query:async(sql,params)=>{
    if (sql.includes('ai.reply_is_unsafe')) return { rows: [] };
    if(sql.includes('integration_credentials'))return {rows:[{token:'fixture',meta:{host:'graph.instagram.com'}}]};
    if(sql.includes('ai.channel_settings'))return {rows:[{test_mode:true,test_users:[]}]};
    if(sql.includes('INSERT INTO instagram.messages')){if(persistFails)throw persistFails instanceof Error?persistFails:new Error('fixture persistence unavailable');persisted.push(params);return {rows:[{ig_id:params[0]}],rowCount:1};}
    if(sql.includes('instagram.threads'))return {rows:[{company_id:'company-a',thread_id:'123',username:'outside'}]};
    throw new Error('unexpected SQL '+sql);
  }},
  upsertThread:async()=>null,saveMessages:async()=>({saved:1}),saveDraft:async()=>{throw new Error('no legacy draft outside whitelist');},
  clearDraft:async()=>{cleared++;},findClientByPhone:async()=>null,linkThreadToClient:async()=>{throw new Error('no linking outside whitelist');},
  threadHasName:async()=>true,threadUsername:async()=> 'outside',markBot:async()=>{},
  cachedAttachment:async()=>null,rememberAttachment:async()=>{},forgetAttachment:async()=>{},saveOutgoingMedia:async()=>({rel:'fixture',mime:'image/jpeg',size:1}),
}});
mock.module('undici',{namedExports:{Agent:class {},ProxyAgent:class {}}});
globalThis.fetch=async(url,opts)=>{
  if(String(url).includes('/asset/')) return {ok:true,headers:new Headers({'content-type':'image/jpeg'}),arrayBuffer:async()=>Buffer.from('real image bytes')};
  const body=typeof opts.body==='string'?JSON.parse(opts.body):opts.body;
  if(String(url).includes('graph.instagram.com')){posts.push(body);return {ok:true,json:async()=>({message_id:providerId})};}
  requests.push({url:String(url),body});
  if(String(url).endsWith('/reply'))return {ok:true,json:async()=>decision};
  return {ok:true,json:async()=>({ok:true})};
};
const {handleMessages,replyQueueSize}=await import('../src/webhook.js');
async function settle(){await new Promise(r=>setTimeout(r,60));assert.equal(replyQueueSize(),0);}
const msg=()=>({threadId:'123',fromMe:false,text:'fixture incoming',type:'text',at:new Date()});
test('outside whitelist is scenario-only compute, real provider send, persisted id, then ack',async()=>{
  await handleMessages([msg()]); await settle();
  assert.equal(requests[0]?.body.scenario_only,true);
  assert.deepEqual(posts,[{recipient:{id:'123'},message:{text:'approved'}}]);
  assert.equal(persisted.length,1); assert.equal(persisted[0][0],'provider-1');
  const ack=requests.find(r=>r.url.endsWith('/scenario-delivered'));
  assert.deepEqual(ack?.body,{permit:'a'.repeat(64),thread_id:'123',channel:'instagram',parts:[{type:'text',text:'approved'}],provider_ids:['provider-1']});
});
test('approved photo executes multipart from bound bytes and persists asset identity',async()=>{
  posts.length=0;requests.length=0;persisted.length=0;
  decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[{type:'image',asset:'approved-asset'}],scenario_delivery:{permit:'a'.repeat(64)}};
  await handleMessages([msg()]); await settle();
  assert.equal(posts.length,1); assert.ok(posts[0] instanceof FormData);
  assert.equal(persisted.length,1); assert.equal(persisted[0][7],'approved-asset');
  const checks=requests.filter(r=>r.url.endsWith('/scenario-authorize'));
  assert.ok(checks.some(r=>r.body.consume===true && r.body.payload.type==='photo'));
  assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,1);
});
for (const why of ['missing provider id','persistence failure']) test(`${why} never acknowledges a delivered scenario`,async()=>{
  posts.length=0;requests.length=0;persisted.length=0;
  providerId=why==='missing provider id'?null:'provider-1';persistFails=why==='persistence failure';
  decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[{type:'text',text:'approved'}],scenario_delivery:{permit:'a'.repeat(64)}};
  try {
    await handleMessages([msg()]); await settle();
    assert.equal(posts.length,1);assert.equal(persisted.length,0);
    assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,0);
  } finally {providerId='provider-1';persistFails=false;}
});
test('photo DB persistence failure never ACKs or clears draft after provider acceptance',async()=>{
  posts.length=0;requests.length=0;persisted.length=0;cleared=0;persistFails=true;
  decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[{type:'image',asset:'approved-asset'}],scenario_delivery:{permit:'a'.repeat(64)}};
  try {
    await handleMessages([msg()]); await settle();
    assert.equal(posts.length,1);assert.equal(persisted.length,0);
    assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,0);
    assert.equal(cleared,0);
  } finally {persistFails=false;}
});
for (const part of [{type:'image',asset:'approved-asset'},{type:'text',text:'private approved message'}]) {
  test(`${part.type}: real answerBatch emits safe operator receipt diagnostic after provider accepts and INSERT fails`,async t=>{
    posts.length=0;requests.length=0;persisted.length=0;cleared=0;
    const permit='a'.repeat(64), diagnostics=[];
    // Текст ошибки SQL может содержать параметры: его нельзя выводить как reason.
    persistFails=new Error(`private DB error ${permit} fixture-service fixture private approved message real image bytes`);
    decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[part],scenario_delivery:{permit}};
    mock.method(console,'error',(...args)=>{diagnostics.push(args);});
    try {
      await handleMessages([msg()]); await settle();
      assert.equal(posts.length,1);
      assert.equal(persisted.length,0);
      assert.equal(requests.filter(r=>r.url.endsWith('/scenario-authorize')&&r.body.consume).length,1);
      assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,0);
      assert.equal(cleared,0);
      t.diagnostic(JSON.stringify({accepted:posts.length,persisted:persisted.length,operator_events:diagnostics.length}));
      assert.equal(diagnostics.length,1,'real answerBatch must emit the returned unpersisted provider receipt to its operator log sink');
      assert.equal(diagnostics[0].length,1,'diagnostic is one structured JSON record, not a raw error/receipt dump');
      assert.deepEqual(JSON.parse(diagnostics[0][0]),{
        event:'instagram_scenario_delivery_failed',company_id:'company-a',thread_id:'123',
        provider_ids:['provider-1'],receipts:[{messageId:'provider-1',part_index:0,persisted:false}],
        reason:'message_persistence_failed',
      });
      const output=JSON.stringify(diagnostics);
      for(const secret of [permit,'fixture-service','fixture','private approved message','private DB error','real image bytes']) {
        assert.equal(output.includes(secret),false,`operator output leaked ${secret}`);
      }
    } finally {persistFails=false;mock.restoreAll();}
  });
}
test('partial provider acceptance never ACKs or retries the consumed parts',async()=>{
  posts.length=0;requests.length=0;persisted.length=0;cleared=0;
  const originalFetch=globalThis.fetch, originalTimeout=globalThis.setTimeout;
  mock.method(globalThis,'setTimeout',(fn,ms,...args)=>ms>=1500&&ms<=3500?(queueMicrotask(fn),0):originalTimeout(fn,ms,...args));
  mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).includes('graph.instagram.com')&&posts.length===1){posts.push(opts.body);return {ok:false,status:400,json:async()=>({error:{message:'fixture rejection'}})};}
    return originalFetch(url,opts);
  });
  decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[{type:'image',asset:'approved-asset'},{type:'text',text:'rejected'},{type:'text',text:'must not send'}],scenario_delivery:{permit:'a'.repeat(64)}};
  try {
    await handleMessages([msg()]); await settle();
    assert.equal(posts.length,2);assert.equal(persisted.length,1);
    assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,0);
    assert.equal(cleared,0);
  } finally {mock.restoreAll();}
});
test('ACK timeout after persisted photo never repeats provider send or clears draft',async()=>{
  posts.length=0;requests.length=0;persisted.length=0;cleared=0;
  const originalFetch=globalThis.fetch;
  mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).endsWith('/scenario-delivered')){
      assert.equal(persisted.length,1,'required messages write precedes ACK');
      requests.push({url:String(url),body:JSON.parse(opts.body)});
      throw Object.assign(new Error('fixture ACK timeout'),{name:'TimeoutError'});
    }
    return originalFetch(url,opts);
  });
  decision={ok:true,action:'sent',reply_in_parts:true,reply_parts:[{type:'image',asset:'approved-asset'}],scenario_delivery:{permit:'a'.repeat(64)}};
  try {
    await handleMessages([msg()]); await settle();
    assert.equal(posts.length,1);assert.equal(persisted.length,1);
    const acks=requests.filter(r=>r.url.endsWith('/scenario-delivered'));
    assert.equal(acks.length,1);assert.deepEqual(acks[0].body.provider_ids,['provider-1']);
    assert.equal(cleared,0);
  } finally {mock.restoreAll();}
});
test('scenario-only caller cannot promote legacy decision without proof',async()=>{
  posts.length=0;requests.length=0;persisted.length=0;
  decision={ok:true,action:'sent',reply:'unapproved legacy'};
  await handleMessages([msg()]); await settle();
  assert.equal(requests[0]?.body.scenario_only,true);
  assert.equal(posts.length,0); assert.equal(persisted.length,0);
  assert.equal(requests.filter(r=>r.url.endsWith('/scenario-delivered')).length,0);
});
