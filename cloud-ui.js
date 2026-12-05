const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function cloudCards(items,activeCloudId) {
  return `<div class="memory-cards">${items.map(p=>`<label class="memory-card cloud-card ${p.id===activeCloudId?'selected':''} ${p.awaitingImport?'awaiting-import':''}"><input type="radio" name="cloud-choice" value="${esc(p.id)}" ${p.id===activeCloudId?'checked':''} ${p.awaitingImport?'disabled':''}><strong>${esc(p.handle)}</strong><small>唯一共用 ID · ${esc(p.id.slice(0,8))}</small><span>${p.awaitingImport?'等待原電腦同步':`${Number(p.summary?.attempts)||0} 題次 · ${Number(p.summary?.sessions)||0} 次交卷`}</span></label>`).join('')}<button class="memory-add" data-setting="new" aria-label="新增共用命名 ID" title="新增共用命名 ID">＋</button></div>`;
}
