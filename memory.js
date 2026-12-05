import {canonicalLearning,emptyLearning,mergeLearning,stableJSON} from './cloud-state.js';
export const LEGACY_KEY='preflight-v1';
export const MEMORY_KEY='preflight-memory-v2';
export const PROFILE_PREFIX=MEMORY_KEY+':profile:';
export const BACKUP_KEY=MEMORY_KEY+':legacy-backup';
export const PREFERENCES_KEY='preflight-preferences-v1';
const DEVICE_KEY='preflight-device-v1';
const FORMAT='preflight-memories';
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const clone=value=>JSON.parse(JSON.stringify(value));
export function newId() {return globalThis.crypto.randomUUID();}
export function memoryName(value) {
  if(typeof value!=='string')throw new Error('請輸入記憶卡名稱。');
  const name=value.trim();
  if(!name||Array.from(name).length>40||/[\u0000-\u001f\u007f]/.test(name))throw new Error('名稱需為 1–40 個字，不可含控制字元。');
  return name;
}
export class MemoryConflictError extends Error {
  constructor(){super('這張記憶卡已在其他分頁更新，請先同步。');this.name='MemoryConflictError';}
}
function safeTree(value) {
  if(value&&typeof value==='object')for(const key of Object.keys(value)) {
    if(['__proto__','prototype','constructor'].includes(key))throw new Error('檔案包含不支援的資料欄位。');
    safeTree(value[key]);
  }
}
export function validateMemoryData(data,questions) {
  if(!plain(data)||!plain(data.stats)||!Array.isArray(data.history))throw new Error('記憶資料格式不正確。');
  const known=questions?new Set(questions.map(q=>q.id)):null;
  for(const [id,s] of Object.entries(data.stats)) {
    if(!/^\d+-\d+$/.test(id)||(known&&!known.has(id))||!plain(s)||!Number.isSafeInteger(s.attempts)||s.attempts<0||
      !Number.isSafeInteger(s.wrong)||s.wrong<0||s.wrong>s.attempts)throw new Error('作答紀錄或題號不正確，未匯入任何資料。');
    if(s.lastAnswer!==undefined&&(!Number.isInteger(s.lastAnswer)||s.lastAnswer<0||s.lastAnswer>3))throw new Error('選項紀錄不正確。');
    if(s.lastWrong!==undefined&&typeof s.lastWrong!=='boolean')throw new Error('錯題紀錄不正確。');
  }
  for(const h of data.history)if(!plain(h)||!['exam','practice'].includes(h.mode)||!Number.isInteger(h.count)||h.count<1||h.count>388||
    !Number.isFinite(h.score)||h.score<0||h.score>100||!Number.isFinite(h.at)||h.at<0||h.at>8640000000000000)throw new Error('成績紀錄格式不正確。');
  if(data.session!=null) {
    const s=data.session;
    if(!plain(s)||!['exam','practice'].includes(s.mode)||!Array.isArray(s.ids)||!s.ids.length||new Set(s.ids).size!==s.ids.length||
      (s.finished!==undefined&&typeof s.finished!=='boolean')||
      s.ids.some(id=>typeof id!=='string'||(known&&!known.has(id)))||!plain(s.answers)||!Array.isArray(s.flags)||
      !Number.isInteger(s.index)||s.index<0||s.index>=s.ids.length||!Number.isFinite(s.startedAt)||
      (s.mode==='exam'&&(s.ids.length!==20||!Number.isFinite(s.deadline)))||
      Object.entries(s.answers).some(([id,a])=>!s.ids.includes(id)||!Number.isInteger(a)||a<0||a>3)||s.flags.some(id=>!s.ids.includes(id)))throw new Error('未完成作答資料不正確。');
    if(s.optionOrder&&s.ids.some(id=>!Array.isArray(s.optionOrder[id])||s.optionOrder[id].length!==4||[...s.optionOrder[id]].sort().join('')!=='0123'))throw new Error('選項排列資料不正確。');
  }
  return data;
}
export function parseMemoryImport(text,questions) {
  if(typeof text!=='string'||text.length>5*1024*1024)throw new Error('檔案過大，請使用 5 MB 以下的 JSON 記憶備份。');
  let value;try{value=JSON.parse(text);}catch{throw new Error('無法讀取 JSON，原有記憶未變更。');}
  safeTree(value);
  // Also accept the original single-memory state, so the untouched legacy backup is recoverable.
  if(plain(value)&&value.format===undefined&&plain(value.stats)&&Array.isArray(value.history))return [{name:'舊版記憶（匯入）',data:validateMemoryData(value,questions)}];
  if(!plain(value)||value.format!==FORMAT||value.version!==1||!Array.isArray(value.profiles)||!value.profiles.length||value.profiles.length>100)throw new Error('不是支援的記憶備份檔。');
  return value.profiles.map(p=>{
    if(!plain(p))throw new Error('記憶卡資料不正確。');
    return {name:memoryName(p.name),data:validateMemoryData(p.data,questions),sourceId:typeof p.id==='string'?p.id:null,
      sourceDeviceId:typeof p.deviceId==='string'?p.deviceId:null};
  });
}

