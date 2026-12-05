import {updateStats} from './engine.js';
const copy=value=>JSON.parse(JSON.stringify(value));
export const emptyLearning=()=>({stats:{},history:[],session:null,onboarded:true,attemptEvents:{},sessionArchive:{}});
export function recordLearningAttempt(state,session,question,answer,at=Date.now()) {
  if(!Number.isInteger(answer)||answer<0||answer>3)return state;
  const sessionId=session?.id||(session?`${session.mode}-${session.startedAt}`:crypto.randomUUID());
  const id=`${sessionId}:${question.id}`;
  if(state.attemptEvents?.[id])return state;
  return {...state,stats:updateStats(state.stats||{},question,answer,at),attemptEvents:{...state.attemptEvents,
    [id]:{q:question.id,sessionId,answer,correct:answer===question.answer,at}}};
}
export function stableJSON(value) {
  if(Array.isArray(value))return '['+value.map(stableJSON).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>JSON.stringify(k)+':'+stableJSON(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
function hash(text) {let h=2166136261;for(const c of text)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0).toString(16);}
export function canonicalLearning(data={}) {
  return {stats:copy(data.stats||{}),history:copy(data.history||[]),session:copy(data.session||null),onboarded:!!data.onboarded,
    attemptEvents:copy(data.attemptEvents||{}),sessionArchive:copy(data.sessionArchive||{})};
}
function histories(...arrays) {
  const result=new Map();
  for(const array of arrays) {
    const occurrences=new Map();
    for(const h of array||[]) {
      const fingerprint=`${h.mode}-${h.at}-${h.count}-${h.score}`,n=occurrences.get(fingerprint)||0;
      occurrences.set(fingerprint,n+1);const id=h.id||`legacy-${fingerprint}-${n}`;
      result.set(id,{...h,id});
    }
  }
  return [...result.values()].sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id));
}
export function historyIdentity(h,index=0) {return h.id||`legacy-${h.mode}-${h.at}-${h.count}-${h.score}-${index}`;}
function mergeSession(local,remote,archive) {
  if(!local)return remote?copy(remote):null;if(!remote)return copy(local);
  const key=s=>s.id||`${s.mode}-${s.startedAt}`;
  const archiveVariant=s=>{archive[`${key(s)}-${hash(stableJSON(s))}`]=copy(s);};
  if(key(local)!==key(remote)) {
    const chosen=local.startedAt>remote.startedAt?local:remote;archiveVariant(chosen===local?remote:local);return copy(chosen);
  }
  if(local.finished||remote.finished) {
    const chosen=remote.finished?remote:local;
    if(stableJSON(local)!==stableJSON(remote))archiveVariant(chosen===local?remote:local);
    return copy(chosen);
  }
  const merged={...remote,...local,answers:{...remote.answers,...local.answers},flags:[...new Set([...(remote.flags||[]),...(local.flags||[])])],
    optionOrder:copy(remote.optionOrder||local.optionOrder)};
  for(const id of Object.keys(local.answers||{}))if(remote.answers?.[id]!==undefined&&remote.answers[id]!==local.answers[id])archiveVariant(remote);
  return merged;
}
export function mergeLearning(baseData,localData,remoteData) {
  const base=canonicalLearning(baseData),local=canonicalLearning(localData),remote=canonicalLearning(remoteData);
  const duplicate={};
  for(const [id,event] of Object.entries(local.attemptEvents))if(!base.attemptEvents[id]&&remote.attemptEvents[id]) {
    const item=duplicate[event.q]||(duplicate[event.q]={attempts:0,wrong:0});item.attempts++;item.wrong+=Number(!event.correct);
  }
  const stats={};
  for(const id of new Set([...Object.keys(remote.stats),...Object.keys(local.stats)])) {
    const b=base.stats[id]||{attempts:0,wrong:0},l=local.stats[id]||b,r=remote.stats[id]||b,d=duplicate[id]||{attempts:0,wrong:0};
    const attempts=(r.attempts||0)+Math.max(0,(l.attempts||0)-(b.attempts||0)-d.attempts);
    const wrong=(r.wrong||0)+Math.max(0,(l.wrong||0)-(b.wrong||0)-d.wrong);
    const latest=!remote.stats[id]?l:duplicate[id]&&attempts===(r.attempts||0)?r:(l.lastAnsweredAt||0)>(r.lastAnsweredAt||0)?l:r;
    stats[id]={...copy(latest),attempts,wrong:Math.min(wrong,attempts)};
  }
  const archive={...base.sessionArchive,...remote.sessionArchive,...local.sessionArchive};
  // A deliberate local completion/discard may set session=null. Preserve the remote
  // session as an archive rather than silently throwing away a second device's work.
  let session;
  if(stableJSON(local.session)===stableJSON(base.session))session=copy(remote.session);
  else if(stableJSON(remote.session)===stableJSON(base.session))session=copy(local.session);
  else if(local.session===null&&base.session&&stableJSON(base.session)!==stableJSON(remote.session)) {
    if(remote.session)archive[`remote-${hash(stableJSON(remote.session))}`]=copy(remote.session);session=null;
  } else if(local.session===null&&base.session)session=null;
  else session=mergeSession(local.session,remote.session,archive);
  if(session) {
    const sessionId=session.id||`${session.mode}-${session.startedAt}`;
    for(const event of Object.values(remote.attemptEvents))if(event.sessionId===sessionId)session.answers[event.q]=event.answer;
  }
  return {stats,history:histories(base.history,local.history,remote.history),session,onboarded:local.onboarded||remote.onboarded,
    attemptEvents:{...local.attemptEvents,...remote.attemptEvents},sessionArchive:archive};
}
export function cloudHandle(value) {
  if(typeof value!=='string')throw new Error('請輸入命名 ID。');
  const handle=value.normalize('NFKC').trim().replace(/\s+/g,' ');
  if(!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(handle))throw new Error('命名 ID 需為 1–40 個字，可用中英文、數字、空格、點、底線與連字號。');
  return {handle,key:handle.toLocaleLowerCase('en-US')};
}
export function assertAppendOnly(old,next) {
  for(const [id,s] of Object.entries(old.stats)) {
    const n=next.stats[id];if(!n||n.attempts<s.attempts||n.wrong<s.wrong||n.attempts-n.wrong<s.attempts-s.wrong)throw new Error('同步不可減少或清空既有作答紀錄。');
  }
  const normalized=histories(old.history),newMap=new Map(histories(next.history).map(h=>[h.id,stableJSON(h)]));
  for(const h of normalized)if(newMap.get(h.id)!==stableJSON(h))throw new Error('同步不可刪除或修改既有成績。');
  for(const [id,e] of Object.entries(old.attemptEvents))if(!next.attemptEvents[id]||stableJSON(next.attemptEvents[id])!==stableJSON(e))throw new Error('同步不可修改已提交的作答事件。');
  for(const [id,s] of Object.entries(old.sessionArchive))if(!next.sessionArchive[id]||stableJSON(next.sessionArchive[id])!==stableJSON(s))throw new Error('同步不可刪除已保留的作答。');
}
export function learningPatch(old,next) {
  const patch={};
  for(const name of ['stats','attemptEvents','sessionArchive']) {
    const changed={};for(const [id,value] of Object.entries(next[name]||{}))if(stableJSON(value)!==stableJSON(old[name]?.[id]))changed[id]=value;
    if(Object.keys(changed).length)patch[name]=changed;
  }
  const known=new Set(histories(old.history).map(h=>h.id)),added=histories(next.history).filter(h=>!known.has(h.id));
  if(added.length)patch.history=added;
  if(stableJSON(old.session)!==stableJSON(next.session))patch.session=next.session;
  if(old.onboarded!==next.onboarded)patch.onboarded=next.onboarded;
  return patch;
}
