import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../backend/worker.js';
import {MemoryStore} from '../memory.js';
import {makeSession} from '../engine.js';
import {CloudClient,deriveMemoryKey} from '../cloud-client.js';
import {emptyLearning,canonicalLearning,mergeLearning,recordLearningAttempt,cloudHandle,stableJSON} from '../cloud-state.js';
import {cloudCards} from '../cloud-ui.js';

const bank=JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
const schema=readFileSync(new URL('../backend/schema.sql',import.meta.url),'utf8');
class D1 {
  constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec(schema);}
  prepare(sql) {
    const db=this.sqlite,make=args=>({
      bind:(...values)=>make(values),
      first:async()=>db.prepare(sql).get(...args)||null,
      all:async()=>({results:db.prepare(sql).all(...args),success:true}),
      run:async()=>{const result=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(result.changes)}};}
    });return make([]);
  }
  async batch(statements) {
    this.sqlite.exec('BEGIN');
    try{const results=[];for(const statement of statements)results.push(await statement.run());this.sqlite.exec('COMMIT');return results;}
    catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  }
}
class Storage {
  constructor(){this.map=new Map();}get length(){return this.map.size;}key(i){return [...this.map.keys()][i]??null;}
  getItem(k){return this.map.get(k)??null;}setItem(k,v){this.map.set(k,String(v));}
}
const PASSWORD='test-pass-1234',KEY='a'.repeat(64);
const sha256=async text=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(b=>b.toString(16).padStart(2,'0')).join('');
function service() {
  const DB=new D1(),fetch=(url,init={})=>worker.fetch(new Request(url,init),{DB});
  const call=async(path,{method='GET',data,headers={},key=KEY}={})=>{
    const body=data&&method==='POST'&&!('key'in data)?{...data,key}:data;
    const res=await fetch('https://cloud.test'+path,{method,headers:{...headers,...(key?{'X-Memory-Key':key}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:res.status,data:res.status===204?null:await res.json(),headers:res.headers};
  };
  const setKey=async(id,key)=>DB.sqlite.prepare('UPDATE memories SET key_hash=? WHERE id=?').run(await sha256(key),id);
  return {DB,fetch,call,setKey};
}
function device(svc) {
  const store=new MemoryStore(new Storage(),{questions:bank.questions});store.initialize();
  const statuses=[];const client=new CloudClient(store,{url:'https://cloud.test',fetchFn:svc.fetch,onStatus:(...s)=>statuses.push(s)});
  return {store,client,statuses};
}
function attempt(store,localId,q,answer,sessionId=crypto.randomUUID()) {
  const p=store.profile(localId);let data={...p.data,session:makeSession([q],'practice',1)};
  data.session.id=sessionId;data.session.answers[q.id]=answer;
  data=recordLearningAttempt(data,data.session,q,answer);
  return store.save(localId,data,p.revision);
}
test('database enforces canonical unique handles, including case and fullwidth forms',async()=>{
  const svc=service();
  const a=await svc.call('/memories',{method:'POST',data:{handle:'Alice_1',data:emptyLearning()}});
  assert.equal(a.status,201);assert.equal(a.data.memory.handle,'Alice_1');
  const b=await svc.call('/memories',{method:'POST',data:{handle:'ＡＬＩＣＥ_１',data:emptyLearning()}});
  assert.equal(b.status,409);assert.equal(b.data.code,'HANDLE_TAKEN');
  assert.equal(cloudHandle(' ＨＳＵＮ ').key,'hsun');
  assert.throws(()=>cloudHandle('<script>'),/命名/);
});
test('directory searches names literally and returns compact summaries and pagination',async()=>{
  const svc=service();
  for(let i=0;i<22;i++)assert.equal((await svc.call('/memories',{method:'POST',data:{handle:`學員${i.toString().padStart(2,'0')}`,data:emptyLearning()}})).status,201);
  const first=await svc.call('/memories?q='+encodeURIComponent('學員'));
  assert.equal(first.data.items.length,20);assert.equal(first.data.nextOffset,20);
  assert.ok(first.data.items.every(p=>!('data'in p)&&p.summary.attempts===0));
  const second=await svc.call('/memories?q='+encodeURIComponent('學員')+'&offset=20');assert.equal(second.data.items.length,2);assert.equal(second.data.nextOffset,null);
  assert.equal((await svc.call('/memories?q='+encodeURIComponent("' OR 1=1--"))).data.items.length,0);
});
test('backend rejects stale revisions, retries are idempotent, and version records are immutable',async()=>{
  const svc=service(),created=await svc.call('/memories',{method:'POST',data:{handle:'版本測試',data:emptyLearning()}}),p=created.data.memory;
  const next=recordLearningAttempt(emptyLearning(),{id:'session-1'},bank.questions[0],bank.questions[0].answer);
  const payload={baseVersion:1,mutationId:'mutation-12345',data:next};
  const first=await svc.call('/memories/'+p.id,{method:'PUT',data:payload});assert.equal(first.status,200);assert.equal(first.data.memory.version,2);
  const replay=await svc.call('/memories/'+p.id,{method:'PUT',data:payload});assert.equal(replay.status,200);assert.equal(replay.data.memory.version,2);
  assert.equal(replay.data.memory.summary.attempts,1);
  const stale=await svc.call('/memories/'+p.id,{method:'PUT',data:{...payload,mutationId:'another-12345'}});assert.equal(stale.status,409);
  assert.equal((await svc.call('/memories/'+p.id,{method:'DELETE'})).status,405);
  assert.throws(()=>svc.DB.sqlite.prepare('DELETE FROM memories WHERE id=?').run(p.id),/not allowed/);
  assert.throws(()=>svc.DB.sqlite.exec('DELETE FROM memory_versions'),/not allowed/);
  assert.throws(()=>svc.DB.sqlite.exec("UPDATE memory_versions SET patch_json='{}'"),/immutable/);
});
test('public writers cannot lower counters, erase history, or forge correctness events',async()=>{
  const svc=service();let state=recordLearningAttempt(emptyLearning(),{id:'session-1'},bank.questions[0],0);
  state.history=[{id:'completed-1',mode:'practice',count:1,score:0,at:1000}];
  const p=(await svc.call('/memories',{method:'POST',data:{handle:'完整紀錄',data:state}})).data.memory;
  const erased=await svc.call('/memories/'+p.id,{method:'PUT',data:{baseVersion:1,mutationId:'reset-not-allowed',data:emptyLearning()}});assert.equal(erased.status,400);
  const forged=structuredClone(state);forged.attemptEvents['session-1:1-1'].correct=!forged.attemptEvents['session-1:1-1'].correct;
  const result=await svc.call('/memories/'+p.id,{method:'PUT',data:{baseVersion:1,mutationId:'forge-not-allowed',data:forged}});assert.equal(result.status,400);
  assert.equal((await svc.call('/memories/'+p.id)).data.memory.data.history.length,1);
});
test('two independent device caches synchronize the same shared profile',async()=>{
  const svc=service(),a=device(svc),b=device(svc);
  const remote=await a.client.create('跨裝置',PASSWORD);const pa=await a.client.join(remote.id),pb=await b.client.join(remote.id,{handle:remote.handle,password:PASSWORD});
  attempt(a.store,pa.id,bank.questions[0],bank.questions[0].answer);
  await a.client.sync(pa.id);await b.client.sync(pb.id);
  assert.equal(b.store.profile(pb.id).data.stats['1-1'].attempts,1);
  assert.equal(b.store.profile(pb.id).cloud.id,a.store.profile(pa.id).cloud.id);
});
test('simultaneous independent answers merge without overwriting either device',async()=>{
  const svc=service(),a=device(svc),b=device(svc);
  const remote=await a.client.create('同時作答',PASSWORD),pa=await a.client.join(remote.id),pb=await b.client.join(remote.id,{handle:remote.handle,password:PASSWORD});
  attempt(a.store,pa.id,bank.questions[0],0);attempt(b.store,pb.id,bank.questions[1],1);
  await a.client.sync(pa.id);await b.client.sync(pb.id);await a.client.sync(pa.id);
  const state=(await a.client.get(remote.id)).data;
  assert.equal(state.stats['1-1'].attempts,1);assert.equal(state.stats['1-2'].attempts,1);
  assert.equal(Object.keys(state.attemptEvents).length,2);
  assert.ok(Object.keys(state.sessionArchive).length>0,'a second active session is archived, not deleted');
});
test('the same practice answer submitted from two devices is counted exactly once',async()=>{
  const svc=service(),a=device(svc),b=device(svc);
  const remote=await a.client.create('同題去重',PASSWORD),pa=await a.client.join(remote.id),pb=await b.client.join(remote.id,{handle:remote.handle,password:PASSWORD}),q=bank.questions[0];
  attempt(a.store,pa.id,q,q.answer,'shared-session');attempt(b.store,pb.id,q,(q.answer+1)%4,'shared-session');
  await a.client.sync(pa.id);await b.client.sync(pb.id);
  const state=(await b.client.get(remote.id)).data;
  assert.equal(state.stats[q.id].attempts,1);assert.equal(state.stats[q.id].wrong,0);
  assert.equal(state.session.answers[q.id],q.answer);
});
test('a lost acknowledgement retries the persisted request ID without doubling statistics',async()=>{
  const svc=service(),a=device(svc),remote=await a.client.create('重送測試',PASSWORD),p=await a.client.join(remote.id);
  attempt(a.store,p.id,bank.questions[0],0);
  let lose=true;const original=svc.fetch;
  a.client.fetchFn=async(url,init)=>{const response=await original(url,init);if(lose&&init.method==='PUT'){lose=false;throw new Error('response lost');}return response;};
  await assert.rejects(a.client.sync(p.id),/離線/);
  const saved=a.store.profile(p.id);assert.ok(saved.cloud.inFlight?.mutationId);assert.equal(saved.cloud.pending,true);
  await a.client.sync(p.id);
  const state=(await a.client.get(remote.id)).data;assert.equal(state.stats['1-1'].attempts,1);assert.equal(a.store.profile(p.id).cloud.pending,false);
});
test('offline answers stay in local storage and synchronize after reconnect',async()=>{
  const svc=service(),a=device(svc),remote=await a.client.create('離線測試',PASSWORD),p=await a.client.join(remote.id);
  attempt(a.store,p.id,bank.questions[0],0);
  a.client.fetchFn=async()=>{throw new Error('offline');};await assert.rejects(a.client.sync(p.id),/離線/);
  assert.equal(a.store.profile(p.id).data.stats['1-1'].attempts,1);
  a.client.fetchFn=svc.fetch;await a.client.sync(p.id);assert.equal((await a.client.get(remote.id)).data.stats['1-1'].attempts,1);
});
test('HSUN first migration keeps local fields and does not republish an imported copy',async()=>{
  const svc=service(),a=device(svc),local=a.store.active();a.store.rename(local.id,'HSUN');
  const hsunKey=await deriveMemoryKey('HSUN',PASSWORD);await svc.setKey('hsun-shared-memory',hsunKey);a.client.keys.set('hsun-shared-memory',hsunKey);
  const p=a.store.profile(local.id),data={...p.data,stats:{'1-1':{attempts:10,wrong:3,lastAnswer:0,lastWrong:true}},extra:{kept:true}};
  a.store.save(p.id,data,p.revision);
  await a.client.bootstrapHSUN();
  const updated=a.store.profile(p.id),remote=await a.client.get('hsun-shared-memory');
  assert.equal(remote.data.stats['1-1'].attempts,10);assert.equal(updated.data.extra.kept,true);
  assert.equal(updated.cloud.handle,'HSUN');assert.equal(remote.awaitingImport,false);
  const imported=a.store.import(a.store.export([p.id]))[0];assert.ok(imported.sourceId);assert.equal(imported.cloud,undefined);
  await a.client.bootstrapHSUN();assert.equal((await a.client.get('hsun-shared-memory')).data.stats['1-1'].attempts,10);
});
test('the public directory escapes IDs and distinguishes a waiting HSUN from real zero scores',()=>{
  const html=cloudCards([{id:'hsun-shared-memory',handle:'HSUN',awaitingImport:true,summary:{attempts:0,sessions:0}},
    {id:'safe',handle:'<img src=x>',summary:{attempts:1,sessions:2}}],null);
  assert.match(html,/等待原電腦同步/);assert.match(html,/disabled/);assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
});
test('three-way rebase keeps legacy last-answer metadata and remains a no-op after acknowledgement',()=>{
  const local={...emptyLearning(),stats:{'1-1':{attempts:20,wrong:2,lastAnswer:3,lastWrong:false}}};
  const merged=mergeLearning(emptyLearning(),local,emptyLearning());assert.equal(merged.stats['1-1'].lastAnswer,3);
  const ack=mergeLearning(merged,merged,merged);assert.equal(stableJSON(ack),stableJSON(canonicalLearning(merged)));
});

test('default fetch is called unbound, as browsers require', async () => {
  const svc=service(),original=globalThis.fetch;
  // Browsers throw "Illegal invocation" when window.fetch runs with another `this`.
  globalThis.fetch=function(url,init){if(this!==undefined&&this!==globalThis)throw new TypeError('Illegal invocation');return svc.fetch(url,init);};
  try{const client=new CloudClient({},{url:'https://cloud.test'});assert.ok(Array.isArray((await client.list('')).items));}
  finally{globalThis.fetch=original;}
});

test('default timers are called unbound, so enqueue works in browsers', () => {
  const originals=[globalThis.setTimeout,globalThis.clearTimeout],calls=[];
  const strict=name=>function(...args){if(this!==undefined&&this!==globalThis)throw new TypeError('Illegal invocation');calls.push(name);return name==='set'?7:undefined;};
  globalThis.setTimeout=strict('set');globalThis.clearTimeout=strict('clear');
  try {
    const store={profile:()=>({cloud:{id:'x'}})},client=new CloudClient(store,{url:'https://cloud.test'});
    client.enqueue('a');client.enqueue('a');
    assert.deepEqual(calls,['set','clear','set']);
  } finally {[globalThis.setTimeout,globalThis.clearTimeout]=originals;}
});

test('reads and writes need the right password; the directory stays public and wrong guesses are throttled',async()=>{
  const svc=service(),p=(await svc.call('/memories',{method:'POST',data:{handle:'有密碼',data:emptyLearning()}})).data.memory;
  assert.equal((await svc.call('/memories?q='+encodeURIComponent('有密碼'),{key:null})).data.items[0].handle,'有密碼');
  assert.equal((await svc.call('/memories/'+p.id,{key:null})).data.code,'PASSWORD_REQUIRED');
  const wrong=await svc.call('/memories/'+p.id,{key:'b'.repeat(64)});assert.equal(wrong.status,401);assert.equal(wrong.data.code,'PASSWORD_WRONG');
  const write=await svc.call('/memories/'+p.id,{method:'PUT',key:'b'.repeat(64),data:{baseVersion:1,mutationId:'no-password-write',data:emptyLearning()}});
  assert.equal(write.status,401);
  assert.equal((await svc.call('/memories/'+p.id+'/versions',{key:null})).status,401);
  assert.equal((await svc.call('/memories/'+p.id)).status,200);
  assert.ok(!('key_hash'in(await svc.call('/memories/'+p.id)).data.memory));
  assert.equal((await svc.call('/memories',{method:'POST',key:null,data:{handle:'無密碼',key:'short',data:emptyLearning()}})).status,400);
  for(let i=0;i<20;i++)await svc.call('/memories/'+p.id,{key:'c'.repeat(64)});
  const locked=await svc.call('/memories/'+p.id);assert.equal(locked.status,429);assert.equal(locked.data.code,'PASSWORD_LOCKED');
});
test('a device without the password keeps answers locally and syncs after unlocking',async()=>{
  const svc=service(),a=device(svc),b=device(svc);
  const remote=await a.client.create('解鎖同步',PASSWORD),pa=await a.client.join(remote.id);
  await assert.rejects(b.client.join(remote.id,{handle:remote.handle,password:'wrong-pass'}),/密碼不正確/);
  assert.equal(b.client.hasKey(remote.id),false);
  const pb=await b.client.join(remote.id,{handle:remote.handle,password:PASSWORD});
  b.client.keys.forget(remote.id);
  attempt(b.store,pb.id,bank.questions[0],0);
  await assert.rejects(b.client.sync(pb.id),/密碼/);assert.equal(b.statuses.at(-1)[1],'locked');
  assert.equal(b.store.profile(pb.id).data.stats['1-1'].attempts,1);
  await b.client.join(remote.id,{handle:remote.handle,password:PASSWORD});
  await a.client.sync(pa.id);assert.equal(a.store.profile(pa.id).data.stats['1-1'].attempts,1);
});
