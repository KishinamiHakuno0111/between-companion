import {characterStudio,fitAvatar,renderRelationship} from './character-studio.js';
import {createMediaUI,mediaFigure,workflowForm,bindWorkflow} from './media-ui.js';
import {groupUI} from './group-ui.js';
import {createSocialUI} from './social-ui.js';
import {personaLimit} from './character-profile.js';
import {naturalParts,legacyEmoji} from './dialogue.js';
import {startUnreadUI} from './unread-ui.js';
import {extraSettings,bindExtraSettings,renderTracking,kindLabel} from './companion-ui.js';
import {citedText,replyExtras,replySpeaker,speechControl,startRecording} from './chat-features.js';
import {proactivePanel,readProactiveForm,validateProactiveForm,bindProactiveSettings,characterProactive,characterPlans,startProactiveUI} from './proactive-ui.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={attach:'M21 11l-8.5 8.5a6 6 0 0 1-8.5-8.5L13 2a4 4 0 0 1 5.7 5.7L10 16.4a2 2 0 0 1-2.8-2.8L15 5.8',chat:'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z',book:'M12 7v14M3 3h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5v16h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M9 3l-1 2-3 1-2 4 1 2-1 2 2 4 3 1 1 2h6l1-2 3-1 2-4-1-2 1-2-2-4-3-1-1-2z',plus:'M12 5v14M5 12h14',search:'M21 21l-4.5-4.5M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15',chevron:'M9 5l7 7-7 7',back:'M15 5l-7 7 7 7',edit:'M12 20H4V12M16 3l5 5-10 10-6 1 1-6zM14 5l5 5',panel:'M3 4h18v16H3zM15 4v16',close:'M6 6l12 12M6 18L18 6',user:'M20 21v-2a7 7 0 0 0-14 0v2M13 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8',arrow:'M12 19V5M5 12l7-7 7 7',lock:'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4',spark:'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',leaf:'M20 4C11 2 3 9 7 15s14 3 13-11zM4 21l10-11',heart:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z',trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',check:'M5 12l4 4L19 6',stop:'M6 6h12v12H6z',plug:'M8 3v5M16 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2'};
paths.social='M4 4h13v14a2 2 0 0 0 4 0V8h-4M4 4v14a2 2 0 0 0 2 2h13M7 8h7M7 11h3v4H7zM13 11h1M13 15h1';
paths.refresh='M20 8a8 8 0 1 0 .5 7M20 3v5h-5';
const icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.spark}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach(n=>n.innerHTML=icon(n.dataset.icon));

