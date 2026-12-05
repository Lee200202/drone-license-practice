import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {makeSession,grade} from '../engine.js';
import {selectLearning} from '../scheduler.js';

// Exercise the real application functions with isolated storage/navigation adapters.
// No browser, external website or personal localStorage is opened by these checks.
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const bank=JSON.parse(readFileSync(new URL('../data/questions.json',import.meta.url)));
const difficulty=JSON.parse(readFileSync(new URL('../data/difficulty.json',import.meta.url)));
function fn(name,next) {
  const start=source.indexOf(`function ${name}(`),end=source.indexOf(`function ${next}(`,start);
  assert.ok(start>=0&&end>start);return source.slice(start,end);
}
function context() {
  const c={state:{stats:{}},bank,difficulty,session:null,makeSession,selectLearning,grade,
    newId:()=>globalThis.crypto.randomUUID(),reviewWrong:false,save(){c.saved=true;},go(where){c.route=where;},notify(){},
    confirmDialog(title,message,action){c.confirmAction=action;},
    lookup:new Map(bank.questions.map(q=>[q.id,q])),escape:s=>String(s),distribution:()=>''};
  vm.createContext(c);
  vm.runInContext(fn('start','finish')+fn('difficultyBadge','distribution')+fn('planText','updatePoolInfo')+
    fn('quiz','reviewItem')+fn('reviewItem','result')+fn('result','bankView'),c);
  return c;
}
test('application starts an adaptive exam with 14 new and 6 reviewed questions',()=>{
  const c=context();
  for(const q of bank.questions.slice(0,180))c.state.stats[q.id]={attempts:2,wrong:1,lastWrong:true};
  c.start(bank.questions,'exam',20);
  assert.equal(c.session.selection.newCount,14);assert.equal(c.session.selection.reviewCount,6);
  assert.equal(c.session.ids.length,20);assert.equal(c.session.deadline-c.session.startedAt,1800000);
  assert.equal(c.route,'quiz');assert.equal(c.saved,true);
});
test('practice forwards explicit new-only and wrong-only settings to the scheduler',()=>{
  const c=context(),wrong=bank.questions[0];
  c.state.stats[wrong.id]={attempts:2,wrong:1,lastWrong:false};
  c.start(bank.questions,'practice',10,'normal',{scope:'new',difficulty:'all'});
  assert.equal(c.session.selection.reviewCount,0);assert.ok(!c.session.ids.includes(wrong.id));
  c.session.finished=true;
  c.start(bank.questions,'practice',10,'wrong',{scope:'wrong',difficulty:'all'});
  assert.deepEqual(Array.from(c.session.ids),[wrong.id]);assert.equal(c.session.source,'wrong');
});
test('starting over does not replace an active session before the existing confirmation',()=>{
  const c=context();c.session=makeSession(bank.questions,'exam',20);
  const active=c.session;c.start(bank.questions,'practice',10);
  assert.equal(c.session,active);assert.equal(c.saved,undefined);
  c.confirmAction();assert.notEqual(c.session,active);assert.equal(c.session.mode,'practice');
});
test('difficulty stays hidden throughout practice/exam answering and appears only after submission',()=>{
  const c=context(),q=bank.questions[0];
  c.session=makeSession([q],'practice',1);
  assert.doesNotMatch(c.quiz(),/class="difficulty |wrong-count|累計錯/);
  c.session.answers[q.id]=q.answer;
  assert.doesNotMatch(c.quiz(),/class="difficulty |wrong-count|累計錯/);
  c.session.finished=true;assert.match(c.quiz(),/class="difficulty /);assert.match(c.quiz(),/累計錯/);
  c.session=makeSession(bank.questions,'exam',20);
  assert.doesNotMatch(c.quiz(),/class="difficulty |wrong-count|累計錯/);
  const id=c.session.ids[0];c.session.answers[id]=c.lookup.get(id).answer;
  assert.doesNotMatch(c.quiz(),/class="difficulty |wrong-count|累計錯/);
  c.session.finished=true;assert.match(c.quiz(),/class="difficulty /);assert.match(c.quiz(),/累計錯/);
});
test('new/review labels and selection distribution appear only in submitted results',()=>{
  const c=context();
  for(const q of bank.questions.slice(0,180))c.state.stats[q.id]={attempts:2,wrong:1,lastWrong:true};
  c.start(bank.questions,'practice',20);
  assert.equal(c.session.selection.newIds.length,14);
  assert.doesNotMatch(c.quiz(),/本次新題|難度分布|class="difficulty /);
  c.session.answers[c.session.ids[0]]=0;
  assert.doesNotMatch(c.quiz(),/本次新題|難度分布|class="difficulty /);
  c.session.finished=true;
  const result=c.quiz();
  assert.match(result,/新題 14／複習 6/);assert.match(result,/難度分布/);
  assert.equal((result.match(/>本次新題</g)||[]).length,14);
  assert.equal((result.match(/>複習題</g)||[]).length,6);
});
