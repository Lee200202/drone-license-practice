export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function makeSession(pool, mode, count, now = Date.now()) {
  const ids = shuffle(pool).slice(0, count).map(q => q.id);
  const optionOrder = Object.fromEntries(ids.map(id => [id, shuffle([0,1,2,3])]));
  return { mode, ids, optionOrder, answers: {}, flags: [], index: 0, startedAt: now,
    deadline: mode === 'exam' ? now + 30 * 60 * 1000 : null, finished: false };
}
export function remainingSeconds(session, now = Date.now()) {
  return Math.max(0, Math.ceil((session.deadline - now) / 1000));
}
export function grade(session, questions) {
  const lookup = new Map(questions.map(q => [q.id, q]));
  const correct = session.ids.filter(id => session.answers[id] === lookup.get(id)?.answer).length;
  const answered = session.ids.filter(id => Number.isInteger(session.answers[id])).length;
  const score = Math.round(correct / session.ids.length * 100);
  return { correct, answered, unanswered: session.ids.length - answered,
    wrong: answered - correct, score, passed: score >= 80 };
}
export function validSession(s, questions) {
  const lookup = new Set(questions.map(q => q.id));
  return !!s && ['exam','practice'].includes(s.mode) && Array.isArray(s.ids) && s.ids.length > 0 &&
    s.ids.every(id => lookup.has(id)) && new Set(s.ids).size === s.ids.length &&
    (s.mode !== 'exam' || (s.ids.length === 20 && Number.isFinite(s.deadline))) &&
    Number.isInteger(s.index) && s.index >= 0 && s.index < s.ids.length &&
    s.answers && typeof s.answers === 'object' && Object.entries(s.answers).every(([id,a]) => s.ids.includes(id) && Number.isInteger(a) && a >= 0 && a <= 3) &&
    Array.isArray(s.flags) && s.flags.every(id => s.ids.includes(id)) && Number.isFinite(s.startedAt) &&
    (!s.optionOrder || s.ids.every(id => Array.isArray(s.optionOrder[id]) && s.optionOrder[id].length===4 && [...s.optionOrder[id]].sort().join('')==='0123'));
}
export function practicePool(questions, stats, difficulty, filters) {
  return questions.filter(q =>
    (filters.chapter === 'all' || q.chapter === Number(filters.chapter)) &&
    (filters.scope !== 'new' || !(stats[q.id]?.attempts > 0)) &&
    (filters.scope !== 'wrong' || stats[q.id]?.wrong > 0) &&
    (filters.difficulty === 'all' || difficulty[q.id]?.level === filters.difficulty));
}
export function updateStats(stats, question, answer) {
  if (!Number.isInteger(answer) || answer < 0 || answer > 3) return stats;
  const old = stats[question.id] || {attempts:0,wrong:0};
  const lastWrong = answer !== question.answer;
  return {...stats, [question.id]:{attempts:old.attempts+1,wrong:old.wrong+Number(lastWrong),lastWrong,lastAnswer:answer}};
}
export function wrongDistribution(stats, ids = Object.keys(stats)) {
  const counts = [0,0,0];
  let times = 0, pending = 0;
  for (const id of ids) {
    const s = stats[id];
    if (s?.wrong > 0) { counts[Math.min(s.wrong,3)-1]++; times+=s.wrong; if(s.lastWrong) pending++; }
  }
  return {counts,times,pending,total:counts.reduce((a,b)=>a+b,0)};
}
