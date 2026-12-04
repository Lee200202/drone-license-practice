const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
export function dayKey(at) {
  if(!Number.isFinite(at)||Math.abs(at)>8640000000000000)return null;
  const parts=dayFormatter.formatToParts(new Date(at));
  const get=type=>parts.find(p=>p.type===type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function learningInsights(state,difficulty,now=Date.now()) {
  const days={},bins=[0,0,0,0,0],levels={easy:{attempts:0,correct:0},basic:{attempts:0,correct:0},hard:{attempts:0,correct:0}};
  let sessions=0,scoreSum=0;
  for(const h of state.history||[]) {
    const key=dayKey(h.at);if(!key||!Number.isFinite(h.score)||h.score<0||h.score>100)continue;
    const day=days[key]||(days[key]={count:0,best:0});day.count++;day.best=Math.max(day.best,h.score);
    bins[Math.min(4,Math.floor(h.score/20))]++;sessions++;scoreSum+=h.score;
  }
  for(const [id,s] of Object.entries(state.stats||{})) {
    const level=levels[difficulty[id]?.level];if(!level||!Number.isSafeInteger(s.attempts)||!Number.isSafeInteger(s.wrong)||s.wrong<0||s.attempts<s.wrong)continue;
    level.attempts+=s.attempts;level.correct+=s.attempts-s.wrong;
  }
  const today=dayKey(now),todayUTC=Date.parse(today+'T00:00:00Z');
  const weekday=(new Date(todayUTC).getUTCDay()+6)%7,start=todayUTC-(364+weekday)*86400000;
  const cells=Array.from({length:371},(_,i)=>{
    const date=new Date(start+i*86400000).toISOString().slice(0,10),value=days[date]||{count:0,best:0};
    return {date,...value,future:date>today};
  });
  const yearSessions=cells.filter(c=>!c.future).reduce((sum,c)=>sum+c.count,0);
  for(const level of Object.values(levels))level.rate=level.attempts?Math.round(level.correct/level.attempts*100):null;
  return {days,bins,levels,cells,today,sessions,yearSessions,average:sessions?Math.round(scoreSum/sessions):null};
}
