import { shuffle } from './engine.js';

const LEVELS = ['easy','basic','hard'];
const DAY = 86400000;
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const nonnegative = value => Number.isFinite(value) && value>=0 ? value : 0;
const isSeen = (q,stats) => stats[q.id]?.attempts>0;
const levelOf = (q,difficulty) => LEVELS.includes(difficulty[q.id]?.level) ? difficulty[q.id].level : 'basic';

// A local heuristic inspired by spaced retrieval, not a fitted recall probability or SM-2.
export function reviewWeight(stat, now = Date.now()) {
  const attempts = Math.max(1,nonnegative(stat?.attempts));
  const wrong = Math.min(attempts,nonnegative(stat?.wrong));
  const correct = attempts-wrong;
  const streak = clamp(nonnegative(stat?.correctStreak),0,12);
  const errorRate = (wrong+1)/(attempts+2);
  const need = 1+6*errorRate+(stat?.lastWrong?5:0)+3/Math.sqrt(attempts);
  const mastery = 1+0.75*streak+0.3*correct;
  let timing = 1;
  const last = stat?.lastAnsweredAt, due = stat?.nextReviewAt;
  if(Number.isFinite(last) && last>=0 && Number.isFinite(due) && due>last) {
    timing = now<due ? 0.15+0.85*clamp((now-last)/(due-last),0,1)
      : 1+Math.min(3,Math.log2(1+Math.max(0,now-due)/DAY));
  }
  return Math.max(0.01,need/mastery*timing);
}

function eligiblePool(pool,stats,scope) {
  return pool.filter(q => scope==='new' ? !isSeen(q,stats) : scope==='wrong' ? stats[q.id]?.wrong>0 : true);
}

// Minimize squared differences from equal difficulty counts subject to both availability
// and the exact new/review quotas. Quota feasibility is checked jointly, not greedily.
function allocateDifficulty(capacities,count,reviewCount,random) {
  let best=null, bestCost=Infinity, ties=0;
  for(let easy=0;easy<=Math.min(count,capacities[0].total);easy++) {
    for(let basic=0;basic<=Math.min(count-easy,capacities[1].total);basic++) {
      const hard=count-easy-basic;
      if(hard>capacities[2].total) continue;
      const totals=[easy,basic,hard];
      const lower=totals.map((n,i)=>Math.max(0,n-capacities[i].fresh));
      const upper=totals.map((n,i)=>Math.min(n,capacities[i].review));
      if(lower.reduce((a,b)=>a+b,0)>reviewCount || upper.reduce((a,b)=>a+b,0)<reviewCount) continue;
      const cost=easy*easy+basic*basic+hard*hard;
      if(cost<bestCost) {bestCost=cost;best={totals,lower,upper};ties=1;}
      else if(cost===bestCost) {ties++;if(random()<1/ties)best={totals,lower,upper};}
    }
  }
  if(!best) throw new Error('No feasible difficulty allocation');
  return best;
}

export function planLearning(pool,stats,difficulty,options={},random=Math.random) {
  const scope=options.scope||'all';
  const eligible=eligiblePool(pool,stats,scope);
  const requestedCount=Number.isFinite(options.count)?Math.max(0,Math.floor(options.count)):20;
  const count=Math.min(requestedCount,eligible.length);
  const newAvailable=eligible.filter(q=>!isSeen(q,stats)).length;
  const reviewAvailable=eligible.length-newAvailable;
  // old <= new/2 implies old <= floor(total/3). If new questions run out,
  // use every remaining new question and backfill reviews as the user requested.
  const reviewCount=scope==='new'?0:scope==='wrong'?count:
    Math.max(Math.min(Math.floor(count/3),reviewAvailable),count-newAvailable);
  const newCount=count-reviewCount;
  const capacities=LEVELS.map(level=>{
    const group=eligible.filter(q=>levelOf(q,difficulty)===level);
    const fresh=group.filter(q=>!isSeen(q,stats)).length;
    return {level,fresh,review:group.length-fresh,total:group.length};
  });
  const allocation=allocateDifficulty(capacities,count,reviewCount,random);
  const levels=Object.fromEntries(LEVELS.map((level,i)=>[level,allocation.totals[i]]));
  const targetLevels=options.difficulty && options.difficulty!=='all' ? [options.difficulty] : LEVELS;
  const targetCounts=targetLevels.map(level=>levels[level]);
  return {algorithm:'balanced-spaced-v1',scope,requestedCount,count,newCount,reviewCount,newAvailable,reviewAvailable,
    ratioRelaxed:scope==='all' && reviewCount>newCount/2,
    balanceLimited:Math.max(...targetCounts)-Math.min(...targetCounts)>1,levels,
    quotas:LEVELS.map((level,i)=>({level,count:allocation.totals[i],reviewMin:allocation.lower[i],reviewMax:allocation.upper[i]}))};
}

function weightedRanking(items,stats,now,random) {
  // Exponential-race weighted sampling without replacement. Keep every item possible.
  return items.map(q=>({q,key:-Math.log(clamp(random(),Number.EPSILON,1-Number.EPSILON))/reviewWeight(stats[q.id],now)}))
    .sort((a,b)=>a.key-b.key);
}

export function selectLearning(pool,stats,difficulty,options={},now=Date.now(),random=Math.random) {
  const plan=planLearning(pool,stats,difficulty,options,random);
  const eligible=eligiblePool(pool,stats,plan.scope);
  const groups=plan.quotas.map(quota=>{
    const items=eligible.filter(q=>levelOf(q,difficulty)===quota.level);
    return {...quota,reviews:weightedRanking(items.filter(q=>isSeen(q,stats)),stats,now,random),
      fresh:shuffle(items.filter(q=>!isSeen(q,stats)),random),chosenReviews:quota.reviewMin};
  });
  let remaining=plan.reviewCount-groups.reduce((sum,g)=>sum+g.chosenReviews,0);
  while(remaining>0) {
    const candidates=groups.filter(g=>g.chosenReviews<g.reviewMax);
    candidates.sort((a,b)=>a.reviews[a.chosenReviews].key-b.reviews[b.chosenReviews].key);
    if(!candidates.length) throw new Error('Review quota cannot be filled');
    candidates[0].chosenReviews++; remaining--;
  }
  const selected=groups.flatMap(g=>[
    ...g.reviews.slice(0,g.chosenReviews).map(item=>item.q),...g.fresh.slice(0,g.count-g.chosenReviews)
  ]);
  return {questions:shuffle(selected,random),plan};
}
