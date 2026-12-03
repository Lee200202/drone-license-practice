import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeSession, grade, remainingSeconds, validSession, shuffle } from '../engine.js';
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
