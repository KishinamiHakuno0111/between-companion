// Read receipts identify the visible item, so other posts and other tabs can be read independently.
export function startUnreadUI({api, esc, openModal, characters, syncChat,canReadChat}) {
  const $=s=>document.querySelector(s);
  const banner=$('#socialUnreadLink');
  let summary={chats:[],social:0}, busy=false, timer;
  const firstVisible=new Map();
  function badge(button,count) {
    if (!button) return;
    let mark=button.querySelector('.unread-badge');
    if (!count) {mark?.remove();return;}
    if (!mark) {
      mark=document.createElement('span');
      mark.className='unread-badge';button.append(mark);
    }
    const label=count>99?'99+':String(count);
    if(mark.textContent!==label)mark.textContent=label;
    mark.setAttribute('aria-label',count+' 条未读');
  }
  function paint() {
    const counts=new Map(summary.chats.map(c=>[c.characterId,c.count]));
    const chats=summary.chats.reduce((sum,c)=>sum+c.count,0);
    for(const [id,label,count] of [['navChats','聊天列表',chats],['navSocial','角色动态',summary.social],['backToList','返回聊天列表',chats+summary.social]]) {
      const button=$('#'+id);
      badge(button,count);button.setAttribute('aria-label',label+(count?'，'+count+' 条未读':''));
    }
    for(const button of document.querySelectorAll('#characterList [data-character]')) badge(button,counts.get(button.dataset.character));
    const authors=new Map((summary.socialAuthors||[]).map(row=>[row.characterId,row.count]));
    for(const button of document.querySelectorAll('#socialAuthors [data-social-author]')) badge(button,authors.get(button.dataset.socialAuthor));
    badge($('#socialMine'),authors.get(null));
    badge($('#socialSquare'),summary.social);
    for(const option of $('#socialScopeSelect').options){
      const count=option.value==='@mine'?authors.get(null):option.value?authors.get(option.value):summary.social;
      option.label=option.textContent+(count?'（'+count+' 条未读）':'');
    }
    banner.hidden=!summary.replies;
    banner.textContent='查看未读回复（'+(summary.replies||0)+'）';
    paintPosts();
  }
  function paintPosts(){
    for(const article of document.querySelectorAll('#socialPosts .social-post')){
      badge(article.querySelector('header'),article.querySelectorAll('[data-unread-post],[data-unread-social],[data-unread-like]').length);
    }
  }
  function visibleReceipts() {
    const items={chat:[],social:[],post:[],like:[]}, visible=new Set();
    if(document.visibilityState==='visible' && document.hasFocus()) {
      const dialog=document.querySelector('dialog[open]');
      const root=dialog || document;
      for(const node of root.querySelectorAll('[data-unread-chat],[data-unread-social],[data-unread-post],[data-unread-like]')) {
        if(node.dataset.unreadChat && !canReadChat())continue;
        const target=node.querySelector(node.dataset.unreadChat?'.bubble':'p') || node;
        const rect=target.getBoundingClientRect();
        const clip=target.closest('.chat-scroll,.social-scroll,.modal-content')?.getBoundingClientRect() || rect;
        const top=Math.max(0,rect.top,clip.top), bottom=Math.min(innerHeight,rect.bottom,clip.bottom);
        if(bottom-top<Math.min(12,rect.height) || !rect.width || !rect.height)continue;
        if(!target.contains(document.elementFromPoint((rect.left+rect.right)/2,(top+bottom)/2)))continue;
        const type=Object.keys(items).find(type=>node.hasAttribute('data-unread-'+type));
        const raw=node.getAttribute('data-unread-'+type), key=type+':'+raw;
        visible.add(key);
        if(!firstVisible.has(key))firstVisible.set(key,performance.now());
        if(performance.now()-firstVisible.get(key)<300)continue;
        items[type].push(type==='social'||type==='post'?Number(raw):raw);
      }
    }
    for(const key of firstVisible.keys())if(!visible.has(key))firstVisible.delete(key);
    return Object.fromEntries(Object.entries(items).map(([type,ids])=>[type,[...new Set(ids)].slice(0,200)]));
  }
  async function sync(poll=false) {
    if(busy)return;
    busy=true;
    try {
      const ids=visibleReceipts();
      if(Object.values(ids).some(ids=>ids.length)) {
        summary=await api('/api/unread/read',{method:'POST',body:ids});
        for(const [type,values] of Object.entries(ids))for(const id of values){
          const attr='data-unread-'+type;
          for(const node of document.querySelectorAll('['+attr+'="'+CSS.escape(String(id))+'"]'))node.removeAttribute(attr);
        }
      } else if(poll)summary=await api('/api/unread');
      else return;
      paint();
      if(document.visibilityState==='visible')await syncChat(summary.chats);
    } catch { /* The next poll retries against the local store. */ }
    finally {busy=false;}
  }
  function schedule(){
    paintPosts();
    visibleReceipts();
    clearTimeout(timer);
    timer=setTimeout(()=>sync(),350);
  }
  const observer=new MutationObserver(schedule);
  for(const id of ['messages','socialPosts','modalContent'])observer.observe($('#'+id),{childList:true,subtree:true});
  observer.observe($('#app'),{attributes:true,attributeFilter:['class']});
  document.addEventListener('scroll',schedule,true);
  window.addEventListener('resize',schedule);
  window.addEventListener('blur',()=>firstVisible.clear());
  window.addEventListener('focus',()=>{schedule();sync(true);});
  document.addEventListener('visibilitychange',schedule);
  $('#modal').addEventListener('close',schedule);
  banner.onclick=()=>{
    openModal('未读动态回复','<div id="unreadReplies" aria-live="polite"></div><button type="button" class="button secondary" id="moreReplies" hidden>更早的回复</button>',()=>true,{label:'知道了'});
    const box=$('#unreadReplies'),more=$('#moreReplies');
    let before='';
    async function load() {
      more.disabled=true;
      try {
        const rows=await api('/api/unread/replies'+before);
        if(!box.isConnected)return;
        const names=new Map(characters().map(c=>[c.id,c.name]));
        const page=rows.slice(0,50);
        for(const row of page)box.insertAdjacentHTML('beforeend',`<article class="reply-notice" data-unread-social="${row.id}"><strong>${esc(names.get(row.characterId)||'角色')}</strong><time>${esc(new Date(row.createdAt).toLocaleString('zh-CN'))}</time><p>${esc(row.content)}</p><blockquote>${esc(row.original)}</blockquote></article>`);
        if(!box.childElementCount)box.textContent='回复都看过了';
        more.hidden=rows.length<=50;
        if(page.length)before='?before='+page.at(-1).id;
      } catch {more.hidden=false;more.textContent='重新读取';}
      finally {more.disabled=false;}
    }
    more.onclick=load;load();
  };
  setInterval(()=>sync(true),3500);
  sync(true);
  return {paint,schedule};
}