export class MemoryStore {
  constructor(storage,{idFactory=newId,now=Date.now,questions}={}) {
    this.storage=storage;this.idFactory=idFactory;this.now=now;this.questions=questions;
  }
  readJSON(key) {const raw=this.storage.getItem(key);if(raw===null)return null;return JSON.parse(raw);}
  profile(id) {
    const p=this.readJSON(PROFILE_PREFIX+id);
    if(!plain(p)||p.id!==id||!plain(p.data)||typeof p.name!=='string'||!Number.isInteger(p.revision))throw new Error('記憶卡無法讀取，原始資料仍保留在本機。');
    return p;
  }
  discover() {
    const records=[];
    for(let i=0;i<this.storage.length;i++) {
      const key=this.storage.key(i);if(!key?.startsWith(PROFILE_PREFIX))continue;
      try{records.push(this.profile(key.slice(PROFILE_PREFIX.length)));}catch{/* Preserve unreadable records; never delete them. */}
    }
    return records.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
  }
  manifest() {
    let m;try{m=this.readJSON(MEMORY_KEY);}catch{/* Recover the index from independent profile records. */}
    const profiles=this.discover();
    if(!profiles.length)throw new Error('尚未建立記憶卡。');
    return {version:2,deviceId:this.deviceId,activeId:profiles.some(p=>p.id===m?.activeId)?m.activeId:profiles[0].id,ids:profiles.map(p=>p.id)};
  }
  initialize() {
    let device=this.storage.getItem(DEVICE_KEY);
    if(!device){device=this.idFactory();this.storage.setItem(DEVICE_KEY,device);}this.deviceId=device;
    if(!this.discover().length) {
      // Never silently replace a corrupted profile or an earlier manifest with a blank HSUN.
      const hasRecords=Array.from({length:this.storage.length},(_,i)=>this.storage.key(i)).some(key=>key?.startsWith(PROFILE_PREFIX));
      if(hasRecords||this.storage.getItem(MEMORY_KEY)!==null)throw new Error('記憶索引無法復原，原始資料保留；請先匯出原始備份。');
      const raw=this.storage.getItem(LEGACY_KEY);
      if(raw!==null&&this.storage.getItem(BACKUP_KEY)===null)this.storage.setItem(BACKUP_KEY,raw);
      let data={stats:{},history:[],session:null,onboarded:false};
      if(raw!==null) {
        try{data=JSON.parse(raw);}catch{throw new Error('舊紀錄無法解析，已保留原文，未建立空白記憶覆蓋它。');}
        if(!plain(data))throw new Error('舊紀錄格式無法讀取，原文仍保留。');
      }
      const id=this.idFactory(),at=this.now();
      this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify({id,name:raw!==null?'HSUN':'我的記憶',deviceId:device,createdAt:at,updatedAt:at,revision:0,data}));
    }
    const manifest=this.manifest();this.storage.setItem(MEMORY_KEY,JSON.stringify(manifest));
    return this.profile(manifest.activeId);
  }
  list() {return this.discover();}
  active() {return this.profile(this.manifest().activeId);}
  activate(id) {
    const p=this.profile(id),m=this.manifest();m.activeId=id;
    this.storage.setItem(MEMORY_KEY,JSON.stringify(m));return p;
  }
  append(name,data,{sourceId=null,sourceDeviceId=null}={}) {
    const id=this.idFactory(),at=this.now();
    if(this.storage.getItem(PROFILE_PREFIX+id)!==null)throw new Error('記憶碼重複，未覆蓋任何記憶，請重試。');
    const p={id,name:memoryName(name),deviceId:this.deviceId,createdAt:at,updatedAt:at,revision:0,data:clone(data),sourceId,sourceDeviceId};
    this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify(p));
    return p;
  }
  create(name) {return this.append(name,{stats:{},history:[],session:null,onboarded:true});}
  save(id,data,expectedRevision) {
    const old=this.profile(id);if(old.revision!==expectedRevision)throw new MemoryConflictError();
    const cloud=old.cloud?{...old.cloud,pending:stableJSON(canonicalLearning(data))!==stableJSON(old.cloud.baseData)}:null;
    const next={...old,data:clone(data),...(cloud?{cloud}:{}),updatedAt:this.now(),revision:old.revision+1};
    this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify(next));return next;
  }
  rename(id,name) {
    const old=this.profile(id),next={...old,name:memoryName(name),updatedAt:this.now(),revision:old.revision+1};
    this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify(next));return next;
  }
  connectCloud(id,remote,upload=true) {
    const p=this.profile(id);
    if(p.cloud&&p.cloud.id!==remote.id)throw new Error('這張本機卡已連結其他共用 ID，未變更連結。');
    if(p.cloud)return p;
    return this.acceptCloud(id,remote,upload?emptyLearning():canonicalLearning(p.data));
  }
  acceptCloud(id,remote,baseData,{mutationId=null}={}) {
    const old=this.profile(id);
    if(old.cloud&&old.cloud.version>remote.version)return old;
    const data={...old.data,...mergeLearning(baseData||old.cloud?.baseData||emptyLearning(),old.data,remote.data)};
    const cloud={...old.cloud,id:remote.id,handle:remote.handle,version:remote.version,baseData:canonicalLearning(remote.data),
      pending:stableJSON(canonicalLearning(data))!==stableJSON(canonicalLearning(remote.data)),lastSyncedAt:this.now()};
    if(!mutationId||cloud.inFlight?.mutationId===mutationId)delete cloud.inFlight;
    const next={...old,data,cloud,updatedAt:this.now(),revision:old.revision+1};
    this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify(next));return next;
  }
  prepareCloudWrite(id,mutationId) {
    const old=this.profile(id);if(!old.cloud)throw new Error('這張卡尚未連結共用記憶。');
    if(old.cloud.inFlight)return old;
    const inFlight={mutationId,baseVersion:old.cloud.version,baseData:old.cloud.baseData,snapshot:canonicalLearning(old.data)};
    const next={...old,cloud:{...old.cloud,inFlight,pending:true},revision:old.revision+1};
    this.storage.setItem(PROFILE_PREFIX+id,JSON.stringify(next));return next;
  }
  export(ids) {
    return JSON.stringify({format:FORMAT,version:1,exportedAt:this.now(),deviceId:this.deviceId,
      profiles:(ids||this.list().map(p=>p.id)).map(id=>this.profile(id))},null,2);
  }
  import(text) {
    // Validate the entire bundle before writing; import always appends independent cards.
    const profiles=parseMemoryImport(text,this.questions);
    return profiles.map(p=>this.append(p.name,p.data,{sourceId:p.sourceId,sourceDeviceId:p.sourceDeviceId}));
  }
  rawBackup() {
    const entries={};for(let i=0;i<this.storage.length;i++) {
      const key=this.storage.key(i);if(key===LEGACY_KEY||key?.startsWith(MEMORY_KEY)||key===DEVICE_KEY)entries[key]=this.storage.getItem(key);
    }
    return JSON.stringify({format:'preflight-raw-backup',exportedAt:this.now(),entries},null,2);
  }
}
