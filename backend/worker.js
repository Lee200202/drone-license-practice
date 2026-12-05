import bank from '../data/questions.json' with {type:'json'};
import {validateMemoryData,parseMemoryImport} from '../memory.js';
import {canonicalLearning,cloudHandle,assertAppendOnly,learningPatch,stableJSON} from '../cloud-state.js';

const SITE='https://lee200202.github.io';
const MAX_BYTES=1536*1024;
const known=new Map(bank.questions.map(q=>[q.id,q]));
function response(request,value,status=200) {
  const origin=request.headers.get('Origin');
  return Response.json(value,{status,headers:{'Access-Control-Allow-Origin':origin===SITE||/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin||'')?origin:SITE,
    'Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Cache-Control':'no-store','Vary':'Origin'}});
}
function dto(row,full=true) {
  const data=full?JSON.parse(row.data_json):null;
  return {id:row.id,handle:row.handle,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,awaitingImport:!!row.awaiting_import,
    summary:{attempts:row.attempts_total,wrong:row.wrong_total,sessions:row.sessions_total,average:row.score_average},...(full?{data}: {})};
}
function summary(data) {
  return [Object.values(data.stats).reduce((n,s)=>n+s.attempts,0),Object.values(data.stats).reduce((n,s)=>n+s.wrong,0),
    data.history.length,data.history.length?Math.round(data.history.reduce((n,h)=>n+h.score,0)/data.history.length):null];
}
function validData(value) {
  const data=canonicalLearning(value);
  // Reuse local-backup validation, including dangerous JSON keys and official IDs.
  parseMemoryImport(JSON.stringify(data),bank.questions);validateMemoryData(data,bank.questions);
  for(const [id,event] of Object.entries(data.attemptEvents)) {
    if(!/^[A-Za-z0-9:._-]{1,160}$/.test(id)||!event||!known.has(event.q)||!Number.isInteger(event.answer)||event.answer<0||event.answer>3||
      event.correct!==(event.answer===known.get(event.q).answer)||!Number.isFinite(event.at)||event.at<0)throw new Error('作答事件格式不正確。');
  }
  for(const archived of Object.values(data.sessionArchive))validateMemoryData({stats:{},history:[],session:archived},bank.questions);
  if(new TextEncoder().encode(JSON.stringify(data)).length>MAX_BYTES)throw new Error('雲端記憶容量已達上限；本機作答仍保留，請先匯出備份。');
  return data;
}
async function body(request) {
  if(!request.headers.get('Content-Type')?.includes('application/json'))throw new Error('請使用 JSON 資料。');
  const length=Number(request.headers.get('Content-Length')||0);if(length>MAX_BYTES+65536)throw new Error('資料過大。');
  const reader=request.body?.getReader();if(!reader)throw new Error('缺少資料。');
  let size=0;const chunks=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES+65536){await reader.cancel();throw new Error('資料過大。');}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function getRow(db,id){return db.prepare('SELECT * FROM memories WHERE id=?').bind(id).first();}
