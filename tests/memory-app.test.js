import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as engine from '../engine.js';
import * as scheduler from '../scheduler.js';
import * as memory from '../memory.js';
import * as insights from '../insights.js';
import {renderCharts} from '../charts.js';
import * as cloudState from '../cloud-state.js';
import {CloudClient,CLOUD_KEYS_KEY,deriveMemoryKey} from '../cloud-client.js';
import {cloudCards} from '../cloud-ui.js';

const bank=JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
const difficulty=JSON.parse(readFileSync(new URL('../data/difficulty.json',import.meta.url)));
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replace(/^import .*;\r?$/gm,'');
class Storage {
  constructor(initial={}){this.data=new Map(Object.entries(initial));}
  get length(){return this.data.size;}key(i){return [...this.data.keys()][i]??null;}
  getItem(k){return this.data.get(k)??null;}setItem(k,v){this.data.set(k,String(v));}
  removeItem(){assert.fail('application must not remove memories');}clear(){assert.fail('application must not clear memories');}
}
class Element {
  constructor(){this.listeners={};this.dataset={};this.innerHTML='';this.textContent='';this.value='';this.open=false;}
  addEventListener(type,callback){this.listeners[type]=callback;}
  showModal(){this.open=true;}close(){this.open=false;}focus(){}scrollIntoView(){}click(){this.clicked=true;}remove(){}
}
async function application(legacy={stats:{},history:[],session:null,onboarded:true},cloudFetch=null,extraStorage={}) {
  const original=JSON.stringify(legacy),storage=new Storage({[memory.LEGACY_KEY]:original,...extraStorage});
  const ids=['main','help','settings','settings-open','active-memory-name','confirm','tutorial','notice','memory-name-form','memory-name','memory-password','memory-name-submit','settings-message','cloud-directory','cloud-search','cloud-prev','cloud-next','cloud-page-info'];
  const elements=Object.fromEntries(ids.map(id=>['#'+id,new Element()]));elements['.skip']=new Element();
  const root={dataset:{theme:'light'}},anchors=[],downloads=[];
  const document={documentElement:root,body:{append(){}},querySelector:s=>elements[s]??null,querySelectorAll:()=>[],addEventListener(){},
    createElement(){const a=new Element();anchors.push(a);return a;}};
  const context={...engine,...scheduler,...memory,...insights,...cloudState,CloudClient:cloudFetch?class extends CloudClient{constructor(store,options){super(store,{...options,fetchFn:cloudFetch,schedule:()=>1,cancel:()=>{}});}}:CloudClient,cloudCards,CLOUD_API_URL:cloudFetch?'https://cloud.test':'',renderCharts,localStorage:storage,document,
    location:{hash:''},window:{addEventListener(){},scrollTo(){}},console,
    setTimeout(){return 1;},clearTimeout(){},setInterval(){return 1;},requestAnimationFrame(){return 1;},cancelAnimationFrame(){},
    queueMicrotask:fn=>fn(),Blob,URL:{createObjectURL(blob){downloads.push(blob);return 'blob:test';},revokeObjectURL(){}},
    fetch:async url=>({ok:true,json:async()=>structuredClone(url.includes('difficulty')?difficulty:bank)})};
  vm.createContext(context);
  const api=await vm.runInContext(`(async()=>{${source}\nreturn {state:()=>state,active:()=>activeMemory,store:()=>memoryStore,cloud:()=>cloudClient,loadMemory,save,finish,record,openSettings,insightsPage};})()`,context);
  const setting=async action=>elements['#settings'].listeners.click({target:{closest:()=>({dataset:{setting:action}})}});
  return {api,storage,elements,root,anchors,downloads,setting,original};
}
test('full application startup migrates HSUN without changing prior statistics or legacy source',async()=>{
  const legacy={stats:{'1-1':{attempts:9,wrong:2,lastWrong:false,lastAnswer:3}},history:[],session:null,onboarded:true};
  const app=await application(legacy);
  assert.equal(app.api.active().name,'HSUN');assert.equal(app.elements['#active-memory-name'].textContent,'HSUN');
  assert.equal(app.storage.getItem(memory.LEGACY_KEY),app.original);assert.equal(app.storage.getItem(memory.BACKUP_KEY),app.original);
  assert.deepEqual(JSON.parse(JSON.stringify(app.api.state())),legacy);
  app.api.openSettings();const html=app.elements['#settings'].innerHTML;
  assert.match(html,/HSUN/);assert.match(html,/class="memory-add"/);assert.match(html,/匯出目前記憶/);
  assert.doesNotMatch(html,/data-setting="(?:delete|clear)/);assert.equal(app.elements['#settings'].open,true);
});
test('actual create/select/rename event handlers isolate new practice from HSUN',async()=>{
  const app=await application({stats:{'1-1':{attempts:6,wrong:2}},history:[],session:null,onboarded:true});
  const hsunId=app.api.active().id,original=JSON.stringify(app.api.state());app.api.openSettings();
  await app.setting('new');app.elements['#memory-name'].value='新一組';
  app.elements['#settings'].listeners.submit({target:{id:'memory-name-form',dataset:{mode:'new'}},preventDefault(){}});
  const second=app.api.store().list().find(p=>p.id!==hsunId);assert.ok(second);assert.equal(app.api.active().id,hsunId);
  await app.elements['#settings'].listeners.change({target:{name:'memory-choice',value:second.id}});
  assert.equal(app.api.active().id,second.id);assert.deepEqual(Object.keys(app.api.state().stats),[]);
  app.api.record(bank.questions[0],0);app.api.save();
  assert.equal(app.api.store().profile(hsunId).data.stats['1-1'].attempts,6);
  app.api.openSettings();await app.setting('rename');app.elements['#memory-name'].value='自訂名稱';
  app.elements['#settings'].listeners.submit({target:{id:'memory-name-form',dataset:{mode:'rename'}},preventDefault(){}});
  assert.equal(app.api.active().id,second.id);assert.equal(app.api.active().name,'自訂名稱');
  assert.equal(app.api.state().stats['1-1'].attempts,1);
  await app.elements['#settings'].listeners.change({target:{name:'memory-choice',value:hsunId}});
  assert.equal(JSON.stringify(app.api.state()),original);assert.equal(app.storage.getItem(memory.LEGACY_KEY),app.original);
});
test('export and import UI create usable files and append cards without changing active data',async()=>{
  const app=await application({stats:{'1-1':{attempts:4,wrong:1}},history:[],session:null,onboarded:true});
  const id=app.api.active().id,original=JSON.stringify(app.api.state());app.api.openSettings();
  await app.setting('export-current');assert.equal(app.downloads.length,1);
  const text=await app.downloads[0].text(),bundle=JSON.parse(text);
  assert.equal(bundle.profiles[0].name,'HSUN');assert.equal(bundle.profiles[0].data.stats['1-1'].attempts,4);
  assert.match(app.anchors[0].download,/HSUN-memory-.*\.json$/);
  await app.elements['#settings'].listeners.change({target:{id:'memory-import',files:[{size:text.length,text:async()=>text}]}});
  assert.equal(app.api.store().list().length,2);assert.equal(app.api.active().id,id);assert.equal(JSON.stringify(app.api.state()),original);
});
test('theme controls persist light/dark preference without modifying the selected memory',async()=>{
  const app=await application({stats:{'1-1':{attempts:4,wrong:1}},history:[],session:null,onboarded:true});
  const original=JSON.stringify(app.api.state()),id=app.api.active().id;app.api.openSettings();
  for(const theme of ['dark','light']) {
    app.elements['#settings'].listeners.click({target:{closest:()=>({dataset:{setting:'theme',themeValue:theme}})}});
    assert.equal(app.root.dataset.theme,theme);assert.equal(JSON.parse(app.storage.getItem(memory.PREFERENCES_KEY)).theme,theme);
    assert.equal(app.api.active().id,id);assert.equal(JSON.stringify(app.api.state()),original);
  }
});
test('completing practice retains more than 20 score records for future charts',async()=>{
  const history=Array.from({length:25},(_,i)=>({mode:'practice',count:10,score:80,at:Date.now()-i*86400000}));
  const app=await application({stats:{},history,session:null,onboarded:true});
  const current=app.api.store().profile(app.api.active().id);
  current.data.session=engine.makeSession([bank.questions[0]],'practice',1);
  current.data.session.answers[bank.questions[0].id]=bank.questions[0].answer;
  app.api.loadMemory(current);app.api.finish();
  assert.equal(app.api.state().history.length,26);assert.equal(app.api.state().history[0].score,100);
  assert.match(app.api.insightsPage(),/練習日期/);assert.match(app.api.insightsPage(),/各難度答對率/);
  assert.equal(app.storage.getItem(memory.LEGACY_KEY),app.original);
});
test('migrating an older unfinished exam preserves its original canonical option order',async()=>{
  const session=engine.makeSession(bank.questions,'exam',20);delete session.optionOrder;
  session.answers[session.ids[0]]=2;
  const app=await application({stats:{},history:[],session,onboarded:true});
  assert.deepEqual(Array.from(app.api.state().session.ids),session.ids);
  assert.equal(app.api.state().session.answers[session.ids[0]],2);
  for(const id of session.ids)assert.deepEqual(Array.from(app.api.state().session.optionOrder[id]),[0,1,2,3]);
  assert.equal(app.storage.getItem(memory.LEGACY_KEY),app.original);
});

const TEST_PASSWORD='test-pass-1234';
const HSUN_KEY=await deriveMemoryKey('HSUN',TEST_PASSWORD);
const rememberedHSUN={[CLOUD_KEYS_KEY]:JSON.stringify({'hsun-shared-memory':HSUN_KEY})};
function cloudService() {
  let row={id:'hsun-shared-memory',handle:'HSUN',version:1,awaitingImport:true,summary:{attempts:0,sessions:0},data:cloudState.emptyLearning()};
  const reads=[];
  return {row:()=>row,reads,fetch:async(url,options={})=>{
    const path=new URL(url).pathname;let payload,status=200;
    if(path==='/memories'&&(!options.method||options.method==='GET'))payload={items:[{...row,data:undefined}],nextOffset:null};
    else {
      reads.push(path);
      const key=options.headers?.['X-Memory-Key'];
      if(!key)return Response.json({error:'請輸入這份共用記憶的密碼。',code:'PASSWORD_REQUIRED'},{status:401});
      if(key!==HSUN_KEY)return Response.json({error:'密碼不正確。',code:'PASSWORD_WRONG'},{status:401});
      if(options.method==='PUT') {
        const input=JSON.parse(options.body);
        if(input.baseVersion!==row.version){status=409;payload={memory:row};}
        else {row={...row,data:input.data,version:row.version+1,awaitingImport:false};payload={memory:row};}
      } else payload={memory:row};
    }
    return Response.json(payload,{status});
  }};
}
const flush=async()=>{for(let n=0;n<12;n++)await new Promise(resolve=>setImmediate(resolve));};

test('cloud-enabled startup uploads original HSUN once this device knows its password',async()=>{
  const service=cloudService();
  const app=await application({stats:{'1-1':{attempts:7,wrong:2}},history:[],session:null,onboarded:true},service.fetch,rememberedHSUN);
  await flush();
  assert.equal(app.api.active().cloud.handle,'HSUN');
  assert.equal(service.row().data.stats['1-1'].attempts,7);
  assert.equal(app.storage.getItem(memory.LEGACY_KEY),app.original);
  assert.equal(app.storage.getItem(memory.BACKUP_KEY),app.original);
  app.api.openSettings();await flush();const html=app.elements['#settings'].innerHTML;
  assert.match(html,/需輸入該 ID 的密碼/);
  assert.ok(html.indexOf('id="cloud-search"')>html.indexOf('id="cloud-directory"'));
  assert.match(app.elements['#cloud-directory'].innerHTML,/HSUN/);
  assert.doesNotMatch(html,/data-setting="(?:delete|clear)/);
});

test('without the password nothing is read or uploaded and the local record stays intact',async()=>{
  const service=cloudService();
  const app=await application({stats:{'1-1':{attempts:7,wrong:2}},history:[],session:null,onboarded:true},service.fetch);
  await flush();
  assert.equal(app.api.active().cloud,undefined);assert.equal(app.api.state().stats['1-1'].attempts,7);
  assert.deepEqual(service.reads,[]);assert.equal(service.row().version,1);
});

test('choosing a shared card asks for its password, rejects a wrong one, then syncs later answers',async()=>{
  const service=cloudService();
  const owner=await application({stats:{'1-1':{attempts:5,wrong:1}},history:[],session:null,onboarded:true},service.fetch,rememberedHSUN);
  await flush();assert.equal(service.row().data.stats['1-1'].attempts,5);
  // A different device: no legacy record, no remembered key.
  const app=await application({stats:{},history:[],session:null,onboarded:true},service.fetch);
  await flush();
  const own=app.api.active().id;app.api.openSettings();await flush();
  const change=app.elements['#settings'].listeners.change,submit=app.elements['#settings'].listeners.submit;
  await change({target:{name:'cloud-choice',value:'hsun-shared-memory'}});
  assert.equal(app.elements['#memory-name-form'].dataset.mode,'unlock');assert.equal(app.api.active().id,own);
  app.elements['#memory-password'].value='wrong-password';
  await submit({target:{id:'memory-name-form',dataset:{mode:'unlock'}},preventDefault(){}});
  assert.match(app.elements['#settings-message'].textContent,/密碼不正確/);assert.equal(app.api.active().id,own);
  app.elements['#memory-password'].value=TEST_PASSWORD;
  await submit({target:{id:'memory-name-form',dataset:{mode:'unlock'}},preventDefault(){}});
  assert.equal(app.api.active().cloud.id,'hsun-shared-memory');assert.equal(app.api.state().stats['1-1'].attempts,5);
  assert.ok(JSON.parse(app.storage.getItem(CLOUD_KEYS_KEY))['hsun-shared-memory'],'the key is remembered on this device');
  assert.doesNotMatch(app.api.store().export(),new RegExp(HSUN_KEY),'exports never contain the key');
  app.api.record(bank.questions[1],0);assert.equal(app.api.save(),true);await app.api.cloud().sync(app.api.active().id);
  assert.equal(service.row().data.stats[bank.questions[1].id].attempts,1);
  // The original device picks up the other device's answer.
  await owner.api.cloud().sync(owner.api.active().id);
  assert.equal(owner.api.state().stats[bank.questions[1].id].attempts,1);
  assert.equal(Object.keys(app.api.store().profile(own).data.stats).length,0);
});
