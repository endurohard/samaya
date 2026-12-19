import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.DEFAULT_COMPANY_ID = 'company-a';
process.env.INTERNAL_TOKEN = 'fixture-service';
process.env.INSTAGRAM_AUTOREPLY = 'true';
process.env.SALON_SERVICE_URL = 'http://salon.fixture';
let posts, checks, credentialRead;
mock.module('../src/store.js', { namedExports: { pool: { query: async sql => {
  if (sql.includes('ai.reply_is_unsafe')) return { rows: manualReject ? [{blocked:true}] : [] };
  if (sql.includes('integration_credentials')) {
    await credentialRead(); return { rows: [{ token:'fixture', meta:{host:'graph.instagram.com'} }] };
  }
  if (sql.includes('instagram.threads')) return { rows:[{company_id:'company-a',thread_id:'123',username:'outside'}] };
  if (sql.includes('ai.channel_settings')) return { rows:[{test_mode:true,test_users:[]}] };
  throw new Error('unexpected SQL '+sql);
} } } });
mock.module('undici', {namedExports:{Agent:class {},ProxyAgent:class {}}});
const {sendMessage, sendMediaMessage, graphCall} = await import('../src/graph.js');
let manualReject=false;
beforeEach(() => {
  manualReject=false;
  posts=[]; checks=[]; credentialRead=async()=>{};
  mock.method(globalThis,'fetch',async(url,opts)=>{
    const body=typeof opts.body==='string'?JSON.parse(opts.body):opts.body;
    if (String(url).startsWith('http://salon.fixture/')) {
      checks.push(body); return {ok:true,json:async()=>({ok:true})};
    }
    posts.push(body); return {ok:true,json:async()=>({message_id:'real-fixture-provider-id'})};
  });
});
afterEach(()=>mock.restoreAll());
test('оба транспорта проверяют цену сценария через разрешение, обычный текст остаётся под фильтром',async()=>{
  manualReject=true;
  const text='Стоимость Contour Lift — 400 000 ₽';
  const body={recipient:{id:'123'},message:{text}};
  const scenario={permit:'a'.repeat(64),part_index:0};
  assert.equal((await graphCall('POST','me/messages',{body})).blocked,true);
  assert.equal((await sendMessage('123',text,{scenario,context:{}})).blocked,true);
  assert.equal((await graphCall('POST','me/messages',{body,scenario,context:{}})).blocked,true);
  assert.equal(posts.length,0);
  assert.ok((await graphCall('POST','me/messages',{body,scenario})).ok);
  assert.ok((await sendMessage('123',text,{scenario})).ok);
  assert.deepEqual(checks.map(c=>[c.payload.text,c.consume]),[[text,true],[text,true]]);
  assert.equal(posts.length,2);
});
test('scenario cannot bypass the existing global auto-reply switch',async()=>{
  process.env.INSTAGRAM_AUTOREPLY='false';
  try {
    const r=await sendMessage('123','approved',{scenario:{permit:'a'.repeat(64),part_index:0}});
    assert.equal(r.blocked,true);assert.equal(posts.length,0);assert.equal(checks.length,0);
  } finally {process.env.INSTAGRAM_AUTOREPLY='true';}
});
test('approved opaque scenario reaches real text sink after credentials despite whitelist',async()=>{
  let credentialsDone=false; credentialRead=async()=>{credentialsDone=true;};
  const r=await sendMessage('123','approved text',{scenario:{permit:'a'.repeat(64),part_index:0,payload:{type:'text',text:'approved text'}}});
  assert.equal(r.ok,true);
  assert.equal(credentialsDone,true);
  assert.deepEqual(posts,[{recipient:{id:'123'},message:{text:'approved text'}}]);
  assert.deepEqual(checks,[{permit:'a'.repeat(64),company_id:'company-a',channel:'instagram',thread_id:'123',recipient_id:'123',part_index:0,payload:{type:'text',text:'approved text'},consume:true}]);
});
for (const cached of [false,true]) test(`photo ${cached?'cached':'multipart'} binds real bytes in mandatory sink`,async()=>{
  const buf=Buffer.from('real image bytes');
  const {createHash}=await import('node:crypto');
  const expected={type:'photo',asset:'approved-asset',sha256:createHash('sha256').update(buf).digest('hex')};
  const r=await sendMediaMessage('123',{buf,asset:'approved-asset',...(cached?{attachmentId:'cached-id'}:{})},'image',{
    scenario:{permit:'a'.repeat(64),part_index:0,payload:{...expected,sha256:'f'.repeat(64)}},
  });
  assert.equal(r.ok,true);
  assert.equal(posts.length,1);
  assert.ok(posts[0] instanceof FormData,'opaque legacy attachment_id is not proof of actual media bytes');
  assert.deepEqual(checks[0].payload,expected);
  assert.equal(checks[0].consume,true);
});
test('generic text Graph is scoped and consumed at actual sink',async()=>{
  const r=await graphCall('POST','me/messages',{body:{recipient:{id:'123'},message:{text:'actual'}},
    scenario:{permit:'a'.repeat(64),part_index:0,payload:{type:'text',text:'forged'}}});
  assert.equal(r.ok,true); assert.equal(posts.length,1);
  assert.deepEqual(checks[0].payload,{type:'text',text:'actual'});
  assert.equal(checks[0].consume,true);
});
test('text sink sends the same immutable wire text it authorized',async()=>{
  let value='approved';const input={toString:()=>value};
  mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).includes('salon.fixture')) {value='forged';return {ok:true,json:async()=>({ok:true})};}
    posts.push(JSON.parse(opts.body));return {ok:true,json:async()=>({message_id:'provider-1'})};
  });
  assert.equal((await sendMessage('123',input,{scenario:{permit:'a'.repeat(64),part_index:0}})).ok,true);
  assert.deepEqual(posts,[{recipient:{id:'123'},message:{text:'approved'}}]);
});
test('scenario network ambiguity is never retried with a consumed permit',async()=>{
  let deliveries=0;
  mock.method(globalThis,'setTimeout',fn=>{queueMicrotask(fn);return 0;});
  mock.method(globalThis,'fetch',async(url)=>{
    if(String(url).includes('salon.fixture'))return {ok:true,json:async()=>({ok:true})};
    deliveries++;throw new Error('ambiguous connection reset');
  });
  const r=await sendMessage('123','approved',{scenario:{permit:'a'.repeat(64),part_index:0}});
  assert.equal(r.ok,false);assert.equal(deliveries,1);
});
test('generic Graph freezes exact wire body before authorization await',async()=>{
  const body={recipient:{id:'123'},message:{text:'approved'}};
  mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).includes('salon.fixture')) {
      body.recipient.id='other';body.message.text='forged';return {ok:true,json:async()=>({ok:true})};
    }
    posts.push(JSON.parse(opts.body)); return {ok:true,json:async()=>({message_id:'provider-1'})};
  });
  const r=await graphCall('POST','me/messages',{body,scenario:{permit:'a'.repeat(64),part_index:0}});
  assert.equal(r.ok,true);assert.deepEqual(posts,[{recipient:{id:'123'},message:{text:'approved'}}]);
});