export default {
  async fetch(request,env) {
    const url=new URL(request.url),path=url.pathname.replace(/\/$/,'');
    const origin=request.headers.get('Origin');
    if(origin&&origin!==SITE&&!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))return response(request,{error:'不支援的網站來源。'},403);
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':origin||SITE,'Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}});
    try {
      if(path==='/health'&&request.method==='GET')return response(request,{ok:true,service:'drone-license-memory',schema:1});
      if(path==='/memories'&&request.method==='GET') {
        const query=(url.searchParams.get('q')||'').normalize('NFKC').trim().toLocaleLowerCase('en-US').slice(0,80);
        const offset=Math.max(0,Math.min(100000,parseInt(url.searchParams.get('offset')||'0',10)||0));
        const rows=await env.DB.prepare('SELECT id,handle,version,created_at,updated_at,awaiting_import,attempts_total,wrong_total,sessions_total,score_average FROM memories WHERE instr(handle_key,?)>0 ORDER BY handle_key,id LIMIT 21 OFFSET ?').bind(query,offset).all();
        return response(request,{items:rows.results.slice(0,20).map(row=>dto(row,false)),nextOffset:rows.results.length>20?offset+20:null});
      }
      if(path==='/memories'&&request.method==='POST') {
        const input=await body(request),{handle,key}=cloudHandle(input.handle),data=validData(input.data||{}),id=crypto.randomUUID(),now=Date.now();
        const json=JSON.stringify(data),mutation=crypto.randomUUID();
        try {
          await env.DB.batch([
            env.DB.prepare('INSERT INTO memories(id,handle,handle_key,data_json,created_at,updated_at,attempts_total,wrong_total,sessions_total,score_average) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,handle,key,json,now,now,...summary(data)),
            env.DB.prepare('INSERT INTO memory_versions(memory_id,version,mutation_id,patch_json,created_at) VALUES(?,1,?,?,?)').bind(id,mutation,json,now)
          ]);
        }catch(error){if(/UNIQUE constraint.*handle_key/i.test(error.message))return response(request,{error:'這個命名 ID 已存在，請選用其他名稱，或搜尋後直接使用既有記憶。',code:'HANDLE_TAKEN'},409);throw error;}
        return response(request,{memory:dto(await getRow(env.DB,id))},201);
      }
      const match=path.match(/^\/memories\/([A-Za-z0-9-]{1,80})(?:\/(versions))?$/);
      if(match) {
        const id=match[1],oldRow=await getRow(env.DB,id);if(!oldRow)return response(request,{error:'找不到這份記憶。'},404);
        if(request.method==='GET'&&match[2]==='versions') {
          const rows=await env.DB.prepare('SELECT version,mutation_id,created_at FROM memory_versions WHERE memory_id=? ORDER BY version DESC LIMIT 50').bind(id).all();
          return response(request,{items:rows.results});
        }
        if(request.method==='GET')return response(request,{memory:dto(oldRow)});
        if(request.method==='PUT'&&!match[2]) {
          const input=await body(request);
          if(!Number.isSafeInteger(input.baseVersion)||input.baseVersion<1||!/^[-a-zA-Z0-9_]{8,100}$/.test(input.mutationId||''))throw new Error('同步版本或請求編號不正確。');
          const applied=await env.DB.prepare('SELECT version FROM memory_versions WHERE memory_id=? AND mutation_id=?').bind(id,input.mutationId).first();
          if(applied)return response(request,{memory:dto(await getRow(env.DB,id)),appliedVersion:applied.version});
          if(oldRow.version!==input.baseVersion)return response(request,{error:'記憶已更新，請合併後重試。',code:'VERSION_CONFLICT',memory:dto(oldRow)},409);
          const old=JSON.parse(oldRow.data_json),next=validData(input.data);assertAppendOnly(old,next);
          if(stableJSON(old)===stableJSON(next))return response(request,{memory:dto(oldRow),appliedVersion:oldRow.version});
          const now=Date.now(),patch=JSON.stringify(learningPatch(old,next));
          const results=await env.DB.batch([
            env.DB.prepare('INSERT INTO memory_versions(memory_id,version,mutation_id,patch_json,created_at) SELECT id,version+1,?,?,? FROM memories WHERE id=? AND version=?').bind(input.mutationId,patch,now,id,input.baseVersion),
            env.DB.prepare('UPDATE memories SET data_json=?,version=version+1,updated_at=?,awaiting_import=0,attempts_total=?,wrong_total=?,sessions_total=?,score_average=? WHERE id=? AND version=?').bind(JSON.stringify(next),now,...summary(next),id,input.baseVersion)
          ]);
          const current=await getRow(env.DB,id);
          if(results[0].meta.changes!==1)return response(request,{error:'記憶已更新，請合併後重試。',code:'VERSION_CONFLICT',memory:dto(current)},409);
          return response(request,{memory:dto(current),appliedVersion:input.baseVersion+1});
        }
        return response(request,{error:'不提供刪除、清空或變更命名 ID 的操作。'},405);
      }
      return response(request,{error:'找不到這個功能。'},404);
    }catch(error) {
      const databaseError=/D1_|SQLITE|constraint|database/i.test(error.message||'');
      return response(request,{error:databaseError?'資料庫暫時無法完成操作，請稍後重試。':error.message||'請求無法處理。'},databaseError?503:400);
    }
  }
};
