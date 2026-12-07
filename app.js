import { makeSession, remainingSeconds, grade, validSession, shuffle, practicePool, updateStats, wrongDistribution } from './engine.js';
import { planLearning, selectLearning } from './scheduler.js';
import { MemoryStore, MemoryConflictError, PROFILE_PREFIX, PREFERENCES_KEY, newId } from './memory.js';
import { learningInsights, dayKey } from './insights.js';
import { renderCharts } from './charts.js';
import { CloudClient } from './cloud-client.js';
import { CLOUD_API_URL } from './cloud-config.js';
import { canonicalLearning,stableJSON,recordLearningAttempt } from './cloud-state.js';
import { cloudCards } from './cloud-ui.js';

const $ = (s) => document.querySelector(s);
const main = $('#main');
let memoryStore, activeMemory, cloudClient;
let cloudQuery='',cloudOffset=0,cloudNextOffset=null,cloudSearchTimer,cloudDirectoryVersion=0,cloudBootstrapping=false,unlockTarget=null;
const cloudItems=new Map();
const cloudStatuses=new Map();
const escape = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let bank, lookup, difficulty, session = null, state = {}, storageOK = true, tutorialStep = 0;
let bankPage = 1, bankQuery = '', bankChapter = 'all', bankWrong = false, reviewWrong = false, frequency = 'all';
let lastRoute = '', noticeTimer;
let tourActive=false, tourRoute='', tourTarget=null, tourFrame=0;

