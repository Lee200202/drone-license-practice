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
  return { mode, ids, answers: {}, flags: [], index: 0, startedAt: now,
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
    Array.isArray(s.flags) && s.flags.every(id => s.ids.includes(id)) && Number.isFinite(s.startedAt);
}
