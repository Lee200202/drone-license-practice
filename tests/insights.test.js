import test from 'node:test';
import assert from 'node:assert/strict';
import {learningInsights,dayKey} from '../insights.js';
import {renderCharts} from '../charts.js';
const NOW=Date.parse('2026-12-04T04:00:00Z');
const difficulty={'1-1':{level:'easy'},'2-1':{level:'basic'},'3-1':{level:'hard'}};
test('heatmap groups completed practice by Taiwan date without inventing earlier activity',()=>{
  assert.equal(dayKey(Date.parse('2026-12-03T16:30:00Z')),'2026-12-04');
  const state={stats:{},history:[{at:Date.parse('2026-12-03T16:30:00Z'),score:80},{at:NOW,score:100},{at:NOW-86400000,score:40}]};
  const d=learningInsights(state,difficulty,NOW);
  assert.equal(d.days['2026-12-04'].count,2);assert.equal(d.days['2026-12-04'].best,100);
  assert.equal(d.days['2026-12-03'].count,1);assert.equal(Object.keys(d.days).length,2);
  assert.equal(d.cells.length,371);assert.equal(d.yearSessions,3);assert.equal(d.sessions,3);assert.equal(d.average,73);
  assert.ok(d.cells.filter(c=>!d.days[c.date]).every(c=>c.count===0));
});
test('score histogram includes boundaries and sums to exactly the retained completions',()=>{
  const scores=[0,19,20,39,40,59,60,79,80,100];
  const d=learningInsights({stats:{},history:scores.map(score=>({score,at:NOW}))},difficulty,NOW);
  assert.deepEqual(d.bins,[2,2,2,2,2]);assert.equal(d.bins.reduce((a,b)=>a+b,0),scores.length);
});
test('difficulty rates use cumulative question attempts, including old mistakes and correct retries',()=>{
  const state={history:[],stats:{'1-1':{attempts:10,wrong:2},'2-1':{attempts:4,wrong:3},'3-1':{attempts:0,wrong:0}}};
  const d=learningInsights(state,difficulty,NOW);
  assert.deepEqual(d.levels.easy,{attempts:10,correct:8,rate:80});assert.equal(d.levels.basic.rate,25);
  assert.equal(d.levels.hard.rate,null);assert.equal(d.average,null);assert.equal(d.yearSessions,0);
});
test('profile statistics remain isolated and chart names are escaped',()=>{
  const a=learningInsights({stats:{'1-1':{attempts:5,wrong:1}},history:[{score:100,at:NOW}]},difficulty,NOW);
  const b=learningInsights({stats:{},history:[]},difficulty,NOW);
  assert.equal(a.sessions,1);assert.equal(b.sessions,0);assert.equal(b.levels.easy.rate,null);
  const html=renderCharts(a,'<img src=x onerror=bad>');assert.doesNotMatch(html,/<img/);
  assert.match(html,/&lt;img/);assert.match(html,/練習日期/);assert.match(html,/分數分布/);assert.match(html,/各難度答對率/);
  assert.match(renderCharts(b,'新記憶'),/尚無紀錄/);
});