function loadMemory(record) {
  activeMemory=record;state=record.data;
  state.stats=state.stats&&typeof state.stats==='object'&&!Array.isArray(state.stats)?state.stats:{};
  state.history=Array.isArray(state.history)?state.history:[];
  session=validSession(state.session,bank.questions)?state.session:null;
  if(session&&!session.optionOrder)session.optionOrder=Object.fromEntries(session.ids.map(id=>[id,[0,1,2,3]]));
  $('#active-memory-name').textContent=record.cloud?.handle||record.name;
  updateCloudLabel();
  $('#settings-open').disabled=false;
}
function save() {
  state.session=session;
  if(!memoryStore||!activeMemory)return false;
  try {
    activeMemory=memoryStore.save(activeMemory.id,state,activeMemory.revision);storageOK=true;
    if(activeMemory.cloud&&cloudClient)cloudClient.enqueue(activeMemory.id);return true;
  } catch(error) {
    storageOK=false;
    if(error instanceof MemoryConflictError) {
      try {
        memoryStore.append(activeMemory.name+'（未同步備份）',state);
        loadMemory(memoryStore.profile(activeMemory.id));storageOK=true;
        queueMicrotask(()=>{render();notify('其他分頁已更新這張卡；本次資料已另存備份卡，原有紀錄均保留。');});
      } catch {notify('無法儲存；請先從設定匯出本次記憶，避免關閉後遺失。');}
    }
    return false;
  }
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
  return `${pageHead('快速練習')}${resumeBanner()}<form id="practice-form" class="card settings"><div class="form-grid"><div class="form-field"><label for="practice-chapter">章節</label><select id="practice-chapter" name="chapter">${chapterOptions()}</select></div><div class="form-field"><label for="practice-difficulty">難度 <small>本站估計</small></label><select id="practice-difficulty" name="difficulty"><option value="all">不限難度 · 均衡抽題</option><option value="easy">簡單 · 直接辨識</option><option value="basic">基礎 · 觀念理解</option><option value="hard">困難 · 條件比較</option></select></div></div><fieldset class="form-field" style="border:0;padding:0;margin-inline:0"><legend class="form-label">題目範圍</legend><div class="choice-row"><label><input type="radio" name="scope" value="new"><span>只練未作答題</span></label><label><input type="radio" name="scope" value="all" checked><span>包含已作答題</span></label><label><input type="radio" name="scope" value="wrong"><span>錯題練習</span></label></div></fieldset><div class="form-field"><label for="practice-count">練習題數</label><div class="count-input"><input type="number" id="practice-count" name="count" min="1" max="388" step="1" value="10" required><span>題</span><button type="button" data-action="all-count">全部</button></div></div><p id="pool-info" class="pool-info" role="status"></p><button class="primary wide" id="practice-start" type="submit">開始練習</button><p class="fine settings-note">新題優先 · 弱項加強 · 作答中不顯示難度</p></form>`;
}
function exam() {
  return `${pageHead('模擬測驗', '準備好了，就完整練一次。')}${resumeBanner()}<div class="card settings"><span class="pill">普通操作證 · 學科</span><ul class="rule-list"><li><span>題數</span><strong>20 題 · 四選一</strong></li><li><span>時間</span><strong>30 分鐘</strong></li><li><span>配分</span><strong>每題 5 分 · 滿分 100 分</strong></li><li><span>及格</span><strong>80 分 · 答對 16 題</strong></li></ul><p class="hint">開始後持續計時，時間到自動交卷。交卷前可修改答案，交卷後查看成績。</p><p class="fine">依個人紀錄智慧抽題，交卷後顯示本次題目分布。本站為學習用途，抽題方式與章節比例不代表正式考試。</p><button class="primary wide" data-action="start-exam">開始 30 分鐘測驗</button></div>`;
}
function wrongIds() { return Object.entries(state.stats).filter(([,v]) => v.wrong > 0).map(([id]) => id); }
function difficultyBadge(q) {
  const d = difficulty.questions[q.id];
  return `<span class="difficulty ${d.level}" title="本站估計：${escape(d.reason)}">${difficulty.levels[d.level]}</span>`;
}
function distribution(ids = wrongIds(), compact = false) {
  const d = wrongDistribution(state.stats,ids);
  return `<section class="distribution ${compact?'compact':''}" aria-label="錯題次數分布"><div class="distribution-head"><strong>錯題分布</strong><span>${d.total} 題 · 累計錯 ${d.times} 次</span></div><div class="distribution-bars">${d.counts.map((count,i)=>`<div><span>錯 ${i===2?'3 次以上':(i+1)+' 次'}</span><div class="bar"><i style="width:${d.total?Math.round(count/d.total*100):0}%"></i></div><strong>${count} 題</strong></div>`).join('')}</div></section>`;
}
function filteredBankPool(wrong) {
  return bank.questions.filter(q => (!wrong || (state.stats[q.id]?.wrong>0 && (frequency==='all' || (frequency==='3' ? state.stats[q.id].wrong>=3 : state.stats[q.id].wrong===Number(frequency))))) && (bankChapter === 'all' || q.chapter === Number(bankChapter)) && `${q.text} ${q.options.join(' ')} ${q.chapter}-${q.number}`.includes(bankQuery));
}
function currentPracticePool() {
  const f = $('#practice-form'); if (!f) return [];
  const form = new FormData(f);
  return practicePool(bank.questions,state.stats,difficulty.questions,{chapter:form.get('chapter'),scope:form.get('scope'),difficulty:form.get('difficulty')});
}
function planText(plan) {
  const notes=[];
  if(plan.ratioRelaxed) notes.push('新題不足，已補入少練題與錯題');
  if(plan.balanceLimited) notes.push('部分難度題目不足，已盡量均衡');
  return `本次 ${plan.count} 題 · 新題 ${plan.newCount}／複習 ${plan.reviewCount}${notes.length?'。'+notes.join('；')+'。':''}`;
}
function updatePoolInfo() {
  if (!$('#practice-form')) return;
  const pool=currentPracticePool(), form=new FormData($('#practice-form'));
  const count=Math.min(388,Math.max(1,Math.floor(Number(form.get('count'))||1)));
  const plan=planLearning(pool,state.stats,difficulty.questions,{count,scope:form.get('scope'),difficulty:form.get('difficulty')});
  $('#pool-info').textContent = pool.length ? `符合 ${pool.length} 題 · 本次練習 ${plan.count} 題` : '目前沒有符合的題目，請調整條件。';
  $('#practice-start').disabled = !plan.count;
}
function history() {
  if (!state.history.length) return '';
  return `<section class="card history"><div class="section-heading"><h2>最近紀錄</h2><a href="#insights">查看統計</a></div>${state.history.slice(0,5).map(h => `<div class="history-row"><span>${h.mode === 'exam' ? '模擬測驗' : '快速練習'} · ${h.count} 題</span><time>${new Date(h.at).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time><strong>${h.score} 分</strong></div>`).join('')}</section>`;
}
function quiz() {
  if (!session) return `<div class="empty">目前沒有進行中的作答。<p><a href="#practice">開始練習</a></p></div>`;
  if (session.finished) return result();
  const q = lookup.get(session.ids[session.index]), selected = session.answers[q.id];
  const show = session.mode === 'practice' && selected !== undefined;
  const answered = Object.keys(session.answers).length;
  const order = session.optionOrder[q.id];
  const answerLetter = 'ABCD'[order.indexOf(q.answer)];
  return `<div class="progress-top"><h1>${session.mode === 'exam' ? '模擬測驗' : '快速練習'}</h1><div class="session-meta"><span>已答 ${answered} / ${session.ids.length} 題</span>${session.mode === 'exam' ? '<span id="timer" class="timer" role="timer" aria-label="剩餘時間"></span>' : '<span>不限時間</span>'}</div></div><progress value="${answered}" max="${session.ids.length}" aria-label="作答進度"></progress><div class="quiz-layout"><section class="card question-card"><div class="question-label"><span>第 ${session.index+1} 題 / ${session.ids.length} 題 · ${escape(bank.chapters[q.chapter-1].title)} · 原題 ${q.number}</span><button data-action="flag" aria-pressed="${session.flags.includes(q.id)}">${session.flags.includes(q.id)?'已標記':'稍後再看'}</button></div><h2 id="question-title">${escape(q.text)}</h2><div class="options" role="group" aria-labelledby="question-title">${order.map((i,display) => `<button class="option ${selected === i?'selected':''} ${show && i === q.answer ? 'correct' : ''} ${show && selected === i && i !== q.answer ? 'incorrect':''}" data-answer="${i}" ${show?'disabled':''} aria-pressed="${selected === i}"><span class="letter">${'ABCD'[display]}</span><span>${escape(q.options[i])}</span></button>`).join('')}</div>${show ? `<div class="answer-feedback ${selected !== q.answer?'wrong':''}" role="status"><strong>${selected === q.answer?'答對了':'再記住這一題'} · 正確答案 ${answerLetter}</strong><p>${escape(q.options[q.answer])}</p></div>`:''}<div class="question-controls"><button data-action="prev" ${session.index===0?'disabled':''}>上一題</button><span>${session.index+1} / ${session.ids.length}</span><button class="primary" data-action="${session.index===session.ids.length-1?'submit':'next'}">${session.index===session.ids.length-1?'完成並交卷':'下一題'}</button></div></section><aside class="card navigator"><h2>題目導覽</h2><div class="number-grid">${session.ids.map((id,i) => `<button data-jump="${i}" class="${i===session.index?'current':''} ${session.answers[id]!==undefined?'answered':''} ${session.flags.includes(id)?'flagged':''}" aria-label="第 ${i+1} 題，${session.answers[id]!==undefined?'已答':'未答'}${session.flags.includes(id)?'，已標記':''}" ${i===session.index?'aria-current="step"':''}>${i+1}</button>`).join('')}</div><p class="legend">綠底：已答 · 黃點：稍後再看</p><button class="wide" data-action="submit">交卷看結果</button><button class="quiet wide" data-action="save-home">回首頁，稍後繼續</button></aside></div>`;
}
function reviewItem(q, answer, number) {
  const isCorrect = answer === q.answer;
  const order = number && session?.optionOrder[q.id] ? session.optionOrder[q.id] : [0,1,2,3];
  const wrong = state.stats[q.id]?.wrong || 0;
  return `<details><summary><span>${number ? `第 ${number} 題 · `:''}${escape(bank.chapters[q.chapter-1].title)} ${q.number}${answer !== undefined ? ` · ${isCorrect?'答對':'答錯'}` : ' · 未作答'}</span>${escape(q.text)}<span class="review-tags">${difficultyBadge(q)}<b class="wrong-count">累計錯 ${wrong} 次</b>${number && Array.isArray(session?.selection?.newIds)?`<b class="wrong-count">${session.selection.newIds.includes(q.id)?'本次新題':'複習題'}</b>`:''}</span></summary><div class="review-body"><ol>${order.map((i,display) => `<li class="${i===q.answer?'right-answer':''} ${i===answer && !isCorrect?'your-wrong':''}">${'ABCD'[display]}. ${escape(q.options[i])}${i===q.answer?' ✓ 正確答案':''}${i===answer?'（你的答案）':''}</li>`).join('')}</ol><p>原題 ${q.chapter}-${q.number} · ${escape(difficulty.questions[q.id].reason)}（本站估計）</p></div></details>`;
}
function learningSummary() {
  const plan=session?.selection;
  if(!plan || ![plan.count,plan.newCount,plan.reviewCount].every(n=>Number.isInteger(n)&&n>=0&&n<=388)) return '';
  const levels=['easy','basic','hard'];
  const counts=levels.map(level=>Number.isInteger(plan.levels?.[level])?plan.levels[level]:0);
  return `<div class="hint"><p>${escape(planText(plan))}</p><p>難度分布：${levels.map((level,i)=>`${difficulty.levels[level]} ${counts[i]} 題`).join(' · ')}</p></div>`;
}
function result() {
  const g = grade(session,bank.questions), ids = session.ids.filter(id => !reviewWrong || session.answers[id] !== lookup.get(id).answer);
  return `<section class="card result-head"><span class="pill">${session.mode === 'exam'?'模擬測驗':'快速練習'} · ${session.timedOut?'時間到，已自動交卷':'已完成'}</span><div class="result-score">${g.score}<small> / 100 分</small></div><h1 style="font-size:25px;letter-spacing:0">${g.passed?'達到 80 分標準，繼續保持！':'再練一次，會更熟悉。'}</h1><div class="result-stats"><div><strong>${g.correct}</strong>答對</div><div><strong>${g.wrong}</strong>答錯</div><div><strong>${g.unanswered}</strong>未作答</div></div>${learningSummary()}<div class="page-actions" style="justify-content:center"><a href="#practice" class="button primary">再練一次</a><a href="#wrong" class="button">錯題複習</a><a href="#home" class="button">回首頁</a></div></section>${distribution(session.ids)}<section class="review"><div class="section-heading"><h2>作答回顧</h2><span class="fine">點題目展開答案</span></div><div class="tabs"><button data-review="all" aria-pressed="${!reviewWrong}">全部 ${session.ids.length} 題</button><button data-review="wrong" aria-pressed="${reviewWrong}">答錯與未答 ${session.ids.length-g.correct} 題</button></div>${ids.length?ids.map(id => reviewItem(lookup.get(id),session.answers[id],session.ids.indexOf(id)+1)).join(''):'<div class="empty">全部答對了。</div>'}</section>`;
}
function bankView(wrong = false) {
  bankWrong = wrong;
  const pool = filteredBankPool(wrong);
  const pages = Math.max(1,Math.ceil(pool.length/20)); bankPage = Math.min(bankPage,pages);
  const pageIds = pool.slice((bankPage-1)*20,bankPage*20).map(q=>q.id);
  const pageDistribution = wrongDistribution(state.stats,pageIds);
  return `${pageHead(wrong?'錯題複習':'完整題庫',wrong?'答對後仍保留累計次數。':'官方原題與答案，共 388 題。')}${wrong?distribution():''}${wrong?`<div class="tabs frequency" aria-label="按答錯次數篩選">${[['all','全部'],['1','錯 1 次'],['2','錯 2 次'],['3','錯 3 次以上']].map(([key,label])=>`<button data-frequency="${key}" aria-pressed="${frequency===key}">${label}</button>`).join('')}</div>`:''}${wrong?`<div class="page-actions" style="margin-bottom:24px"><button class="primary" data-action="start-wrong" ${pool.length?'':'disabled'}>練習這些錯題（${pool.length} 題）</button><a class="button" href="#bank">完整題庫</a></div>`:''}<div class="toolbar"><label><span class="form-label">搜尋題目</span><input type="search" id="bank-search" placeholder="輸入關鍵字或題號，例如 1-20" value="${escape(bankQuery)}"></label><label><span class="form-label">章節</span><select id="bank-chapter">${chapterOptions()}</select></label></div><div class="section-heading"><p role="status">共 ${pool.length} 題 · 第 ${bankPage} / ${pages} 頁${wrong?` · 本頁 ${pageIds.length} 題，累計錯 ${pageDistribution.times} 次`:''}</p><a href="#about">題庫說明</a></div><div class="bank-list">${pool.length?pool.slice((bankPage-1)*20,bankPage*20).map(q => reviewItem(q,state.stats[q.id]?.lastAnswer)).join(''):`<div class="empty">${wrong?'目前沒有符合的錯題。':'找不到符合條件的題目。'}</div>`}</div><div class="pagination"><button data-bank-page="${bankPage-1}" ${bankPage===1?'disabled':''}>上一頁</button><span>${bankPage} / ${pages}</span><button data-bank-page="${bankPage+1}" ${bankPage===pages?'disabled':''}>下一頁</button></div>`;
}
function about() {
  return `${pageHead('題庫與測驗說明')}<article class="prose"><p>本網站收錄交通部民用航空局「遙控無人機普通操作證學科測驗題庫」115 年 2 月 2 日版，於 2026 年 12 月 3 日核對官方下載頁。官方頁面當時未列出更新的普通操作證題庫。</p><div class="chapter-list">${bank.chapters.map(c => `<div class="chapter"><h3>${escape(c.title)}</h3><strong>${c.count}<small>題</small></strong></div>`).join('')}</div><h2>模擬測驗規則</h2><table><tbody><tr><th>題數</th><td>20 題，四選一單選</td></tr><tr><th>時間</th><td>30 分鐘，到時自動交卷</td></tr><tr><th>配分</th><td>每題 5 分，滿分 100 分</td></tr><tr><th>及格標準</th><td>80 分，至少答對 16 題</td></tr></tbody></table><p>規則依據民航局《遙控無人機操作證測驗與給證須知》113 年 12 月 1 日版，第 7 頁「首次學科測驗」。本站依個人作答紀錄抽出 20 題，新題優先、難度盡量均衡，並加強錯題、少練題與到期複習。這是學習用模擬，抽題方式及章節配比不代表正式測驗。答錯或未作答皆為 0 分。</p><h2>官方原始資料</h2><ul><li><a href="https://www.caa.gov.tw/Article.aspx?a=3833&lang=1" target="_blank" rel="noopener">民航局題庫下載頁</a></li><li><a href="./sources/bank-1150202.pdf" target="_blank" rel="noopener">普通操作證題庫 PDF（115.02.02）</a></li><li><a href="./sources/bank-1150202.odt">普通操作證題庫 ODT（115.02.02）</a></li><li><a href="https://www.caa.gov.tw/Article.aspx?a=3792&lang=1" target="_blank" rel="noopener">測驗與給證須知官方頁面</a></li><li><a href="./sources/exam-guide-1131201.pdf" target="_blank" rel="noopener">測驗與給證須知 PDF（113.12.01）</a></li></ul><p>題幹、選項及答案來自官方 ODT 原檔，保留章節與原題號。題目著作權及開放使用依<a href="https://www.caa.gov.tw/Article.aspx?a=1433&lang=1" target="_blank" rel="noopener">民航局政府網站資料開放宣告</a>及原始資料標示辦理。本網站與民航局無隸屬關係，亦不提供官方報名或發證服務。</p><h2>難度分級</h2><p>本站按題型估計：簡單為定義與直接辨識；基礎為單一觀念與因果關係；困難為條件比較、數字門檻、反向題或操縱判斷。共簡單 153 題、基礎 114 題、困難 121 題。這不是民航局官方分級，也不是實測答對率。難度標籤與分級理由獨立儲存，不改寫官方題目。</p><h2>智慧抽題</h2><p>快速練習與模擬測驗都採用難度均衡及個人化複習。混合練習新題足夠時，舊題不超過新題的一半；新題不足時改以少練題、錯題與到期題補足，交卷後會說明。只練新題、只練錯題與指定單一難度則依你的選擇抽題。題目不足以同時滿足難度及新舊比例時，在比例限制內盡量平衡，交卷後顯示說明。</p><p>答對後逐步拉長複習間隔；答錯縮短間隔，連續答對及多次答對會降低出現機率，同日立即重練不會連續升級複習間隔。舊紀錄保留，過去未記錄的時間不補造。這是參考間隔複習研究的本站規則，並非已驗證的最佳學習模型。<a href="https://doi.org/10.1073/pnas.1815156116" target="_blank" rel="noopener">研究來源</a></p><h2>你的紀錄</h2><p>每次快速練習作答或模擬考交卷時，累計答錯次數；同份作答回看不會重複累計。未作答以 0 分計分，但不記為答錯次數。答對後保留歷史錯題與次數。「未作答題」指尚無作答紀錄，抽到但跳過不算已作答。每個共用 ID 的作答、錯題與統計儲存於雲端，需輸入該 ID 的密碼才能讀取或作答；搜尋清單只公開名稱與題數摘要。跨裝置請選相同 ID 並輸入密碼，每台裝置輸入一次後會記住；離線作答先保留本機，連線後同步。本機備份與尚未公開的卡片只存於目前瀏覽器。模擬考開始後不暫停，離開頁面與重新整理仍繼續計時。</p><p>可在右上角設定建立、命名、切換及匯出記憶卡。網站不提供刪除或清空記憶卡；清除瀏覽器資料仍會影響本機紀錄，請定期匯出備份。</p></article>`;
}
function insightsPage() {
  return pageHead('練習統計',`記憶卡：${escape(activeMemory.name)}`)+renderCharts(learningInsights(state,difficulty.questions),activeMemory.name);
}
function settingsMessage(message) {const element=$('#settings-message');if(element)element.textContent=message;}
function updateCloudLabel() {
  if(!activeMemory)return;
  const status=cloudStatuses.get(activeMemory.id);
  const text=activeMemory.cloud?.handle||activeMemory.name;
  const label=activeMemory.cloud ? ({synced:'已同步',syncing:'同步中',offline:'離線保留',pending:'待同步',locked:'需要密碼'}[status]||(activeMemory.cloud.pending?'待同步':'已連結')) : '';
  $('#active-memory-name').textContent=text+(label?' · '+label:'');
}
async function refreshCloudDirectory() {
  if(!cloudClient||!$('#cloud-directory'))return;
  const generation=++cloudDirectoryVersion;
  try {
    const page=await cloudClient.list(cloudQuery,cloudOffset);
    if(generation!==cloudDirectoryVersion||!$('#cloud-directory'))return;
    cloudNextOffset=page.nextOffset;for(const item of page.items||[])cloudItems.set(item.id,item);
    $('#cloud-directory').innerHTML=cloudCards(page.items||[],activeMemory.cloud?.id);
    if($('#cloud-page-info'))$('#cloud-page-info').textContent=`第 ${Math.floor(cloudOffset/20)+1} 頁`;
    if($('#cloud-prev'))$('#cloud-prev').disabled=cloudOffset===0;
    if($('#cloud-next'))$('#cloud-next').disabled=cloudNextOffset===null;
  }catch(error){if(generation===cloudDirectoryVersion&&$('#cloud-directory'))$('#cloud-directory').innerHTML=`<p class="hint">${escape(error.message)} 本機記憶仍可使用。</p>`;}
}
function showPasswordField(visible,nameLocked) {
  const field=$('#memory-password');if(!field)return;
  field.hidden=!visible;field.required=visible;field.value='';
  field.autocomplete=nameLocked?'current-password':'new-password';
}
function openUnlock(cloudId,handle) {
  const form=$('#memory-name-form');if(!form)return;
  unlockTarget={id:cloudId,handle};form.hidden=false;form.dataset.mode='unlock';
  $('#memory-name').value=handle;$('#memory-name').readOnly=true;showPasswordField(true,true);
  if($('#memory-name-label'))$('#memory-name-label').textContent=`輸入「${handle}」的密碼`;
  $('#memory-name-submit').textContent='確認密碼';$('#memory-password').focus();
  settingsMessage('');form.scrollIntoView?.({block:'nearest'});
}
function useCloudRecord(chosen) {
  loadMemory(memoryStore.activate(chosen.id));reviewWrong=false;bankQuery='';bankChapter='all';frequency='all';bankPage=1;
  $('#settings').close();go('home');notify(`已選取共用 ID：${activeMemory.cloud.handle}`);
}
function renderSettings() {
  const profiles=memoryStore.list(),theme=document.documentElement.dataset.theme||'light';
  $('#settings').innerHTML=`<div class="settings-heading"><h2 id="settings-title">設定</h2><button class="quiet" data-setting="close" aria-label="關閉設定">✕</button></div>
    <section class="settings-section"><button class="quiet" data-setting="help">本頁使用教學</button><h3>外觀</h3><div class="theme-choices"><button data-setting="theme" data-theme-value="light" aria-pressed="${theme==='light'}">☀ 淺色</button><button data-setting="theme" data-theme-value="dark" aria-pressed="${theme==='dark'}">☾ 深色</button></div></section>
    ${cloudClient?`<section class="settings-section"><h3>共用記憶 · 選取後繼續作答</h3><p class="public-memory-note">名稱與題數摘要公開；完整作答與統計需輸入該 ID 的密碼才能讀取或作答。每台裝置輸入一次後會記住。不提供刪除或清空。</p>${activeMemory.cloud&&!cloudClient.hasKey(activeMemory.cloud.id)?`<div class="unlock-banner"><p>目前的共用 ID「${escape(activeMemory.cloud.handle)}」在這台裝置尚未輸入密碼，作答會先保留在本機。</p><button class="primary" data-setting="unlock-active">輸入密碼並同步</button></div>`:''}<div id="cloud-directory"><p class="fine">正在載入共用記憶…</p></div><label for="cloud-search" class="form-label cloud-search-label">搜尋命名 ID</label><input type="search" id="cloud-search" placeholder="輸入自己的名字或 ID，例如 HSUN" value="${escape(cloudQuery)}"><div class="cloud-pagination"><button type="button" id="cloud-prev" data-setting="cloud-prev" ${cloudOffset===0?'disabled':''}>上一頁</button><span id="cloud-page-info">第 ${Math.floor(cloudOffset/20)+1} 頁</span><button type="button" id="cloud-next" data-setting="cloud-next" disabled>下一頁</button></div></section>`:''}
    <section class="settings-section"><div class="section-heading"><h3>${cloudClient?'此裝置的記憶與備份':'選擇本次記憶卡'}</h3><button class="quiet" data-setting="rename">重新命名本機卡片</button></div><div class="memory-cards">${profiles.map(p=>`<label class="memory-card ${p.id===activeMemory.id?'selected':''}"><input type="radio" name="memory-choice" value="${escape(p.id)}" ${p.id===activeMemory.id?'checked':''}><strong>${escape(p.name)}</strong><small>${p.cloud?'共用 ID：'+escape(p.cloud.handle):'本機記憶碼 '+escape(p.id.slice(0,8).toUpperCase())}</small><span>${Object.keys(p.data.stats||{}).length} 題紀錄 · ${Array.isArray(p.data.history)?p.data.history.length:0} 次交卷</span></label>`).join('')}${cloudClient?'':'<button class="memory-add" data-setting="new" aria-label="新增記憶卡" title="新增記憶卡">＋</button>'}</div>
    <form id="memory-name-form" hidden><label for="memory-name" id="memory-name-label">${cloudClient?'唯一命名 ID':'記憶卡名稱'}</label><div class="memory-name-row"><input id="memory-name" name="name" type="text" maxlength="40" required autocomplete="off"><input id="memory-password" name="password" type="password" minlength="4" maxlength="128" autocomplete="current-password" placeholder="密碼" aria-label="共用記憶密碼" hidden><button class="primary" type="submit" id="memory-name-submit">建立</button><button type="button" class="quiet" data-setting="cancel-name">取消</button></div></form><p class="fine">本機備份與匯入資料不會被覆蓋。切換會保留作答，模擬考持續計時。共用 ID 建立後固定，本機卡片可另外改名。</p></section>
    <section class="settings-section"><h3>備份與移轉</h3><div class="backup-actions">${cloudClient&&!activeMemory.cloud?'<button data-setting="publish">將目前記憶公開共用</button>':''}${activeMemory.cloud?'<button data-setting="sync-now">立即同步</button>':''}<button data-setting="export-current">匯出目前記憶</button><button data-setting="export-all">匯出全部記憶</button><button data-setting="import">匯入記憶</button></div><input type="file" id="memory-import" accept="application/json,.json" hidden><p class="fine">匯入會新增本機卡片，不覆蓋現有記憶。共用記憶連線後自動同步，本機也會保留備份。</p><p class="device-code">此瀏覽器裝置碼：${escape(memoryStore.deviceId)}</p></section><p id="settings-message" role="status"></p>`;
  if(cloudClient)refreshCloudDirectory();
}
function initializeCloud() {
  if(!CLOUD_API_URL)return;
  cloudClient=new CloudClient(memoryStore,{url:CLOUD_API_URL,
    onChange(record){
      if(record.id!==activeMemory?.id)return;
      const changed=stableJSON(canonicalLearning(state))!==stableJSON(canonicalLearning(record.data));
      loadMemory(record);if(changed)render();
    },
    onStatus(id,status,message){cloudStatuses.set(id,status);updateCloudLabel();if($('#settings').open){if(message&&id===activeMemory?.id)settingsMessage(message);if(status==='synced')refreshCloudDirectory();}}
  });
  const tick=async()=>{
    const hsun=memoryStore.list().find(p=>p.name.normalize('NFKC').toLowerCase()==='hsun');
    if(hsun&&!hsun.cloud&&!cloudBootstrapping) {
      cloudBootstrapping=true;
      try{await cloudClient.bootstrapHSUN();}catch(error){cloudStatuses.set(hsun.id,'offline');if($('#settings').open)settingsMessage(error.message);}
      finally{cloudBootstrapping=false;}
    }
    if(activeMemory?.cloud)cloudClient.sync(activeMemory.id).catch(()=>{});
  };
  tick();setInterval(tick,15000);window.addEventListener('online',tick);
  for(const p of memoryStore.list())if(p.cloud?.pending)cloudClient.enqueue(p.id);
}
function openSettings() {
  if(!memoryStore||!activeMemory)return;
  if(tourActive)closeTutorial();
  renderSettings();if(!$('#settings').open)$('#settings').showModal();
}
function downloadJSON(text,filename) {
  const url=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportMemories(all=false) {
  state.session=session;
  let bundle;
  try{bundle=JSON.parse(memoryStore.export(all?undefined:[activeMemory.id]));}
  catch{bundle={format:'preflight-memories',version:1,exportedAt:Date.now(),deviceId:memoryStore.deviceId,profiles:[{...activeMemory,data:state}]};}

  const current=bundle.profiles.find(p=>p.id===activeMemory.id);
  if(current)current.data=state; // Include unsaved in-memory work even if localStorage is full.
  const name=(all?'全部記憶':activeMemory.name).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_');
  downloadJSON(JSON.stringify(bundle,null,2),`${name}-memory-${dayKey(Date.now())}.json`);
}
$('#settings-open').onclick=openSettings;
$('#settings').addEventListener('click',e=>{
  const button=e.target.closest('[data-setting]');if(!button)return;
  const action=button.dataset.setting;
  try {
    if(action==='close')$('#settings').close();
    else if(action==='help'){$('#settings').close();tutorialStep=0;tutorial();}
    else if(action==='theme') {
      const theme=button.dataset.themeValue==='dark'?'dark':'light';
      document.documentElement.dataset.theme=theme;
      localStorage.setItem(PREFERENCES_KEY,JSON.stringify({theme}));renderSettings();
    } else if(action==='unlock-active'&&activeMemory.cloud) {
      openUnlock(activeMemory.cloud.id,activeMemory.cloud.handle);
    } else if(action==='new'||action==='rename'||action==='publish') {
      const form=$('#memory-name-form');form.hidden=false;form.dataset.mode=action;
      showPasswordField(action!=='rename'&&!!cloudClient,false);$('#memory-name').readOnly=false;
      $('#memory-name').value=action==='rename'||action==='publish'?activeMemory.name:'';
      if($('#memory-name-label'))$('#memory-name-label').textContent=action==='rename'?'本機卡片名稱':cloudClient?'唯一公開命名 ID':'記憶卡名稱';
      $('#memory-name-submit').textContent=action==='rename'?'儲存名稱':action==='publish'?'公開共用':cloudClient?'建立共用 ID':'建立記憶卡';$('#memory-name').focus();
    } else if(action==='cancel-name'){$('#memory-name-form').hidden=true;unlockTarget=null;$('#memory-name').readOnly=false;}
    else if(action==='export-current')exportMemories();
    else if(action==='export-all')exportMemories(true);
    else if(action==='import')$('#memory-import').click();
    else if(action==='cloud-prev'){cloudOffset=Math.max(0,cloudOffset-20);refreshCloudDirectory();}
    else if(action==='cloud-next'&&cloudNextOffset!==null){cloudOffset=cloudNextOffset;refreshCloudDirectory();}
    else if(action==='sync-now'&&activeMemory.cloud){cloudClient.sync(activeMemory.id).then(()=>settingsMessage('同步完成。')).catch(error=>settingsMessage(error.message));}
  } catch(error) {settingsMessage(error.message||'無法完成操作；原有記憶仍保留。');}
});
$('#settings').addEventListener('submit',async e=>{
  if(e.target.id!=='memory-name-form')return;e.preventDefault();
  try {
    if(e.target.dataset.mode==='rename') {
      if(!save())throw new Error('請先匯出目前記憶，再處理儲存空間或同步問題。');
      loadMemory(memoryStore.rename(activeMemory.id,$('#memory-name').value));render();renderSettings();settingsMessage('名稱已更新，記憶碼與紀錄保持相同。');
    } else if(cloudClient&&e.target.dataset.mode==='unlock') {
      const target=unlockTarget,password=$('#memory-password').value;if(!target)return;
      $('#memory-name-submit').disabled=true;
      try {
        if(!save())throw new Error('目前記憶尚未安全儲存，請先匯出備份。');
        settingsMessage('正在確認密碼…');
        const chosen=await cloudClient.join(target.id,{handle:target.handle,password});unlockTarget=null;
        useCloudRecord(chosen);
      }finally{if($('#memory-name-submit'))$('#memory-name-submit').disabled=false;}
    } else if(cloudClient) {
      const name=$('#memory-name').value,password=$('#memory-password').value;
      $('#memory-name-submit').disabled=true;
      try {
        if(e.target.dataset.mode==='publish') {
          if(!save())throw new Error('目前記憶尚未安全儲存，請先匯出備份。');
          await cloudClient.publish(activeMemory.id,name,password);
        }else {const remote=await cloudClient.create(name,password);await cloudClient.join(remote.id);}
        renderSettings();settingsMessage('共用記憶已建立。其他裝置搜尋此 ID，輸入密碼後即可繼續作答。');
      }finally{if($('#memory-name-submit'))$('#memory-name-submit').disabled=false;}
    } else {
      memoryStore.create($('#memory-name').value);renderSettings();settingsMessage('已新增空白記憶卡，勾選卡片即可使用。');
    }
  } catch(error) {settingsMessage(error.message);if(error.code==='PASSWORD_WRONG'&&$('#memory-password'))$('#memory-password').select?.();}
});
$('#settings').addEventListener('change',async e=>{
  if(e.target.name==='cloud-choice') {
    try {
      const cloudId=e.target.value,handle=cloudItems.get(cloudId)?.handle||memoryStore.list().find(p=>p.cloud?.id===cloudId)?.cloud.handle||'';
      if(!cloudClient.hasKey(cloudId)){e.target.checked=false;openUnlock(cloudId,handle);return;}
      if(!save())throw new Error('目前記憶尚未安全儲存，請先匯出備份。');
      settingsMessage('正在讀取共用記憶…');
      useCloudRecord(await cloudClient.join(cloudId));
    }catch(error){
      if(error.passwordProblem&&error.code!=='PASSWORD_LOCKED'){const id=e.target.value;openUnlock(id,cloudItems.get(id)?.handle||'');}
      settingsMessage(error.message);
    }
  } else if(e.target.name==='memory-choice') {

    try {
      if(e.target.value===activeMemory.id)return;
      if(!save())throw new Error('目前記憶尚未安全儲存，請先匯出備份再切換。');
      loadMemory(memoryStore.activate(e.target.value));reviewWrong=false;bankQuery='';bankChapter='all';frequency='all';bankPage=1;
      $('#settings').close();go('home');notify(`已切換至 ${activeMemory.name}`);
    } catch(error) {renderSettings();settingsMessage(error.message);}
  } else if(e.target.id==='memory-import'&&e.target.files[0]) {
    const file=e.target.files[0];
    try {
      if(file.size>5*1024*1024)throw new Error('請選擇 5 MB 以下的 JSON 記憶備份。');
      const imported=memoryStore.import(await file.text());renderSettings();settingsMessage(`已新增 ${imported.length} 張匯入卡片；勾選後使用。目前記憶未被覆蓋。`);
    } catch(error) {renderSettings();settingsMessage(`${error.message} 原有記憶未變更；若儲存空間不足，請先匯出備份。`);}
  }
});
$('#settings').addEventListener('input',e=>{
  if(e.target.id!=='cloud-search')return;
  cloudQuery=e.target.value;cloudOffset=0;clearTimeout(cloudSearchTimer);
  cloudSearchTimer=setTimeout(refreshCloudDirectory,250);
});
window.addEventListener('storage',e=>{
  if(e.key===PREFERENCES_KEY) {
    try{document.documentElement.dataset.theme=JSON.parse(e.newValue||'{}').theme==='dark'?'dark':'light';}catch{}
  }
  if(activeMemory&&e.key===PROFILE_PREFIX+activeMemory.id) {
    try{loadMemory(memoryStore.profile(activeMemory.id));render();if($('#settings').open)renderSettings();}catch{notify('其他分頁的記憶更新暫時無法讀取，請先匯出目前記憶備份。');}
  }
});
function render() {
  if (!bank || !difficulty) return;
  const current = route();
  if (current !== lastRoute) { window.scrollTo(0,0); lastRoute = current; }
  const content = {home,practice,exam,quiz,bank:()=>bankView(),wrong:()=>bankView(true),about,insights:insightsPage}[current] || home;
  main.innerHTML = `${storageOK?'':'<div class="storage-warning" role="alert">本次新作答尚未成功儲存。原有紀錄仍保留，請先到設定匯出備份。</div>'}<div class="motion">${content()}</div>`;
  document.querySelectorAll('[data-nav]').forEach(a => {
    if (a.dataset.nav === current || (current === 'quiz' && a.dataset.nav === session?.mode)) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  });
  if ($('#bank-chapter')) $('#bank-chapter').value = bankChapter;
  updatePoolInfo();
  updateTimer();
  if(tourActive) { if(tourRoute!==route()) tutorialStep=0; tutorial(); }
}
function updateTimer() {
  if (!session || session.finished || session.mode !== 'exam') return;
  const seconds = remainingSeconds(session);
  if (!seconds) { finish(true); return; }
  const timer = $('#timer');
  if (timer) { timer.textContent = `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`; timer.classList.toggle('urgent',seconds<=300); }
}
function record(q, answer) { state=recordLearningAttempt(state,session,q,answer); }
function start(pool, mode, count, source = 'normal', filters = {}) {
  if (!pool.length) { notify('目前沒有可練習的題目。'); return; }
  const proceed = () => {
    const scope=filters.scope || (source==='wrong'?'wrong':'all');
    const selection=selectLearning(pool,state.stats,difficulty.questions,{count,scope,difficulty:filters.difficulty||'all'});
    session=makeSession(selection.questions,mode,selection.plan.count);session.id=newId();
    session.selection={...selection.plan,newIds:selection.questions.filter(q=>!(state.stats[q.id]?.attempts>0)).map(q=>q.id)};session.source=source;save();reviewWrong=false;go('quiz');
  };
  if (session && !session.finished) confirmDialog('重新開始？','目前這份作答將會結束。',proceed,'重新開始');
  else proceed();
}
function finish(timedOut = false) {
  if (!session || session.finished) return;
  timedOut = timedOut || (session.mode==='exam' && remainingSeconds(session)===0);
  session.finished = true; session.timedOut = timedOut; session.finishedAt = Date.now();
  if (session.mode === 'exam') for (const id of session.ids) if (session.answers[id] !== undefined) record(lookup.get(id),session.answers[id]);
  const g = grade(session,bank.questions);
  state.history.unshift({id:session.id||`${session.mode}-${session.startedAt}-${session.ids.join(',')}`,mode:session.mode,count:session.ids.length,score:g.score,at:session.finishedAt});
  save(); reviewWrong = false; go('quiz');
  if (timedOut) { $('#confirm').close(); closeTutorial(); notify('時間到，已自動交卷。'); }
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
function tutorialSteps() {
  if(route()==='insights')return [
    ['.heatmap-card','練習日期','每格代表一天，顏色越深表示當天完成較多次練習；點日期可查看。'],
    ['.insights-grid .card:first-child','分數分布','這裡統計目前記憶卡各分數區間的交卷次數。'],
    ['.insights-grid .card:last-child','各難度答對率','依累計作答題次計算，各張記憶卡分開統計。']
  ];
  if(route()==='practice') return [
    ['#practice-chapter','先選章節','點這個選單，選整份題庫或單一章節。'],
    ['#practice-count','在這裡選題數','輸入想練幾題，或按「全部」。'],
    ['#practice-form fieldset','選擇題目範圍','混合練習優先抽新題與弱項，也可只練新題或錯題。'],
    ['#practice-difficulty','挑選難度','在這裡選簡單、基礎或困難；這是本站估計。'],
    ['#practice-start','點這裡開始','依紀錄智慧抽題，選項隨機排列；作答後立即顯示答案，難度與新舊題標示在交卷後查看。']
  ];
  if(route()==='exam') return [
    ['.rule-list','先確認測驗規則','20 題、30 分鐘，80 分及格。'],
    ['[data-action="start-exam"]','準備好再按這裡','按下後開始倒數，時間到會自動交卷。']
  ];
  if(route()==='quiz' && session && !session.finished) return [
    ['.options','點選答案','點選其中一個選項。模擬考交卷前可以修改答案。'],
    ...(session.mode==='exam' ? [['#timer','剩餘時間在這裡','離開或重新整理仍繼續計時。']] : []),
    ['.number-grid','在這裡切換題目','點題號直接跳題；綠底代表已作答。'],
    ['[data-action="submit"]','完成後按這裡','交卷後查看分數與逐題答案。']
  ];
  if(route()==='wrong') return [
    ['.distribution','你的錯題分布','這裡統計錯 1 次、2 次、3 次以上各有幾題。'],
    ['.frequency','按錯題次數篩選','想優先練常錯的題目，就點「錯 3 次以上」。'],
    ['[data-action="start-wrong"]','練習這些錯題','點這裡隨機練習目前篩選的錯題。']
  ];
  if(route()==='bank') return [
    ['#bank-search','在這裡找題目','輸入關鍵字或原題號，例如 1-20。'],
    ['#bank-chapter','切換章節','點這裡篩選想看的章節。'],
    ['.bank-list details','點題目查看答案','展開後可看完整選項、官方答案及累計錯誤次數。']
  ];
  if(route()==='quiz' && session?.finished) return [
    ['.result-head','這次的練習結果','這裡顯示分數、答對、答錯和未作答題數。'],
    ['.review','逐題回顧','點題目展開，對照你的答案與正確答案。']
  ];
  return [
    ['.mode-card:first-child .button','先從快速練習開始','點這裡，接著選題數、新舊題與難度。'],
    ['.mode-card:last-child .button','準備好了，再模擬一次','點這裡進入 20 題、30 分鐘的模擬測驗。'],
    ['[data-nav="wrong"]','錯題都在這裡','點這裡查看錯題、累計答錯次數與分布。'],
    ['[data-nav="bank"]','查看完整題庫','點這裡搜尋官方原題與答案。']
  ];
}
function tutorial() {
  const steps=tutorialSteps().filter(t=>$(t[0]));
  if(!steps.length) { closeTutorial();return; }
  tutorialStep=Math.min(tutorialStep,steps.length-1);
  const d=$('#tutorial'), t=steps[tutorialStep];
  tourActive=true; tourRoute=route();tourTarget=$(t[0]);
  d.hidden=false;
  d.innerHTML=`<div class="tour-spotlight" aria-hidden="true"></div><section class="tour-bubble" role="region" aria-labelledby="tutorial-title"><div class="tour-count">操作教學 ${tutorialStep+1} / ${steps.length}</div><h2 id="tutorial-title">${t[1]}</h2><p>${t[2]}</p><div class="tour-buttons"><button id="tour-skip" class="quiet">略過</button>${tutorialStep?'<button id="tour-prev">上一步</button>':''}<button id="tour-next" class="primary">${tutorialStep===steps.length-1?'完成':'下一步'}</button></div></section>`;
  $('#tour-skip').onclick = closeTutorial;
  if($('#tour-prev')) $('#tour-prev').onclick=()=>{tutorialStep--;tutorial();};
  $('#tour-next').onclick=()=>{if(tutorialStep===steps.length-1) closeTutorial();else {tutorialStep++;tutorial();}};
  tourTarget.scrollIntoView({block:'center',behavior:'instant'});
  // Keep a highlighted control and its explanation together on small screens.
  positionTutorial();
  $('#tour-next').focus({preventScroll:true});
}
function positionTutorial() {
  if(!tourActive||!tourTarget?.isConnected) return;
  const rect=tourTarget.getBoundingClientRect(), spot=$('.tour-spotlight'), bubble=$('.tour-bubble');
  if(!spot||!bubble) return;
  Object.assign(spot.style,{left:`${rect.left-6}px`,top:`${rect.top-6}px`,width:`${rect.width+12}px`,height:`${rect.height+12}px`});
  const width=Math.min(340,innerWidth-32);bubble.style.width=`${width}px`;
  const height=bubble.offsetHeight;
  let left,top;
  if(rect.right+width+30<innerWidth) { left=rect.right+20;top=rect.top; }
  else if(rect.left-width-20>16) {left=rect.left-width-20;top=rect.top;}
  else {left=Math.max(16,Math.min(rect.left,innerWidth-width-16));top=rect.bottom+18;if(top+height>innerHeight-16)top=rect.top-height-18;}
  top=Math.max(16,Math.min(top,innerHeight-height-16));
  Object.assign(bubble.style,{left:`${left}px`,top:`${top}px`});
}
function closeTutorial() { tourActive=false;$('#tutorial').hidden=true;state.onboarded=true;save(); }
$('#help').onclick = () => { tutorialStep=0; tutorial(); };
window.addEventListener('resize',positionTutorial);
window.addEventListener('scroll',()=>{cancelAnimationFrame(tourFrame);tourFrame=requestAnimationFrame(positionTutorial);},{passive:true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&tourActive)closeTutorial();});
document.querySelector('.skip').addEventListener('click',e=>{e.preventDefault();main.focus();main.scrollIntoView();});
main.addEventListener('click',e => {
  const button = e.target.closest('button'); if (!button || button.disabled) return;
  if(button.dataset.heatDate) {
    const day=learningInsights(state,difficulty.questions).days[button.dataset.heatDate];
    $('#heat-detail').textContent=`${button.dataset.heatDate} · 完成 ${day?.count||0} 次練習${day?.count?' · 最高 '+day.best+' 分':''}`;return;
  }
  if (button.dataset.answer !== undefined && session && !session.finished) {
    if (session.mode === 'exam' && remainingSeconds(session) === 0) { finish(true); return; }
    const q = lookup.get(session.ids[session.index]);
    if (session.mode === 'practice' && session.answers[q.id] !== undefined) return;
    session.answers[q.id] = Number(button.dataset.answer);
    if (session.mode === 'practice') record(q,session.answers[q.id]);
    save(); render(); return;
  }
  if (button.dataset.jump !== undefined) { session.index=Number(button.dataset.jump); save(); render(); return; }
  if (button.dataset.frequency) { frequency=button.dataset.frequency;bankPage=1;render();return; }
  if (button.dataset.review) { reviewWrong=button.dataset.review==='wrong'; render(); return; }
  if (button.dataset.bankPage) { bankPage=Number(button.dataset.bankPage); render(); window.scrollTo(0,0); return; }
  const action = button.dataset.action;
  if (action === 'all-count') { $('#practice-count').value=currentPracticePool().length||1;updatePoolInfo(); }
  else if (action === 'start-exam') start(bank.questions,'exam',20);
  else if (action === 'start-wrong') {
    const pool = filteredBankPool(true);
    start(pool,'practice',pool.length,'wrong');
  }
  else if (action === 'resume') go('quiz');
  else if (action === 'save-home') { save(); go('home'); }
  else if (action === 'discard') confirmDialog('結束這份作答？','將移除這份未完成的作答。已累計的練習紀錄會保留。',()=>{session=null;save();render();},'結束作答');
  else if (action === 'next' || action === 'prev') { session.index += action==='next'?1:-1; save(); render(); }
  else if (action === 'flag') { const id=session.ids[session.index]; session.flags=session.flags.includes(id)?session.flags.filter(i=>i!==id):[...session.flags,id];save();render(); }
  else if (action === 'submit') submit();

});
main.addEventListener('keydown',e=>{
  const cell=e.target.closest('[data-heat-index]');if(!cell)return;
  const cells=[...main.querySelectorAll('[data-heat-index]')],index=cells.indexOf(cell);
  const delta={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}[e.key];
  if(delta===undefined&&e.key!=='Home'&&e.key!=='End')return;e.preventDefault();
  const next=e.key==='Home'?0:e.key==='End'?cells.length-1:Math.max(0,Math.min(cells.length-1,index+delta));
  cell.tabIndex=-1;cells[next].tabIndex=0;cells[next].focus();
});
main.addEventListener('submit',e => {
  if (e.target.id !== 'practice-form') return;
  e.preventDefault(); const form = new FormData(e.target), pool=currentPracticePool();
  const count=Number(form.get('count'));
  if(!Number.isInteger(count)||count<1||count>388) return;
  start(pool,'practice',count,form.get('scope')==='wrong'?'wrong':'normal',{scope:form.get('scope'),difficulty:form.get('difficulty')});
});
main.addEventListener('input',e => {
  if (e.target.id === 'practice-count') { updatePoolInfo();return; }
  if (e.target.id !== 'bank-search') return;
  bankQuery=e.target.value;bankPage=1; const pos=e.target.selectionStart; render(); $('#bank-search').focus(); $('#bank-search').setSelectionRange(pos,pos);
});
main.addEventListener('change',e => { if(e.target.closest('#practice-form')) updatePoolInfo(); if (e.target.id==='bank-chapter') { bankChapter=e.target.value;bankPage=1;render(); } });
window.addEventListener('hashchange',render);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) updateTimer();});
setInterval(updateTimer,500);

try {
  const response = await fetch('./data/questions.json');
  if (!response.ok) throw new Error('題庫載入失敗');
  bank = await response.json(); lookup=new Map(bank.questions.map(q=>[q.id,q]));
  const difficultyResponse=await fetch('./data/difficulty.json');
  if(!difficultyResponse.ok) throw new Error('難度資料載入失敗');
  difficulty=await difficultyResponse.json();
  memoryStore=new MemoryStore(localStorage,{questions:bank.questions});
  loadMemory(memoryStore.initialize());
  save();render();initializeCloud();
  if (!state.onboarded && !(session && !session.finished)) tutorial();
} catch (error) {
  main.innerHTML = `<div class="empty"><h1>暫時無法載入</h1><p>${escape(error.message||'請確認網路連線後重新整理。')}</p><p>原有本機資料不會被刪除。</p><button id="reload">重新載入</button>${memoryStore?'<button id="raw-export">匯出原始資料</button>':''}</div>`;
  if($('#raw-export'))$('#raw-export').onclick=()=>downloadJSON(memoryStore.rawBackup(),'preflight-raw-backup.json');
  $('#reload').onclick=()=>location.reload();
  console.error(error);
}
