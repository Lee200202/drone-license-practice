import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MemoryStore,MemoryConflictError,LEGACY_KEY,MEMORY_KEY,PROFILE_PREFIX,BACKUP_KEY,parseMemoryImport} from '../memory.js';
import {makeSession,updateStats} from '../engine.js';

const bank=JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
const NOW=Date.parse('2026-12-04T04:00:00Z');
class Storage {
  constructor(){this.map=new Map();this.writes=[];this.fail=false;}
  get length(){return this.map.size;}
  key(i){return [...this.map.keys()][i]??null;}
  getItem(key){return this.map.get(key)??null;}
  setItem(key,value){if(this.fail)throw new Error('QuotaExceededError');this.map.set(key,String(value));this.writes.push(key);}
  removeItem(){assert.fail('Memory operations must never delete storage records');}
  clear(){assert.fail('Memory operations must never clear localStorage');}
}
function store(storage=new Storage(),prefix='a') {
  let n=0;return new MemoryStore(storage,{idFactory:()=>`${prefix}-${++n}`,now:()=>NOW,questions:bank.questions});
}
function legacy() {
  const s=makeSession(bank.questions,'exam',20,NOW);s.answers[s.ids[0]]=0;
  return {stats:{'1-1':{attempts:7,wrong:2,lastWrong:false,lastAnswer:3,reviewLevel:2,nextReviewAt:NOW+1000}},
    history:[{mode:'practice',count:10,score:80,at:NOW-100000}],session:s,onboarded:true,extra:{keep:'all old fields'}};
}
test('first load migrates every legacy field into HSUN and preserves exact original strings twice',()=>{
  const storage=new Storage(),data=legacy(),raw=JSON.stringify(data,null,2);storage.setItem(LEGACY_KEY,raw);
  const memory=store(storage),p=memory.initialize();
  assert.equal(p.name,'HSUN');assert.deepEqual(p.data,data);
  assert.equal(storage.getItem(LEGACY_KEY),raw);assert.equal(storage.getItem(BACKUP_KEY),raw);
  const once=memory.list().map(p=>p.id);memory.initialize();assert.deepEqual(memory.list().map(p=>p.id),once);
  assert.equal(memory.active().id,p.id);
});
test('new cards start empty; switching and renaming never reset or mix learning data',()=>{
  const storage=new Storage();storage.setItem(LEGACY_KEY,JSON.stringify(legacy()));
  const memory=store(storage),hsun=memory.initialize(),second=memory.create('第二組');
  assert.deepEqual(second.data.stats,{});assert.deepEqual(second.data.history,[]);assert.equal(second.data.session,null);
  assert.equal(memory.active().id,hsun.id,'creating a card does not select it');
  const next=structuredClone(second.data);next.stats=updateStats({},bank.questions[0],0,NOW);
  memory.save(second.id,next,second.revision);memory.activate(second.id);memory.activate(hsun.id);
  assert.deepEqual(memory.active().data,hsun.data);
  const named=memory.rename(hsun.id,'HSUN 新名稱');
  assert.equal(named.id,hsun.id);assert.equal(named.deviceId,hsun.deviceId);assert.deepEqual(named.data,hsun.data);
  assert.equal(memory.profile(second.id).data.stats['1-1'].attempts,1);
});
test('single and all-card exports round-trip into independent cards without overwriting HSUN',()=>{
  const a=store();const original=a.initialize();a.save(original.id,legacy(),original.revision);const other=a.create('另一張');
  const single=a.export([original.id]),all=a.export();
  assert.equal(JSON.parse(single).profiles.length,1);assert.equal(JSON.parse(all).profiles.length,2);
  const b=store(new Storage(),'b'),hsun=b.initialize(),before=structuredClone(hsun);
  const copies=b.import(all);assert.equal(copies.length,2);assert.equal(b.list().length,3);
  assert.deepEqual(b.profile(hsun.id),before);assert.equal(b.active().id,hsun.id);
  assert.notEqual(copies[0].id,original.id);assert.equal(copies[0].sourceId,original.id);
  assert.deepEqual(copies.find(p=>p.sourceId===original.id).data,legacyData(single));
  b.import(single);assert.equal(b.list().length,4);assert.deepEqual(b.profile(hsun.id),before);
  assert.equal(a.profile(other.id).name,'另一張');
});
function legacyData(text){return JSON.parse(text).profiles[0].data;}
test('invalid bundles are fully validated before writing any imported cards',()=>{
  const memory=store();memory.initialize();const before=memory.list();
  const bundle=JSON.parse(memory.export());bundle.profiles.push({name:'壞資料',data:{stats:{'1-1':{attempts:1,wrong:2}},history:[]}});
  assert.throws(()=>memory.import(JSON.stringify(bundle)),/紀錄|格式/);assert.deepEqual(memory.list(),before);
  assert.throws(()=>memory.import('{bad'),/JSON/);
  assert.throws(()=>memory.import('{"__proto__":{},"stats":{},"history":[]}'),/欄位/);
  assert.throws(()=>memory.import('x'.repeat(5*1024*1024+1)),/過大/);
  assert.deepEqual(memory.list(),before);
});
test('legacy plain-state import adds a card and preserves an unfinished exam',()=>{
  const memory=store();const original=memory.initialize(),data=legacy();
  const [copy]=memory.import(JSON.stringify(data));assert.deepEqual(copy.data,data);
  assert.equal(memory.active().id,original.id);assert.notEqual(copy.id,original.id);
});
test('import rejects unknown questions, invalid history and invalid option order',()=>{
  const data=legacy();data.stats['99-1']={attempts:1,wrong:0};
  assert.throws(()=>parseMemoryImport(JSON.stringify(data),bank.questions),/題號/);
  const badHistory=legacy();badHistory.history[0].score=101;
  assert.throws(()=>parseMemoryImport(JSON.stringify(badHistory),bank.questions),/成績/);
  const badSession=legacy();badSession.session.optionOrder[badSession.session.ids[0]]=[0,0,1,2];
  assert.throws(()=>parseMemoryImport(JSON.stringify(badSession),bank.questions),/排列/);
});
test('quota failure never destroys legacy data or replaces existing saved profile content',()=>{
  const storage=new Storage(),raw=JSON.stringify(legacy());storage.setItem(LEGACY_KEY,raw);
  const memory=store(storage),p=memory.initialize(),before=storage.getItem(PROFILE_PREFIX+p.id);
  storage.fail=true;
  assert.throws(()=>memory.save(p.id,{stats:{},history:[]},p.revision),/Quota/);
  assert.equal(storage.getItem(PROFILE_PREFIX+p.id),before);assert.equal(storage.getItem(LEGACY_KEY),raw);
  assert.equal(storage.getItem(BACKUP_KEY),raw);
});
test('malformed old data is retained and never replaced with a blank HSUN',()=>{
  const storage=new Storage();storage.setItem(LEGACY_KEY,'{broken');const memory=store(storage);
  assert.throws(()=>memory.initialize(),/無法解析/);assert.equal(storage.getItem(LEGACY_KEY),'{broken');
  assert.equal(storage.getItem(BACKUP_KEY),'{broken');assert.equal(memory.list().length,0);
});
test('index recovery discovers cards without deleting orphaned or previous records',()=>{
  const memory=store(),first=memory.initialize(),second=memory.create('後來新增');
  memory.storage.setItem(MEMORY_KEY,'{corrupt');
  const recovered=memory.initialize();assert.equal(recovered.id,first.id);
  assert.deepEqual(new Set(memory.list().map(p=>p.id)),new Set([first.id,second.id]));
});
test('stale writes are rejected and leave the newer profile untouched',()=>{
  const memory=store(),first=memory.initialize(),draft=structuredClone(first.data);
  draft.stats=updateStats({},bank.questions[0],0,NOW);
  const saved=memory.save(first.id,draft,first.revision);
  assert.throws(()=>memory.save(first.id,first.data,first.revision),MemoryConflictError);
  assert.deepEqual(memory.profile(first.id),saved);
});
test('duplicate identifiers cannot overwrite existing cards',()=>{
  const memory=store(),first=memory.initialize();memory.idFactory=()=>first.id;
  assert.throws(()=>memory.create('碰撞'),/重複/);assert.equal(memory.list().length,1);assert.deepEqual(memory.profile(first.id),first);
});
test('raw backup includes unchanged legacy source and all independent profile records',()=>{
  const storage=new Storage();const raw=JSON.stringify(legacy());storage.setItem(LEGACY_KEY,raw);
  const memory=store(storage),first=memory.initialize();memory.create('第二張');
  const backup=JSON.parse(memory.rawBackup());assert.equal(backup.entries[LEGACY_KEY],raw);
  assert.ok(backup.entries[PROFILE_PREFIX+first.id]);assert.equal(Object.keys(backup.entries).filter(k=>k.startsWith(PROFILE_PREFIX)).length,2);
});
