import { makeSession, remainingSeconds, grade, validSession } from './engine.js';

const $ = (s) => document.querySelector(s);
const main = $('#main');
const KEY = 'preflight-v1';
const escape = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let bank, lookup, session = null, state = {}, storageOK = true, tutorialStep = 0;
let bankPage = 1, bankQuery = '', bankChapter = 'all', bankWrong = false, reviewWrong = false;
let lastRoute = '', noticeTimer;

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; }
  catch { return {}; }
}
function save() {
  state.session = session;
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { storageOK = false; }
}
function notify(message) {
  $('#notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('#notice').textContent = '', 4500);
}
function route() { return location.hash.slice(1) || 'home'; }
function go(where) {
  if (route() === where) render(); else location.hash = where;
}
function pageHead(title, subtitle = '') {
  return `<div class="page-head"><p class="eyebrow">PREFLIGHT · 起飛前</p><h1>${title}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>`;
}
function resumeBanner() {
  if (!session || session.finished) return '';
  return `<div class="resume"><p><strong>有一份尚未完成的${session.mode === 'exam' ? '模擬測驗' : '練習'}</strong>已作答 ${Object.keys(session.answers).length} / ${session.ids.length} 題${session.mode === 'exam' ? ' · 計時持續進行' : ''}</p><button class="primary" data-action="resume">繼續作答</button><button class="quiet" data-action="discard">結束這份作答</button></div>`;
}
function home() {
  return `${resumeBanner()}<section class="hero"><div><p class="eyebrow">遙控無人機 · 普通操作證</p><h1>準備好，<br>再安心<em>起飛。</em></h1><p class="lead">從幾題開始，慢慢練熟。<br>準備好了，就用一場模擬測驗檢查自己。</p><span class="pill">官方題庫 388 題 · 115.02.02 版</span></div><aside class="hero-panel"><h2>先認識這場測驗</h2><div class="exam-stats"><div><strong>20<small>題</small></strong><span>四選一單選</span></div><div><strong>30<small>分鐘</small></strong><span>測驗時間</span></div><div><strong>80<small>分</small></strong><span>及格標準</span></div></div><p class="fine">每題 5 分，答對 16 題即可及格。<br>本網站供自主練習，正式測驗以民航局公告為準。</p></aside></section>
  <div class="section-heading"><h2>今天，想怎麼練？</h2><p>不用註冊，直接開始。</p></div><section class="mode-grid"><article class="card mode-card"><span class="mode-icon" aria-hidden="true">✦</span><h3>快速練習</h3><p>自己選題數，答完一題就看答案。</p><div class="chips"><span>不限時間</span><span>立即對答案</span><span>分章練習</span></div><a class="button primary" href="#practice">開始練習</a></article><article class="card mode-card"><span class="mode-icon" aria-hidden="true">◷</span><h3>模擬測驗</h3><p>依正式題數與時間，完整練一次。</p><div class="chips"><span>20 題 / 30 分鐘</span><span>交卷後計分</span><span>到時自動交卷</span></div><a class="button" href="#exam">開始模擬</a></article></section>
  <section class="how"><h2>第一次使用，這樣開始</h2><div class="steps"><div class="step"><b>1</b><div><strong>選擇模式</strong><p>先用快速練習熟悉題目。</p></div></div><div class="step"><b>2</b><div><strong>點選答案</strong><p>模擬測驗可標記稍後再看。</p></div></div><div class="step"><b>3</b><div><strong>回顧錯題</strong><p>看完結果，再練不熟的題目。</p></div></div></div></section>
  <div class="source-line"><span>題庫核對：2026.12.03 · 共 4 章</span><a href="#bank">瀏覽完整題庫</a><a href="#wrong">錯題複習（${wrongIds().length} 題）</a></div>${history()}`;
}
function chapterOptions() {
  return `<option value="all">全部章節</option>${bank.chapters.map(c => `<option value="${c.id}">${escape(c.title)}（${c.count} 題）</option>`).join('')}`;
}
function practice() {
  return `${pageHead('快速練習', '選好題數，從一題開始。')}${resumeBanner()}<form id="practice-form" class="card settings"><div class="form-field"><label for="practice-chapter">練習範圍</label><select id="practice-chapter" name="chapter">${chapterOptions()}</select></div><fieldset class="form-field" style="border:0;padding:0;margin-inline:0"><legend class="form-label">練習題數</legend><div class="choice-row">${[10,20,50,'all'].map((n,i) => `<label><input type="radio" name="count" value="${n}" ${i === 0?'checked':''}><span>${n === 'all' ? '全部' : n+' 題'}</span></label>`).join('')}</div></fieldset><p class="hint">不限時間，選答案後立即核對。</p><button class="primary wide" type="submit">開始練習</button></form>`;
}
function exam() {
  return `${pageHead('模擬測驗', '準備好了，就完整練一次。')}${resumeBanner()}<div class="card settings"><span class="pill">普通操作證 · 學科</span><ul class="rule-list"><li><span>題數</span><strong>20 題 · 四選一</strong></li><li><span>時間</span><strong>30 分鐘</strong></li><li><span>配分</span><strong>每題 5 分 · 滿分 100 分</strong></li><li><span>及格</span><strong>80 分 · 答對 16 題</strong></li></ul><p class="hint">開始後持續計時，時間到自動交卷。交卷前可修改答案，交卷後查看成績。</p><p class="fine">本站從完整題庫隨機抽 20 題，並非民航局正式考試系統；章節抽題比例未宣稱與正式考試相同。</p><button class="primary wide" data-action="start-exam">開始 30 分鐘測驗</button></div>`;
}
function wrongIds() { return Object.entries(state.stats).filter(([,v]) => v.wrong > 0 && v.lastWrong).map(([id]) => id); }
function history() {
  if (!state.history.length) return '';
  return `<section class="card history"><div class="section-heading"><h2>最近紀錄</h2><button class="quiet danger" data-action="clear-data">清除紀錄</button></div>${state.history.slice(0,5).map(h => `<div class="history-row"><span>${h.mode === 'exam' ? '模擬測驗' : '快速練習'} · ${h.count} 題</span><time>${new Date(h.at).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time><strong>${h.score} 分</strong></div>`).join('')}</section>`;
}
function quiz() {
  if (!session) return `<div class="empty">目前沒有進行中的作答。<p><a href="#practice">開始練習</a></p></div>`;
  if (session.finished) return result();
  const q = lookup.get(session.ids[session.index]), selected = session.answers[q.id];
  const show = session.mode === 'practice' && selected !== undefined;
  const answered = Object.keys(session.answers).length;
  return `<div class="progress-top"><h1>${session.mode === 'exam' ? '模擬測驗' : '快速練習'}</h1><div class="session-meta"><span>已答 ${answered} / ${session.ids.length} 題</span>${session.mode === 'exam' ? '<span id="timer" class="timer" role="timer" aria-label="剩餘時間"></span>' : '<span>不限時間</span>'}</div></div><progress value="${answered}" max="${session.ids.length}" aria-label="作答進度"></progress><div class="quiz-layout"><section class="card question-card"><div class="question-label"><span>第 ${session.index+1} 題 / ${session.ids.length} 題 · ${escape(bank.chapters[q.chapter-1].title)} · 原題 ${q.number}</span><button data-action="flag" aria-pressed="${session.flags.includes(q.id)}">${session.flags.includes(q.id)?'已標記':'稍後再看'}</button></div><h2 id="question-title">${escape(q.text)}</h2><div class="options" role="group" aria-labelledby="question-title">${q.options.map((o,i) => `<button class="option ${selected === i?'selected':''} ${show && i === q.answer ? 'correct' : ''} ${show && selected === i && i !== q.answer ? 'incorrect':''}" data-answer="${i}" ${show?'disabled':''} aria-pressed="${selected === i}"><span class="letter">${'ABCD'[i]}</span><span>${escape(o)}</span></button>`).join('')}</div>${show ? `<div class="answer-feedback ${selected !== q.answer?'wrong':''}" role="status"><strong>${selected === q.answer?'答對了':'再記住這一題'} · 正確答案 ${'ABCD'[q.answer]}</strong><p>${escape(q.options[q.answer])}</p></div>`:''}<div class="question-controls"><button data-action="prev" ${session.index===0?'disabled':''}>上一題</button><span>${session.index+1} / ${session.ids.length}</span><button class="primary" data-action="${session.index===session.ids.length-1?'submit':'next'}">${session.index===session.ids.length-1?'完成並交卷':'下一題'}</button></div></section><aside class="card navigator"><h2>題目導覽</h2><div class="number-grid">${session.ids.map((id,i) => `<button data-jump="${i}" class="${i===session.index?'current':''} ${session.answers[id]!==undefined?'answered':''} ${session.flags.includes(id)?'flagged':''}" aria-label="第 ${i+1} 題，${session.answers[id]!==undefined?'已答':'未答'}${session.flags.includes(id)?'，已標記':''}" ${i===session.index?'aria-current="step"':''}>${i+1}</button>`).join('')}</div><p class="legend">綠底：已答 · 黃點：稍後再看</p><button class="wide" data-action="submit">交卷看結果</button><button class="quiet wide" data-action="save-home">回首頁，稍後繼續</button></aside></div>`;
}
function reviewItem(q, answer, number) {
  const isCorrect = answer === q.answer;
  return `<details><summary><span>${number ? `第 ${number} 題 · `:''}${escape(bank.chapters[q.chapter-1].title)} ${q.number}${answer !== undefined ? ` · ${isCorrect?'答對':'答錯'}` : ' · 未作答'}</span>${escape(q.text)}</summary><div class="review-body"><ol>${q.options.map((o,i) => `<li class="${i===q.answer?'right-answer':''} ${i===answer && !isCorrect?'your-wrong':''}">${'ABCD'[i]}. ${escape(o)}${i===q.answer?' ✓ 正確答案':''}${i===answer?'（你的答案）':''}</li>`).join('')}</ol><p>來源：官方 ${q.chapter} 章，第 ${q.number} 題</p></div></details>`;
}
function result() {
  const g = grade(session,bank.questions), ids = session.ids.filter(id => !reviewWrong || session.answers[id] !== lookup.get(id).answer);
  return `<section class="card result-head"><span class="pill">${session.mode === 'exam'?'模擬測驗':'快速練習'} · ${session.timedOut?'時間到，已自動交卷':'已完成'}</span><div class="result-score">${g.score}<small> / 100 分</small></div><h1 style="font-size:25px;letter-spacing:0">${g.passed?'達到 80 分標準，繼續保持！':'再練一次，會更熟悉。'}</h1><div class="result-stats"><div><strong>${g.correct}</strong>答對</div><div><strong>${g.wrong}</strong>答錯</div><div><strong>${g.unanswered}</strong>未作答</div></div><div class="page-actions" style="justify-content:center"><a href="#practice" class="button primary">再練一次</a><a href="#wrong" class="button">錯題複習</a><a href="#home" class="button">回首頁</a></div></section><section class="review"><div class="section-heading"><h2>作答回顧</h2><span class="fine">點題目展開答案</span></div><div class="tabs"><button data-review="all" aria-pressed="${!reviewWrong}">全部 ${session.ids.length} 題</button><button data-review="wrong" aria-pressed="${reviewWrong}">答錯與未答 ${session.ids.length-g.correct} 題</button></div>${ids.length?ids.map(id => reviewItem(lookup.get(id),session.answers[id],session.ids.indexOf(id)+1)).join(''):'<div class="empty">全部答對了。</div>'}</section>`;
}
function bankView(wrong = false) {
  bankWrong = wrong;
  const pool = bank.questions.filter(q => (!wrong || wrongIds().includes(q.id)) && (bankChapter === 'all' || q.chapter === Number(bankChapter)) && `${q.text} ${q.options.join(' ')} ${q.chapter}-${q.number}`.includes(bankQuery));
  const pages = Math.max(1,Math.ceil(pool.length/20)); bankPage = Math.min(bankPage,pages);
  return `${pageHead(wrong?'錯題複習':'完整題庫',wrong?'重新練熟答錯的題目。':'官方原題與答案，共 388 題。')}${wrong?`<div class="page-actions" style="margin-bottom:24px"><button class="primary" data-action="start-wrong" ${pool.length?'':'disabled'}>練習這些錯題（${pool.length} 題）</button><a class="button" href="#bank">完整題庫</a></div>`:''}<div class="toolbar"><label><span class="form-label">搜尋題目</span><input type="search" id="bank-search" placeholder="輸入關鍵字或題號，例如 1-20" value="${escape(bankQuery)}"></label><label><span class="form-label">章節</span><select id="bank-chapter">${chapterOptions()}</select></label></div><div class="section-heading"><p role="status">共 ${pool.length} 題 · 第 ${bankPage} / ${pages} 頁</p><a href="#about">題庫說明</a></div><div class="bank-list">${pool.length?pool.slice((bankPage-1)*20,bankPage*20).map(q => reviewItem(q,state.stats[q.id]?.lastAnswer)).join(''):`<div class="empty">${wrong?'目前沒有待複習的錯題。':'找不到符合條件的題目。'}</div>`}</div><div class="pagination"><button data-bank-page="${bankPage-1}" ${bankPage===1?'disabled':''}>上一頁</button><span>${bankPage} / ${pages}</span><button data-bank-page="${bankPage+1}" ${bankPage===pages?'disabled':''}>下一頁</button></div>`;
}
function about() {
  return `${pageHead('題庫與測驗說明')}<article class="prose"><p>本網站收錄交通部民用航空局「遙控無人機普通操作證學科測驗題庫」115 年 2 月 2 日版，於 2026 年 12 月 3 日核對官方下載頁。官方頁面當時未列出更新的普通操作證題庫。</p><div class="chapter-list">${bank.chapters.map(c => `<div class="chapter"><h3>${escape(c.title)}</h3><strong>${c.count}<small>題</small></strong></div>`).join('')}</div><h2>模擬測驗規則</h2><table><tbody><tr><th>題數</th><td>20 題，四選一單選</td></tr><tr><th>時間</th><td>30 分鐘，到時自動交卷</td></tr><tr><th>配分</th><td>每題 5 分，滿分 100 分</td></tr><tr><th>及格標準</th><td>80 分，至少答對 16 題</td></tr></tbody></table><p>規則依據民航局《遙控無人機操作證測驗與給證須知》113 年 12 月 1 日版，第 7 頁「首次學科測驗」。本站從 388 題隨機抽出 20 題，未宣稱章節配比與正式測驗相同。答錯或未作答皆為 0 分。</p><h2>官方原始資料</h2><ul><li><a href="https://www.caa.gov.tw/Article.aspx?a=3833&lang=1" target="_blank" rel="noopener">民航局題庫下載頁</a></li><li><a href="./sources/bank-1150202.pdf" target="_blank" rel="noopener">普通操作證題庫 PDF（115.02.02）</a></li><li><a href="./sources/bank-1150202.odt">普通操作證題庫 ODT（115.02.02）</a></li><li><a href="https://www.caa.gov.tw/Article.aspx?a=3792&lang=1" target="_blank" rel="noopener">測驗與給證須知官方頁面</a></li><li><a href="./sources/exam-guide-1131201.pdf" target="_blank" rel="noopener">測驗與給證須知 PDF（113.12.01）</a></li></ul><p>題幹、選項及答案來自官方 ODT 原檔，保留章節與原題號。題目著作權及開放使用依<a href="https://www.caa.gov.tw/Article.aspx?a=1335&lang=1" target="_blank" rel="noopener">民航局政府網站資料開放宣告</a>及原始資料標示辦理。本網站與民航局無隸屬關係，亦不提供官方報名或發證服務。</p><h2>你的紀錄</h2><p>作答、錯題與測驗紀錄僅儲存在目前瀏覽器。更換裝置、使用無痕模式或清除瀏覽器資料可能使紀錄消失。模擬考開始後不暫停，離開頁面與重新整理仍繼續計時。</p><button class="danger" data-action="clear-data">清除本機練習紀錄</button></article>`;
}
function render() {
  if (!bank) return;
  const current = route();
  if (current !== lastRoute) { window.scrollTo(0,0); lastRoute = current; }
  const content = {home,practice,exam,quiz,bank:()=>bankView(),wrong:()=>bankView(true),about}[current] || home;
  main.innerHTML = `${storageOK?'':'<div class="storage-warning" role="alert">瀏覽器無法儲存紀錄，關閉頁面後作答將不會保留。</div>'}<div class="motion">${content()}</div>`;
  document.querySelectorAll('[data-nav]').forEach(a => {
    if (a.dataset.nav === current || (current === 'quiz' && a.dataset.nav === session?.mode)) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  if ($('#bank-chapter')) $('#bank-chapter').value = bankChapter;
  updateTimer();
}
function updateTimer() {
  if (!session || session.finished || session.mode !== 'exam') return;
  const seconds = remainingSeconds(session);
  if (!seconds) { finish(true); return; }
  const timer = $('#timer');
  if (timer) { timer.textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`; timer.classList.toggle('urgent',seconds<=300); }
}
function record(q, answer) {
  const old = state.stats[q.id] || { attempts:0, wrong:0 };
  state.stats[q.id] = { attempts:old.attempts+1, wrong:old.wrong+(answer!==q.answer?1:0), lastWrong:answer!==q.answer, lastAnswer:answer };
}
function start(pool, mode, count) {
  if (!pool.length) { notify('目前沒有可練習的題目。'); return; }
  const proceed = () => { session = makeSession(pool,mode,count); save(); reviewWrong = false; go('quiz'); };
  if (session && !session.finished) confirmDialog('重新開始？','目前這份作答將會結束。',proceed,'重新開始');
  else proceed();
}
function finish(timedOut = false) {
  if (!session || session.finished) return;
  session.finished = true; session.timedOut = timedOut; session.finishedAt = Date.now();
  if (session.mode === 'exam') for (const id of session.ids) if (session.answers[id] !== undefined) record(lookup.get(id),session.answers[id]);
  const g = grade(session,bank.questions);
  state.history.unshift({mode:session.mode,count:session.ids.length,score:g.score,at:session.finishedAt});
  state.history = state.history.slice(0,20); save(); reviewWrong = false; go('quiz');
  if (timedOut) { $('#confirm').close(); $('#tutorial').close(); notify('時間到，已自動交卷。'); }
}
function submit() {
  const g = grade(session,bank.questions);
  confirmDialog('確定交卷？',g.unanswered ? `還有 ${g.unanswered} 題未作答。未作答以 0 分計算。`:'已完成所有題目，交卷後查看成績。',()=>finish(),'交卷看結果');
}
function confirmDialog(title,message,action,label='確定') {
  const d = $('#confirm');
  d.innerHTML = `<h2 id="confirm-title">${title}</h2><p>${message}</p><div class="dialog-buttons"><button id="confirm-cancel">取消</button><button class="primary" id="confirm-yes">${label}</button></div>`;
  $('#confirm-cancel').onclick = () => d.close();
  $('#confirm-yes').onclick = () => { d.close(); action(); };
  if (!d.open) d.showModal();
}
const tutorials = [
  ['先選一種練習方式','剛開始可選快速練習；準備好了，再做一場模擬測驗。','快速練習 · 不限時'],
  ['點選選項，開始作答','快速練習會立即顯示答案。模擬測驗可以修改答案、標記稍後再看。','模擬測驗 · 20 題 / 30 分鐘'],
  ['看結果，回頭練錯題','交卷後查看分數與逐題答案。紀錄保留在這個瀏覽器。','錯題複習 · 把不熟的練熟']
];
function tutorial() {
  const d = $('#tutorial'), t = tutorials[tutorialStep];
  d.innerHTML = `<div class="tour-count">使用教學 ${tutorialStep+1} / 3</div><h2 id="tutorial-title">${t[0]}</h2><p>${t[1]}</p><div class="tour-visual">${t[2]}</div><div class="dialog-buttons"><button id="tour-skip" class="quiet">${tutorialStep?'稍後再看':'略過教學'}</button><button id="tour-next" class="primary">${tutorialStep===2?'開始使用':'下一步'}</button></div>`;
  $('#tour-skip').onclick = closeTutorial;
  $('#tour-next').onclick = () => { if (tutorialStep===2) closeTutorial(); else { tutorialStep++; tutorial(); } };
  if (!d.open) d.showModal();
}
function closeTutorial() { state.onboarded = true; save(); $('#tutorial').close(); }
$('#help').onclick = () => { tutorialStep=0; tutorial(); };
$('#tutorial').addEventListener('cancel',() => { state.onboarded=true; save(); });
main.addEventListener('click',e => {
  const button = e.target.closest('button'); if (!button || button.disabled) return;
  if (button.dataset.answer !== undefined && session && !session.finished) {
    if (session.mode === 'exam' && remainingSeconds(session) === 0) { finish(true); return; }
    const q = lookup.get(session.ids[session.index]);
    if (session.mode === 'practice' && session.answers[q.id] !== undefined) return;
    session.answers[q.id] = Number(button.dataset.answer);
    if (session.mode === 'practice') record(q,session.answers[q.id]);
    save(); render(); return;
  }
  if (button.dataset.jump !== undefined) { session.index=Number(button.dataset.jump); save(); render(); return; }
  if (button.dataset.review) { reviewWrong=button.dataset.review==='wrong'; render(); return; }
  if (button.dataset.bankPage) { bankPage=Number(button.dataset.bankPage); render(); window.scrollTo(0,0); return; }
  const action = button.dataset.action;
  if (action === 'start-exam') start(bank.questions,'exam',20);
  else if (action === 'start-wrong') {
    const pool = bank.questions.filter(q=>wrongIds().includes(q.id) && (bankChapter==='all'||q.chapter===Number(bankChapter)) && `${q.text} ${q.options.join(' ')} ${q.chapter}-${q.number}`.includes(bankQuery));
    start(pool,'practice',pool.length);
  }
  else if (action === 'resume') go('quiz');
  else if (action === 'save-home') { save(); go('home'); }
  else if (action === 'discard') confirmDialog('結束這份作答？','將移除這份未完成的作答。已累計的練習紀錄會保留。',()=>{session=null;save();render();},'結束作答');
  else if (action === 'next' || action === 'prev') { session.index += action==='next'?1:-1; save(); render(); }
  else if (action === 'flag') { const id=session.ids[session.index]; session.flags=session.flags.includes(id)?session.flags.filter(i=>i!==id):[...session.flags,id];save();render(); }
  else if (action === 'submit') submit();
  else if (action === 'clear-data') confirmDialog('清除本機練習紀錄？','將清除作答、錯題次數與測驗紀錄，無法復原。',()=>{state.stats={};state.history=[];session=null;save();render();},'清除紀錄');
});
main.addEventListener('submit',e => {
  if (e.target.id !== 'practice-form') return;
  e.preventDefault(); const form = new FormData(e.target), chapter = form.get('chapter');
  const pool = bank.questions.filter(q => chapter==='all'||q.chapter===Number(chapter));
  start(pool,'practice',form.get('count')==='all'?pool.length:Math.min(Number(form.get('count')),pool.length));
});
main.addEventListener('input',e => {
  if (e.target.id !== 'bank-search') return;
  bankQuery=e.target.value;bankPage=1; const pos=e.target.selectionStart; render(); $('#bank-search').focus(); $('#bank-search').setSelectionRange(pos,pos);
});
main.addEventListener('change',e => { if (e.target.id==='bank-chapter') { bankChapter=e.target.value;bankPage=1;render(); } });
window.addEventListener('hashchange',render);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) updateTimer();});
setInterval(updateTimer,500);

try {
  const response = await fetch('./data/questions.json');
  if (!response.ok) throw new Error('題庫載入失敗');
  bank = await response.json(); lookup=new Map(bank.questions.map(q=>[q.id,q]));
  state = read(); state.stats = state.stats && typeof state.stats==='object' ? state.stats : {}; state.history = Array.isArray(state.history)?state.history:[];
  session=validSession(state.session,bank.questions)?state.session:null;
  save();render();
  if (!state.onboarded && !(session && !session.finished)) tutorial();
} catch (error) {
  main.innerHTML = `<div class="empty"><h1>題庫暫時無法載入</h1><p>請確認網路連線後重新整理。</p><button id="reload">重新載入</button></div>`;
  $('#reload').onclick=()=>location.reload();
  console.error(error);
}
