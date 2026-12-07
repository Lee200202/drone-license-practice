import {canonicalLearning,emptyLearning,cloudHandle} from './cloud-state.js';

export class CloudAPIError extends Error {
  constructor(message,status=0,payload={}){super(message);this.status=status;this.payload=payload;}
}
export class CloudClient {
  constructor(store,{url,fetchFn=(...args)=>globalThis.fetch(...args),onChange=()=>{},onStatus=()=>{},idFactory=()=>crypto.randomUUID(),schedule=(fn,ms)=>setTimeout(fn,ms),cancel=timer=>clearTimeout(timer)}={}) {
    this.store=store;this.url=url?.replace(/\/$/,'');this.fetchFn=fetchFn;this.onChange=onChange;this.onStatus=onStatus;
    this.idFactory=idFactory;this.schedule=schedule;this.cancel=cancel;this.running=new Map();this.timers=new Map();
  }
  async request(path,{method='GET',data}={}) {
    if(!this.url)throw new CloudAPIError('共用記憶服務尚未設定。');
    let response;
    try{response=await this.fetchFn(this.url+path,{method,headers:data?{'Content-Type':'application/json'}:{},...(data?{body:JSON.stringify(data)}:{})});}
    catch{throw new CloudAPIError('暫時離線；作答已保留在本機，恢復連線後會重試。');}
    let value;try{value=await response.json();}catch{throw new CloudAPIError('同步服務暫時無法讀取，請稍後重試。',response.status);}
    if(!response.ok)throw new CloudAPIError(value.error||'無法完成同步。',response.status,value);
    return value;
  }
  list(query='',offset=0){return this.request(`/memories?q=${encodeURIComponent(query)}&offset=${offset}`);}
  async get(id){const value=await this.request('/memories/'+encodeURIComponent(id));if(!value.memory)throw new CloudAPIError('記憶資料格式不正確。');return value.memory;}
  async create(handle,data=emptyLearning()) {
    cloudHandle(handle);
    const value=await this.request('/memories',{method:'POST',data:{handle,data:canonicalLearning(data)}});
    return value.memory;
  }
  async publish(localId,handle) {
    const p=this.store.profile(localId),remote=await this.create(handle,p.data);
    const connected=this.store.connectCloud(localId,remote,false);this.onChange(connected);
    if(connected.cloud.pending)return this.sync(localId);
    this.onStatus(localId,'synced');return connected;
  }
  async join(cloudId) {
    const remote=await this.get(cloudId);
    let local=this.store.list().find(p=>p.cloud?.id===cloudId);
    if(local) {
      if(local.cloud.pending||local.cloud.inFlight)await this.sync(local.id);
      local=this.store.acceptCloud(local.id,remote,this.store.profile(local.id).cloud.baseData);
    } else {
      local=this.store.append(remote.handle,remote.data);
      local=this.store.connectCloud(local.id,remote,false);
    }
    this.onChange(local);return local;
  }
  async bootstrapHSUN() {
    const local=this.store.list().find(p=>p.name.normalize('NFKC').toLowerCase()==='hsun');
    if(!local||local.cloud||local.sourceId)return local;
    const directory=await this.list('HSUN');
    const item=directory.items?.find(p=>cloudHandle(p.handle).key==='hsun');
    const remote=item?await this.get(item.id):await this.create('HSUN');
    if(this.store.profile(local.id).cloud){await this.sync(local.id);return this.store.profile(local.id);}
    if(!remote.awaitingImport&&(remote.summary?.attempts||remote.summary?.sessions)) {
      this.onStatus(local.id,'local','共用 HSUN 已有紀錄。本機資料仍保留，請搜尋並選取雲端 HSUN，或用新的唯一 ID 公開這張卡。');
      return local;
    }
    const connected=this.store.connectCloud(local.id,remote,true);this.onChange(connected);await this.sync(local.id);return this.store.profile(local.id);
  }
  enqueue(id) {
    if(!this.store.profile(id).cloud)return;
    if(this.timers.has(id))this.cancel(this.timers.get(id));
    this.timers.set(id,this.schedule(()=>{this.timers.delete(id);this.sync(id).catch(()=>{});},650));
    this.onStatus(id,'pending');
  }
  sync(id) {
    if(this.running.has(id))return this.running.get(id);
    const promise=this.performSync(id).finally(()=>this.running.delete(id));this.running.set(id,promise);return promise;
  }
  async performSync(id) {
    this.onStatus(id,'syncing');
    try {
      for(let round=0;round<5;round++) {
        let local=this.store.profile(id);if(!local.cloud)return local;
        if(!local.cloud.pending&&!local.cloud.inFlight) {
          const remote=await this.get(local.cloud.id);
          if(remote.version>local.cloud.version){local=this.store.acceptCloud(id,remote,local.cloud.baseData);this.onChange(local);}
          if(!local.cloud.pending){this.onStatus(id,'synced');return local;}
        }
        local=this.store.prepareCloudWrite(id,this.idFactory());this.onChange(local);
        const flight=local.cloud.inFlight;
        try {
          const result=await this.request('/memories/'+encodeURIComponent(local.cloud.id),{method:'PUT',data:{baseVersion:flight.baseVersion,mutationId:flight.mutationId,data:flight.snapshot}});
          if(!result.memory)throw new CloudAPIError('同步回應格式不正確。');
          // snapshot has already been acknowledged by the server; rebase any answers
          // entered while the request was in flight without counting that snapshot twice.
          local=this.store.acceptCloud(id,result.memory,flight.snapshot,{mutationId:flight.mutationId});this.onChange(local);
          if(!local.cloud.pending){this.onStatus(id,'synced');return local;}
        }catch(error) {
          if(error.status===409&&error.payload.memory) {
            local=this.store.acceptCloud(id,error.payload.memory,flight.baseData,{mutationId:flight.mutationId});this.onChange(local);continue;
          }
          throw error;
        }
      }
      this.onStatus(id,'pending');return this.store.profile(id);
    }catch(error){this.onStatus(id,'offline',error.message);throw error;}
  }
}