const initials=name=>Array.from(String(name||'').trim())[0]||'';
function avatar(c,size='',editable=false){
  const classes='avatar '+esc(c.color||'plum')+' '+size;
  const face=c.avatar?.startsWith('data:')?`<img src="${esc(c.avatar)}" alt="">`:`<span class="avatar-initial">${esc(initials(c.name))}</span>`;
  if(editable==='mention')return `<button type="button" class="${classes}" data-mention-member="${esc(c.id)}" aria-label="@ ${esc(c.name)}" aria-haspopup="dialog" title="@ ${esc(c.name)}">${face}</button>`;
  if(editable)return `<button type="button" class="${classes}" data-edit-avatar="${esc(c.id)}" aria-label="编辑角色：${esc(c.name)}" aria-haspopup="dialog" title="编辑角色"${recordingBusy?' disabled':''}>${face}</button>`;
  return `<div class="${classes}" aria-hidden="true">${face}</div>`;
}
let revealedMemoryId=null;
let state={characters:[],settings:{api:{},player:{name:'我'}}}, activeId=null, messages=[], memories=[], detailTab='memory', retryId=null, stats=null, saveHandler=null, modalBusy=false;
const drafts=new Map(),mediaDrafts=new Map();
const chatRuns=new Map(), chatNotices=new Map();
const isSending=()=>chatRuns.has(activeId);
let selectionVersion=0, loadingChat=false;
let pendingAttachments=[], uploading=false;
let toastTimer,recording=null,recordingBusy=false,recordingTimer=null,speech=null,speechController=null,speechURL=null,preferencesBusy=false;
let speechMessageId=null;
let voicePhase='idle',voiceVersion=0,voiceRequest=null,voiceFrame=null,voiceStarted=0,voiceLastSample=0,voiceLastDraw=0;
const voiceLevels=Array(48).fill(0),voiceLocked=new Map();
const active=()=>state.characters.find(c=>c.id===activeId);
const effectivePlayer=()=>active()?.playerOverride ?? state.settings.player;
function toast(message){clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,5000);}
async function api(path,{method='GET',body,signal}={}) {
  const response=await fetch(path,{method,signal,headers:{'Content-Type':'application/json','X-Companion':'1'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error || '操作失败'),{status:response.status});return data;
}
function characterPath(suffix=''){return `/api/characters/${encodeURIComponent(activeId)}${suffix}`;}
const mediaUI=createMediaUI({api,esc,toast,character:active});
const social=createSocialUI({mediaUI,api,esc,avatar,icon,toast,openModal,getPlayer:()=>state.settings.player,openSquare:()=>setNavigation('social'),getCharacters:()=>state.characters,hasModel:()=>Boolean(state.settings.api.hasKey&&state.settings.api.model),openSettings:()=>apiModal('social'),connectModel:()=>apiModal()});
const groups=groupUI({api,getState:()=>state,esc,avatar,mediaUI,openModal,renderSidebar,returnToChatList,toast,canOpen:()=>!recordingBusy});
async function refresh(){
  state=await api('/api/state');
  renderSidebar();
  if (!$('#socialDirectory').hidden) renderSocialDirectory();
  social.refreshEmpty();
}
let sidebarMarkup='';
function renderSidebar(){
  applyDisplaySettings();
  renderTools();
  const query=$('#searchCharacters').value.trim().toLowerCase();
  $('#characterCount').textContent=state.characters.length+(state.groups?.length||0);
  const listHTML=groups.sidebar(query)+state.characters.filter(c=>c.name.toLowerCase().includes(query)).map(c=>`<button class="character-item ${c.id===activeId&&!groups.active?'active':''}" data-character="${esc(c.id)}" ${c.id===activeId&&!groups.active?'aria-current="true"':''}>${avatar(c)}<div class="character-copy"><div class="character-top"><strong>${esc(c.name)}</strong></div><p>${esc(c.lastMessage || c.tagline || '暂无消息')}</p></div></button>`).join('') || '<p class="helper">暂无角色</p>';
  if(sidebarMarkup!==listHTML){$('#characterList').innerHTML=listHTML;sidebarMarkup=listHTML;}
  unread.paint();
  const ready=state.settings.api.hasKey && state.settings.api.model;
  $('#connectionLabel').textContent=ready?`API 设置 · ${state.settings.api.provider==='deepseek'?'DeepSeek':'已连接'}`:'API 设置 · 未连接';
  $('.status-dot').classList.toggle('connected',Boolean(ready));
  const p=state.settings.player;$('#navPlayer').innerHTML=p.avatar?`<img src="${esc(p.avatar)}" alt="">`:esc(initials(p.name));
}
function renderHeader(){
  const c=active();if(!c)return;
  $('#headerAvatar').innerHTML=avatar(c,'',true);$('#chatName').textContent=c.name;$('#chatTagline').textContent=c.tagline || '';
  $('#personaLabel').textContent=`以「${effectivePlayer().name}」的身份聊天${c.playerOverride?' · 专属人设':''}`;
  $('#personaShortcut').setAttribute('aria-label',$('#personaLabel').textContent+'，设置专属人设');$('#personaShortcut').title=$('#personaLabel').textContent;
  $('#profileCard').innerHTML=`<div class="profile-card"><div class="portrait-wrap">${avatar(c,'large',true)}</div><h3>${esc(c.name)}</h3>${c.origin?`<small class="profile-origin">来源 · ${esc(c.origin)}</small>`:''}<p>${esc(c.tagline)}</p><button type="button" class="text-button profile-stickers" id="roleStickers" aria-haspopup="dialog" aria-expanded="false">管理 TA 的表情包</button></div>`;
  $('#roleStickers').onclick=e=>mediaUI.open(e.currentTarget,{owner:c.id,title:c.name+'的表情',manager:true});
  $('#conversationIntro').innerHTML='';
  $('#editCharacter').disabled=false;
  $('#personaShortcut').disabled=false;
  $('#contextStatus').disabled=false;
}
const timeLabel=value=>new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
function messageHTML(m){
  const mine=m.role==='user',p=effectivePlayer(),c=active();
  const parts=!mine&&!m.metadata?.dialogueFormatted?naturalParts(m.content||'',state.settings.api.naturalChat):[m.content];
  const emoji=mine?'':legacyEmoji(m.metadata?.media);
  if(emoji&&!parts.length)parts.push('');
  const bubbles=parts.map((content,i)=>{
    const reaction=i===parts.length-1&&emoji&&!content?.includes(emoji)?emoji:'';
    if(!content&&!reaction)return '';
    const legacyPart=parts.length>1?i:null;
    const playing=speechMessageId===speechKey(m.id,legacyPart);
    return '<div class="bubble">'+(content===m.content?citedText(m):esc(content)).trimEnd()+(reaction?(content?' ':'')+reaction:'')+replySpeaker(m,playing,legacyPart)+'</div>';
  }).join('');
  return `<div class="message-row ${mine?'user':'assistant'}" data-message="${esc(m.id)}" ${m.unread?`data-unread-chat="${esc(m.id)}"`:''}>${mine?`<div class="user-letter">${p.avatar?`<img src="${esc(p.avatar)}" alt="">`:esc(initials(p.name))}</div>`:avatar(c,'small',true)}<div class="message-col"><div class="message-name">${esc(mine?p.name:c.name)}</div>${bubbles}${attachmentHTML(m)}${emoji?'':mediaFigure(m.metadata?.media,esc)}${replyExtras(m)}<div class="message-time">${m.metadata?.greeting?'角色开场白 · ':''}${timeLabel(m.created_at)}</div></div></div>`;
}
function attachmentURL(a,characterId=activeId){return `/api/characters/${encodeURIComponent(characterId)}/attachments/${encodeURIComponent(a.id)}`;}
const fileSize=bytes=>bytes>=1048576?`${(bytes/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(bytes/1024))} KB`;
function attachmentHTML(m){
  const list=m.metadata?.attachments||[];if(!list.length)return '';
  return `<div class="message-attachments">${list.map(a=>`<a class="message-attachment ${a.kind==='image'?'image-attachment':''}" href="${attachmentURL(a,m.character_id)}" download="${esc(a.name)}">${a.kind==='image'?`<img src="${attachmentURL(a,m.character_id)}" alt="${esc(a.name)}" loading="lazy">`:icon('attach')}<span>${esc(a.name)}<small>${fileSize(a.size)}</small></span></a>`).join('')}</div>`;
}
function renderAttachments(){
  $('#attachFile').disabled=!activeId||loadingChat||isSending()||uploading;
  const asset=mediaDrafts.get(activeId);
  $('#mediaPickerButton').disabled=!activeId||loadingChat||isSending()||uploading;
  $('#attachmentDrafts').hidden=!pendingAttachments.length&&!uploading&&!asset;
  const chip=asset?'<div class="attachment-chip"><img src="/api/media/'+encodeURIComponent(asset.id)+'/file" alt=""><span>'+esc(asset.label)+'</span><button type="button" data-clear-media aria-label="移除待发送图片" '+(isSending()?'disabled':'')+'>'+icon('close')+'</button></div>':'';
  $('#attachmentDrafts').innerHTML=chip+pendingAttachments.map(a=>`<div class="attachment-chip">${a.kind==='image'?`<img src="${attachmentURL(a)}" alt="">`:icon('attach')}<span title="${esc(a.name)}">${esc(a.name)}<small>${fileSize(a.size)}</small></span><button type="button" data-remove-attachment="${esc(a.id)}" aria-label="移除附件 ${esc(a.name)}" ${isSending()||uploading?'disabled':''}>${icon('close')}</button></div>`).join('')+(uploading?'<span class="helper">正在添加附件…</span>':pendingAttachments.length?'<small class="attachment-hint">发送时上传给模型服务商；文档解析可能计费。</small>':'');
}
async function addAttachments(fileList){
  if(!activeId||loadingChat||isSending()||uploading)return;
  const selected=Array.from(fileList);if(!selected.length)return;
  if(selected.length+pendingAttachments.length>4){toast('每条消息最多添加 4 个附件。');return;}
  const id=activeId;uploading=true;renderAttachments();
  try{
    for(const file of selected){
      const ext={ 'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp' }[file.type];
      const name=file.name||`粘贴图片-${Date.now()}${ext||'.bin'}`;
      const response=await fetch(`/api/characters/${encodeURIComponent(id)}/attachments?name=${encodeURIComponent(name)}`,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Companion':'1'},body:file});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'添加附件失败');
    }
  }catch(e){toast(e.message);}
  finally{uploading=false;if(activeId===id){try{const list=await api(`/api/characters/${encodeURIComponent(id)}/attachments`);if(activeId===id)pendingAttachments=list;}catch{toast('附件列表刷新失败');}}renderAttachments();$('#attachmentInput').value='';}
}
$('#mediaPickerButton').onclick=e=>{
  const id=activeId;
  mediaUI.open(e.currentTarget,{title:'我的表情',onPick:asset=>{
    if(activeId===id&&!isSending()&&!recordingBusy)return send(false,null,asset);
  }});
};
$('#attachFile').onclick=()=>$('#attachmentInput').click();
$('#attachmentInput').onchange=e=>addAttachments(e.target.files);
window.addEventListener('between-file-paste',e=>{if(e.detail instanceof File)addAttachments([e.detail]);});
$('#messageInput').addEventListener('paste',e=>{
  const files=Array.from(e.clipboardData?.items||[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter(Boolean);
  if(files.length){e.preventDefault();const text=e.clipboardData.getData('text/plain');if(text){const input=$('#messageInput');input.setRangeText(text,input.selectionStart,input.selectionEnd,'end');}addAttachments(files);}
});
$('.composer').addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
$('.composer').addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();addAttachments(e.dataTransfer.files);}});
$('#attachmentDrafts').onclick=async e=>{if(e.target.closest('[data-clear-media]')&&!isSending()){mediaDrafts.delete(activeId);renderAttachments();return;}const b=e.target.closest('[data-remove-attachment]');if(!b||isSending()||uploading)return;const id=activeId;b.disabled=true;try{await api(`/api/characters/${encodeURIComponent(id)}/attachments/${encodeURIComponent(b.dataset.removeAttachment)}`,{method:'DELETE'});if(activeId===id){pendingAttachments=pendingAttachments.filter(a=>a.id!==b.dataset.removeAttachment);renderAttachments();}}catch(error){b.disabled=false;toast(error.message);}};
const messageMarkup=new WeakMap();
let renderedCharacterId=null;
const nearBottom=()=>{const box=$('#chatScroll');return box.scrollHeight-box.scrollTop-box.clientHeight<100;};
function renderMessages({bottom=false}={}){
  const list=$('#messages'),follow=bottom||nearBottom();
  if(renderedCharacterId!==activeId){list.replaceChildren();renderedCharacterId=activeId;bottom=true;}
  const existing=new Map(Array.from(list.children).filter(n=>n.id!=='streamRow').map(n=>[n.dataset.message?'message:'+n.dataset.message:n.dataset.date,n]));
  let cursor=list.firstElementChild,lastDate='';
  const place=(key,html)=>{
    let node=existing.get(key);existing.delete(key);
    if(!node){const template=document.createElement('template');template.innerHTML=html;node=template.content.firstElementChild;}
    else if(messageMarkup.get(node)!==html){const template=document.createElement('template');template.innerHTML=html;node.replaceChildren(...template.content.firstElementChild.childNodes);}
    messageMarkup.set(node,html);
    if(node!==cursor)list.insertBefore(node,cursor);
    cursor=node.nextElementSibling;
  };
  for(const m of messages){
    if(m.role==='notice'&&!m.metadata?.memoryId)continue;
    const date=new Date(m.created_at).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
    if(date!==lastDate){place('date:'+date,`<div class="date-divider" data-date="${esc('date:'+date)}">${esc(date)}</div>`);lastDate=date;}
    const markup=m.role==='notice'
      ? `<div class="memory-event" data-message="${esc(m.id)}">${icon('leaf')}<span>${esc(m.content)}</span></div>`
      : messageHTML(m);
    place('message:'+m.id,markup);
  }
  for(const node of existing.values())node.remove();
  const last=messages.filter(m=>m.role!=='notice').at(-1);retryId=last?.role==='user'?last.id:null;
  if(retryId&&!isSending())showAlert('上一条消息尚未完成，可以继续生成。',true);
  const live=chatRuns.get(activeId)?.row;
  if(live&&list.lastElementChild!==live)list.append(live);
  if(bottom||follow)scrollBottom();
}
function scrollBottom(){const box=$('#chatScroll');box.scrollTop=box.scrollHeight;}
function showAlert(message,retry=false){const n=$('#chatAlert');n.hidden=false;n.textContent=message;if(retry){const b=document.createElement('button');b.textContent='重试回复';b.onclick=()=>send(true);n.append(b);const edit=document.createElement('button');edit.textContent='编辑后重试';edit.onclick=restoreFailedMessage;n.append(edit);}}
async function restoreFailedMessage(){
  if(isSending()||!retryId)return;
  const id=activeId,messageId=retryId;
  try{
    const restored=await api(`/api/characters/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}`,{method:'DELETE'});
    chatNotices.delete(id);drafts.set(id,restored.content);if(restored.media)mediaDrafts.set(id,restored.media);
    const history=await api(`/api/characters/${encodeURIComponent(id)}/messages`);
    if(activeId!==id)return;
    $('#messageInput').value=restored.content;pendingAttachments=restored.attachments;retryId=null;$('#chatAlert').hidden=true;
    messages=history;renderMessages();renderAttachments();await refresh();$('#messageInput').focus();
  }catch(error){toast(error.message);}
}
function renderDetails(){
  const revealed=Boolean(activeId&&activeId===revealedMemoryId&&detailTab==='memory');
  $('#memoryCount').hidden=!revealed;
  $('#memoryCount').textContent=revealed?memories.length:'';
  $('#tabMemory').setAttribute('aria-selected',detailTab==='memory');$('#tabPersona').setAttribute('aria-selected',detailTab==='persona');$('#tabTracking')?.setAttribute('aria-selected',detailTab==='tracking');$('#tabRelationship')?.setAttribute('aria-selected',detailTab==='relationship');
  const c=active();
  if(!c){$('#detailContent').innerHTML='<div class="empty-memory"><h4>暂无角色</h4><button class="button primary" id="memoryCreateCharacter">创建角色</button></div>';$('#memoryCreateCharacter').onclick=()=>characterModal();return;}
  if(detailTab==='relationship'){renderRelationship({box:$('#detailContent'),id:c.id,api,openModal,refresh:renderDetails});return;}
  if(detailTab==='tracking'){renderTracking($('#detailContent'),c.id,api,()=>{refresh();api(`/api/characters/${encodeURIComponent(c.id)}/memories`).then(v=>{if(activeId===c.id)memories=v;});});return;}
  if(detailTab==='memory'){
    const toggle='<button type="button" class="button secondary" id="memoryDisclosure" aria-expanded="'+revealed+'">'+icon(revealed?'book':'lock')+(revealed?'收起记忆':'查看 TA 的记忆')+'</button>';
    if(!revealed){$('#detailContent').innerHTML=toggle;return;}
    const kinds=['长期事实','近期事实','共同经历'],ordered=[...memories].sort((a,b)=>kinds.indexOf(kindLabel(a))-kinds.indexOf(kindLabel(b)));
    $('#detailContent').innerHTML=toggle+`${memories.length?ordered.map((m,i)=>`${i===0||kindLabel(m)!==kindLabel(ordered[i-1])?`<h4 class="memory-section-title">${esc(kindLabel(m))}</h4>`:''}<article class="memory-card"><div class="memory-card-top">${icon(m.category==='约定'?'clock':m.category==='喜好'?'heart':'leaf')}<strong>${esc(m.title)}</strong></div><p>${esc(m.content)}</p><div class="memory-meta"><span>${m.source==='auto'?'从对话中记住':'手动添加'} · ${esc(kindLabel(m))}</span><div class="memory-actions"><button data-edit-memory="${esc(m.id)}" aria-label="编辑${esc(m.title)}" title="编辑记忆">${icon('edit')}</button><button data-delete-memory="${esc(m.id)}" aria-label="删除${esc(m.title)}" title="删除记忆">${icon('trash')}</button></div></div></article>`).join(''):`<div class="empty-memory">${icon('book')}<h4>暂无记忆</h4></div>`}<button class="add-memory" id="addMemory">${icon('plus')}添加记忆</button>`;
    $('#addMemory').onclick=()=>memoryModal();
  }else{
    const p=effectivePlayer();
    $('#detailContent').innerHTML=`<div class="persona-card"><small>${c.playerOverride?'仅在这段对话生效':'正在使用全局人设'}</small><h4>${esc(p.name)}</h4><p>${esc(p.persona || '未设置人设。')}</p></div><button class="button secondary full" id="editLocalPersona">${icon('edit')}设置专属人设</button><p class="helper persona-explain">专属人设会完整覆盖全局人设。其他角色仍使用各自的人设设置。</p>`;
    $('#editLocalPersona').onclick=()=>playerModal(true);
  }
}
async function selectCharacter(id){
  if(recordingBusy)return;
  groups.leave();mediaUI.close();stopSpeech();
  if(activeId)drafts.set(activeId,$('#messageInput').value);
  $('#messageInput').value=drafts.get(id)||'';
  if(activeId!==id){revealedMemoryId=null;memories=[];}
  const version=++selectionVersion,run=chatRuns.get(id);
  activeId=id;
  loadingChat=!run;
  messages=run?.messages||[];memories=run?.memories||[];pendingAttachments=run?.attachments||[];
  stats=run?.stats||null;
  $('#chatAlert').hidden=true;
  localStorage.setItem('between.active',id);
  renderSidebar();renderHeader();renderDetails();renderMessages();renderAttachments();renderSendButton();
  $('#messageInput').disabled=false;
  if(!run){
    try{
      const [history,remembered,files]=await Promise.all([api(characterPath('/messages')),api(characterPath('/memories')),api(characterPath('/attachments'))]);
      if(version!==selectionVersion)return;
      messages=history;memories=remembered;pendingAttachments=files;
      renderMessages();renderDetails();renderAttachments();
    }finally{
      if(version===selectionVersion){loadingChat=false;renderSendButton();renderAttachments();}
    }
  }
  const notice=chatNotices.get(id);
  if(notice)showAlert(notice,Boolean(retryId)&&!isSending());
}
function setNavigation(view){
  if(groups.active){groups.leave();renderSidebar();}
  mediaUI.close();
  if(revealedMemoryId){revealedMemoryId=null;renderDetails();}
  const onFeed=view==='social';
  $('#app').classList.toggle('social-mode',onFeed);
  if(onFeed)$('#app').classList.remove('details-open');
  for(const [id,destination] of [['navChats','chats'],['navSocial','social']]){
    const button=$('#'+id), selected=view===destination;
    button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));
  }
  $('#conversations').hidden=onFeed;
  $('#socialDirectory').hidden=!onFeed;
  if (onFeed) {
    $('#socialAuthorSearch').value='';
    social.showFeed(null);
    renderSocialDirectory();
  } else {
    social.hideFeed();
  }
}
function filterSocialAuthors(){
  const query=$('#socialAuthorSearch').value.trim().toLowerCase();
  let visible=0;
  for (const button of $('#socialAuthors').children) {
    button.hidden=!button.querySelector('.social-author-name').textContent.toLowerCase().includes(query);
    if (!button.hidden) visible++;
  }
  const empty=$('#socialNoAuthors');
  empty.hidden=visible>0;
  empty.textContent=state.characters.length?'没有匹配的角色':'暂无角色';
}
function syncSocialSelection(){
  const selected=social.mine?'@mine':social.characterId;
  for (const button of $('#socialDirectory').querySelectorAll('button')) {
    const scope=button.id==='socialMine'?'@mine':(button.dataset.socialAuthor || null);
    if (scope===selected) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  $('#socialScopeSelect').value=selected || '';
}
function renderSocialDirectory(){
  const characters=state.characters;
  if (social.characterId && !characters.some(c=>c.id===social.characterId)) social.showFeed(null);
  const authors=$('#socialAuthors'), group=$('#socialScopeSelect optgroup');
  const buttons=characters.map(c=>`<button type="button" class="social-directory-item" data-social-author="${esc(c.id)}" aria-controls="socialPage">${avatar(c,'small')}<span class="social-author-name">${esc(c.name)}</span></button>`).join('');
  const options=characters.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  // Keep the focused role and list position when a chat refreshes in the background.
  const focused=authors.contains(document.activeElement)?document.activeElement.dataset.socialAuthor:null;
  const top=authors.scrollTop;
  authors.innerHTML=buttons;
  if (group.innerHTML!==options) group.innerHTML=options;
  $('#socialAuthorCount').textContent=characters.length;
  syncSocialSelection();
  filterSocialAuthors();
  unread.paint();
  authors.scrollTop=top;
  if (focused) authors.querySelector(`[data-social-author="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
}
function selectSocialScope(id){
  social.showFeed(id==='@mine'?null:id,id==='@mine');
  syncSocialSelection();
}
function showDetails(){$('#app').classList.remove('hide-details');$('#app').classList.add('details-open');renderDetails();}
function renderEmpty(){
  activeId=null;messages=[];memories=[];$('#messages').innerHTML='';$('#headerAvatar').innerHTML='';$('#chatName').textContent='聊天';$('#chatTagline').textContent='';$('#profileCard').innerHTML='';
  $('#conversationIntro').innerHTML='<div class="no-character"><p>暂无对话</p><button class="button primary" id="emptyCreateCharacter">创建角色</button></div>';
  $('#emptyCreateCharacter').onclick=()=>characterModal();
  pendingAttachments=[];renderAttachments();renderTools();
  for(const id of ['messageInput','sendMessage','attachFile','editCharacter','personaShortcut','contextStatus'])$('#'+id).disabled=true;
  $('#app').classList.add('hide-details');renderDetails();
}
function openModal(title,content,handler,{label='保存',extra='',eyebrow=''}={}){
  $('#saveModal').hidden=false;$('#modal').classList.remove('settings-dialog');$('#modalForm').noValidate=false;
  $('#modalTitle').textContent=title;$('#modalEyebrow').textContent=eyebrow;$('#modalEyebrow').hidden=!eyebrow;$('#modalContent').innerHTML=content;$('#modalExtra').innerHTML=extra;$('#modalError').hidden=true;$('#saveModal').textContent=label;$('#saveModal').disabled=false;$('#cancelModal').hidden=label==='知道了';saveHandler=handler;$('#modal').showModal();
}
function closeModal(){if(!modalBusy)$('#modal').close();}
$('#closeModal').onclick=closeModal;$('#cancelModal').onclick=closeModal;
$('#modal').addEventListener('cancel',e=>{if(modalBusy)e.preventDefault();});
$('#modalForm').onsubmit=async e=>{
  e.preventDefault();if(modalBusy)return;modalBusy=true;$('#saveModal').disabled=true;$('#modalError').hidden=true;
  try{const result=await saveHandler?.(new FormData(e.target));if(result!==false)$('#modal').close();}catch(error){$('#modalError').textContent=error.message;$('#modalError').hidden=false;}finally{modalBusy=false;$('#saveModal').disabled=false;}
};
const field=(label,name,value='',{type='text',max=3000,required=false,help='',placeholder=''}={})=>`<label class="field"><span>${esc(label)}</span>${type==='textarea'?`<textarea name="${name}" maxlength="${max}" ${required?'required':''} placeholder="${esc(placeholder)}">${esc(value)}</textarea>`:`<input type="${type}" name="${name}" value="${esc(value)}" maxlength="${max}" ${required?'required':''} placeholder="${esc(placeholder)}" ${type==='password'?'autocomplete="new-password"':''}>`}${help?`<small>${esc(help)}</small>`:''}</label>`;

function apiModal(initialTab='api'){
  const a=state.settings.api;
  let available=a.models || [], manual=Boolean(a.model&&!available.some(m=>m.id===a.model));
  const options=(models,chosen)=>'<option value="">'+(models.length?'请选择模型':'先连接以获取模型')+'</option>'+models.map(m=>`<option value="${esc(m.id)}" ${m.id===chosen?'selected':''}>${esc(m.name===m.id?m.id:`${m.name} · ${m.id}`)}</option>`).join('');
  openModal('API 设置',`<label class="field"><span>服务类型</span><select name="provider"><option value="deepseek" ${a.provider==='deepseek'?'selected':''}>DeepSeek 官方</option><option value="openai" ${a.provider==='openai'?'selected':''}>OpenAI 兼容接口</option></select></label>${field('API 地址','baseUrl',a.baseUrl,{required:true,max:500})}<div class="field"><label for="apiKeyInput">API Key</label><div class="key-connect"><input type="password" id="apiKeyInput" name="apiKey" maxlength="1000" autocomplete="new-password" placeholder="${a.hasKey?'已保存 · 留空保持不变':'输入 API Key'}"><button type="button" class="button secondary" id="connectApi">连接</button></div><small id="connectionResult" role="status"></small></div><div class="field"><label for="modelSelect">模型</label><select id="modelSelect" name="model" ${manual?'hidden disabled':'required'}>${options(available,a.model)}</select><input id="modelManual" name="model" maxlength="120" value="${esc(a.model)}" placeholder="模型 ID" ${manual?'required':'hidden disabled'}><button type="button" class="text-button" id="toggleModelInput">${manual?'使用下拉选择':'手动填写模型 ID'}</button></div><div class="field-row">${field('上下文上限（token）','contextTokens',a.contextTokens,{type:'number',required:true})}${field('回复上限（token）','outputTokens',a.outputTokens??'',{type:'number',placeholder:'自动：使用模型上限'})}</div><p class="helper" id="modelLimits">回复上限留空为自动，不要求模型写满。</p><label class="check-field"><input name="autoMemory" type="checkbox" ${a.autoMemory?'checked':''}><span>自动记忆<small>记忆提取与历史压缩会额外调用模型。</small></span></label>${a.hasKey?'<label class="check-field"><input type="checkbox" name="clearKey"><span>移除已保存的密钥</span></label>':''}`,async f=>{
    state=await api('/api/settings',{method:'PUT',body:{api:{...Object.fromEntries(f),models:available,contextTokens:Number(f.get('contextTokens')),outputTokens:f.get('outputTokens')===''?null:Number(f.get('outputTokens')),autoMemory:f.has('autoMemory'),clearKey:f.has('clearKey')}}});renderSidebar();renderHeader();toast('API 配置已保存');
  });
  function modelChanged(){
    const m=available.find(m=>m.id===$('#modelSelect').value);
    if(m?.contextTokens)$('[name="contextTokens"]').value=m.contextTokens;
    $('#modelLimits').textContent=$('[name="provider"]').value==='deepseek'?`模型最大输出 ${(m?.maxOutputTokens||393216).toLocaleString()} token；留空使用模型上限。`:'回复上限留空为自动，使用服务商默认设置。';
  }
  function setManual(value){manual=value;$('#modelSelect').hidden=manual;$('#modelSelect').disabled=manual;$('#modelSelect').required=!manual;$('#modelManual').hidden=!manual;$('#modelManual').disabled=!manual;$('#modelManual').required=manual;$('#toggleModelInput').textContent=manual?'使用下拉选择':'手动填写模型 ID';}
  function invalidate(){available=[];$('#modelSelect').innerHTML=options([],'');$('#connectionResult').textContent='';$('#modelManual').value='';setManual(false);}
  $('#toggleModelInput').onclick=()=>setManual(!manual);
  $('#modelSelect').onchange=modelChanged;
  $('[name="provider"]').onchange=e=>{const deep=e.target.value==='deepseek';$('[name="baseUrl"]').value=deep?'https://api.deepseek.com':'https://api.openai.com/v1';$('[name="contextTokens"]').value=deep?1048576:131072;$('[name="outputTokens"]').value='';$('#apiKeyInput').value='';invalidate();};
  $('[name="baseUrl"]').oninput=invalidate;$('#apiKeyInput').oninput=invalidate;
  $('#connectApi').onclick=async()=>{
    if(modalBusy)return;
    const f=new FormData($('#modalForm')), credentials={provider:f.get('provider'),baseUrl:f.get('baseUrl'),apiKey:f.get('apiKey')};
    modalBusy=true;$('#connectApi').disabled=true;$('#saveModal').disabled=true;$('#connectApi').textContent='连接中…';$('#modalError').hidden=true;$('#connectionResult').textContent='';
    try{
      const result=await api('/api/models',{method:'POST',body:credentials});
      const current=new FormData($('#modalForm'));
      if(Object.entries(credentials).some(([key,value])=>current.get(key)!==value)){ $('#connectionResult').textContent='配置已更改，请重新连接。';return; }
      available=result.models;
      const chosen=available.some(m=>m.id===a.model)?a.model:available.find(m=>m.id==='deepseek-flash')?.id||available[0].id;
      $('#modelSelect').innerHTML=options(available,chosen);setManual(false);modelChanged();$('#connectionResult').textContent=`已连接 · ${available.length} 个模型`;
    }catch(e){$('#modalError').textContent=e.message;$('#modalError').hidden=false;}
    finally{modalBusy=false;$('#connectApi').disabled=false;$('#saveModal').disabled=false;$('#connectApi').textContent='连接';}
  };
  decorateSettings(initialTab);
}
function applyDisplaySettings(){
  const a=state.settings.api;
  document.body.classList.toggle('hide-reasoning',a.showReasoning===false);
  document.body.classList.toggle('show-consulted',a.showConsulted===true);
  document.body.classList.toggle('large-messages',a.messageSize==='large');
  $('#generationStatus').textContent=chatRuns.get(activeId)?.status || (a.sendKey==='modifier'?'Ctrl / ⌘ + Enter 发送 · Enter 换行':'Enter 发送 · Shift + Enter 换行');
}
function decorateSettings(initialTab){
  const a=state.settings.api,apiSave=saveHandler,content=$('#modalContent');let apiDirty=false;
  let activeTab='api', otherEdits=false;
  $('#modal').classList.add('settings-dialog');$('#modalTitle').textContent='设置';$('#modalForm').noValidate=true;
  const apiPanel=document.createElement('section');apiPanel.id='settings-api';apiPanel.className='settings-panel';apiPanel.setAttribute('role','tabpanel');apiPanel.setAttribute('aria-labelledby','settings-tab-api');
  apiPanel.append(...content.childNodes);const memoryControl=apiPanel.querySelector('[name="autoMemory"]').closest('label');memoryControl.remove();
  const heading=document.createElement('h3');heading.textContent='API 设置';apiPanel.prepend(heading);
  apiPanel.addEventListener('input',()=>apiDirty=true);apiPanel.addEventListener('change',()=>apiDirty=true);
  const toggle=(name,label,checked,help='')=>`<label class="setting-toggle"><span>${label}${help?`<small>${help}</small>`:''}</span><input type="checkbox" name="${name}" role="switch" ${checked?'checked':''}></label>`;
  content.innerHTML=`<nav class="settings-nav" role="tablist" aria-label="设置分类" aria-orientation="vertical">${[['api','plug','API 设置'],['chat','chat','聊天'],['voice','user','语音'],['media','panel','图片与表情'],['display','panel','显示与操作']].map(([id,glyph,label])=>`<button type="button" id="settings-tab-${id}" role="tab" aria-controls="settings-${id}" aria-selected="${id==='api'}" tabindex="${id==='api'?0:-1}" data-settings-tab="${id}">${icon(glyph)}<span>${label}</span></button>`).join('')}</nav><div class="settings-panels"></div>`;
  $('.settings-panels').append(apiPanel);
  $('.settings-panels').insertAdjacentHTML('beforeend',`<section id="settings-chat" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-chat" hidden><h3>聊天</h3>${toggle('naturalChat','自然聊天',a.naturalChat!==false,'支持连续发送和插话，由 AI 决定一次回复几条。')}${toggle('relationshipUpdates','更新 TA 对你的印象',a.relationshipUpdates!==false,'随交流逐步调整，可在角色资料中查看和修改。')}${toggle('trackProgress','跟进进行中的事情',a.trackProgress!==false,'独立记录进展，明确完成后才归入记忆。')}${toggle('readUrl','阅读消息中的链接',a.readUrl,'使用 DeepSeek 官方 deepseek-flash 时生效。')}${toggle('autoMemory','自动记忆',a.autoMemory,'从对话中提取重要信息，额外调用模型。')}<p class="settings-note">每个角色的记忆独立保存，可在角色资料的「TA 的记忆」中查看和修改。</p></section><section id="settings-voice" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-voice" hidden><h3>语音</h3><label class="field"><span>朗读音色</span><select name="voice"><option value="stella" ${a.voice!=='tide'?'selected':''}>海星 · 女声</option><option value="tide" ${a.voice==='tide'?'selected':''}>暗潮 · 男声</option></select></label><p class="settings-note">语音输入与朗读使用 DeepSeek 官方服务，按用量计费。录音停止后转成文字，检查后再发送。</p></section><section id="settings-display" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-display" hidden><h3>显示与操作</h3>${toggle('showReasoning','显示思考过程',a.showReasoning!==false,'关闭后隐藏思考内容，不影响模型是否思考。')}${toggle('showConsulted','显示查阅网页',a.showConsulted===true,'在聊天回复下列出角色查阅过的网页。')}<label class="field"><span>聊天字号</span><select name="messageSize"><option value="standard" ${a.messageSize!=='large'?'selected':''}>标准</option><option value="large" ${a.messageSize==='large'?'selected':''}>较大</option></select></label><label class="field"><span>发送快捷键</span><select name="sendKey"><option value="enter" ${a.sendKey!=='modifier'?'selected':''}>Enter 发送</option><option value="modifier" ${a.sendKey==='modifier'?'selected':''}>Ctrl / ⌘ + Enter 发送</option></select><small id="sendKeyHint"></small></label></section>`);
  const mediaSettings=state.settings.media;
  let mediaDirty=false;
  const frequencyOptions=(value,inherit=false)=>[...(inherit?[['','跟随全局']]:[]),['never','从来不发'],['occasionally','偶尔'],['often','经常'],['frequently','频繁']].map(([key,label])=>`<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('');
  const changedFrequencies=new Map();
  const frequencyForm=`<label class="field"><span>全局发图频率</span><select name="mediaFrequency">${frequencyOptions(mediaSettings.frequency||'occasionally')}</select><small>适用于聊天、主动联系和动态。允许发图时，明确索图会优先处理。</small></label>
    ${toggle('mediaIndividual','按角色设置发图频率',mediaSettings.individual)}
    <div id="characterFrequencies" ${mediaSettings.individual?'':'hidden'}>${state.characters.map(c=>`<label class="field"><span>${esc(c.name)}</span><select data-frequency-for="${esc(c.id)}">${frequencyOptions(c.mediaFrequency||'',true)}</select></label>`).join('')}</div>`;
  $('.settings-panels').insertAdjacentHTML('beforeend',`<section id="settings-media" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-media" hidden><h3>图片与表情</h3>${frequencyForm}${toggle('mediaLibrary','角色可以使用收藏',mediaSettings.library,'每个角色按名称和情绪从自己的表情包库中挑选。')}${toggle('mediaWeb','角色可以联网找图',mediaSettings.web,'从 Wikimedia Commons 查找符合话题的图片，发送后存入角色收藏。')}${toggle('mediaDrawing','使用 ComfyUI 绘图',mediaSettings.drawing,'绘图时会把角色头像和画面要求一并发给已连接的聊天模型。使用头像需要模型支持识图。')}${field('ComfyUI 服务地址','mediaBase',mediaSettings.base,{max:500})}${workflowForm}${toggle('mediaSocial','允许角色动态配图',mediaSettings.social,'角色可按动态内容选择收藏、联网图片或现场绘图。')}</section>`);
  const markMediaDirty=()=>{mediaDirty=true;otherEdits=true;};
  $('#settings-media').oninput=markMediaDirty;
  $('#settings-media').onchange=e=>{markMediaDirty();if(e.target.dataset.frequencyFor)changedFrequencies.set(e.target.dataset.frequencyFor,e.target.value||null);$('#characterFrequencies').hidden=!$('[name="mediaIndividual"]').checked;};
  const readWorkflow=bindWorkflow($('#settings-media'),mediaSettings.workflowName,api,markMediaDirty);
  // Moving the API panel preserves its input listeners and any unsaved values between tabs.
  $('#connectApi').addEventListener('click',()=>apiDirty=true);
  const sendKeyHint=()=>$('#sendKeyHint').textContent=$('[name="sendKey"]').value==='modifier'?'Enter 换行。':'Shift + Enter 换行。';$('[name="sendKey"]').onchange=sendKeyHint;sendKeyHint();
  $('.settings-nav').insertAdjacentHTML('beforeend',`<button type="button" id="settings-tab-proactive" role="tab" aria-controls="settings-proactive" aria-selected="false" tabindex="-1" data-settings-tab="proactive">${icon('clock')}<span>主动联系</span></button>`);
  $('.settings-panels').insertAdjacentHTML('beforeend',proactivePanel(state.settings.proactive,state.characters));
  bindProactiveSettings(api,toast);
  $('.settings-nav').insertAdjacentHTML('beforeend',`<button type="button" id="settings-tab-social" role="tab" aria-controls="settings-social" data-settings-tab="social" aria-selected="false" tabindex="-1">${icon('social')}<span>角色动态</span></button>`);
  $('.settings-panels').insertAdjacentHTML('beforeend','<section id="settings-social" class="settings-panel" role="tabpanel" aria-labelledby="settings-tab-social" hidden></section>');
  const extra=extraSettings(state);$('.settings-nav').insertAdjacentHTML('beforeend',extra.tabs);$('.settings-panels').insertAdjacentHTML('beforeend',extra.panels);bindExtraSettings({api,state,refresh,toast});
  const markEdit=e=>{if(e.target.closest('#settings-chat,#settings-voice,#settings-display,#settings-proactive'))otherEdits=true;};
  $('.settings-panels').addEventListener('input',markEdit);
  $('.settings-panels').addEventListener('change',markEdit);
  const instantOnly=()=>activeTab==='social'&&!apiDirty&&!otherEdits;
  function selectTab(id,focus=false){
    activeTab=id;
    $('#saveModal').textContent=instantOnly()?'完成':'保存';
    $('#cancelModal').hidden=instantOnly();
    $('#modalExtra').textContent=id==='social'&&!instantOnly()?'动态设置即时生效':'';
    for(const button of content.querySelectorAll('[data-settings-tab]')){const selected=button.dataset.settingsTab===id;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;if(selected&&focus)button.focus();}
    for(const panel of content.querySelectorAll('.settings-panel'))panel.hidden=panel.id!==`settings-${id}`;
    if(id==='social')social.openPanel($('#settings-social'));
    $('.settings-panels').scrollTop=0;
  }
  $('.settings-nav').onclick=e=>{const button=e.target.closest('[data-settings-tab]');if(button&&!modalBusy)selectTab(button.dataset.settingsTab);};
  $('.settings-nav').onkeydown=e=>{const tabs=[...content.querySelectorAll('[data-settings-tab]')],current=tabs.indexOf(document.activeElement);if(current<0||modalBusy)return;const keys=['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'];if(!keys.includes(e.key))return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(current+(e.key==='ArrowDown'||e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;selectTab(tabs[next].dataset.settingsTab,true);};
  saveHandler=async f=>{
    if(instantOnly())return;
    if(mediaDirty){try{state.settings.media=await api('/api/media/settings',{method:'PUT',body:{frequency:f.get('mediaFrequency'),individual:f.has('mediaIndividual'),overrides:Object.fromEntries(changedFrequencies),library:f.has('mediaLibrary'),web:f.has('mediaWeb'),drawing:f.has('mediaDrawing'),social:f.has('mediaSocial'),base:f.get('mediaBase'),workflow:readWorkflow()}});}catch(error){selectTab('media');throw error;}}
    validateProactiveForm(selectTab);
    if(apiDirty){selectTab('api');if(!$('#modalForm').reportValidity())throw new Error('请完成 API 配置后保存。');await apiSave(f);}
    if(apiDirty||f.get('voice')!==a.voice)stopSpeech();
    state=await api('/api/preferences',{method:'PUT',body:{naturalChat:f.has('naturalChat'),trackProgress:f.has('trackProgress'),relationshipUpdates:f.has('relationshipUpdates'),readUrl:f.has('readUrl'),autoMemory:f.has('autoMemory'),showReasoning:f.has('showReasoning'),showConsulted:f.has('showConsulted'),voice:f.get('voice'),messageSize:f.get('messageSize'),sendKey:f.get('sendKey')}});
    state=await api('/api/proactive/settings',{method:'PUT',body:readProactiveForm(f)});
    for(const c of state.characters){const enabled=f.has(`proactive-character-${c.id}`);if(enabled!==Boolean(c.proactiveEnabled))await api(`/api/characters/${encodeURIComponent(c.id)}`,{method:'PUT',body:{proactiveEnabled:enabled}});}
    await refresh();toast('设置已保存');
  };
  selectTab(initialTab,true);
}
function avatarPicker(extra='',canSearch=false){
  const setup=[];
  if(!state.settings.api.hasKey||!state.settings.api.model)setup.push('在「API 设置」连接聊天模型');
  if(!state.settings.media?.drawing)setup.push('在「设置 → 图片与表情」导入工作流并开启 ComfyUI 绘图');
  return `<div class="field character-avatar-field"><span>角色头像</span>
    <div class="avatar-options"><div id="uploadPreview"></div>
      <label class="avatar-upload">上传头像<input type="file" id="avatarFile" accept="image/png,image/jpeg,image/webp"></label>
      ${canSearch?'<button type="button" class="button secondary portrait-toggle" id="searchAvatar">'+icon('refresh')+'重新查找头像</button>':''}
      <button type="button" class="button secondary portrait-toggle" id="toggleAvatarGenerator" aria-controls="avatarGenerator" aria-expanded="false">${icon('spark')}AI 生成头像</button>
      <button type="button" class="text-button" id="removeAvatar" hidden>移除头像</button></div>
    <small>支持 PNG、JPG、WebP，最大 1 MB。</small>
    <div class="portrait-panel" id="avatarGenerator" hidden>
      <label class="field"><span>头像补充描述 <small>（选填）</small></span>
        <textarea id="avatarExtra" rows="2" maxlength="2000" placeholder="例如，保留雀斑，穿深绿色毛衣，侧脸看向窗外。">${esc(extra)}</textarea></label>
      <div class="portrait-actions"><button class="button secondary" id="drawAvatar" type="button" ${setup.length?'disabled':''}>开始生成</button>
        <button type="button" class="text-button" id="cancelAvatar" hidden>停止生成</button></div>
      <p class="helper">${setup.length?'请'+setup.join('，并')+'。':'AI 会结合当前人设、已有头像和补充描述写绘图提示词。'}</p>
    </div><p class="portrait-status" id="avatarStatus" role="status"></p></div>`;
}
function bindAvatar(initial,readCharacter,brief,onChange,lookup){
  let selected=initial?.startsWith('data:')?initial:'',version=0,controller;
  const modal=$('#modal'),input=$('#avatarFile'),panel=$('#avatarGenerator'),toggle=$('#toggleAvatarGenerator');
  const generate=$('#drawAvatar'),cancel=$('#cancelAvatar'),status=$('#avatarStatus'),extra=$('#avatarExtra');
  const search=$('#searchAvatar');
  const nameInput=$('[name="name"]'),previewBox=$('#uploadPreview'),remove=$('#removeAvatar'),save=$('#saveModal');
  const preview=()=>{
    previewBox.innerHTML=avatar({name:nameInput.value,avatar:selected});
    remove.hidden=!selected;
  };
  function report(message,error=false){status.textContent=message;status.classList.toggle('error',error);}
  function stop(){
    controller?.abort();
    controller=null;
    if(panel.isConnected){
      generate.hidden=false;cancel.hidden=true;
      if(search){search.disabled=false;search.innerHTML=icon('refresh')+'重新查找头像';}
      previewBox.removeAttribute('aria-busy');
      if(!modalBusy)save.disabled=false;
    }
  }
  function dispose(){stop();version++;modal.removeEventListener('close',dispose);}
  modal.addEventListener('close',dispose,{once:true});
  toggle.onclick=()=>{
    panel.hidden=!panel.hidden;
    toggle.setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden)extra.focus();
  };
  nameInput.addEventListener('input',preview);
  function replaceAvatar(value,source=null){selected=value;preview();onChange(source);}
  remove.onclick=()=>{stop();version++;replaceAvatar('');input.value='';report('');};
  input.onchange=e=>{
    const file=e.target.files[0];if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>1000000){toast('请选择小于 1 MB 的 PNG、JPG 或 WebP 图片');e.target.value='';return;}
    stop();report('');const current=++version;
    const reader=new FileReader();
    reader.onload=()=>{if(current!==version||!modal.open||!panel.isConnected)return;replaceAvatar(reader.result);};
    reader.onerror=()=>{if(current===version&&panel.isConnected)toast('头像读取失败，请重新选择。');};
    reader.readAsDataURL(file);
  };
  cancel.onclick=()=>{stop();report('已停止生成。');generate.focus();};
  if(search)search.onclick=async()=>{
    if(controller){stop();report('已停止查找。');return;}
    const subject=lookup();
    if(!subject.name){report('请先填写角色名字。',true);nameInput.focus();return;}
    const request=new AbortController();controller=request;++version;
    search.textContent='停止查找';generate.hidden=true;save.disabled=true;
    previewBox.setAttribute('aria-busy','true');report('正在查找'+subject.name+'的头像…');
    try{
      const data=await api('/api/character-avatar/search',{method:'POST',signal:request.signal,body:subject});
      const next=data.avatar?await fitAvatar(data.avatar):'';
      if(request.signal.aborted||!modal.open||!panel.isConnected)return;
      const current=lookup();
      if(subject.name!==current.name||subject.work!==current.work){report('角色名字或来源已更改，可以按新资料重新查找。');return;}
      if(next){input.value='';replaceAvatar(next,data.avatarSource);}
      report(next?'已更新草稿头像。':data.notice||'这次没找到可用头像，可以再次查找。');
    }catch(error){if(!request.signal.aborted&&panel.isConnected)report(error.message,true);}
    finally{if(controller===request)stop();}
  };
  generate.onclick=async()=>{
    if(controller||modalBusy)return;
    let character;
    try{character=readCharacter();}catch(error){report(error.message,true);return;}
    const request=new AbortController();controller=request;++version;
    if(search)search.disabled=true;
    generate.hidden=true;cancel.hidden=false;save.disabled=true;
    previewBox.setAttribute('aria-busy','true');
    report('正在整理绘图提示词并生成角色头像…');cancel.focus();
    try{
      const data=await api('/api/character-avatar',{method:'POST',signal:request.signal,body:{character,brief,extra:extra.value.trim()}});
      if(!data.avatar)throw new Error('绘图服务没有返回头像，请重试。');
      const next=await fitAvatar(data.avatar);
      if(request.signal.aborted||!modal.open||!panel.isConnected)return;
      input.value='';replaceAvatar(next);generate.textContent='重新生成';
      report('头像已放入草稿，保存后生效。');
    }catch(error){if(!request.signal.aborted&&panel.isConnected)report(error.message,true);}
    finally{
      if(controller===request){const focusButton=document.activeElement===cancel;stop();if(focusButton)generate.focus();}
    }
  };
  preview();return {value:()=>selected,dispose};
}
function speechExamplesEditor(generated){
  return `<section class="character-examples" aria-labelledby="speechExampleTitle">
    <div class="speech-example-heading"><h3 id="speechExampleTitle">说话示例</h3><button type="button" class="text-button" id="addSpeechExample">${icon('plus')}添加示例</button></div>
    <p class="speech-example-help" id="speechExampleHelp">${generated?'AI 已写好角色的例句。你可以直接改写、移除，或补上自己喜欢的一句。':'写一句 TA 会说的话，也可以写一段对话。聊天时，TA 会参考这里的语气。'}</p>
    <div id="speechExampleList"></div><small id="speechExampleLength"></small>
  </section>`;
}
function bindSpeechExamples(character){
  const list=$('#speechExampleList'),add=$('#addSpeechExample'),counter=$('#speechExampleLength');
  const legacy=(character.examples||'').trim();
  let initial=character.speechExamples;
  if(!Array.isArray(initial)){
    initial=legacy.split(/\r?\n[ \t]*\r?\n+|\r?\n(?=[ \t]*(?:我|玩家|用户)[ \t]*[：:])/u).map(value=>value.trim()).filter(Boolean);
    if(initial.join('\n\n').length>4000)initial=[legacy];
  }
  function values(){return [...list.querySelectorAll('textarea')].map(input=>input.value.trim()).filter(Boolean);}
  function count(){
    const total=values().join('\n\n').length;
    counter.textContent=total+' / 4000 字';
    counter.classList.toggle('speech-example-over',total>4000);
    return total;
  }
  function append(value){
    const row=document.createElement('div');row.className='speech-example';
    row.innerHTML='<div class="speech-example-heading"><label></label><button type="button" class="text-button" data-remove-example>移除</button></div><textarea rows="2" maxlength="4000" aria-describedby="speechExampleHelp" placeholder="我：下班了吗？&#10;TA：刚关店。要我给你留盏灯吗？"></textarea>';
    row.querySelector('textarea').value=value;list.append(row);
    return row.querySelector('textarea');
  }
  function refresh(){
    [...list.children].forEach((row,i)=>{
      const label=row.querySelector('label'),input=row.querySelector('textarea');
      input.id='speechExample'+(i+1);label.htmlFor=input.id;label.textContent='示例 '+(i+1);
      if(i===0)input.name='examples';else input.removeAttribute('name');
      row.querySelector('button').setAttribute('aria-label','移除示例 '+(i+1));
    });
    count();
  }
  for(const value of initial.length?initial:[''])append(value);
  refresh();
  list.oninput=count;
  add.onclick=()=>{const input=append('');refresh();input.focus();};
  list.onclick=e=>{
    const remove=e.target.closest('[data-remove-example]');if(!remove)return;
    const row=remove.closest('.speech-example'),next=row.nextElementSibling||row.previousElementSibling;
    row.remove();refresh();(next?.querySelector('textarea')||add).focus();
  };
  return (validate=true)=>{
    if(validate&&count()>4000){list.querySelector('textarea')?.focus();throw new Error('说话示例合计最多 4000 字，请缩短后保存。');}
    return values();
  };
}
function characterModal(edit=false,draft=null,info={}){
  if(!edit&&!draft){characterStudio({openModal,api,icon,settings:state.settings.api,editDraft:(value,meta)=>characterModal(false,value||{name:'',tagline:'',persona:'',greeting:'',avatar:''},meta)});return;}
  const c=edit?active():draft;if(!c)return;
  let avatarControl,getExamples,avatarEdited=Boolean(c.avatarEdited),lookupSource=c.lookupSource;
  const sources=()=>{
    const list=(c.sources||[]).filter(source=>!avatarEdited||!source.title?.startsWith('头像来源 · '));
    return lookupSource&&!list.some(s=>s.url===lookupSource.url)?[lookupSource,...list].slice(0,12):list;
  };
  function readCharacter(validate=true){
    const f=$('#modalForm').elements;
    return {name:f.namedItem('name').value,origin:f.namedItem('origin').value,appearance:f.namedItem('appearance').value,characterTag:f.namedItem('characterTag').value,tagline:f.namedItem('tagline').value,persona:f.namedItem('persona').value,
      greeting:f.namedItem('greeting').value,speechExamples:getExamples(validate),avatar:avatarControl.value()};
  }
  function readDraft(validate=true){
    const character=readCharacter(validate);
    return {...character,examples:character.speechExamples.join('\n\n'),sources:sources(),proactiveEnabled:$('#modalForm').elements.namedItem('proactiveEnabled').checked};
  }
  const editor=`${avatarPicker(c.avatarExtra,info.generated)}<div class="field-row">${field('名字','name',c.name,{required:true,max:40})}${field('一句话介绍','tagline',c.tagline,{max:100,placeholder:'可选'})}</div>
    ${field('角色来源（选填）','origin',c.origin||'',{max:150,placeholder:'作品全名、系列分作或历史时代'})}
    ${field('外貌特征（绘图用）','appearance',c.appearance||'',{type:'textarea',max:2200,placeholder:'发型与配色、眼睛、标志性饰物，以及当前形态的服装细节'})}
    ${field('角色绘图标签（选填）','characterTag',c.characterTag||'',{max:128,placeholder:'例如 murasaki_shikibu_(fate)',help:'AI 搜索会核对角色标签。你也可以填写绘图模型认识的角色名标签。'})}
    ${field('TA 的人设','persona',c.persona,{type:'textarea',required:true,max:personaLimit,placeholder:'性格、背景、说话方式，以及你们的关系…',help:'每轮对话都会使用这份人设。每个角色只有一段独立聊天。'})}
    ${speechExamplesEditor(info.generated)}
    ${field('初见时的开场白','greeting',c.greeting,{type:'textarea',max:1500,help:edit?'修改后不会替换已经发送的开场白。':'创建角色后显示在聊天中。可留空。'})}`;
  const backLabel=info.guided?'返回引导':info.generated?'返回搜索':'返回创建方式';
  const footerAction=edit?'<button type="button" class="button danger" id="deleteCharacter">删除角色</button>':info.onBack?`<button type="button" class="button secondary portrait-back" id="backToStudio">${icon('back')}${backLabel}</button>`:'';
  openModal(edit?'编辑角色':info.guided||info.generated?'检查角色草稿':'创建角色',editor,async()=>{
    const body=readDraft();
    const result=await api(edit?`/api/characters/${c.id}`:'/api/characters',{method:edit?'PUT':'POST',body});await refresh();if($('#app').classList.contains('social-mode'))setNavigation('chats');await selectCharacter(result.id);$('#app').classList.add('mobile-chat');toast(edit?'角色设定已更新':'角色已创建');
  },{label:edit?'保存设定':'创建角色',extra:footerAction});
  function renderSources(){
    const notice=avatarEdited?String(info.notice||'').split(/(?<=[。！？])/u).filter(sentence=>!sentence.includes('头像')).join('').trim():info.notice;
    const notes=[info.identity&&[info.identity.name,info.identity.work].filter(Boolean).join(' · '),notice].filter(Boolean);
    $('#draftNotice').hidden=!notes.length;$('#draftNotice').textContent=notes.join('\n');
    const entries=sources();
    $('#draftSources').hidden=!entries.length;
    $('#draftSourceLinks').innerHTML=entries.map(v=>`<a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(v.title)}</a>`).join('');
  }
  $('#modalContent').insertAdjacentHTML('afterbegin','<p class="form-note" id="draftNotice" hidden></p>');
  $('#modalContent').insertAdjacentHTML('beforeend','<details class="character-sources" id="draftSources" hidden><summary>参考资料与图片来源</summary><div id="draftSourceLinks"></div></details>');
  renderSources();
  getExamples=bindSpeechExamples(c);
  const editorFields=$('#modalForm').elements;
  const clearPreviousTag=()=>{
    if(c.characterTag&&editorFields.characterTag.value===c.characterTag&&
      (editorFields.name.value.trim()!==c.name||editorFields.origin.value.trim()!==(c.origin||'')))editorFields.characterTag.value='';
  };
  editorFields.namedItem('name').addEventListener('change',clearPreviousTag);
  editorFields.namedItem('origin').addEventListener('change',clearPreviousTag);
  avatarControl=bindAvatar(c.avatar,readCharacter,info.brief||{mode:'manual'},source=>{
    avatarEdited=true;lookupSource=source?.url?{url:source.url,title:'头像来源 · '+$('[name="name"]').value.trim()}:null;
    renderSources();
  },()=>{
    const name=$('[name="name"]').value.trim(),work=$('[name="origin"]').value.trim();
    const sameCharacter=name===(info.portraitHint?.name??c.name)&&work===(info.portraitHint?.work??c.origin??'');
    return {name,work,hint:info.portraitHint,sources:sameCharacter?sources().filter(s=>!s.title.startsWith('头像来源 · ')):[]};
  });
  if(info.onBack)$('#backToStudio').onclick=()=>{
    if(modalBusy)return;
    const snapshot={...c,...readDraft(false),avatarEdited,lookupSource,avatarExtra:$('#avatarExtra').value};
    avatarControl.dispose();info.onBack(snapshot);
  };
  if(info.guided)$('[name="name"]').focus({preventScroll:true});
  $('#modalContent').insertAdjacentHTML('beforeend',characterProactive(c.proactiveEnabled)+(edit?'<section id="characterPlans" class="proactive-group"></section>':''));
  if(edit)characterPlans(c.id,api);
  if(edit)$('#deleteCharacter').onclick=()=>{closeModal();confirmModal('删除角色？',`「${c.name}」的人设、全部聊天、记忆和摘要都会永久删除。`,async()=>{await api(`/api/characters/${c.id}`,{method:'DELETE'});await refresh();if(state.characters.length)await selectCharacter(state.characters[0].id);else renderEmpty();toast('角色已删除');});};
}
function playerModal(local=false){
  const c=active();if(local&&!c)return;const id=c?.id;const p=local?(c.playerOverride??state.settings.player):state.settings.player;
  openModal(local?'专属玩家人设':'全局玩家人设',`<p class="form-note">${local?'这份人设只在当前对话生效，完整覆盖全局人设；不会与全局人设重复叠加。':'所有对话默认使用此人设。'}</p>${local?`<label class="check-field"><input type="checkbox" name="useGlobal" ${c.playerOverride?'':'checked'}><span>沿用全局人设<small>关闭后使用下方专属人设。</small></span></label>`:''}${field('希望被怎样称呼','name',p.name,{required:true,max:40})}${field('你的人设','persona',p.persona,{type:'textarea',max:3000,placeholder:'可以写性格、生活背景，以及你希望怎样相处…'})}`,async f=>{
    const value={name:f.get('name'),persona:f.get('persona'),avatar:p.avatar||''};
    if(local)await api(`/api/characters/${id}`,{method:'PUT',body:{playerOverride:f.has('useGlobal')?null:value}});
    else await api('/api/settings',{method:'PUT',body:{player:value}});
    await refresh();renderHeader();renderDetails();renderMessages();toast('人设已保存');
  });
  if(local){const update=()=>{const checked=$('[name="useGlobal"]').checked;['name','persona'].forEach(name=>$(`[name="${name}"]`).disabled=checked);};$('[name="useGlobal"]').onchange=update;update();}
}
function memoryModal(memory){
  const id=activeId;if(!id)return;
  openModal(memory?'编辑记忆':'添加记忆',`${field('记忆标题','title',memory?.title || '',{required:true,max:50,placeholder:'例如：生日'})}<label class="field"><span>分类</span><select name="category">${['长期事实','近期事实','共同经历'].map(s=>`<option ${kindLabel(memory||{})===s?'selected':''}>${s}</option>`).join('')}</select></label>${field('想让 TA 记住什么','content',memory?.content || '',{type:'textarea',required:true,max:500,placeholder:'例如：我的生日是 9 月 12 日。'})}`,async f=>{
    await api(`/api/characters/${id}/memories${memory?`/${memory.id}`:''}`,{method:memory?'PUT':'POST',body:Object.fromEntries(f)});memories=await api(`/api/characters/${id}/memories`);await refresh();renderDetails();toast('记忆已保存');
  });
}
function confirmModal(title,description,handler){openModal(title,`<p class="form-note">${esc(description)}</p>`,handler,{label:'确认删除'});}
async function contextModal(){
  if(!activeId)return;const data=await api(characterPath('/context'));
  openModal('上下文管理',`<div class="context-stat"><div><strong>${data.messageCount}</strong><small>保留的原始对话消息</small></div><div><strong>${stats?.estimatedTokens?.toLocaleString() || '—'}</strong><small>最近请求的保守估算 token</small></div></div><p class="form-note">每轮只注入一次角色人设、有效玩家人设和召回记忆。接近上下文预算时，较早对话会合并成摘要，最近对话保留原文；摘要已覆盖的原文不会重复发送。<br><br>摘要仅使用真实对话及上一版摘要，不读取人设或记忆库。文本按 UTF-8 字节数估算，图片及文档另行预留预算；文档解析后的长度可能超过估算，实际以服务商为准。</p><label class="field"><span>当前历史摘要</span><div class="summary-content">${esc(data.summary?.content || '暂无历史摘要。')}</div></label>`,()=>{},{label:'知道了',eyebrow:'BETWEEN · 上下文管理'});
}
function renderSendButton(){
  const run=chatRuns.get(activeId),stop=run&&!run.natural;
  const button=$('#sendMessage');
  button.innerHTML=icon(stop?'stop':'arrow')+'<span class="send-label">'+(stop?'停止':'发送')+'</span>';
  button.setAttribute('aria-label',stop?'停止生成':run?'发送补充消息':'发送消息');
  button.disabled=loadingChat||recordingBusy||!activeId;
  const stopButton=$('#stopReply');if(stopButton)stopButton.hidden=!run?.natural;
}
function send(retry=false,batch=null,sticker=null){
  if(recordingBusy||loadingChat||!activeId)return;
  const id=activeId,input=$('#messageInput'),running=chatRuns.get(id);
  if(running){
    if(!running.natural||retry||!input.value.trim())return;
    if(running.queue.length>=20){toast('本轮补充较多，请稍候。');return;}
    running.queue.push({content:input.value.trim(),attachmentIds:[]});
    input.value='';drafts.set(id,'');running.controller.abort();
    running.status='正在接收补充…';applyDisplaySettings();return;
  }
  if(uploading){toast('附件正在添加，请稍候。');return;}
  if(!state.settings.api.hasKey||!state.settings.api.model){apiModal();return;}
  if(retryId&&!retry&&!state.settings.api.naturalChat){showAlert('请先完成上一条消息，再开始新的对话。',true);return;}
  const content=sticker?'':input.value.trim(),attachmentIds=sticker?[]:pendingAttachments.map(a=>a.id);
  const mediaId=sticker?.id||mediaDrafts.get(id)?.id;
  if(!retry&&!batch&&!content&&!attachmentIds.length&&!mediaId)return;
  const body=retry?{retryId}:batch?{messages:batch}:{content,attachmentIds,mediaId};
  return runChat(id,body,{messages,memories,attachments:pendingAttachments,stats},retry||sticker?null:input.value);
}
async function runChat(id,body,snapshot,submittedDraft=null){
  const character=state.characters.find(c=>c.id===id);
  const run={messages:[...snapshot.messages],memories:[...snapshot.memories],attachments:[...snapshot.attachments],stats:snapshot.stats,
    natural:state.settings.api.naturalChat,controller:new AbortController(),queue:[],row:null,status:'正在准备这段对话…'};
  chatRuns.set(id,run);chatNotices.delete(id);
  const visible=()=>activeId===id;
  if(visible()){
    messages=run.messages;memories=run.memories;$('#chatAlert').hidden=true;
    renderSendButton();renderSidebar();renderAttachments();
  }
  const base='/api/characters/'+encodeURIComponent(id);
  let buffer='',streamText='',frame=null,accepted=false,gotReply=false,gotDone=false;
  const setStatus=value=>{run.status=value;if(visible())$('#generationStatus').textContent=value;};
  const notify=value=>{chatNotices.set(id,value);if(visible())showAlert(value);};
  const paint=()=>{
    frame=null;if(!run.row)return;
    const follow=visible()&&nearBottom();
    run.row.querySelector('.bubble').textContent=streamText;
    if(follow)scrollBottom();
  };
  const startPart=()=>{
    if(run.row)return;
    const row=document.createElement('div');row.id='streamRow';row.className='message-row assistant';
    row.innerHTML=avatar(character,'small',true)+'<div class="message-col"><div class="message-name">'+esc(character.name)+'</div><div class="bubble"><span class="typing" aria-label="正在输入"><i></i><i></i><i></i></span></div></div>';
    run.row=row;if(visible())$('#messages').append(row);
  };
  function onEvent(event){
    switch(event.type){
      case 'user': {
        accepted=true;
        if(!run.messages.some(m=>m.id===event.message.id))run.messages.push(event.message);
        if(submittedDraft!==null){
          const value=visible()?$('#messageInput').value:drafts.get(id);
          if(value===submittedDraft){drafts.set(id,'');if(visible())$('#messageInput').value='';}
          run.attachments=[];mediaDrafts.delete(id);
        }
        startPart();
        if(visible()){pendingAttachments=run.attachments;renderAttachments();renderMessages({bottom:true});}
        break;
      }
      case 'part':startPart();break;
      case 'compact':setStatus(event.phase==='start'?'正在把较早的对话整理成摘要…':'压缩完成，正在回复…');break;
      case 'context':run.stats=event;if(visible())stats=event;setStatus(character.name+'正在回复…');break;
      case 'status':setStatus(event.message);break;
      case 'reasoning':{
        startPart();
        let box=run.row.querySelector('.reasoning');
        if(!box){box=document.createElement('details');box.className='reasoning';box.innerHTML='<summary>思考过程</summary><div></div>';run.row.querySelector('.message-col').prepend(box);}
        box.querySelector('div').append(event.text);setStatus('正在思考…');break;
      }
      case 'delta':streamText+=event.text;if(frame===null)frame=requestAnimationFrame(paint);break;
      case 'reply':{
        if(frame!==null){cancelAnimationFrame(frame);frame=null;}
        const m=event.message,row=run.row;
        gotReply=true;run.row=null;streamText='';run.messages.push(m);
        if(visible()){
          const follow=nearBottom();
          if(row){
            row.removeAttribute('id');row.dataset.message=m.id;row.querySelector('.reasoning')?.remove();
            row.querySelector('.bubble').innerHTML=citedText(m).trimEnd()+replySpeaker(m);
            if(m.unread)row.dataset.unreadChat=m.id;
            row.querySelector('.message-col').insertAdjacentHTML('beforeend',mediaFigure(m.metadata?.media,esc)+replyExtras(m));
            const time=document.createElement('div');time.className='message-time';time.textContent=timeLabel(m.created_at);
            row.querySelector('.message-col').append(time);messageMarkup.set(row,messageHTML(m));
          }
          renderMessages({bottom:follow});
        }
        break;
      }
      case 'reply-update':{
        const index=run.messages.findIndex(m=>m.id===event.message.id);
        if(index>=0)run.messages[index]=event.message;
        if(visible())renderMessages();break;
      }
      case 'memory':
        run.memories=[event.memory,...run.memories.filter(m=>m.id!==event.memory.id)];run.messages.push(event.message);
        if(visible()){memories=run.memories;renderDetails();renderMessages();}break;
      case 'warning':notify(event.message);break;
      case 'error':throw new Error(event.message);
      case 'done':gotDone=true;break;
    }
  }
  try{
    const response=await fetch(base+'/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Companion':'1'},body:JSON.stringify({...body,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}),signal:run.controller.signal});
    if(!response.ok){const data=await response.json();throw new Error(data.error);}
    const reader=response.body.getReader(),decoder=new TextDecoder();
    for(;;){
      const {value,done}=await reader.read();if(done){buffer+=decoder.decode();break;}
      const lines=(buffer+decoder.decode(value,{stream:true})).split('\n');buffer=lines.pop();
      for(const line of lines)if(line.trim())onEvent(JSON.parse(line));
    }
    if(buffer.trim())onEvent(JSON.parse(buffer));if(!gotDone)throw new Error('连接已中断。');
  }catch(error){
    if(body.messages&&!accepted){
      const current=visible()?$('#messageInput').value:drafts.get(id);
      const restored=[...body.messages.map(m=>m.content),current].filter(Boolean).join('\n');
      drafts.set(id,restored);if(visible())$('#messageInput').value=restored;
    }
    if(!run.queue.length)notify(error.name==='AbortError'?(gotReply?'回复已保存，已停止后续整理。':'已停止生成，消息已保留。'):error.message);
  }finally{
    if(frame!==null)cancelAnimationFrame(frame);run.row?.remove();run.row=null;
    try{
      const [history,remembered,files]=await Promise.all([api(base+'/messages'),api(base+'/memories'),api(base+'/attachments'),refresh()]);
      run.messages=history;run.memories=remembered;run.attachments=files;
    }catch{if(!chatNotices.has(id))notify('同步失败，请检查本地服务是否还在运行。');}
    chatRuns.delete(id);
    if(visible()){
      messages=run.messages;memories=run.memories;pendingAttachments=run.attachments;
      renderMessages();renderDetails();renderSendButton();renderSidebar();renderAttachments();
      if(chatNotices.has(id))showAlert(chatNotices.get(id),Boolean(retryId));
    }
    if(run.queue.length)return runChat(id,{messages:run.queue},run);
    if(visible()&&!recordingBusy&&!$('#modal').open&&!$('#app').classList.contains('social-mode')&&matchMedia('(pointer:fine)').matches)$('#messageInput').focus({preventScroll:true});
  }
}
$('#characterList').onclick=e=>{const g=e.target.closest('[data-group]');if(g){mediaUI.close();stopSpeech();groups.open(g.dataset.group);return;}const b=e.target.closest('[data-character]');if(b){selectCharacter(b.dataset.character).catch(e=>toast(e.message));$('#app').classList.add('mobile-chat');}};
$('#searchCharacters').oninput=renderSidebar;
$('#socialAuthorSearch').oninput=filterSocialAuthors;
$('#socialSquare').onclick=()=>selectSocialScope(null);
$('#socialMine').onclick=()=>selectSocialScope('@mine');
$('#socialAuthors').onclick=e=>{
  const button=e.target.closest('[data-social-author]');
  if (button) selectSocialScope(button.dataset.socialAuthor);
};
$('#socialScopeSelect').onchange=e=>selectSocialScope(e.target.value || null);
$('#newCharacter').onclick=$('#addCompanion').onclick=()=>characterModal();
$('#editCharacter').onclick=()=>characterModal(true);
$('#app').addEventListener('click',e=>{
  const portrait=e.target.closest('button[data-edit-avatar]');
  if(portrait&&portrait.dataset.editAvatar===activeId)$('#editCharacter').click();
});
$('#navPlayer').onclick=()=>playerModal();$('#personaShortcut').onclick=()=>playerModal(true);
$('#navSettings').onclick=()=>apiModal();$('#connectionStatus').onclick=$('#apiShortcut').onclick=()=>apiModal();
$('#toggleDetails').onclick=showDetails;
$('#navSocial').onclick=()=>setNavigation('social');
$('#closeDetails').onclick=()=>{setNavigation('chats');$('#app').classList.remove('details-open');$('#app').classList.add('hide-details');};
$('#tabMemory').onclick=()=>{detailTab='memory';revealedMemoryId=activeId;renderDetails();};$('#tabPersona').onclick=()=>{detailTab='persona';revealedMemoryId=null;renderDetails();};
function returnToChatList(){setNavigation('chats');$('#app').classList.remove('mobile-chat','details-open');if(!active())$('#app').classList.add('hide-details');}
$('#navChats').onclick=$('#backToList').onclick=returnToChatList;
$('#messages').onclick=e=>{const speak=e.target.closest('[data-speak-reply]');if(speak)readReply(speak.dataset.speakReply,undefined,speak.dataset.speechPart??null);};
$('#detailContent').onclick=e=>{if(e.target.closest('#memoryDisclosure')){revealedMemoryId=revealedMemoryId===activeId?null:activeId;renderDetails();$('#memoryDisclosure')?.focus();return;}const edit=e.target.closest('[data-edit-memory]'),del=e.target.closest('[data-delete-memory]');if(edit)memoryModal(memories.find(m=>m.id===edit.dataset.editMemory));if(del){const id=activeId,m=memories.find(m=>m.id===del.dataset.deleteMemory);confirmModal('删除这段记忆？',`「${m.title}」将从记忆库删除。历史对话及其摘要仍会保留。`,async()=>{await api(`/api/characters/${id}/memories/${m.id}`,{method:'DELETE'});memories=await api(`/api/characters/${id}/memories`);await refresh();renderDetails();toast('记忆已删除');});}};
$('#contextStatus').onclick=()=>contextModal().catch(e=>toast(e.message));
$('#sendMessage').onclick=()=>{const run=chatRuns.get(activeId);if(run&&!run.natural)run.controller.abort();else send();};
$('#messageInput').onkeydown=e=>{const modifier=e.ctrlKey||e.metaKey;if(e.key==='Enter'&&!e.isComposing&&(state.settings.api.sendKey==='modifier'?modifier:!e.shiftKey&&!modifier)){e.preventDefault();send();}};
function initTools(){
  renderSendButton();
  const stop=document.createElement('button');stop.id='stopReply';stop.type='button';stop.className='icon-button';stop.hidden=true;stop.innerHTML=icon('stop');stop.setAttribute('aria-label','停止回复');$('#sendMessage').before(stop);stop.onclick=()=>{const run=chatRuns.get(activeId);if(run){run.queue.length=0;run.controller.abort();}};
  const bar=document.createElement('div');bar.className='chat-tools';bar.id='chatTools';
  bar.innerHTML='<button type="button" id="webToggle" aria-pressed="false">联网搜索</button>';
  $('.composer').prepend(bar);
  const mic=document.createElement('button');mic.type='button';mic.id='voiceInput';mic.className='icon-button voice-button';mic.setAttribute('aria-label','开始语音输入');mic.setAttribute('aria-pressed','false');mic.title='语音输入';$('#sendMessage').before(mic);
  const picker=document.createElement('div');picker.className='thinking-picker';picker.id='thinkingPicker';
  picker.innerHTML=`<button type="button" id="thinkingMode" aria-label="选择思考强度" aria-haspopup="menu" aria-expanded="false" aria-controls="thinkingMenu"><span id="thinkingModel"></span><span id="thinkingLabel">标准</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button><div id="thinkingMenu" class="thinking-menu" role="menu" aria-label="思考强度" hidden><div class="thinking-menu-title">思考强度</div>${[['off','关闭'],['low','轻度'],['high','标准'],['max','深入']].map(([v,t])=>`<button type="button" role="menuitemradio" aria-checked="false" data-thinking="${v}"><span>${t}</span>${icon('check')}</button>`).join('')}</div>`;
  const narrow=matchMedia('(max-width:760px)');
  function placeThinkingPicker(){
    if(narrow.matches)bar.append(picker);
    else mic.before(picker);
  }
  placeThinkingPicker();
  narrow.addEventListener('change',placeThinkingPicker);
  const panel=document.createElement('div');panel.id='voicePanel';panel.className='voice-panel';panel.hidden=true;
  panel.innerHTML='<div class="voice-heading"><span class="voice-state"><span class="recording-dot" aria-hidden="true"></span><span id="voiceStatus" role="status">正在录音</span></span><time id="voiceElapsed" aria-label="录音时长">00:00</time></div><canvas id="voiceWave" height="56" aria-hidden="true"></canvas><div class="voice-hint" id="voiceHint">点击右下角停止，转成文字</div>';
  mic.before(panel);
  const cancel=document.createElement('button');cancel.type='button';cancel.id='cancelVoice';cancel.className='cancel-voice';cancel.innerHTML=icon('close');cancel.setAttribute('aria-label','取消录音');cancel.title='取消录音';cancel.hidden=true;$('.composer-bottom').prepend(cancel);cancel.onclick=()=>cancelRecording();
  $('#webToggle').onclick=()=>savePreference({webSearch:!state.settings.api.webSearch});
  $('#thinkingMode').onclick=()=>toggleThinkingMenu($('#thinkingMenu').hidden);
  $('#thinkingMenu').onclick=e=>{const button=e.target.closest('[data-thinking]');if(!button)return;toggleThinkingMenu(false,true);savePreference(button.dataset.thinking==='off'?{thinking:false}:{thinking:true,thinkingEffort:button.dataset.thinking});};
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#thinkingPicker'))toggleThinkingMenu(false);});
  picker.onkeydown=e=>{const options=[...$('#thinkingMenu').querySelectorAll('[data-thinking]')];if(e.key==='Escape'){e.preventDefault();toggleThinkingMenu(false,true);}else if(e.key==='Tab')toggleThinkingMenu(false,true);else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();if($('#thinkingMenu').hidden){toggleThinkingMenu(true);return;}const index=options.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?options.length-1:(index+(e.key==='ArrowDown'?1:-1)+options.length)%options.length;options[next].focus();}};
  $('#voiceInput').onclick=()=>toggleRecording();
  window.addEventListener('pagehide',()=>{cancelRecording(false);stopSpeech();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&recording)toggleRecording();else if(document.hidden&&voicePhase==='requesting')cancelRecording(false);});
  $('.composer').addEventListener('keydown',e=>{if(e.key==='Escape'&&recordingBusy){e.preventDefault();cancelRecording();}});
  renderVoice();
}
function toggleThinkingMenu(open,focus=false){
  const menu=$('#thinkingMenu');if(!menu)return;if(open&&$('#thinkingMode').disabled)return;
  menu.hidden=!open;$('#thinkingMode').setAttribute('aria-expanded',String(open));
  if(open)menu.querySelector('[aria-checked="true"]')?.focus();else if(focus)$('#thinkingMode').focus();
}
function renderTools(){
  if(!$('#chatTools'))return;const a=state.settings.api,deep=a.provider==='deepseek',web=deep&&a.model==='deepseek-flash';
  const effort=deep&&a.thinking!==false?a.thinkingEffort||'high':'off',label={off:'关闭',low:'轻度',high:'标准',max:'深入'}[effort];
  $('#webToggle').setAttribute('aria-pressed',String(web&&Boolean(a.webSearch)));$('#thinkingLabel').textContent='思考 · '+label;$('#thinkingModel').textContent=a.model||'';
  $('#thinkingMode').setAttribute('aria-label',`思考强度：${label}`);$('#thinkingMode').title=deep?`${a.model} · 思考强度：${label}`:'思考强度适用于 DeepSeek 官方模型';
  for(const button of $('#thinkingMenu').querySelectorAll('[data-thinking]'))button.setAttribute('aria-checked',String(button.dataset.thinking===effort));
  $('#webToggle').disabled=!web||isSending()||preferencesBusy;$('#webToggle').title=web?'搜索与抓取按服务商用量计费':'联网搜索需要 DeepSeek 官方 deepseek-flash';
  $('#thinkingMode').disabled=!deep||isSending()||preferencesBusy||recordingBusy;
  if($('#thinkingMode').disabled)toggleThinkingMenu(false);
  $('#voiceInput').disabled=!deep||!a.hasKey||isSending()||!activeId||recordingBusy&&!recording;
  document.body.classList.toggle('speech-available',deep&&Boolean(a.hasKey));
}
async function savePreference(value){
  if(preferencesBusy||isSending())return;preferencesBusy=true;renderTools();
  try{state=await api('/api/preferences',{method:'PUT',body:value});}catch(e){toast(e.message);}finally{preferencesBusy=false;renderTools();}
}
function renderVoice(){
  const busy=voicePhase!=='idle',listening=voicePhase==='recording';recordingBusy=busy;
  for(const portrait of document.querySelectorAll('button[data-edit-avatar]'))portrait.disabled=busy;
  $('.composer').classList.toggle('voice-mode',busy);$('#voicePanel').hidden=!busy;$('#cancelVoice').hidden=!busy;
  $('#voicePanel').dataset.phase=voicePhase;$('#voiceInput').classList.toggle('is-recording',listening);$('#voiceInput').setAttribute('aria-pressed',String(listening));
  const label=listening?'停止录音':voicePhase==='requesting'?'等待麦克风权限':voicePhase==='transcribing'?'正在转成文字':'开始语音输入';
  $('#voiceInput').title=label;$('#voiceInput').setAttribute('aria-label',label);
  $('#voiceInput').innerHTML=listening?icon('stop'):'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>';
  $('#voiceStatus').textContent=listening?'正在录音':voicePhase==='requesting'?'正在等待麦克风…':'正在转成文字…';
  $('#voiceHint').textContent=listening?'点击右下角停止，转成文字':voicePhase==='requesting'?'请允许使用麦克风':'完成后可检查文字，再发送';
  // Lock actions that could move the recording into a different character or change credentials.
  for(const id of ['sendMessage','newCharacter','addCompanion','editCharacter','navSettings','connectionStatus','apiShortcut','navChats','backToList','navPlayer','personaShortcut']){
    const node=$('#'+id);if(busy){if(!voiceLocked.has(node))voiceLocked.set(node,node.disabled);node.disabled=true;}else if(voiceLocked.has(node)){node.disabled=voiceLocked.get(node);voiceLocked.delete(node);}
  }
  renderTools();
}
function paintVoice(now){
  if(voicePhase==='idle')return;
  const listening=voicePhase==='recording',seconds=listening?Math.min(120,Math.floor((now-voiceStarted)/1000)):Math.min(120,Math.floor((voiceLastSample-voiceStarted)/1000));
  const timer=$('#voiceElapsed');timer.hidden=voicePhase==='requesting';const stamp=`${String(Math.floor(Math.max(0,seconds)/60)).padStart(2,'0')}:${String(Math.max(0,seconds)%60).padStart(2,'0')}`;if(timer.textContent!==stamp)timer.textContent=stamp;
  const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
  if(now-voiceLastDraw>=(reduced?250:70)){
    voiceLastDraw=now;
    if(listening){voiceLevels.shift();voiceLevels.push(recording?.getLevel?.()||0);voiceLastSample=now;}
    const canvas=$('#voiceWave'),rect=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;
    if(canvas.width!==Math.round(rect.width*ratio)||canvas.height!==Math.round(rect.height*ratio)){canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);}
    const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,rect.width,rect.height);ctx.strokeStyle=getComputedStyle(canvas).color;ctx.lineWidth=3;ctx.lineCap='round';
    const gap=Math.min(7,(rect.width-12)/voiceLevels.length),left=(rect.width-gap*(voiceLevels.length-1))/2;
    for(let i=0;i<voiceLevels.length;i++){const amount=listening?(reduced?recording?.getLevel?.()||0:voiceLevels[i]):0;const height=3+Math.min(1,amount)*42;const x=left+i*gap;ctx.beginPath();ctx.moveTo(x,(rect.height-height)/2);ctx.lineTo(x,(rect.height+height)/2);ctx.stroke();}
  }
  voiceFrame=requestAnimationFrame(paintVoice);
}
function resetVoice(focus=true){
  clearTimeout(recordingTimer);if(voiceFrame!==null)cancelAnimationFrame(voiceFrame);voiceFrame=null;voiceRequest=null;voicePhase='idle';renderVoice();
  if(focus)$('#voiceInput').focus({preventScroll:true});
}
async function cancelRecording(focus=true){
  voiceVersion++;voiceRequest?.abort();const take=recording;recording=null;resetVoice(focus);
  try{await take?.stop();}catch{} // Discard cancelled audio; never upload it.
}
async function toggleRecording(start=startRecording){
  if(recording){
    const take=recording,version=voiceVersion,characterId=activeId;recording=null;clearTimeout(recordingTimer);voicePhase='transcribing';voiceRequest=new AbortController();const signal=voiceRequest.signal;renderVoice();
    try{
      const blob=await take.stop();if(!blob||version!==voiceVersion)return;
      const response=await fetch('/api/transcribe',{method:'POST',headers:{'X-Companion':'1','Content-Type':'audio/wav'},body:blob,signal});const data=await response.json();if(!response.ok)throw new Error(data.error);
      if(version!==voiceVersion||activeId!==characterId)return;
      const input=$('#messageInput'),value=(input.value?input.value+'\n':'')+data.text;
      if(value.length>12000){openModal('语音转写结果',field('输入框内容过长，请复制需要的部分','transcription',data.text,{type:'textarea',max:12000}),()=>{},{label:'知道了'});return;}
      input.value=value;drafts.set(characterId,value);toast('已转成文字，检查后点击发送');
    }catch(e){if(version===voiceVersion&&e.name!=='AbortError')toast(e.message);}finally{if(version===voiceVersion){resetVoice(false);if(matchMedia('(pointer:fine)').matches)$('#messageInput').focus({preventScroll:true});else $('#voiceInput').focus({preventScroll:true});}}
    return;
  }
  if(recordingBusy||isSending())return;if(!activeId){toast('请先选择一个角色');return;}
  const version=++voiceVersion;voicePhase='requesting';voiceStarted=performance.now();voiceLastSample=voiceStarted;voiceLevels.fill(0);renderVoice();stopSpeech();$('#messageInput').blur();$('#cancelVoice').focus({preventScroll:true});voiceFrame=requestAnimationFrame(paintVoice);
  try{
    const take=await start();if(version!==voiceVersion){await take.stop();return;}
    recording=take;voiceStarted=performance.now();voiceLastSample=voiceStarted;voicePhase='recording';renderVoice();$('#voiceInput').focus({preventScroll:true});recordingTimer=setTimeout(()=>toggleRecording(),119000);
  }
  catch(e){if(version!==voiceVersion)return;resetVoice();toast(e.name==='NotAllowedError'?'未获得麦克风权限，请在系统或浏览器设置中允许录音。':e.message);}
}
const speechKey=(id,part)=>part===null?id:id+'#'+part;
function renderSpeechButtons(){
  for(const button of document.querySelectorAll('[data-speak-reply]')){const playing=speechKey(button.dataset.speakReply,button.dataset.speechPart??null)===speechMessageId;button.innerHTML=speechControl(playing);button.setAttribute('aria-label',playing?'停止朗读':'朗读');button.setAttribute('aria-pressed',String(playing));button.title=playing?'停止朗读':'朗读';}
}
function stopSpeech(){speechController?.abort();speechController=null;speechMessageId=null;if(speech){speech.pause();speech.dispatchEvent(new Event('ended'));speech=null;}if(speechURL){URL.revokeObjectURL(speechURL);speechURL=null;}renderSpeechButtons();}
async function readReply(messageId,createPlayer=url=>new Audio(url),part=null){
  if(recordingBusy)return;
  if(speechMessageId===speechKey(messageId,part)){stopSpeech();return;}
  stopSpeech();const controller=new AbortController();speechController=controller;speechMessageId=speechKey(messageId,part);renderSpeechButtons();
  const id=activeId;
  try{
    for(let index=0,total=1;index<total;index++){
      const response=await fetch(`/api/characters/${encodeURIComponent(id)}/speech/${encodeURIComponent(messageId)}`,{method:'POST',headers:{'Content-Type':'application/json','X-Companion':'1'},body:JSON.stringify({index,part:part===null?undefined:Number(part)}),signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!response.ok)throw new Error((await response.json()).error);total=Number(response.headers.get('X-Audio-Chunks'))||1;
      const blob=await response.blob();if(controller.signal.aborted)return;
      speechURL=URL.createObjectURL(blob);speech=createPlayer(speechURL);const player=speech;
      await new Promise((resolve,reject)=>{player.onended=resolve;player.onerror=()=>reject(new Error('音频播放失败，请重试。'));player.play().catch(reject);});
      if(controller.signal.aborted)return;URL.revokeObjectURL(speechURL);speechURL=null;speech=null;
    }
  }catch(e){if(!controller.signal.aborted&&e.name!=='AbortError')toast(e.message);}finally{if(speechController===controller)stopSpeech();}
}
const unread=startUnreadUI({api,esc,openModal,characters:()=>state.characters,canReadChat:()=>renderedCharacterId===activeId,
  async syncChat(chats){
    const id=activeId, latest=chats.find(c=>c.characterId===id)?.latest;
    if(!latest || isSending() || renderedCharacterId!==id || !$('#chat').getClientRects().length || latest<=(messages.at(-1)?.seq||0))return;
    const updated=await api('/api/characters/'+encodeURIComponent(id)+'/messages');
    if(activeId===id && !isSending()){messages=updated;renderMessages();}
  }});
async function boot(){try{await refresh();const saved=localStorage.getItem('between.active');const id=state.characters.some(c=>c.id===saved)?saved:state.characters[0]?.id;if(id)await selectCharacter(id);else renderEmpty();}catch(e){showAlert(`无法连接本地服务：${e.message}`);}}
const relationshipTab=document.createElement('button');relationshipTab.id='tabRelationship';relationshipTab.type='button';relationshipTab.setAttribute('role','tab');relationshipTab.setAttribute('aria-selected','false');relationshipTab.textContent='印象';$('#tabPersona').after(relationshipTab);relationshipTab.onclick=()=>{detailTab='relationship';revealedMemoryId=null;renderDetails();};
const trackingTab=document.createElement('button');trackingTab.id='tabTracking';trackingTab.type='button';trackingTab.setAttribute('role','tab');trackingTab.setAttribute('aria-selected','false');trackingTab.textContent='进行中';$('#tabPersona').after(trackingTab);trackingTab.onclick=()=>{detailTab='tracking';revealedMemoryId=null;renderDetails();};
initTools();
await boot();
startProactiveUI({api,getState:()=>state,getActive:()=>groups.active?null:activeId,isSending:()=>isSending()||loadingChat||recordingBusy||modalBusy,canSwitch:()=>!recordingBusy&&!modalBusy,refresh,selectCharacter:id=>{setNavigation('chats');return selectCharacter(id);},updateMessages:value=>{messages=value;renderMessages();}});
