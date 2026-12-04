import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeSession,validSession,grade,updateStats} from '../engine.js';
import {planLearning,selectLearning,reviewWeight} from '../scheduler.js';

const DAY=86400000, NOW=100*DAY;
const LEVELS=['easy','basic','hard'];
function rng(seed=1) {
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
}
function fixture(fresh=[20,20,20],review=[20,20,20]) {
  const pool=[],stats={},difficulty={};
  for(let i=0;i<3;i++) for(const [type,count] of [['new',fresh[i]],['old',review[i]]]) {
    for(let j=0;j<count;j++) {
      const id=`${LEVELS[i]}-${type}-${j}`;
      pool.push({id,chapter:i+1,answer:0,options:['yes','no','other','none']});
      difficulty[id]={level:LEVELS[i]};
      if(type==='old') stats[id]={attempts:2,wrong:1,lastWrong:true};
    }
  }
  return {pool,stats,difficulty};
}
function select(f,options,seed=1) {return selectLearning(f.pool,f.stats,f.difficulty,options,NOW,rng(seed));}
function verify(f,result) {
  const {questions,plan}=result;
  assert.equal(questions.length,plan.count);
  assert.equal(new Set(questions.map(q=>q.id)).size,questions.length);
  assert.ok(questions.every(q=>f.pool.some(p=>p.id===q.id)));
  const old=questions.filter(q=>f.stats[q.id]?.attempts>0).length;
  assert.equal(old,plan.reviewCount);assert.equal(questions.length-old,plan.newCount);
  for(const level of LEVELS) assert.equal(questions.filter(q=>f.difficulty[q.id].level===level).length,plan.levels[level]);
  if(plan.scope==='all'&&!plan.ratioRelaxed) assert.ok(old<=(questions.length-old)/2);
  if(plan.ratioRelaxed) assert.equal(plan.newCount,plan.newAvailable,'use all remaining new questions before backfilling');
}
test('cold start balances 20 new questions across all three levels',()=>{
  const f=fixture([20,20,20],[0,0,0]),result=select(f,{count:20,scope:'all'});
  verify(f,result);assert.equal(result.plan.newCount,20);
  assert.deepEqual(Object.values(result.plan.levels).sort(),[6,7,7]);
  assert.equal(result.plan.ratioRelaxed,false);assert.equal(result.plan.balanceLimited,false);
});
test('mixed practice enforces old <= new/2 and balances levels together',()=>{
  const f=fixture(),result=select(f,{count:30,scope:'all'});
  verify(f,result);assert.equal(result.plan.newCount,20);assert.equal(result.plan.reviewCount,10);
  assert.deepEqual(Object.values(result.plan.levels),[10,10,10]);
});
test('20-question exam selection retains its rules, stable choices and valid saved session',()=>{
  const bank=JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
  const difficulty=JSON.parse(readFileSync(new URL('../data/difficulty.json',import.meta.url))).questions;
  const stats=Object.fromEntries(bank.questions.filter((_,i)=>i%2).map(q=>[q.id,{attempts:2,wrong:1,lastWrong:true}]));
  const {questions,plan}=selectLearning(bank.questions,stats,difficulty,{count:20,scope:'all'},NOW,rng());
  const s=makeSession(questions,'exam',20,NOW);s.selection=plan;
  assert.equal(s.ids.length,20);assert.equal(s.deadline,NOW+30*60000);
  assert.equal(plan.newCount,14);assert.equal(plan.reviewCount,6);
  assert.deepEqual(Object.values(plan.levels).sort(),[6,7,7]);
  assert.ok(validSession(JSON.parse(JSON.stringify(s)),bank.questions));
  const lookup=new Map(questions.map(q=>[q.id,q]));
  for(const id of s.ids.slice(0,16))s.answers[id]=lookup.get(id).answer;
  assert.equal(grade(s,bank.questions).score,80);
});
test('when new questions are insufficient, use all new ones and flag the exception',()=>{
  const f=fixture([1,2,1],[20,20,20]),result=select(f,{count:20,scope:'all'});
  verify(f,result);assert.equal(result.plan.newCount,4);assert.equal(result.plan.reviewCount,16);
  assert.equal(result.plan.ratioRelaxed,true);assert.equal(result.plan.count,20);
  assert.deepEqual(Object.values(result.plan.levels).sort(),[6,7,7]);
});
test('after new questions are exhausted, all-review sessions remain possible and balanced',()=>{
  const f=fixture([0,0,0],[20,20,20]),result=select(f,{count:20,scope:'all'});
  verify(f,result);assert.equal(result.plan.newCount,0);assert.equal(result.plan.reviewCount,20);
  assert.equal(result.plan.ratioRelaxed,true);assert.equal(result.plan.balanceLimited,false);
});
test('the optimizer finds balanced quotas where greedy new allocation would fail',()=>{
  const f=fixture([2,20,20],[20,0,0]),result=select(f,{count:30,scope:'all'});
  verify(f,result);assert.deepEqual(Object.values(result.plan.levels),[10,10,10]);
  assert.equal(result.plan.reviewCount,10);assert.equal(result.plan.balanceLimited,false);
});
test('infeasible difficulty balance is reported while a feasible new/old cap remains strict',()=>{
  const f=fixture([20,0,0],[0,20,20]),result=select(f,{count:20,scope:'all'});
  verify(f,result);assert.deepEqual(result.plan.levels,{easy:14,basic:3,hard:3});
  assert.equal(result.plan.ratioRelaxed,false);assert.equal(result.plan.balanceLimited,true);
});
test('explicit new-only, wrong-only and single-difficulty selections retain their meaning',()=>{
  const f=fixture();
  f.stats['easy-old-0']={attempts:4,wrong:1,lastWrong:false};
  f.stats['easy-old-1']={attempts:4,wrong:0,lastWrong:false};
  const fresh=select(f,{count:20,scope:'new'});verify(f,fresh);
  assert.ok(fresh.questions.every(q=>!f.stats[q.id]));
  const wrong=select(f,{count:120,scope:'wrong'});verify(f,wrong);
  assert.equal(wrong.plan.ratioRelaxed,false);assert.equal(wrong.questions.length,59);
  assert.ok(wrong.questions.every(q=>f.stats[q.id]?.wrong>0));
  assert.ok(wrong.questions.some(q=>q.id==='easy-old-0'));
  const hard={...f,pool:f.pool.filter(q=>f.difficulty[q.id].level==='hard')};
  const single=select(hard,{count:20,scope:'all',difficulty:'hard'});verify(hard,single);
  assert.ok(single.questions.every(q=>hard.difficulty[q.id].level==='hard'));
  assert.equal(single.plan.balanceLimited,false);
});
test('empty pools, small requests and full-bank requests do not produce duplicate or phantom items',()=>{
  const empty=fixture([0,0,0],[0,0,0]);verify(empty,select(empty,{count:20,scope:'all'}));
  const f=fixture([1,1,1],[1,1,1]);
  for(const count of [0,1,2,3,4,5,6,20,388])verify(f,select(f,{count,scope:'all'},count+1));
  assert.equal(select(f,{count:388,scope:'all'}).questions.length,6);
});
test('randomized pool shortages preserve exact status and difficulty quotas over 300 scenarios',()=>{
  const random=rng(617);
  for(let i=0;i<300;i++) {
    const fresh=LEVELS.map(()=>Math.floor(random()*12)),old=LEVELS.map(()=>Math.floor(random()*12));
    const f=fixture(fresh,old),result=select(f,{count:1+Math.floor(random()*60),scope:'all'},i+1);
    verify(f,result);
    const preview=planLearning(f.pool,f.stats,f.difficulty,{count:result.plan.requestedCount,scope:'all'},rng(i+10));
    assert.equal(preview.count,result.plan.count);assert.equal(preview.newCount,result.plan.newCount);
    assert.equal(preview.ratioRelaxed,result.plan.ratioRelaxed);assert.equal(preview.balanceLimited,result.plan.balanceLimited);
  }
});
test('recent errors and rarely practiced items outweigh repeatedly mastered items',()=>{
  const weak={attempts:2,wrong:2,lastWrong:true};
  const little={attempts:1,wrong:0,lastWrong:false};
  const mastered={attempts:20,wrong:0,lastWrong:false,correctStreak:8};
  assert.ok(reviewWeight(weak,NOW)>reviewWeight(little,NOW));
  assert.ok(reviewWeight(little,NOW)>3*reviewWeight(mastered,NOW));
  const scheduled={...little,lastAnsweredAt:NOW,nextReviewAt:NOW+DAY};
  assert.ok(reviewWeight(scheduled,NOW+2*DAY)>reviewWeight(scheduled,NOW));
});
test('weighted random sampling favors weak items but still permits mastered items',()=>{
  const f=fixture([0,0,0],[0,0,2]),[weak,mastered]=f.pool;
  f.stats[weak.id]={attempts:2,wrong:2,lastWrong:true};
  f.stats[mastered.id]={attempts:20,wrong:0,lastWrong:false,correctStreak:5};
  const random=rng(321);let weakCount=0;
  for(let i=0;i<2000;i++) {
    const result=selectLearning(f.pool,f.stats,f.difficulty,{count:1,scope:'all',difficulty:'hard'},NOW,random);
    if(result.questions[0].id===weak.id)weakCount++;
  }
  assert.ok(weakCount>1600);assert.ok(weakCount<2000,'mastered questions are reduced, never permanently removed');
});
test('correct spaced reviews expand intervals, immediate retries do not advance them, errors reset',()=>{
  const q={id:'q',answer:0};let stats={};
  stats=updateStats(stats,q,1,NOW);
  assert.equal(stats.q.nextReviewAt,NOW+10*60000);assert.equal(stats.q.reviewLevel,0);
  stats=updateStats(stats,q,0,NOW+60000);
  assert.equal(stats.q.reviewLevel,1);const due=stats.q.nextReviewAt;
  stats=updateStats(stats,q,0,NOW+120000);
  assert.equal(stats.q.reviewLevel,1);assert.equal(stats.q.nextReviewAt,due);
  assert.equal(stats.q.correctStreak,2);assert.equal(stats.q.wrong,1);
  stats=updateStats(stats,q,0,due);
  assert.equal(stats.q.reviewLevel,2);assert.equal(stats.q.nextReviewAt,due+3*DAY);
  for(let i=0;i<6;i++)stats=updateStats(stats,q,0,stats.q.nextReviewAt);
  assert.equal(stats.q.reviewLevel,5);assert.equal(stats.q.nextReviewAt-stats.q.lastAnsweredAt,30*DAY);
  const failAt=stats.q.lastAnsweredAt+1000;stats=updateStats(stats,q,1,failAt);
  assert.equal(stats.q.correctStreak,0);assert.equal(stats.q.reviewLevel,0);assert.equal(stats.q.nextReviewAt,failAt+10*60000);
  assert.equal(stats.q.wrong,2);
});
test('legacy records retain all counters and start timing only on the next real answer',()=>{
  const stats={q:{attempts:10,wrong:3,lastWrong:false,lastAnswer:0}},before=structuredClone(stats);
  assert.ok(Number.isFinite(reviewWeight(stats.q,NOW)));assert.deepEqual(stats,before);
  const updated=updateStats(stats,{id:'q',answer:0},0,NOW);
  assert.equal(updated.q.attempts,11);assert.equal(updated.q.wrong,3);
  assert.equal(updated.q.correctStreak,1);assert.equal(updated.q.lastAnsweredAt,NOW);
  assert.equal(updated.q.reviewLevel,1);assert.equal(updated.q.nextReviewAt,NOW+DAY);
  assert.deepEqual(stats,before);assert.deepEqual(JSON.parse(JSON.stringify(updated)),updated);
});
test('selection does not modify source questions, difficulty estimates or learning records',()=>{
  const f=fixture(),before=structuredClone(f);select(f,{count:20,scope:'all'});
  assert.deepEqual(f,before);
  assert.ok(Number.isFinite(reviewWeight({attempts:NaN,wrong:Infinity,correctStreak:Infinity,nextReviewAt:Infinity},NOW)));
});
