let trackingEvents,backupEvents;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const kindLabel=m=>['长期事实','近期事实','共同经历'].includes(m.category)?m.category:'长期事实';
const check=(id,label,checked=true)=>`<div class="backup-check"><input id="${id}" name="${id}" type="checkbox" ${checked?'checked':''}><label for="${id}">${esc(label)}</label></div>`;
export function extraSettings(state){
  return {tabs:['backup','usage'].map((id,i)=>`<button type="button" id="settings-tab-${id}" role="tab" aria-controls="settings-${id}" aria-selected="false" tabindex="-1" data-settings-tab="${id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${i?'M4 20h16M7 16V9M12 16V4M17 16v-5':'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5'}"/></svg><span>${i?'费用监控':'备份与迁移'}</span></button>`).join(''),panels:`
  <section id="settings-backup" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-backup" hidden><h3>备份与迁移</h3>
    <fieldset class="proactive-group"><legend>选择角色</legend>${state.characters.map(c=>check('backup-character-'+c.id,c.name)).join('')||'<p>暂无角色</p>'}</fieldset>
    <fieldset class="proactive-group"><legend>导出内容</legend><p class="settings-note">始终包含角色设定。仅分享角色时，取消以下勾选。</p>${check('backup-history','历史对话')}${check('backup-memories','记忆')}${check('backup-relationship','TA 对你的印象与态度')}${check('backup-tracking','事项进度和联系计划')}${check('backup-attachments','对话附件')}</fieldset>
    <button type="button" class="button secondary" id="exportBackup">导出备份</button><p class="settings-note">备份包含所选私人记录，请妥善保存。API Key 不会导出。</p>
    <fieldset class="proactive-group"><legend>导入备份</legend><label class="field" for="importBackup"><span>选择此间备份文件</span><input id="importBackup" name="importBackup" type="file" accept=".json,application/json"></label><div id="backupPreview"></div><button type="button" id="confirmImport" class="button secondary" hidden>确认导入为新角色</button></fieldset><p id="backupStatus" role="status" class="settings-note"></p>
  </section>
  <section id="settings-usage" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-usage" hidden><h3>费用监控</h3><p class="settings-note">当前模型：${esc(state.settings.api.model||'未连接')}</p><div id="usageSummary" role="status">正在读取…</div><button type="button" class="text-button" id="refreshUsage">刷新用量</button>
    <details class="proactive-group"><summary>设置当前模型单价</summary><p class="settings-note">按人民币 / 百万 token 填写服务商价格。只用于估算之后的调用，不会修改历史账目。</p>${[['input','输入'],['cached','缓存命中输入'],['output','输出']].map(([key,title])=>`<label class="field" for="price-${key}"><span>${title}单价</span><input id="price-${key}" name="price-${key}" type="number" min="0" max="100000" step="any" inputmode="decimal" placeholder="未设置"></label>`).join('')}<button type="button" class="button secondary" id="savePricing">保存单价</button><p id="pricingStatus" role="status" class="settings-note"></p></details>
    <p class="settings-note">记录从此版本开始。本页统计聊天及记忆、摘要、主动联系等文本调用；语音、搜索工具和文件解析的额外费用以服务商账单为准。未返回 token 用量的请求会标为估算。</p>
  </section>`};
}
export function bindExtraSettings({api,state,refresh,toast}){
  let incoming=null,version=0,working=false;
  const $=s=>document.querySelector(s),status=$('#backupStatus'),preview=$('#backupPreview');
  $('#backup-history').onchange=()=>{$('#backup-attachments').disabled=!$('#backup-history').checked;};
  async function task(button,action){if(working)return;working=true;button.disabled=true;try{await action();}catch(e){status.textContent=e.message;}finally{working=false;if(button.isConnected)button.disabled=false;}}
  $('#exportBackup').onclick=e=>task(e.currentTarget,async()=>{
    status.textContent='正在导出…';
    const characterIds=state.characters.filter(c=>$('#backup-character-'+c.id).checked).map(c=>c.id);if(!characterIds.length)throw new Error('请至少选择一个角色。');
    const data=await api('/api/backup/export',{method:'POST',body:{characterIds,history:$('#backup-history').checked,memories:$('#backup-memories').checked,relationship:$('#backup-relationship').checked,tracking:$('#backup-tracking').checked,attachments:$('#backup-attachments').checked}}),text=JSON.stringify(data);
    if(globalThis.BetweenNative?.saveBackup){
      const result=BetweenNative.saveBackup(text);if(result!=='ok')throw new Error(result);status.textContent='请选择保存位置。';
    }else{
      const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=`此间备份-${new Date().toISOString().slice(0,10)}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent='备份已生成，请查看浏览器下载。';
    }
  });
  backupEvents?.abort();backupEvents=new AbortController();
  window.addEventListener('between-backup-saved',e=>{if(status.isConnected)status.textContent=e.detail;},{signal:backupEvents.signal});
  $('#importBackup').onchange=async e=>{
    const token=++version;incoming=null;$('#confirmImport').hidden=true;preview.replaceChildren();const file=e.target.files[0];if(!file)return;
    try{if(file.size>128*1024*1024)throw new Error('备份超过 128 MB，请分角色导出。');status.textContent='正在检查备份…';const data=JSON.parse(await file.text());const result=await api('/api/backup/preview',{method:'POST',body:data});if(token!==version||!status.isConnected)return;
      incoming=data;preview.innerHTML=result.characters.map(c=>`<p><strong>${esc(c.name)}</strong><br>${c.messages} 条对话 · ${c.memories} 段记忆${c.relationship?' · 含角色印象':''} · ${c.tracking} 个进行中事项 · ${c.attachments} 个附件</p>`).join('');status.textContent=result.mode;$('#confirmImport').hidden=!result.characters.length;
    }catch(e){if(token===version)status.textContent=e instanceof SyntaxError?'这不是有效的 JSON 备份文件，请重新选择。':e.message;}
  };
  $('#confirmImport').onclick=e=>task(e.currentTarget,async()=>{if(!incoming)return;const result=await api('/api/backup/import',{method:'POST',body:incoming});incoming=null;$('#confirmImport').hidden=true;status.textContent=`已导入 ${result.created.length} 个角色。可在对话列表中打开。`;await refresh();});
  const labels={chat:'聊天',memory:'记忆与事项',summary:'历史压缩',proactive:'主动联系',recall:'按需回忆',test:'连接测试',character:'角色创建',mediaPlan:'图片与表情选择',drawingPrompt:'头像与绘图提示词',socialPost:'角色动态',socialComment:'动态评论',groupChat:'群聊'};
  async function usage(){const box=$('#usageSummary');try{const data=await api('/api/usage');if(!box.isConnected)return;box.innerHTML=[['今天',data.today],['本月',data.month]].map(([label,v])=>`<div class="usage-row"><strong>${label}</strong><span>${v.calls} 次调用 · ${v.input.toLocaleString()} 输入 / ${v.output.toLocaleString()} 输出 token</span><small>${v.calls>v.unpriced?'已计价部分约 ¥'+v.cost.toFixed(4):'暂无可计价记录'}${v.unpriced?` · ${v.unpriced} 次未计价`:''}${v.estimated?` · ${v.estimated} 次用量估算`:''}${v.failed?` · ${v.failed} 次失败或中断`:''}</small></div>`).join('')+data.byPurpose.map(v=>`<p class="settings-note">${esc(labels[v.purpose]||v.purpose)}：${v.calls} 次 · ${(v.input+v.output).toLocaleString()} token</p>`).join('');
      const a=state.settings.api,p=data.pricing[a.provider+'|'+a.baseUrl+'|'+a.model];for(const k of ['input','cached','output'])if(p&&$('#price-'+k).value==='')$('#price-'+k).value=p[k];
    }catch(e){box.textContent=e.message;}}
  $('#refreshUsage').onclick=usage;usage();
  $('#savePricing').onclick=async e=>{const note=$('#pricingStatus');try{const body={};for(const k of ['input','cached','output']){const input=$('#price-'+k);if(input.value===''||!input.checkValidity()){input.focus();throw new Error('请填写三个有效单价；免费部分可填 0。');}body[k]=Number(input.value);}e.currentTarget.disabled=true;await api('/api/usage/pricing',{method:'PUT',body});note.textContent='单价已保存，从下一次调用开始估算。';await usage();}catch(e){note.textContent=e.message;}finally{$('#savePricing').disabled=false;}};
}
export async function renderTracking(box,id,api,onChange){
  box.dataset.trackingId=id;box.textContent='正在读取…';try{const rows=await api(`/api/characters/${encodeURIComponent(id)}/tracking`);if(!box.isConnected||box.dataset.trackingId!==id||document.querySelector('#tabTracking')?.getAttribute('aria-selected')!=='true')return;
    box.innerHTML=rows.length?rows.map(t=>`<article class="memory-card"><h4>${esc(t.title)}</h4><p>${esc(t.progress)}</p><small>${esc(new Date(t.updated_at).toLocaleDateString('zh-CN'))} 更新</small><div class="tracking-actions"><button type="button" class="text-button" data-track="${esc(t.id)}" data-status="completed">已完成，存入记忆</button><button type="button" class="text-button" data-track="${esc(t.id)}" data-status="cancelled">不再跟进</button></div></article>`).join(''):'<div class="empty-memory"><h4>暂无进行中的事项</h4></div>';
    trackingEvents?.abort();trackingEvents=new AbortController();box.addEventListener('click',async e=>{const button=e.target.closest('[data-track]');if(!button)return;button.disabled=true;try{await api(`/api/characters/${encodeURIComponent(id)}/tracking/${encodeURIComponent(button.dataset.track)}`,{method:'PUT',body:{status:button.dataset.status}});await renderTracking(box,id,api,onChange);onChange();}catch(error){button.disabled=false;const p=document.createElement('p');p.className='form-error';p.textContent=error.message;box.append(p);}},{signal:trackingEvents.signal});
  }catch(e){box.textContent=e.message;}
}
