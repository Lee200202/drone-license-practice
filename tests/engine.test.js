import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeSession, grade, remainingSeconds, validSession, shuffle, practicePool, updateStats, wrongDistribution } from '../engine.js';
const bank = JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
test('bank has complete chapters, distinct IDs and four choices per question',()=>{
  assert.equal(bank.questions.length,388);
  assert.deepEqual(bank.chapters.map(c=>c.count),[91,172,82,43]);
  assert.equal(new Set(bank.questions.map(q=>q.id)).size,388);
  for(const q of bank.questions) {
    assert.equal(q.options.length,4); assert.ok(q.text.length>0);
    assert.ok(q.answer>=0&&q.answer<4);
  }
});
test('exam draws 20 unique questions; scoring passes at 16 and fails at 15',()=>{
  const s = makeSession(bank.questions,'exam',20,1000);
  assert.equal(s.ids.length,20); assert.equal(new Set(s.ids).size,20);
  assert.equal(s.deadline,1801000); assert.ok(validSession(s,bank.questions));
  const lookup = new Map(bank.questions.map(q=>[q.id,q]));
  for (const id of s.ids.slice(0,15)) s.answers[id]=lookup.get(id).answer;
  assert.equal(grade(s,bank.questions).score,75); assert.equal(grade(s,bank.questions).passed,false);
  s.answers[s.ids[15]]=lookup.get(s.ids[15]).answer;
  assert.equal(grade(s,bank.questions).score,80); assert.equal(grade(s,bank.questions).passed,true);
  assert.equal(grade(s,bank.questions).unanswered,4);
});
test('deadline survives reload and elapsed time does not pause',()=>{
  const s = JSON.parse(JSON.stringify(makeSession(bank.questions,'exam',20,1000)));
  assert.equal(remainingSeconds(s,1000),1800);
  assert.equal(remainingSeconds(s,61000),1740);
  assert.equal(remainingSeconds(s,1800999),1);
  assert.equal(remainingSeconds(s,1801000),0);
  assert.equal(remainingSeconds(s,2000000),0);
});
test('shuffle is without replacement and does not mutate the pool',()=>{
  const pool = [1,2,3,4];
  const out = shuffle(pool,()=>0);
  assert.deepEqual(pool,[1,2,3,4]); assert.notDeepEqual(out,pool);
  assert.deepEqual([...out].sort(),pool);
});
test('damaged saved sessions are rejected',()=>{
  assert.equal(validSession(null,bank.questions),false);
  const s = makeSession(bank.questions,'exam',20,1000);
  s.ids[0]='missing'; assert.equal(validSession(s,bank.questions),false);
});
const difficulty=JSON.parse(readFileSync(new URL('../data/difficulty.json',import.meta.url)));
test('each official question has one separate difficulty estimate and reason',()=>{
  assert.equal(Object.keys(difficulty.questions).length,388);
  const counts={easy:0,basic:0,hard:0};
  for(const q of bank.questions) {
    const d=difficulty.questions[q.id];
    assert.ok(d.level in counts); assert.ok(d.reason.length>0); counts[d.level]++;
  }
  assert.deepEqual(counts,{easy:153,basic:114,hard:121});
});
test('new questions exclude answered items while all mode includes them; filters intersect',()=>{
  const stats={'1-1':{attempts:1,wrong:0},'2-1':{attempts:1,wrong:1}};
  const filters={chapter:'all',scope:'new',difficulty:'all'};
  assert.equal(practicePool(bank.questions,stats,difficulty.questions,filters).length,386);
  filters.scope='all'; assert.equal(practicePool(bank.questions,stats,difficulty.questions,filters).length,388);
  filters.chapter='2';filters.difficulty='hard';filters.scope='new';
  const out=practicePool(bank.questions,stats,difficulty.questions,filters);
  assert.ok(out.length>0); assert.ok(out.every(q=>q.chapter===2&&difficulty.questions[q.id].level==='hard'&&!stats[q.id]));
  const allSeen=Object.fromEntries(bank.questions.map(q=>[q.id,{attempts:1,wrong:0}]));
  assert.deepEqual(practicePool(bank.questions,allSeen,difficulty.questions,{chapter:'all',scope:'new',difficulty:'all'}),[]);
});
test('wrong count persists after a correct retry, with exact frequency buckets',()=>{
  const q=bank.questions[0]; let stats={};
  stats=updateStats(stats,q,(q.answer+1)%4);
  stats=updateStats(stats,q,(q.answer+2)%4);
  stats=updateStats(stats,q,q.answer);
  const {attempts,wrong,lastWrong,lastAnswer}=stats[q.id];
  assert.deepEqual({attempts,wrong,lastWrong,lastAnswer},{attempts:3,wrong:2,lastWrong:false,lastAnswer:q.answer});
  for(let i=1;i<4;i++) for(let j=0;j<i;j++) stats=updateStats(stats,bank.questions[i],(bank.questions[i].answer+1)%4);
  assert.deepEqual(wrongDistribution(stats),{counts:[1,2,1],times:8,pending:3,total:4});
  assert.deepEqual(wrongDistribution(stats,[q.id]),{counts:[0,1,0],times:2,pending:0,total:1});
  const snapshot=JSON.parse(JSON.stringify(stats));
  assert.deepEqual(wrongDistribution(snapshot),wrongDistribution(stats));
  assert.deepEqual(updateStats(stats,q,undefined),stats);
});
test('wrong practice uses historical wrong questions with chapter, difficulty and count filters',()=>{
  const questions=bank.questions;
  const hard=questions.find(q=>q.chapter===2&&difficulty.questions[q.id].level==='hard');
  const easy=questions.find(q=>q.chapter===2&&difficulty.questions[q.id].level==='easy');
  const other=questions.find(q=>q.chapter===1);
  const correctOnly=questions.find(q=>q.chapter===3);
  const stats={
    [hard.id]:{attempts:3,wrong:2,lastWrong:false},
    [easy.id]:{attempts:1,wrong:1,lastWrong:true},
    [other.id]:{attempts:1,wrong:1,lastWrong:true},
    [correctOnly.id]:{attempts:1,wrong:0,lastWrong:false}
  };
  const filters={scope:'wrong',chapter:'all',difficulty:'all'};
  const allWrong=practicePool(questions,stats,difficulty.questions,filters);
  assert.equal(allWrong.length,3);
  assert.ok(allWrong.some(q=>q.id===hard.id),'correct retries retain their historical wrong status');
  assert.equal(makeSession(allWrong,'practice',2).ids.length,2);
  assert.equal(makeSession(allWrong,'practice',10).ids.length,3);
  filters.chapter='2';filters.difficulty='hard';
  assert.deepEqual(practicePool(questions,stats,difficulty.questions,filters).map(q=>q.id),[hard.id]);
  assert.deepEqual(practicePool(questions,{},difficulty.questions,filters),[]);
});
test('shuffled choices retain their original answer identity across all questions and reloads',()=>{
  const session=makeSession(bank.questions,'practice',388);
  const original=new Map(bank.questions.map(q=>[q.id,q]));
  let shuffled=0;
  for(const id of session.ids) {
    const q=original.get(id),order=session.optionOrder[id];
    assert.deepEqual([...order].sort(),[0,1,2,3]);
    const displayIndex=order.indexOf(q.answer);
    session.answers[id]=order[displayIndex];
    assert.equal(q.options[order[displayIndex]],q.options[q.answer]);
    if(order.join('')!=='0123')shuffled++;
  }
  assert.ok(shuffled>0);
  const saved=JSON.parse(JSON.stringify(session));
  assert.ok(validSession(saved,bank.questions));
  assert.deepEqual(saved.optionOrder,session.optionOrder);
  assert.equal(grade(saved,bank.questions).score,100);
  saved.optionOrder[saved.ids[0]]=[0,0,2,3];
  assert.equal(validSession(saved,bank.questions),false);
});
