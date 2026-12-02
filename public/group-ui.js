import {mediaFigure} from './media-ui.js';

export function groupUI({api,getState,esc,avatar,mediaUI,openModal,renderSidebar,returnToChatList,toast,canOpen}){
  const $=s=>document.querySelector(s);
  const drafts=new Map(), pending=new Set(), requests=new Map();
  const mentionDrafts=new Map();
  const mentions=()=>mentionDrafts.get(active)||[];
  let active=null, group=null, serial=0, timer, lastMarkup='', earliest=null;
  const waiting=[];
  let revealTimer,visiblePreview='';
  const character=id=>getState().characters.find(c=>c.id===id);
  const url=id=>'/api/groups/'+encodeURIComponent(id);
  const face=g=>{
    const faces=[getState().settings.player,...g.members.map(character).filter(Boolean)].slice(0,4);
    return '<div class="group-face" aria-hidden="true">'+faces.map(c=>avatar(c)).join('')+'</div>';
  };
  function sidebar(query){
    return (getState().groups||[]).filter(g=>g.name.toLowerCase().includes(query)).map(g=>
      `<button class="character-item ${g.id===active?'active':''}" data-group="${esc(g.id)}" ${g.id===active?'aria-current="true"':''}>${face(g)}<div class="character-copy"><div class="character-top"><strong>${esc(g.name)}</strong><small>群聊</small></div><p>${esc((g.id===active&&waiting.length?visiblePreview:g.preview)||'共 '+(g.members.length+1)+' 位成员')}</p></div></button>`).join('');
  }
  function leave(){
    if(active)mediaUI.close();
    cancelHold();
    if(active)drafts.set(active,$('#groupInput').value);
    active=null;group=null;serial++;clearTimeout(timer);
    clearTimeout(revealTimer);revealTimer=null;waiting.length=0;visiblePreview='';
    $('#app').classList.remove('group-mode');
    $('#groupPage').hidden=true;
  }
  function buttons(){
    const busy=pending.has(active)||group?.status==='pending'||waiting.length>0;
    $('#groupSend').disabled=!group||busy||(!$('#groupInput').value.trim()&&!mentions().length);
    $('#groupMention').disabled=!group;
    $('#groupSettings').disabled=!group;
    $('#groupRetry').hidden=group?.status!=='failed'||busy;
    $('#groupStatus').textContent=waiting.length?waiting[0].name+'正在输入…':busy?'群成员正在回复…':group?.status==='failed'?'这一轮回复未完成。':'';
  }
  function message(m){
    const mine=m.role==='user', c=(mine?getState().settings.player:character(m.speaker))||{name:m.name};
    const currentMember=!mine&&getState().groups?.find(g=>g.id===active)?.members.includes(m.speaker)&&c.id;
    return `<div class="message-row ${mine?'user':'assistant'}">${avatar(c,'small',currentMember?'mention':false)}<div class="message-col"><div class="message-name">${esc(m.name)}</div><div class="bubble">${esc(m.content)}</div>${mediaFigure(m.media,esc)}<div class="message-time">${esc(new Date(m.created_at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))}</div></div></div>`;
  }
  function revealNext(){
    revealTimer=null;
    const m=waiting.shift();
    if(!m)return;
    const scroller=$('#groupScroll'),list=$('#groupMessages');
    const atEnd=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<90;
    list.insertAdjacentHTML('beforeend',message(m));
    if(m.role==='assistant')list.lastElementChild.classList.add('group-arrival');
    visiblePreview=m.content;
    if(atEnd)scroller.scrollTop=scroller.scrollHeight;
    if(waiting.length){
      const delay=Math.min(2400,850+Array.from(m.content).length*18);
      revealTimer=setTimeout(revealNext,delay);
    }
    buttons();renderSidebar();
  }
  function paint(data,older=false,catchUp=false){
    const scroller=$('#groupScroll'), atEnd=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<90,previousHeight=scroller.scrollHeight;
    const list=$('#groupMessages'),fresh=!group;
    if(older){
      list.insertAdjacentHTML('afterbegin',data.messages.map(message).join(''));
      earliest=data.messages[0]?.id??earliest;
      scroller.scrollTop+=scroller.scrollHeight-previousHeight;
    }else{
      const rows=data.messages, newest=rows.at(-1)?.id||0;
      if(fresh||newest!==group.latest){
        const added=fresh?rows:rows.filter(m=>m.id>group.latest);
        if(fresh||!group.latest){list.innerHTML='';earliest=added[0]?.id??null;}
        if(added.length){
          if(fresh||catchUp||document.hidden){
            clearTimeout(revealTimer);revealTimer=null;
            list.insertAdjacentHTML('beforeend',[...waiting.splice(0),...added].map(message).join(''));
            visiblePreview=added.at(-1).content;
          }else{
            waiting.push(...added);
          }
        }
        else if(!newest)list.innerHTML='<p class="group-welcome">群聊已建立，说点什么吧。</p>';
        if(fresh||atEnd)scroller.scrollTop=scroller.scrollHeight;
      }
      group={...data,latest:newest};
      if(mentions().some(id=>!group.members.includes(id)))setMentions(mentions().filter(id=>group.members.includes(id)));
      $('#groupTitle').textContent=data.name;
      const names=data.members.map(id=>character(id)?.name).filter(Boolean);
      $('#groupSubtitle').textContent=[getState().settings.player.name||'我',...names].join('、');
      const key=JSON.stringify(data.members);
      if(key!==lastMarkup){$('#groupFace').innerHTML=face(data);lastMarkup=key;}
      const summary=getState().groups?.find(g=>g.id===active);
      if(summary){Object.assign(summary,{name:data.name,members:data.members,preview:rows.at(-1)?.content||''});renderSidebar();}
      if(waiting.length&&revealTimer==null)revealNext();
      buttons();
    }
    if(older||fresh)$('#groupOlder').hidden=!data.more;
  }
  function schedule(){
    clearTimeout(timer);
    if(active&&!document.hidden)timer=setTimeout(sync,group?.status==='pending'?1600:10000);
  }
  async function sync(catchUp=false){
    const id=active,version=++serial;
    if(!id)return;
    try{const data=await api(url(id));if(version===serial)paint(data,false,catchUp);}
    catch(error){
      if(version!==serial)return;
      if(error.status===404){forgetGroup(id);toast('这个群聊已解散');}
      else $('#groupStatus').textContent=error.message;
    }
    finally{if(version===serial)schedule();}
  }
  async function open(id){
    if(!canOpen())return;
    leave();active=id;lastMarkup='';earliest=null;
    $('#groupMessages').replaceChildren();$('#groupFace').replaceChildren();
    $('#groupTitle').textContent=getState().groups?.find(g=>g.id===id)?.name||'群聊';
    $('#groupSubtitle').textContent='';$('#groupOlder').hidden=true;
    $('#groupInput').value=drafts.get(id)||'';
    renderMentions();
    $('#groupPage').hidden=false;$('#app').classList.remove('details-open');$('#app').classList.add('group-mode','mobile-chat');
    renderSidebar();buttons();await sync();
  }
  function forgetGroup(id){
    const state=getState();
    state.groups=(state.groups||[]).filter(g=>g.id!==id);
    if(active===id)returnToChatList();
    else renderSidebar();
    drafts.delete(id);mentionDrafts.delete(id);requests.delete(id);
  }
  function confirmDissolve(current){
    openModal('解散「'+current.name+'」？','<p class="form-note">解散后，此群的聊天记录将永久删除，群成员也会停止在这里回复。角色和你与他们的私聊会保留。</p>',async()=>{
      await api(url(current.id),{method:'DELETE'});
      forgetGroup(current.id);toast('群聊已解散');
    },{label:'确认解散'});
    $('#cancelModal').focus();
  }
  function edit(current=null){
    if(!canOpen())return;
    const roles=getState().characters;
    if(!current&&roles.length<2){toast('先创建两位角色，就可以发起群聊。');return;}
    const roster=roles.map(c=>`<label class="group-choice">${avatar(c,'small')}<span>${esc(c.name)}</span><input type="checkbox" name="member" value="${esc(c.id)}" ${current?.members.includes(c.id)?'checked':''}></label>`).join('');
    openModal(current?'群资料':'发起群聊',`<label class="field"><span>群名称</span><input name="name" maxlength="60" placeholder="给群聊起个名字" value="${esc(current?.name||'')}" required></label><fieldset class="group-picker"><legend>邀请角色 <small>选择 2 至 8 位，你也会加入群聊</small></legend>${roster}</fieldset><label class="check-field"><input type="checkbox" name="ambient" ${current?.ambient!==false?'checked':''}><span>允许成员偶尔闲聊<small>你离开话题后，成员可以简短聊一次。</small></span></label>`,async form=>{
      const data=await api(current?url(current.id):'/api/groups',{method:current?'PUT':'POST',body:{name:form.get('name'),members:form.getAll('member'),ambient:form.has('ambient')}});
      getState().groups=await api('/api/groups');await open(data.id);
    },{label:current?'保存':'创建群聊',extra:current?'<button type="button" class="button danger" id="dissolveGroup">解散群聊</button>':''});
    if(current)$('#dissolveGroup').onclick=()=>confirmDissolve(current);
  }
  async function submit(retry=false){
    const id=active,input=$('#groupInput'),content=input.value.trim();
    const targets=mentions(),payload=JSON.stringify([content,targets]);
    if(!id||pending.has(id)||(!retry&&!content&&!targets.length))return;
    const key=requests.get(id);
    const clientId=key?.payload===payload?key.clientId:crypto.randomUUID();
    if(!retry)requests.set(id,{payload,clientId});
    pending.add(id);buttons();serial++;clearTimeout(timer);
    try{
      const data=await api(url(id)+(retry?'/retry':'/messages'),{method:'POST',body:retry?{}:{content,clientId,mentions:targets}});
      requests.delete(id);
      if(!retry&&mentionDrafts.get(id)===targets){mentionDrafts.delete(id);if(active===id)renderMentions();}
      if(active===id){
        if(!retry&&input.value.trim()===content)input.value='';
        serial++;paint(data);$('#groupScroll').scrollTop=$('#groupScroll').scrollHeight;
      }else if(drafts.get(id)?.trim()===content)drafts.delete(id);
    }catch(error){toast(error.message);}
    finally{pending.delete(id);if(active===id){buttons();schedule();}}
  }
  function renderMentions(){
    const list=$('#groupMentions');
    list.hidden=!mentions().length;
    list.innerHTML=mentions().map(id=>{
      const name=esc(character(id)?.name||'成员');
      return `<button type="button" data-remove="${esc(id)}" aria-label="移除对${name}的提及">@${name} ×</button>`;
    }).join('');
  }
  function setMentions(ids){
    mentionDrafts.set(active,ids);renderMentions();buttons();
  }
  function pickMember(id){
    if(!group?.members.includes(id))return;
    if(!mentions().includes(id))setMentions([...mentions(),id]);
    $('#groupInput').focus();
  }
  const list=$('#groupMessages');
  const memberButton=e=>e.target.closest('[data-mention-member]');
  function avatarMenu(button){
    const id=button?.dataset.mentionMember;
    if(group?.members.includes(id)&&character(id))mediaUI.mentionMenu(button,[character(id)],pickMember);
  }
  let hold;
  function cancelHold(){clearTimeout(hold?.timer);hold=null;}
  list.addEventListener('contextmenu',e=>{const b=memberButton(e);if(b){e.preventDefault();cancelHold();avatarMenu(b);}});
  list.addEventListener('click',e=>{const b=memberButton(e);if(b)avatarMenu(b);});
  list.addEventListener('pointerdown',e=>{
    const b=memberButton(e);
    cancelHold();
    if(b&&e.pointerType==='touch')hold={x:e.clientX,y:e.clientY,timer:setTimeout(()=>avatarMenu(b),480)};
  });
  list.addEventListener('pointermove',e=>{if(hold&&Math.hypot(e.clientX-hold.x,e.clientY-hold.y)>8)cancelHold();});
  list.addEventListener('pointerup',cancelHold);list.addEventListener('pointercancel',cancelHold);
  $('#groupMention').onclick=e=>mediaUI.mentionMenu(e.currentTarget,group.members.map(character).filter(Boolean),pickMember);
  $('#groupMentions').onclick=e=>{const b=e.target.closest('[data-remove]');if(b){setMentions(mentions().filter(id=>id!==b.dataset.remove));$('#groupInput').focus();}};
  $('#newGroup').onclick=()=>edit();
  $('#groupSettings').onclick=()=>edit(group);
  $('#groupBack').onclick=()=>$('#backToList').click();
  $('#groupRetry').onclick=()=>submit(true);
  $('#groupForm').onsubmit=e=>{e.preventDefault();if(!$('#groupSend').disabled)submit();};
  $('#groupInput').oninput=buttons;
  $('#groupInput').onkeydown=e=>{
    const modifier=e.ctrlKey||e.metaKey;
    const sendKey=getState().settings.api.sendKey==='modifier'?modifier:!e.shiftKey&&!modifier;
    if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229&&sendKey){e.preventDefault();if(!$('#groupSend').disabled)submit();}
  };
  $('#groupOlder').onclick=async()=>{
    const id=active,cursor=earliest,button=$('#groupOlder');
    button.disabled=true;
    try{const data=await api(url(id)+'?before='+cursor);if(active===id&&earliest===cursor)paint(data,true);}
    catch(error){toast(error.message);}finally{button.disabled=false;}
  };
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&active){sync(true);return;}
    clearTimeout(timer);clearTimeout(revealTimer);revealTimer=null;
    if(waiting.length){
      const scroller=$('#groupScroll'),atEnd=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<90;
      visiblePreview=waiting.at(-1).content;
      $('#groupMessages').insertAdjacentHTML('beforeend',waiting.splice(0).map(message).join(''));
      if(atEnd)scroller.scrollTop=scroller.scrollHeight;
      buttons();renderSidebar();
    }
  });
  return {open,leave,sidebar,get active(){return active;}};
}
